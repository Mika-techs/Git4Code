'use strict';
// Git access for the log view. Plain Node, no VS Code API, so it can be tested on its own.

const { execFile } = require('child_process');
const history = require('./history');
const { EventEmitter } = require('events');

/** 'command' events for every git call: { id, phase: 'start'|'end', cwd, args, start, [end, code, ok, stdout, stderr] } */
const events = new EventEmitter();
let commandId = 0;

function emitCommand(e) {
    try {
        events.emit('command', e);
    } catch (err) {
        // a broken listener must never break git calls
    }
}

const FS = '\x1f';
const RS = '\x1e';

class GitError extends Error {
    constructor(message, stderr, code) {
        super(message);
        this.stderr = stderr;
        this.code = code;
    }
}

function run(cwd, args, options = {}) {
    const cmd = { id: ++commandId, cwd, args: args.slice(), start: Date.now() };
    emitCommand({ ...cmd, phase: 'start' });
    return new Promise((resolve, reject) => {
        const child = execFile('git', args, {
            cwd,
            maxBuffer: 512 * 1024 * 1024,
            encoding: options.encoding || 'utf8',
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...(options.env || {}) },
        }, (err, stdout, stderr) => {
            const failed = !!err && !(options.okCodes || []).includes(err.code);
            emitCommand({ ...cmd, phase: 'end', end: Date.now(), code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, ok: !failed, stdout, stderr });
            if (failed) {
                const msg = (stderr && stderr.toString().trim()) || err.message;
                reject(new GitError(msg, stderr && stderr.toString(), err.code));
            } else {
                resolve(stdout);
            }
        });
        child.stdin.on('error', () => {}); // git may exit before reading its input
        if (options.input !== undefined) {
            child.stdin.end(options.input);
        }
    });
}

// ---------- log ----------

// Fields: hash, parents, author, author mail, author date, committer, committer mail, commit date, decoration,
// signature status (%G?), signer (%GS), subject. The subject stays last: it may contain the separators.
// Checking signatures runs gpg for every signed commit, so it is only asked for when the column is shown;
// otherwise the two fields stay empty and the positions do not change.
const LOG_FIELDS = ['%H', '%P', '%an', '%ae', '%at', '%cn', '%ce', '%ct', '%D', '%G?', '%GS', '%s'];
const LOG_FORMAT = LOG_FIELDS.join('%x1f') + '%x1e';
const LOG_FORMAT_NO_SIG = LOG_FIELDS.map(f => (f.startsWith('%G') ? '' : f)).join('%x1f') + '%x1e';
const SUBJECT_FIELD = LOG_FIELDS.length - 1;

/**
 * filter: { branches: string[] (empty = all), range: string, text, regex, matchCase,
 *           users: string[], since, until, paths: string[],
 *           follow: boolean (single file path: follow renames), lineRange: {path, start, end} }
 */
function logArgs(filter, skip, limit, options) {
    const format = options && options.signatures ? LOG_FORMAT : LOG_FORMAT_NO_SIG;
    const args = ['log', '--date-order', `--format=${format}`, '--decorate=short', `--skip=${skip}`, `-n${limit}`];
    const f = filter || {};
    if (f.text) {
        if (/^[0-9a-f]{7,40}$/i.test(f.text.trim())) {
            // a hash is looked up by the caller; still search messages for it
        }
        args.push(`--grep=${f.text}`);
        if (!f.matchCase) {
            args.push('-i');
        }
        args.push(f.regex ? '--extended-regexp' : '--fixed-strings');
    }
    for (const u of f.users || []) {
        args.push(`--author=${u}`);
    }
    if (f.since) {
        args.push(`--since=${f.since}`);
    }
    if (f.until) {
        args.push(`--until=${f.until}`);
    }
    if (f.lineRange) {
        // history of a line range: git digs from exactly one commit and allows no pathspec
        const lr = f.lineRange;
        args.push(`-L${lr.start},${lr.end}:${lr.path}`, '-s');
        args.push(f.branches && f.branches.length === 1 ? f.branches[0] : 'HEAD', '--');
        return args;
    }
    if (f.follow && f.paths && f.paths.length === 1) {
        args.push('--follow', '--name-status'); // statuses are consumed by history.followRenamesOnly
    }
    if (f.range) {
        args.push(f.range);
    } else if (f.branches && f.branches.length) {
        args.push(...f.branches);
    } else {
        args.push('--branches', '--remotes', '--tags', 'HEAD');
    }
    args.push('--');
    if (f.paths && f.paths.length) {
        args.push(...f.paths);
    }
    return args;
}

