'use strict';
// One combined log over several repositories ("Show All Repositories").
// Each repository is read page by page with its own skip counter; the pages are merged by commit date.
// Plain Node, no VS Code API, so it can be tested on its own.

/** A paging cursor over the given repositories: per repository a skip counter and the commits read ahead. */
function createCursor(repos) {
    return {
        repos: repos.map(repo => ({ repo, skip: 0, buffer: [], done: false })),
        emitted: 0, // commits handed out so far (= the skip the webview sends for the next page)
    };
}

/** Commit date as git's --date-order uses it; author date as fallback. */
function dateOf(c) {
    return c.commitDate || c.authorDate || 0;
}

/**
 * The next `limit` commits of the combined log, newest first. Every commit gets `repo`.
 * fetchPage(repo, skip, n) returns the commits of one repository in log order (newest first).
 * A repository is read again only when its read-ahead buffer is empty, so each git call reads a full page.
 * Returns {commits, done}; done = every repository is exhausted.
 */
async function nextPage(cursor, fetchPage, limit, pageSize) {
    const size = pageSize || limit;
    const out = [];
    while (out.length < limit) {
        // every repository that may still have commits needs its next one to know which is newest
        await Promise.all(cursor.repos.filter(r => !r.buffer.length && !r.done).map(async r => {
            const page = await fetchPage(r.repo, r.skip, size);
            r.skip += page.length;
            r.done = page.length < size;
            for (const c of page) {
                c.repo = r.repo;
            }
            r.buffer = page;
        }));
        let best = null;
        for (const r of cursor.repos) {
            if (r.buffer.length && (!best || dateOf(r.buffer[0]) > dateOf(best.buffer[0]))) {
                best = r; // ties: the repository listed first wins, so the order is stable
            }
        }
        if (!best) {
            break;
        }
        out.push(best.buffer.shift());
    }
    cursor.emitted += out.length;
    return { commits: out, done: cursor.repos.every(r => r.done && !r.buffer.length) };
}

/**
 * The log filter for one repository of the combined log: a branch filter keeps only the branches the
 * repository has (HEAD always). Returns null when none of the filtered branches exists there.
 * refs: {local: [{name}], remote: [{name}], tags: [{name}]}
 */
function filterForRepo(filter, refs) {
    const f = filter || {};
    if (!f.branches || !f.branches.length || !refs) {
        return f;
    }
    const names = new Set(['HEAD']);
    for (const list of [refs.local, refs.remote, refs.tags]) {
        for (const b of list || []) {
            names.add(b.name);
        }
    }
    const branches = f.branches.filter(b => names.has(b));
    return branches.length ? Object.assign({}, f, { branches }) : null;
}

/** "app", or "work/app" when two repositories share a folder name. */
function repoNames(repos) {
    const base = r => r.split(/[\\/]/).filter(Boolean).pop() || r;
    const counts = new Map();
    for (const r of repos) {
        counts.set(base(r), (counts.get(base(r)) || 0) + 1);
    }
    const names = new Map();
    for (const r of repos) {
        const parts = r.split(/[\\/]/).filter(Boolean);
        names.set(r, counts.get(base(r)) > 1 ? parts.slice(-2).join('/') : base(r));
    }
    return names;
}

/** Items (hashes or commits) grouped by repository, order kept; ones without a repository go to `fallback`. */
function groupByRepo(items, repoOf, fallback) {
    const groups = new Map();
    for (const h of items) {
        const repo = repoOf(h) || fallback;
        if (!groups.has(repo)) {
            groups.set(repo, []);
        }
        groups.get(repo).push(h);
    }
    return groups;
}

module.exports = { createCursor, nextPage, filterForRepo, repoNames, groupByRepo, dateOf };
