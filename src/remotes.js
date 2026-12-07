'use strict';
// Manage Remotes dialog. Plain Node, no VS Code API, so it can be tested on its own.

const git = require('./git');

/** `git remote -v` → [{name, fetchUrl, pushUrl}] in the order git lists them. */
function parseRemotes(out) {
    const byName = new Map();
    for (const line of out.split('\n')) {
        const m = /^(\S+)\t(.*) \((fetch|push)\)$/.exec(line);
        if (!m) {
            continue;
        }
        if (!byName.has(m[1])) {
            byName.set(m[1], { name: m[1], fetchUrl: '', pushUrl: '' });
        }
        byName.get(m[1])[m[3] === 'fetch' ? 'fetchUrl' : 'pushUrl'] = m[2];
    }
    return [...byName.values()];
}

async function list(cwd) {
    return parseRemotes(await git.run(cwd, ['remote', '-v']));
}

/** An error message for a remote name, or null when it is fine. `except`: the name being edited. */
function validateName(name, existing, except) {
    const n = (name || '').trim();
    if (!n) {
        return 'Enter a name.';
    }
    if (/[\s~^:?*[\\]|\.\.|^[-.]|[./]$|\.lock$|@\{/.test(n)) {
        return `'${n}' is not a valid remote name.`;
    }
    if (n !== except && existing.includes(n)) {
        return `A remote named '${n}' already exists.`;
    }
    return null;
}

function validateUrl(url) {
    return (url || '').trim() ? null : 'Enter a URL.';
}

/** Git commands that turn remote `old` ({name, fetchUrl}) into {name, url}. */
function editCommands(old, next) {
    const cmds = [];
    const name = next.name.trim();
    const url = next.url.trim();
    if (name !== old.name) {
        cmds.push(['remote', 'rename', old.name, name]);
    }
    if (url !== old.fetchUrl) {
        cmds.push(['remote', 'set-url', name, url]);
    }
    return cmds;
}

async function add(cwd, name, url) {
    await git.run(cwd, ['remote', 'add', name.trim(), url.trim()]);
}

async function edit(cwd, old, next) {
    for (const args of editCommands(old, next)) {
        await git.run(cwd, args);
    }
}

async function remove(cwd, name) {
    await git.run(cwd, ['remote', 'remove', name]);
}

async function fetch(cwd, name) {
    await git.run(cwd, ['fetch', '--prune', name]);
}

/** Number of remote-tracking branches of a remote (they are deleted with it). */
async function trackingBranchCount(cwd, name) {
    const out = await git.run(cwd, ['for-each-ref', '--format=%(refname)', `refs/remotes/${name}/`]);
    return out.split('\n').filter(r => r && !r.endsWith('/HEAD')).length;
}

module.exports = { parseRemotes, list, validateName, validateUrl, editCommands, add, edit, remove, fetch, trackingBranchCount };