function parseRefs(decoration) {
    const refs = [];
    if (!decoration) {
        return refs;
    }
    for (let part of decoration.split(', ')) {
        part = part.trim();
        if (!part) {
            continue;
        }
        if (part.startsWith('HEAD -> ')) {
            refs.push({ type: 'head', name: 'HEAD' });
            refs.push({ type: 'branch', name: part.slice(8), current: true });
        } else if (part === 'HEAD') {
            refs.push({ type: 'head', name: 'HEAD' });
        } else if (part.startsWith('tag: ')) {
            refs.push({ type: 'tag', name: part.slice(5) });
        } else if (part.endsWith('/HEAD')) {
            refs.push({ type: 'remoteHead', name: part });
        } else {
            refs.push({ type: 'unknown', name: part });
        }
    }
    return refs;
}

function parseLog(out) {
    const commits = [];
    for (const rec of out.split(RS)) {
        const r = rec.replace(/^\n/, '');
        if (!r) {
            continue;
        }
        const p = r.split(FS);
        if (p.length <= SUBJECT_FIELD) {
            continue;
        }
        commits.push({
            hash: p[0],
            parents: p[1] ? p[1].split(' ') : [],
            author: p[2],
            authorEmail: p[3],
            authorDate: Number(p[4]),
            committer: p[5],
            committerEmail: p[6],
            commitDate: Number(p[7]),
            refs: parseRefs(p[8]),
            signature: p[9] || '',
            signer: p[10] || '',
            subject: p.slice(SUBJECT_FIELD).join(FS),
        });
    }
    return commits;
}

async function log(cwd, filter, skip, limit, localBranches, remoteBranches, options) {
    const f = await history.resolveFollow(cwd, filter);
    const following = f.follow && f.paths && f.paths.length === 1;
    let out = await run(cwd, following ? logArgs(f, 0, skip + limit, options) : logArgs(f, skip, limit, options), { okCodes: f.lineRange ? [] : [128] });
    if (f.lineRange) {
        out = history.stripPatches(out);
    } else if (following) {
        out = history.followRenamesOnly(out); // the cut needs the history from the start, so page here
    }
    const commits = following ? parseLog(out).slice(skip) : parseLog(out);
    // classify "unknown" decorations as local or remote branch
    const local = new Set(localBranches || []);
    const remote = new Set(remoteBranches || []);
    for (const c of commits) {
        for (const r of c.refs) {
            if (r.type === 'unknown') {
                r.type = local.has(r.name) ? 'branch' : remote.has(r.name) ? 'remote' : 'branch';
            }
        }
    }
    return commits;
}

// ---------- refs ----------

