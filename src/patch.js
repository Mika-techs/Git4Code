'use strict';
// Apply Patch. Plain Node, no VS Code API, so it can be tested on its own.

const git = require('./git');

/**
 * `--numstat -z` → [{path, oldPath, added, deleted}]; binary files have null counts. `git diff` writes a rename as
 * "added\tdeleted\t\0old\0new\0" (oldPath set), `git apply` only names the new path.
 */
function parseNumstat(out) {
    const parts = out.split('\0');
    const files = [];
    for (let i = 0; i < parts.length; i++) {
        const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(parts[i]);
        if (!m) {
            continue;
        }
        const count = s => (s === '-' ? null : Number(s));
        if (m[3] === '') {
            files.push({ path: parts[i + 2], oldPath: parts[i + 1], added: count(m[1]), deleted: count(m[2]) });
            i += 2;
        } else {
            files.push({ path: m[3], oldPath: null, added: count(m[1]), deleted: count(m[2]) });
        }
    }
    return files;
}

/** The files a patch changes; throws when git cannot read it as a patch. */
async function patchFiles(cwd, text) {
    const files = parseNumstat(await git.run(cwd, ['apply', '--numstat', '-z', '-'], { input: text }));
    if (!files.length) {
        throw new Error('The text contains no changes git can apply.');
    }
    return files;
}

/** fnmatch pattern that matches exactly this path (for --include). */
function literalPattern(p) {
    return p.replace(/[\\*?[\]]/g, '\\$&');
}

/** --include options for a subset of the patch's files (a rename is included by its new path); none for all. */
function includeArgs(files, selected) {
    if (!selected || selected.length >= files.length) {
        return [];
    }
    return files.filter(f => selected.includes(f.path)).map(f => `--include=${literalPattern(f.path)}`);
}

/**
 * Applies a patch to the working tree. When it does not apply cleanly, falls back to a three-way merge
 * (--3way, needs the blobs the patch names), which leaves conflicts to resolve.
 * Returns {threeWay, conflicts: boolean}.
 */
async function applyPatch(cwd, text, files, selected) {
    const inc = includeArgs(files, selected);
    let checkError = null;
    try {
        await git.run(cwd, ['apply', '--check', ...inc, '-'], { input: text });
    } catch (e) {
        checkError = e;
    }
    if (!checkError) {
        await git.run(cwd, ['apply', ...inc, '-'], { input: text });
        return { threeWay: false, conflicts: false };
    }
    try {
        await git.run(cwd, ['apply', '--3way', ...inc, '-'], { input: text });
        return { threeWay: true, conflicts: false };
    } catch (e) {
        const unmerged = (await git.run(cwd, ['ls-files', '-u']).catch(() => '')).trim();
        if (unmerged) {
            return { threeWay: true, conflicts: true };
        }
        throw checkError;
    }
}

module.exports = { parseNumstat, patchFiles, includeArgs, applyPatch };
