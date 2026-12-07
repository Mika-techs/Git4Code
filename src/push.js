'use strict';
// Push dialog, Update Project and per-parent merge changes. Plain Node, no VS Code API, so it can be tested on its own.

const git = require('./git');

const COMMIT_FORMAT = ['%H', '%P', '%an', '%at', '%s'].join('%x1f') + '%x1e';

async function remotes(cwd) {
    return (await git.run(cwd, ['remote'])).split('\n').filter(Boolean);
}

async function refExists(cwd, ref) {
    const out = await git.run(cwd, ['rev-parse', '--verify', '--quiet', ref], { okCodes: [1, 128] });
    return !!out.trim();
}

/** Upstream of a local branch as {remote, branch}, or null. Reads the config, so remotes with '/' work. */
async function upstreamOf(cwd, branch) {
    const remote = await git.config(cwd, `branch.${branch}.remote`);
    const merge = await git.config(cwd, `branch.${branch}.merge`);
    if (!remote || remote === '.' || !merge) {
        return null;
    }
    return { remote, branch: merge.replace(/^refs\/heads\//, '') };
}

function parseCommits(out) {
    return out.split('\x1e').map(r => r.replace(/^\n/, '')).filter(Boolean).map(r => {
        const p = r.split('\x1f');
        return { hash: p[0], parents: p[1] ? p[1].split(' ') : [], author: p[2], date: Number(p[3]), subject: p.slice(4).join('\x1f') };
    });
}

/**
 * Commits that a push of `branch` to remote/target would send: against the remote-tracking branch when it exists,
 * otherwise everything not on any remote branch (a new branch).
 */
async function outgoing(cwd, branch, remote, target) {
    const tracking = `refs/remotes/${remote}/${target}`;
    const exists = await refExists(cwd, tracking);
    const args = ['log', `--format=${COMMIT_FORMAT}`, '-n', '1000'];
    if (exists) {
        args.push(`${tracking}..refs/heads/${branch}`);
    } else {
        args.push(`refs/heads/${branch}`, '--not', '--remotes');
    }
    args.push('--');
    return { isNew: !exists, commits: parseCommits(await git.run(cwd, args)) };
}

/** Everything the push dialog needs for one local branch. */
async function pushInfo(cwd, branch) {
    const rs = await remotes(cwd);
    const up = await upstreamOf(cwd, branch);
    const remote = up ? up.remote : (rs.includes('origin') ? 'origin' : rs[0] || '');
    const target = up ? up.branch : branch;
    const out = remote ? await outgoing(cwd, branch, remote, target) : { isNew: true, commits: [] };
    return { branch, remotes: rs, remote, target, upstream: up ? `${up.remote}/${up.branch}` : '', ...out };
}

/**
 * opts: {remote, branch, target, tags: 'none'|'follow'|'all', force, setUpstream}
 * force uses --force-with-lease, which refuses when the remote moved since the last fetch.
 */
function pushArgs(opts) {
    const args = ['push'];
    if (opts.setUpstream) {
        args.push('-u');
    }
    if (opts.force) {
        args.push('--force-with-lease');
    }
    if (opts.tags === 'follow') {
        args.push('--follow-tags');
    } else if (opts.tags === 'all') {
        args.push('--tags');
    }
    args.push(opts.remote, `refs/heads/${opts.branch}:refs/heads/${opts.target || opts.branch}`);
    return args;
}

/** Pushes; sets the upstream automatically when the branch has none yet. */
async function push(cwd, opts) {
    const up = await upstreamOf(cwd, opts.branch);
    const setUpstream = opts.setUpstream !== undefined ? opts.setUpstream : !up;
    return git.run(cwd, pushArgs({ ...opts, setUpstream }));
}

/** Update Project: mode 'merge' or 'rebase', local changes stashed and restored around it. */
function updateArgs(mode) {
    return ['pull', mode === 'merge' ? '--no-rebase' : '--rebase', '--autostash'];
}

/** Integrates the already fetched upstream; without an argument git picks @{upstream} (rebase with --fork-point, like pull). */
function integrateArgs(mode) {
    return mode === 'merge' ? ['merge', '--autostash', '--no-edit'] : ['rebase', '--autostash'];
}

/**
 * `git pull` integrates whatever FETCH_HEAD marks for merge. A fetch running at the same time (VS Code's git.autofetch)
 * writes FETCH_HEAD too and leaves several such lines: "Cannot rebase onto multiple branches". So fetch without
 * touching FETCH_HEAD and integrate the remote-tracking branch; plain pull only when there is none.
 */
async function update(cwd, mode) {
    const branch = (await git.run(cwd, ['branch', '--show-current'])).trim();
    const up = branch ? await upstreamOf(cwd, branch) : null;
    if (!up) {
        return git.run(cwd, updateArgs(mode));
    }
    await git.run(cwd, ['fetch', '--no-write-fetch-head', up.remote]);
    if (!await refExists(cwd, `${branch}@{upstream}`)) {
        return git.run(cwd, updateArgs(mode));
    }
    return git.run(cwd, integrateArgs(mode));
}

/**
 * Changes of a commit against one of its parents (index into parents, 0 = first parent).
 * Same shape as git.mergedChanges entries, with `before` at that parent.
 */
async function parentChanges(cwd, hash, parents, parentIndex) {
    const parent = parents[parentIndex];
    if (!parent) {
        throw new Error(`Commit ${hash.slice(0, 8)} has no parent ${parentIndex + 1}`);
    }
    const changes = await git.diffChanges(cwd, parent, hash);
    return changes.map(ch => ({ ...ch, commits: [hash] }));
}

module.exports = { remotes, upstreamOf, outgoing, pushInfo, pushArgs, push, updateArgs, integrateArgs, update, parentChanges, parseCommits };