async function refs(cwd) {
    const out = await run(cwd, ['for-each-ref',
        '--format=%(refname)%1f%(objectname)%1f%(upstream:short)%1f%(upstream:track)%1f%(committerdate:unix)%1f%(symref)',
        'refs/heads', 'refs/remotes', 'refs/tags']);
    const local = [];
    const remote = [];
    const tags = [];
    for (const line of out.split('\n')) {
        if (!line) {
            continue;
        }
        const [ref, hash, upstream, track, date, symref] = line.split(FS);
        if (ref.startsWith('refs/heads/')) {
            local.push({ name: ref.slice(11), hash, upstream, track, date: Number(date) });
        } else if (ref.startsWith('refs/remotes/')) {
            if (symref) {
                continue;
            }
            remote.push({ name: ref.slice(13), hash, date: Number(date) });
        } else if (ref.startsWith('refs/tags/')) {
            tags.push({ name: ref.slice(10), hash });
        }
    }
    let current = null;
    try {
        current = (await run(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'])).trim() || null;
    } catch {
        current = null;
    }
    let head = null;
    try {
        head = (await run(cwd, ['rev-parse', 'HEAD'])).trim();
    } catch {
        head = null;
    }
    return { local, remote, tags, current, head };
}

async function authors(cwd) {
    const out = await run(cwd, ['log', '--all', '--format=%an', '-n', '5000']);
    const counts = new Map();
    for (const a of out.split('\n')) {
        if (a) {
            counts.set(a, (counts.get(a) || 0) + 1);
        }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
}

async function config(cwd, key) {
    try {
        return (await run(cwd, ['config', '--get', key])).trim();
    } catch {
        return '';
    }
}

// ---------- changes ----------

function parseNameStatus(out) {
    // -z output: status \0 path \0 [path2 \0]
    const parts = out.split('\0');
    const res = [];
    let i = 0;
    while (i < parts.length) {
        const st = parts[i];
        if (!st) {
            i++;
            continue;
        }
        const code = st[0];
        if (code === 'R' || code === 'C') {
            res.push({ status: code, oldPath: parts[i + 1], path: parts[i + 2] });
            i += 3;
        } else {
            res.push({ status: code, oldPath: parts[i + 1], path: parts[i + 1] });
            i += 2;
        }
    }
    return res;
}

/** Changes of one commit against its first parent (root commit: against the empty tree). */
async function commitChanges(cwd, hash, parents) {
    let out;
    if (!parents || parents.length === 0) {
        out = await run(cwd, ['diff-tree', '--root', '-r', '-M', '--name-status', '-z', '--no-commit-id', hash]);
    } else {
        out = await run(cwd, ['diff', '-M', '--name-status', '-z', parents[0], hash]);
    }
    return parseNameStatus(out);
}

/**
 * Merged changes of several commits, as the log shows them: per file, the version before the
 * oldest selected commit that touched it against the version after the newest selected one.
 * commits: [{hash, parents}] in log order (newest first).
 * Returns [{status, path, oldPath, before: {ref, path}|null, after: {ref, path}|null, commits: [hash]}]
 */
async function mergedChanges(cwd, commits) {
    const ordered = [...commits].reverse(); // oldest first
    const perCommit = await Promise.all(ordered.map(c => commitChanges(cwd, c.hash, c.parents)));
    const byPath = new Map(); // current path -> entry
    const result = [];
    ordered.forEach((c, idx) => {
        const parent = c.parents && c.parents.length ? c.parents[0] : null;
        for (const ch of perCommit[idx]) {
            const key = ch.status === 'R' ? ch.oldPath : ch.path;
            let entry = byPath.get(key);
            if (!entry) {
                entry = {
                    before: ch.status === 'A' || !parent ? null : { ref: parent, path: ch.oldPath },
                    after: null,
                    commits: [],
                };
                if (ch.status === 'C') {
                    entry.before = null;
                }
                result.push(entry);
            } else {
                byPath.delete(key);
            }
            entry.commits.push(c.hash);
            entry.after = ch.status === 'D' ? null : { ref: c.hash, path: ch.path };
            byPath.set(ch.path, entry);
        }
    });
    const out = [];
    for (const e of result) {
        if (!e.before && !e.after) {
            continue; // added and deleted again within the selection
        }
        let status;
        if (!e.before) {
            status = 'A';
        } else if (!e.after) {
            status = 'D';
        } else if (e.before.path !== e.after.path) {
            status = 'R';
        } else {
            status = 'M';
        }
        out.push({
            status,
            path: e.after ? e.after.path : e.before.path,
            oldPath: e.before ? e.before.path : null,
            before: e.before,
            after: e.after,
            commits: e.commits,
        });
    }
    out.sort((a, b) => a.path.localeCompare(b.path));
    return out;
}

/** Changes between a revision and the working tree (or another revision). */
async function diffChanges(cwd, from, to) {
    const args = ['diff', '-M', '--name-status', '-z', from];
    if (to) {
        args.push(to);
    }
    const res = parseNameStatus(await run(cwd, args));
    return res.map(ch => ({
        status: ch.status === 'C' ? 'A' : ch.status,
        path: ch.path,
        oldPath: ch.oldPath,
        before: ch.status === 'A' || ch.status === 'C' ? null : { ref: from, path: ch.oldPath },
        after: ch.status === 'D' ? null : { ref: to || null, path: ch.path }, // ref null = working tree
    })).sort((a, b) => a.path.localeCompare(b.path));
}

async function show(cwd, ref, path) {
    try {
        return await run(cwd, ['show', `${ref}:${path}`], { encoding: 'buffer' });
    } catch {
        return Buffer.alloc(0);
    }
}

async function commitDetails(cwd, hash) {
    const out = await run(cwd, ['show', '-s', `--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ce%x1f%ct%x1f%B`, hash]);
    const p = out.split(FS);
    return {
        hash: p[0], parents: p[1] ? p[1].split(' ') : [], author: p[2], authorEmail: p[3], authorDate: Number(p[4]),
        committer: p[5], committerEmail: p[6], commitDate: Number(p[7]), body: p.slice(8).join(FS).replace(/\n+$/, ''),
    };
}

async function containingBranches(cwd, hash) {
    const out = await run(cwd, ['branch', '-a', '--contains', hash, '--format=%(refname:short)']);
    return out.split('\n').filter(b => b && !b.endsWith('/HEAD'));
}

async function isAncestor(cwd, a, b) {
    try {
        await run(cwd, ['merge-base', '--is-ancestor', a, b]);
        return true;
    } catch {
        return false;
    }
}

async function revList(cwd, range) {
    return (await run(cwd, ['rev-list', range])).split('\n').filter(Boolean);
}

async function lsTree(cwd, ref) {
    return (await run(cwd, ['ls-tree', '-r', '--name-only', '-z', ref])).split('\0').filter(Boolean);
}

async function remoteUrl(cwd) {
    let remote = await config(cwd, 'remote.origin.url');
    if (!remote) {
        const remotes = (await run(cwd, ['remote'])).split('\n').filter(Boolean);
        if (remotes.length) {
            remote = await config(cwd, `remote.${remotes[0]}.url`);
        }
    }
    return remote;
}

/** https URL of a commit on GitLab/GitHub/Bitbucket-like hosts, from the remote URL. */
function webCommitUrl(remote, hash) {
    if (!remote) {
        return null;
    }
    let base = remote.trim().replace(/\.git$/, '');
    let m = base.match(/^[\w.-]+@([^:]+):(.+)$/); // git@host:group/project
    if (m) {
        base = `https://${m[1]}/${m[2]}`;
    } else if ((m = base.match(/^ssh:\/\/(?:[^@]+@)?([^/:]+)(?::\d+)?\/(.+)$/))) {
        base = `https://${m[1]}/${m[2]}`;
    } else if ((m = base.match(/^https?:\/\/(?:[^@/]+@)?(.+)$/))) {
        base = `https://${m[1]}`;
    } else {
        return null;
    }
    if (/github\.com/.test(base)) {
        return `${base}/commit/${hash}`;
    }
    if (/bitbucket/.test(base)) {
        return `${base}/commits/${hash}`;
    }
    return `${base}/-/commit/${hash}`;
}

module.exports = {
    events, LOG_FORMAT, LOG_FORMAT_NO_SIG, run, GitError, log, logArgs, parseLog, parseRefs, refs, authors, config, commitChanges, mergedChanges,
    diffChanges, show, commitDetails, containingBranches, isAncestor, revList, lsTree, remoteUrl, webCommitUrl,
    parseNameStatus,
};
