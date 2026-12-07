'use strict';
// Merge and Rebase dialogs, the Conflicts dialog and operations in progress (merge, rebase, cherry-pick, revert).
// Plain Node, no VS Code API, so it can be tested on its own.

const path = require('path');
const fs = require('fs');
const git = require('./git');

/**
 * `git merge` for the Merge dialog.
 * opts: {branch, mode: 'default'|'noFf'|'ffOnly'|'squash', noCommit, noVerify, allowUnrelated, message}
 * The message is only used where git creates a merge commit itself (not with --ff-only or --squash).
 */
function mergeArgs(opts) {
    const branch = (opts.branch || '').trim();
    if (!branch) {
        throw new Error('Select a branch to merge.');
    }
    const args = ['merge'];
    const mode = opts.mode || 'default';
    if (mode === 'noFf') {
        args.push('--no-ff');
    } else if (mode === 'ffOnly') {
        args.push('--ff-only');
    } else if (mode === 'squash') {
        args.push('--squash');
    }
    if (opts.noCommit && mode !== 'ffOnly' && mode !== 'squash') {
        args.push('--no-commit');
    }
    if (opts.noVerify) {
        args.push('--no-verify');
    }
    if (opts.allowUnrelated) {
        args.push('--allow-unrelated-histories');
    }
    const message = (opts.message || '').trim();
    if (message && mode !== 'ffOnly' && mode !== 'squash') {
        args.push('-m', message);
    } else if (mode !== 'squash') {
        args.push('--no-edit');
    }
    args.push(branch);
    return args;
}

/**
 * `git rebase` for the Rebase dialog.
 * opts: {upstream, branch, onto, root, rebaseMerges, autostash (default true)}
 * branch: the branch to rebase; git checks it out first. Empty: the current branch.
 */
function rebaseArgs(opts) {
    const upstream = (opts.upstream || '').trim();
    const onto = (opts.onto || '').trim();
    if (!opts.root && !upstream) {
        throw new Error('Select the branch to rebase onto.');
    }
    const args = ['rebase', opts.autostash === false ? '--no-autostash' : '--autostash'];
    if (opts.rebaseMerges) {
        args.push('--rebase-merges');
    }
    if (onto) {
        args.push('--onto', onto);
    }
    args.push(opts.root ? '--root' : upstream);
    const branch = (opts.branch || '').trim();
    if (branch) {
        args.push(branch);
    }
    return args;
}

// ---------- operations in progress ----------

async function gitDir(cwd) {
    const d = (await git.run(cwd, ['rev-parse', '--git-dir']).catch(() => '')).trim();
    return d ? path.resolve(cwd, d) : null;
}

/** 'rebase', 'cherry-pick', 'revert', 'merge' or null. */
async function operationInProgress(cwd) {
    const d = await gitDir(cwd);
    if (!d) {
        return null;
    }
    if (fs.existsSync(path.join(d, 'rebase-merge')) || fs.existsSync(path.join(d, 'rebase-apply'))) {
        return 'rebase';
    }
    if (fs.existsSync(path.join(d, 'CHERRY_PICK_HEAD'))) {
        return 'cherry-pick';
    }
    if (fs.existsSync(path.join(d, 'REVERT_HEAD'))) {
        return 'revert';
    }
    if (fs.existsSync(path.join(d, 'MERGE_HEAD'))) {
        return 'merge';
    }
    return null;
}

/** The command that continues an operation once its conflicts are resolved; GIT_EDITOR=true keeps the message. */
function continueArgs(op) {
    switch (op) {
        case 'rebase':
            return ['rebase', '--continue'];
        case 'cherry-pick':
            return ['cherry-pick', '--continue'];
        case 'revert':
            return ['revert', '--continue'];
        case 'merge':
            return ['commit', '--no-edit'];
        default:
            return null;
    }
}

function abortArgs(op) {
    return op ? [op, '--abort'] : null;
}

function readFirstLine(file) {
    try {
        return fs.readFileSync(file, 'utf8').split('\n')[0].trim();
    } catch {
        return '';
    }
}

async function describe(cwd, rev) {
    const out = await git.run(cwd, ['log', '-1', '--format=%h %s', rev, '--'], { okCodes: [128] }).catch(() => '');
    return out.trim();
}

/**
 * What the two sides of a conflict are, as git names them: "ours" (stage 2) and "theirs" (stage 3).
 * In a merge, cherry-pick or revert "ours" is the current branch; in a rebase it is the branch being rebased onto
 * and "theirs" the commit being replayed.
 */
