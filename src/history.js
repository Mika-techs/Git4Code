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

/**
 * Maps a 1-based line of a file's old version to the matching line of the new version, using the hunk
 * headers of a `git diff -U0` between them. A line inside a changed hunk maps to the same offset in the
 * replacement (or to the line after a deletion), so the cursor lands near the code it was on.
 */
function mapLine(diff, line) {
    const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;
    let offset = 0;
    let m;
    while ((m = HUNK.exec(diff))) {
        const a = +m[1], b = m[2] === undefined ? 1 : +m[2];
        const c = +m[3], d = m[4] === undefined ? 1 : +m[4];
        // with a count of 0 the start is the line before the hunk
        const nextOld = b === 0 ? a + 1 : a + b;
        const nextNew = d === 0 ? c + 1 : c + d;
        if (b === 0 ? line <= a : line < a) {
            break;
        }
        if (line < nextOld) {
            return d === 0 ? nextNew : c + Math.min(line - a, d - 1);
        }
        offset = nextNew - nextOld;
    }
    return Math.max(1, line + offset);
}

/** The line of the working tree file that matches `line` of the file at `ref` (same path). */
async function workingLine(cwd, ref, rel, line) {
    const git = require('./git');
    const diff = await git.run(cwd, ['diff', '--no-color', '--no-ext-diff', '-U0', ref, '--', rel]);
    return mapLine(diff, line);
}

module.exports = { stripPatches, followRenamesOnly, isFilePath, resolveFollow, getFromRevision, mapLine, workingLine };
