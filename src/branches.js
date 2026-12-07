'use strict';
// Branch operations of the branches pane: "my branches", Track Branch, Update Selected.
// Plain Node, no VS Code API, so it can be tested on its own.

const git = require('./git');

const FS = '\x1f';
const MY_DEPTH = 20; // how many commits unique to a branch are looked at
const MY_LIMIT = 20000; // commits read at most

/** `git branch --set-upstream-to` for a local branch. */
function trackArgs(local, remoteBranch) {
    return ['branch', `--set-upstream-to=${remoteBranch}`, local];
}

/**
 * Git commands (run in order) that fast-forward a local branch from its upstream, or null without one.
 * The current branch is fetched and fast-forwarded to its remote-tracking branch; not pulled, because pull merges
 * whatever FETCH_HEAD marks for merge, and a concurrent fetch (VS Code's git.autofetch) can leave several such lines.
 * Any other branch is updated without checkout by fetching into it (git refuses a non-fast-forward).
 * up: {remote, remoteRef} as `%(upstream:remotename)` / `%(upstream:remoteref)` give them.
 */
function updateCommands(local, up, isCurrent) {
    if (!up || !up.remote || !up.remoteRef) {
        return null;
    }
    if (isCurrent) {
        return [['fetch', '--no-write-fetch-head', up.remote], ['merge', '--ff-only', `${local}@{upstream}`]];
    }
    return [['fetch', '--no-write-fetch-head', up.remote, `${up.remoteRef}:refs/heads/${local}`]];
}

async function upstreamOf(cwd, local) {
    const out = await git.run(cwd, ['for-each-ref', '--format=%(upstream:remotename)%1f%(upstream:remoteref)', `refs/heads/${local}`]);
    const [remote, remoteRef] = out.trim().split(FS);
    return { remote: remote || '', remoteRef: remoteRef || '' };
}

/** Remote branches sorted for the Track Branch pick: same name first. */
function trackCandidates(local, remoteNames) {
    const same = n => n.slice(n.indexOf('/') + 1) === local;
    return remoteNames.filter(n => !n.endsWith('/HEAD')).sort((a, b) => (same(b) - same(a)) || a.localeCompare(b));
}

/**
 * Branches that are "mine": one of the last `depth` commits on the branch that are not in the default
 * branch (first-parent walk from the tip) is authored by me.
 * tips: [{key, hash}], commits: [{hash, parents, name, email}] (only commits not in the default branch),
 * me: {name, email}.
 */
function computeMyBranches(tips, commits, me, depth) {
    const byHash = new Map(commits.map(c => [c.hash, c]));
    const mine = c => (me.name && c.name === me.name) || (me.email && c.email && c.email.toLowerCase() === me.email.toLowerCase());
    const res = [];
    for (const t of tips) {
        let c = byHash.get(t.hash);
        for (let i = 0; c && i < (depth || MY_DEPTH); i++) {
            if (mine(c)) {
                res.push(t.key);
                break;
            }
            c = c.parents.length ? byHash.get(c.parents[0]) : null;
        }
    }
    return res;
}