async function conflictSides(cwd, op) {
    const d = await gitDir(cwd);
    const current = (await git.run(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'], { okCodes: [1, 128] }).catch(() => '')).trim();
    if (op === 'rebase' && d) {
        const dir = fs.existsSync(path.join(d, 'rebase-merge')) ? path.join(d, 'rebase-merge') : path.join(d, 'rebase-apply');
        const head = readFirstLine(path.join(dir, 'head-name')).replace(/^refs\/heads\//, '');
        const onto = readFirstLine(path.join(dir, 'onto'));
        const ontoName = onto ? (await git.run(cwd, ['name-rev', '--name-only', '--refs=refs/heads/*', '--refs=refs/remotes/*', onto], { okCodes: [128] })
            .catch(() => '')).trim() : '';
        return {
            title: `Rebasing ${head || 'HEAD'} onto ${ontoName && ontoName !== 'undefined' ? ontoName : onto.slice(0, 8)}`,
            ours: ontoName && ontoName !== 'undefined' ? ontoName : (onto.slice(0, 8) || 'HEAD'),
            theirs: (await describe(cwd, 'REBASE_HEAD')) || head || 'commit being rebased',
        };
    }
    const heads = { merge: 'MERGE_HEAD', 'cherry-pick': 'CHERRY_PICK_HEAD', revert: 'REVERT_HEAD' };
    if (heads[op] && d) {
        let theirs = '';
        if (op === 'merge') {
            // the branch merged; MERGE_MSG names it too, unless the merge got its own message
            const name = (await git.run(cwd, ['name-rev', '--name-only', '--no-undefined', '--refs=refs/heads/*',
                '--refs=refs/remotes/*', 'MERGE_HEAD'], { okCodes: [128] }).catch(() => '')).trim();
            const m = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(readFirstLine(path.join(d, 'MERGE_MSG')));
            theirs = name && !/[~^]/.test(name) ? name : (m ? m[1] : '');
        }
        theirs = theirs || await describe(cwd, heads[op]);
        const verb = { merge: 'Merging', 'cherry-pick': 'Cherry-picking', revert: 'Reverting' }[op];
        return { title: `${verb} ${theirs} into ${current || 'HEAD'}`, ours: current || 'HEAD', theirs };
    }
    return { title: 'Conflicts', ours: current || 'HEAD', theirs: 'incoming changes' };
}

// ---------- conflicted files ----------

/**
 * `git ls-files -u -z` → [{path, base, ours, theirs}] with each side 'modified' (present in base and side),
 * 'added' (only in the side) or 'deleted' (missing in the side), sorted by path.
 */
function parseUnmerged(out) {
    const byPath = new Map();
    for (const entry of out.split('\0')) {
        const tab = entry.indexOf('\t');
        if (tab < 0) {
            continue;
        }
        const stage = Number(entry.slice(0, tab).split(' ')[2]);
        const p = entry.slice(tab + 1);
        if (!byPath.has(p)) {
            byPath.set(p, new Set());
        }
        byPath.get(p).add(stage);
    }
    const state = (stages, n) => (stages.has(n) ? (stages.has(1) ? 'modified' : 'added') : 'deleted');
    return [...byPath.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([p, stages]) => ({
        path: p, base: stages.has(1), ours: state(stages, 2), theirs: state(stages, 3),
    }));
}

async function conflicts(cwd) {
    return parseUnmerged(await git.run(cwd, ['ls-files', '-u', '-z']));
}

/** Git commands that resolve one conflict with one side ('ours' or 'theirs'); a side without the file deletes it. */
function acceptCommands(conflict, side) {
    if (conflict[side] === 'deleted') {
        return [['rm', '--quiet', '--', conflict.path]];
    }
    return [['checkout', side === 'ours' ? '--ours' : '--theirs', '--', conflict.path], ['add', '--', conflict.path]];
}

async function accept(cwd, list, side) {
    for (const c of list) {
        for (const args of acceptCommands(c, side)) {
            await git.run(cwd, args);
        }
    }
}

/** True when the text still has a conflict marker block (<<<<<<< at the start of a line followed by >>>>>>>). */
function hasConflictMarkers(text) {
    return /^<{7}(?: |$)[\s\S]*?^>{7}(?: |$)/m.test(text);
}

/** Marks files resolved as they are in the working tree (deleted files are removed from the index). */
async function markResolved(cwd, paths) {
    for (const p of paths) {
        if (fs.existsSync(path.join(cwd, p))) {
            await git.run(cwd, ['add', '--', p]);
        } else {
            await git.run(cwd, ['rm', '--quiet', '--cached', '--', p]);
        }
    }
}

module.exports = {
    mergeArgs, rebaseArgs, operationInProgress, continueArgs, abortArgs, conflictSides, parseUnmerged, conflicts,
    acceptCommands, accept, hasConflictMarkers, markResolved,
};
