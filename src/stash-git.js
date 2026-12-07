'use strict';
// Git stash access for the Stash view. Plain Node, no VS Code API, so it can be tested on its own.

const { run, parseNameStatus } = require('./git');

const FS = '\x1f';
const RS = '\x1e';
const LIST_FORMAT = ['%gd', '%H', '%P', '%ct', '%gs'].join('%x1f') + '%x1e';

/** Parses `git stash list --format=LIST_FORMAT` output. */
function parseStashList(out) {
    const res = [];
    for (const rec of out.split(RS)) {
        const r = rec.replace(/^\n+/, '');
        if (!r) {
            continue;
        }
        const [ref, hash, parents, ct, subject] = r.split(FS);
        const m = /^stash@\{(\d+)\}$/.exec(ref);
        // reflog subject: "WIP on main: abc1234 last commit" or "On main: my message"
        const sm = /^(?:WIP on|On) ([^:]*): ([\s\S]*)$/.exec(subject || '');
        res.push({
            ref,
            index: m ? Number(m[1]) : res.length,
            hash,
            parents: parents ? parents.split(' ') : [],
            date: Number(ct),
            branch: sm ? sm[1] : '',
            message: sm ? sm[2] : (subject || ''),
            wip: /^WIP on /.test(subject || ''),
        });
    }
    return res;
}

async function list(cwd) {
    const out = await run(cwd, ['stash', 'list', `--format=${LIST_FORMAT}`], { okCodes: [128] });
    return parseStashList(out || '');
}

/**
 * Files of a stash: tracked changes (stash^1 → stash) plus untracked files from the third parent.
 * Returns changes in the log's format: { status, path, oldPath, before: {ref, path}|null, after: {ref, path}|null, untracked }.
 */
async function files(cwd, stash) {
    const base = stash.parents[0];
    const out = await run(cwd, ['diff', '-M', '--name-status', '-z', base, stash.hash]);
    const changes = parseNameStatus(out).map(c => ({
        status: c.status,
        path: c.path,
        oldPath: c.oldPath,
        before: c.status === 'A' ? null : { ref: base, path: c.oldPath },
        after: c.status === 'D' ? null : { ref: stash.hash, path: c.path },
        untracked: false,
    }));
    const u = stash.parents[2];
    if (u) {
        const names = (await run(cwd, ['ls-tree', '-r', '--name-only', '-z', u])).split('\0').filter(Boolean);
        for (const p of names) {
            changes.push({ status: 'A', path: p, oldPath: p, before: null, after: { ref: u, path: p }, untracked: true });
        }
    }
    return changes.sort((a, b) => a.path.localeCompare(b.path));
}

// ----- command construction (exported for tests) -----

function pushArgs(opts) {
    const o = opts || {};
    const args = ['stash', 'push'];
    if (o.includeUntracked) {
        args.push('--include-untracked');
    }
    if (o.keepIndex) {
        args.push('--keep-index');
    }
    if (o.message && o.message.trim()) {
        args.push('-m', o.message.trim());
    }
    return args;
}

function applyArgs(ref, opts) {
    const o = opts || {};
    return ['stash', o.pop ? 'pop' : 'apply', ...(o.index ? ['--index'] : []), ref];
}

function dropArgs(ref) {
    return ['stash', 'drop', ref];
}

function branchArgs(name, ref) {
    return ['stash', 'branch', name, ref];
}

function clearArgs() {
    return ['stash', 'clear'];
}

/** stash@{n} for a stash, after checking it still points at the expected commit (the list may have changed). */
async function verifiedRef(cwd, stash) {
    const ref = `stash@{${stash.index}}`;
    const h = (await run(cwd, ['rev-parse', '--verify', '--quiet', ref], { okCodes: [1, 128] })).trim();
    if (h !== stash.hash) {
        throw new Error(`The stash list has changed (${ref} moved). Refresh and try again.`);
    }
    return ref;
}

async function push(cwd, opts) {
    return run(cwd, pushArgs(opts));
}

async function apply(cwd, stash, opts) {
    return run(cwd, applyArgs(await verifiedRef(cwd, stash), opts));
}

async function drop(cwd, stash) {
    return run(cwd, dropArgs(await verifiedRef(cwd, stash)));
}

async function branch(cwd, stash, name) {
    return run(cwd, branchArgs(name, await verifiedRef(cwd, stash)));
}

async function clear(cwd) {
    return run(cwd, clearArgs());
}

module.exports = {
    LIST_FORMAT, parseStashList, list, files, pushArgs, applyArgs, dropArgs, branchArgs, clearArgs, verifiedRef,
    push, apply, drop, branch, clear,
};