/** The default branch to compare against: origin/HEAD, else main or master. */
async function defaultBranch(cwd) {
    const head = (await git.run(cwd, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD'], { okCodes: [1, 128] })).trim();
    if (head) {
        return head;
    }
    for (const n of ['refs/heads/main', 'refs/heads/master', 'refs/remotes/origin/main', 'refs/remotes/origin/master']) {
        const ok = (await git.run(cwd, ['rev-parse', '--verify', '--quiet', n], { okCodes: [1, 128] })).trim();
        if (ok) {
            return n;
        }
    }
    return null;
}

/** Keys ("local:x", "remote:origin/y") of my branches. Two git calls: for-each-ref and one log. */
async function myBranches(cwd, me) {
    if (!me || (!me.name && !me.email)) {
        return [];
    }
    const refsOut = await git.run(cwd, ['for-each-ref', '--format=%(refname)%1f%(objectname)%1f%(symref)', 'refs/heads', 'refs/remotes']);
    const tips = [];
    for (const line of refsOut.split('\n')) {
        const [ref, hash, symref] = line.split(FS);
        if (!ref || symref) {
            continue;
        }
        if (ref.startsWith('refs/heads/')) {
            tips.push({ key: 'local:' + ref.slice(11), hash });
        } else if (ref.startsWith('refs/remotes/')) {
            tips.push({ key: 'remote:' + ref.slice(13), hash });
        }
    }
    const base = await defaultBranch(cwd);
    const args = ['log', `-n${MY_LIMIT}`, '--format=%H%x1f%P%x1f%an%x1f%ae', '--branches', '--remotes'];
    if (base) {
        args.push('--not', base);
    }
    args.push('--');
    const out = await git.run(cwd, args, { okCodes: [128] });
    const commits = [];
    for (const line of out.split('\n')) {
        const [hash, parents, name, email] = line.split(FS);
        if (hash) {
            commits.push({ hash, parents: parents ? parents.split(' ') : [], name, email });
        }
    }
    return computeMyBranches(tips, commits, me);
}

/** Commits only in `local` (ahead) and only in `remote` (behind). */
async function compareBranches(cwd, local, remote) {
    const out = await git.run(cwd, ['rev-list', '--left-right', '--count', `${local}...${remote}`]);
    const [ahead, behind] = out.trim().split(/\s+/).map(Number);
    return { ahead, behind };
}

/** What "Checkout" of a remote branch does when the local branch of the same name exists. */
function remoteCheckoutPlan(counts) {
    if (counts.ahead > 0) {
        return 'localCommits'; // ask: drop them or rebase them
    }
    return counts.behind > 0 ? 'fastForward' : 'same';
}

/** Subjects of the commits only in `local`, newest first (for the prompt). */
async function localOnlyCommits(cwd, local, remote, max) {
    const out = await git.run(cwd, ['log', `--max-count=${max || 10}`, '--format=%h %s', `${remote}..${local}`]);
    return out.split('\n').filter(Boolean);
}

/** Resets `local` to `remote` and checks it out; uncommitted changes are kept unless they conflict. */
function dropLocalCommitsArgs(local, remote) {
    return ['checkout', '-B', local, '--track', remote];
}


/**
 * The local branches checked out most recently (newest first), from `git reflog --format=%gs`:
 * "checkout: moving from a to b" lines. The current branch and branches that no longer exist are left out.
 */
function recentBranches(reflogOut, localNames, current, max) {
    const local = new Set(localNames);
    const res = [];
    for (const line of reflogOut.split('\n')) {
        const m = /^checkout: moving from (.+) to (.+)$/.exec(line.trim());
        if (!m) {
            continue;
        }
        for (const name of [m[2], m[1]]) {
            if (name !== current && local.has(name) && !res.includes(name)) {
                res.push(name);
            }
        }
        if (res.length >= (max || 5)) {
            break;
        }
    }
    return res.slice(0, max || 5);
}

async function recent(cwd, localNames, current, max) {
    const out = await git.run(cwd, ['reflog', '-n', '1000', '--format=%gs', 'HEAD', '--'], { okCodes: [128] }).catch(() => '');
    return recentBranches(out, localNames, current, max);
}

/**
 * The actions of a branch in the Branches popup, as the branch context menu of the log has them.
 * ref: {type: 'local'|'remote'|'tag', name}; refs: git.refs(). Returns [{label, action}] (actions of branchAction).
 */
function popupActions(ref, refs) {
    const cur = refs.current || 'HEAD';
    const isCurrent = ref.type === 'local' && ref.name === refs.current;
    const lb = ref.type === 'local' ? refs.local.find(b => b.name === ref.name) : null;
    const q = s => `'${s}'`;
    const items = [];
    const add = (label, action, when) => {
        if (when !== false) {
            items.push({ label, action });
        }
    };
    add('Checkout', 'checkout', !isCurrent);
    add(`New Branch from ${q(ref.name)}…`, 'newBranchFrom');
    add(`Checkout and Rebase onto ${q(cur)}`, 'checkoutAndRebase', !isCurrent && ref.type === 'local' && !!refs.current);
    add(`Compare with ${q(cur)}`, 'compareWithCurrent', !isCurrent);
    add('Show Diff with Working Tree', 'showDiffWithWorkingTree');
    add(`Rebase ${q(cur)} onto ${q(ref.name)}`, 'rebaseCurrentOnto', !isCurrent && ref.type !== 'tag' && !!refs.current);
    add(`Merge ${q(ref.name)} into ${q(cur)}`, 'mergeIntoCurrent', !isCurrent && !!refs.current);
    add('Update', 'pull', isCurrent);
    add('Update Selected', 'updateSelected', !isCurrent && !!(lb && lb.upstream));
    add('Push…', 'push', ref.type === 'local');
    add('Track Branch…', 'track', !!lb && !lb.upstream);
    add('Push Tag', 'pushTag', ref.type === 'tag');
    add('Rename…', 'rename', ref.type === 'local');
    add(ref.type === 'tag' ? 'Delete Tag' : 'Delete', 'delete', !isCurrent);
    return items;
}

module.exports = { recentBranches, recent, popupActions, compareBranches, remoteCheckoutPlan, localOnlyCommits, dropLocalCommitsArgs, trackArgs, updateCommands, upstreamOf, trackCandidates, computeMyBranches, defaultBranch, myBranches };
