'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../src/git');
const multi = require('../src/multirepo');
const { layout } = require('../media/graph');

/** A throwaway repository; commit(msg, t) commits with author/committer date 1700000000 + t. */
function repo(name) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `git4code-multi-${name || 'r'}-`));
    let time = 1700000000;
    const g = (...args) => execFileSync('git', args, {
        cwd: dir, encoding: 'utf8',
        env: { ...process.env, GIT_AUTHOR_DATE: `${time} +0000`, GIT_COMMITTER_DATE: `${time} +0000` },
    }).trim();
    g('init', '-q', '-b', 'main');
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    const commit = (msg, at) => {
        time = 1700000000 + at;
        fs.writeFileSync(path.join(dir, 'f.txt'), msg + '\n');
        g('add', '-A');
        g('commit', '-q', '-m', msg);
        return g('rev-parse', 'HEAD');
    };
    return { dir, g, commit };
}

const fetchFrom = (calls, filter) => async (dir, skip, n) => {
    calls.push({ dir, skip, n });
    const r = await git.refs(dir);
    const f = multi.filterForRepo(filter || {}, r);
    return f ? git.log(dir, f, skip, n, r.local.map(b => b.name), r.remote.map(b => b.name)) : [];
};

test('combined log: commits of two repositories merged by date, each tagged with its repository', async () => {
    const a = repo('a');
    const b = repo('b');
    a.commit('a1', 1000);
    b.commit('b1', 2000);
    a.commit('a2', 3000);
    a.commit('a3', 4000);
    b.commit('b2', 5000);
    const cursor = multi.createCursor([a.dir, b.dir]);
    const { commits, done } = await multi.nextPage(cursor, fetchFrom([]), 100, 100);
    assert.deepStrictEqual(commits.map(c => c.subject), ['b2', 'a3', 'a2', 'b1', 'a1']);
    assert.deepStrictEqual(commits.map(c => c.repo), [b.dir, a.dir, a.dir, b.dir, a.dir]);
    assert.strictEqual(done, true);
    assert.strictEqual(cursor.emitted, 5);
});

test('combined log: paging keeps a skip counter per repository and reads each repository only when needed', async () => {
    const a = repo('a');
    const b = repo('b');
    // a: 6 commits at odd times, b: 3 commits at even times, b is older than most of a
    for (let i = 1; i <= 6; i++) {
        a.commit('a' + i, 100 + i * 20 + 1);
    }
    for (let i = 1; i <= 3; i++) {
        b.commit('b' + i, 100 + i * 20);
    }
    const calls = [];
    const fetch = fetchFrom(calls);
    const cursor = multi.createCursor([a.dir, b.dir]);
    const pages = [];
    let done = false;
    while (!done) {
        const p = await multi.nextPage(cursor, fetch, 2, 2); // 2 commits per page, git pages of 2
        pages.push(p.commits.map(c => c.subject));
        done = p.done;
        assert.ok(pages.length < 10, 'paging ends');
    }
    assert.deepStrictEqual([].concat(...pages), ['a6', 'a5', 'a4', 'a3', 'b3', 'a2', 'b2', 'a1', 'b1']);
    assert.ok(pages.slice(0, -1).every(p => p.length === 2));
    // per-repository skips: every git call continues where the previous one of that repository stopped
    for (const dir of [a.dir, b.dir]) {
        const skips = calls.filter(c => c.dir === dir).map(c => c.skip);
        assert.deepStrictEqual(skips, skips.map((_, i) => i * 2), `skips of ${path.basename(dir)}`);
    }
    assert.strictEqual(cursor.repos.find(r => r.repo === a.dir).skip, 6);
    assert.strictEqual(cursor.repos.find(r => r.repo === b.dir).skip, 3);
    assert.strictEqual(cursor.emitted, 9);
});

test('combined log: a new cursor read up to the skip continues with the same commits (lost paging state)', async () => {
    const a = repo('a');
    const b = repo('b');
    for (let i = 1; i <= 5; i++) {
        a.commit('a' + i, i * 10);
        b.commit('b' + i, i * 10 + 5);
    }
    const fetch = fetchFrom([]);
    const c1 = multi.createCursor([a.dir, b.dir]);
    await multi.nextPage(c1, fetch, 4, 3);
    const next = (await multi.nextPage(c1, fetch, 4, 3)).commits.map(c => c.subject);
    const c2 = multi.createCursor([a.dir, b.dir]);
    await multi.nextPage(c2, fetch, 4, 3); // replay
    const again = (await multi.nextPage(c2, fetch, 4, 3)).commits.map(c => c.subject);
    assert.deepStrictEqual(again, next);
    assert.deepStrictEqual(next, ['b3', 'a3', 'b2', 'a2']);
});

test('combined log: a branch filter applies to the repositories that have the branch', async () => {
    const a = repo('a');
    const b = repo('b');
    a.commit('a1', 100);
    a.g('checkout', '-q', '-b', 'feature');
    a.commit('a-feature', 300);
    a.g('checkout', '-q', 'main');
    b.commit('b1', 200);
    const cursor = multi.createCursor([a.dir, b.dir]);
    const { commits, done } = await multi.nextPage(cursor, fetchFrom([], { branches: ['feature'] }), 50, 50);
    assert.deepStrictEqual(commits.map(c => c.subject), ['a-feature', 'a1']);
    assert.ok(done);
    const refs = await git.refs(b.dir);
    assert.strictEqual(multi.filterForRepo({ branches: ['feature'] }, refs), null);
    assert.deepStrictEqual(multi.filterForRepo({ branches: ['feature', 'main'] }, refs).branches, ['main']);
    assert.deepStrictEqual(multi.filterForRepo({ branches: ['HEAD'] }, refs).branches, ['HEAD']);
    const none = {};
    assert.strictEqual(multi.filterForRepo(none, refs), none);
});

test('combined log: empty repositories and equal dates keep a stable order; the graph lays out the merged list', async () => {
    const a = repo('a');
    const b = repo('b');
    const empty = repo('e');
    a.commit('a1', 500);
    a.commit('a2', 600);
    b.commit('b1', 500);
    b.commit('b2', 600);
    const cursor = multi.createCursor([a.dir, empty.dir, b.dir]);
    const { commits, done } = await multi.nextPage(cursor, async (dir, s, n) => {
        try {
            return await fetchFrom([])(dir, s, n);
        } catch {
            return []; // no commits yet
        }
    }, 10, 10);
    assert.ok(done);
    assert.deepStrictEqual(commits.map(c => c.subject), ['a2', 'b2', 'a1', 'b1']); // ties: first repository first
    const { rows } = layout(commits, null);
    assert.strictEqual(rows.length, 4);
    // two independent histories: two lanes, each commit on its repository's lane
    assert.strictEqual(rows[0].col, rows[2].col);
    assert.strictEqual(rows[1].col, rows[3].col);
    assert.notStrictEqual(rows[0].col, rows[1].col);
});

test('repository names and grouping of hashes by repository', () => {
    const names = multi.repoNames(['/w/one/app', '/w/two/app', '/w/lib']);
    assert.strictEqual(names.get('/w/lib'), 'lib');
    assert.strictEqual(names.get('/w/one/app'), 'one/app');
    assert.strictEqual(names.get('/w/two/app'), 'two/app');
    const repoOf = { h1: '/a', h2: '/b', h3: '/a' };
    const groups = multi.groupByRepo(['h1', 'h2', 'h3', 'h4'], h => repoOf[h], '/fallback');
    assert.deepStrictEqual([...groups.entries()], [['/a', ['h1', 'h3']], ['/b', ['h2']], ['/fallback', ['h4']]]);
});
