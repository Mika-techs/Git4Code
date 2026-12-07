'use strict';
// Outgoing (not pushed) and incoming (not pulled) commits of the current branch against its upstream,
// as the log marks them. Plain Node, no VS Code API.

const { run } = require('./git');

const LIMIT = 5000;

async function revs(cwd, range) {
    const out = await run(cwd, ['rev-list', '-n', String(LIMIT), range, '--']);
    return out.split('\n').filter(Boolean);
}

/**
 * Returns {upstream: 'origin/main' | null, outgoing: [hash], incoming: [hash]}.
 * No upstream (or a detached HEAD, or no commits yet): both lists are empty.
 */
async function syncMarkers(cwd) {
    let upstream = null;
    try {
        upstream = (await run(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).trim() || null;
    } catch {
        upstream = null;
    }
    if (!upstream) {
        return { upstream: null, outgoing: [], incoming: [] };
    }
    try {
        const [outgoing, incoming] = await Promise.all([revs(cwd, '@{u}..HEAD'), revs(cwd, 'HEAD..@{u}')]);
        return { upstream, outgoing, incoming };
    } catch {
        return { upstream, outgoing: [], incoming: [] };
    }
}

module.exports = { syncMarkers };
