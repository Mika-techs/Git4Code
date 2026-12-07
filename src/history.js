'use strict';
// File history helpers: rename following, line-range (-L) history, Get from Revision.
// Plain Node, no VS Code API. git.js requires this module, so git functions are required lazily.

const fs = require('fs');
const path = require('path');

const RS = '\x1e';
const HEADER = /(?:^|\n)([0-9a-f]{40}\x1f)/g;

/**
 * Output of `git log -L` with our record format: older gits print the patch after each record even
 * with -s. Keep only the record header of each chunk (it starts with the full hash and a field separator).
 */
function stripPatches(out) {
    return out.split(RS).map(chunk => {
        let start = -1;
        HEADER.lastIndex = 0;
        let m;
        while ((m = HEADER.exec(chunk))) {
            start = m.index + m[0].length - m[1].length;
        }
        return start < 0 ? '' : chunk.slice(start);
    }).filter(Boolean).join(RS) + RS;
}

/**
 * Output of `git log --follow --name-status` with our record format, reduced to the record headers.
 * git's --follow also jumps to the source of a copy (even to an unrelated identical or similar file that
 * still exists, e.g. another empty file); history follows renames only, so the history
 * ends at the commit that created the file as a copy.
 */
function followRenamesOnly(out) {
    const chunks = out.split(RS);
    const headers = [];
    for (let i = 0; i < chunks.length; i++) {
        let start = -1;
        HEADER.lastIndex = 0;
        let m;
        while ((m = HEADER.exec(chunks[i]))) {
            start = m.index + m[0].length - m[1].length;
        }
        const statusText = start < 0 ? chunks[i] : chunks[i].slice(0, start);
        if (headers.length && /(^|\n)C\d*\t/.test(statusText)) {
            break; // the previous commit created the file as a copy
        }
        if (start >= 0) {
            headers.push(chunks[i].slice(start));
        }
    }
    return headers.length ? headers.join(RS) + RS : '';
}

/** Whether a repo-relative path names a file (working tree first, then HEAD; unknown paths count as files). */
async function isFilePath(cwd, rel) {
    if (!rel || rel === '.' || rel.endsWith('/')) {
        return false;
    }
    try {
        return fs.statSync(path.join(cwd, rel)).isFile();
    } catch {
        // not in the working tree (deleted or renamed away): ask HEAD
    }
    const git = require('./git');
    const type = (await git.run(cwd, ['cat-file', '-t', `HEAD:${rel}`], { okCodes: [1, 128] }).catch(() => '')).trim();
    return type !== 'tree';
}

/**
 * Filter with `follow` decided: a single file path filter follows renames (git allows --follow only
 * with exactly one pathspec); folders and several paths don't. An explicit follow flag is kept.
 */
async function resolveFollow(cwd, filter) {
    const f = filter || {};
    if (f.lineRange || f.follow !== undefined || !f.paths || f.paths.length !== 1) {
        return f;
    }
    return { ...f, follow: await isFilePath(cwd, f.paths[0]) };
}

/**
 * "Get from Revision": make the working-tree files match the version after the change
 * (written, or deleted when the change deletes the file). changes: [{path, before, after}] as from
 * mergedChanges. Returns [{path, action: 'written'|'deleted'|'none'}].
 */
async function getFromRevision(cwd, changes) {
    const git = require('./git');
    const res = [];
    for (const ch of changes) {
        if (ch.after && ch.after.ref) {
            const content = await git.run(cwd, ['show', `${ch.after.ref}:${ch.after.path}`], { encoding: 'buffer' });
            const target = path.join(cwd, ch.after.path);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, content);
            res.push({ path: ch.after.path, action: 'written' });
        } else if (!ch.after) {
            const p = ch.before ? ch.before.path : ch.path;
            const target = path.join(cwd, p);
            if (fs.existsSync(target)) {
                fs.unlinkSync(target);
                res.push({ path: p, action: 'deleted' });
            } else {
                res.push({ path: p, action: 'none' });
            }
        }
    }
    return res;
}

module.exports = { stripPatches, followRenamesOnly, isFilePath, resolveFollow, getFromRevision };
