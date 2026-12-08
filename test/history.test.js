'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../src/git');
const history = require('../src/history');

function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-test-'));
    let t = 1700000000;
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: `${t} +0000`, GIT_COMMITTER_DATE: `${t} +0000` } }).trim();
    g('init', '-q', '-b', 'main');
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    const write = (f, c) => {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.writeFileSync(path.join(dir, f), c);
    };
    const commit = msg => {
        t += 60; // distinct dates keep --date-order deterministic
        g('add', '-A');
        g('commit', '-q', '-m', msg);
        return g('rev-parse', 'HEAD');
    };
    return { dir, g, write, commit };
}

const lines = n => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

test('single file history follows renames; folders and several paths do not use --follow', async () => {
    const r = repo();
    r.write('src/Old.java', lines(10).join('\n') + '\n');
    const c1 = r.commit('add Old');
    r.write('other.txt', 'x\n');
    r.commit('unrelated');
    r.g('mv', 'src/Old.java', 'src/New.java');
    const c3 = r.commit('rename');
    r.write('src/New.java', lines(11).join('\n') + '\n');
    const c4 = r.commit('edit New');

    const followed = await git.log(r.dir, { paths: ['src/New.java'] }, 0, 100, ['main'], []);
    assert.deepStrictEqual(followed.map(c => c.hash), [c4, c3, c1]);
    // old-name commits carry parents/refs like any log entry and their changes still resolve
    assert.deepStrictEqual(followed[2].parents, []);
    const ch = await git.mergedChanges(r.dir, [followed[2]]);
    assert.deepStrictEqual(ch.map(x => `${x.status} ${x.path}`), ['A src/Old.java']);
    const renamed = await git.mergedChanges(r.dir, [followed[1]]);
    assert.deepStrictEqual(renamed.map(x => `${x.status} ${x.oldPath}->${x.path}`), ['R src/Old.java->src/New.java']);
    assert.ok(followed[0].refs.some(x => x.name === 'main'));

    assert.ok(git.logArgs({ paths: ['a'], follow: true }, 0, 10).includes('--follow'));
    assert.ok(!git.logArgs({ paths: ['a', 'b'], follow: true }, 0, 10).includes('--follow'));
    assert.strictEqual((await history.resolveFollow(r.dir, { paths: ['src'] })).follow, false);
    assert.strictEqual((await history.resolveFollow(r.dir, { paths: ['src/New.java'] })).follow, true);
    // a file that no longer exists in the working tree still counts as a file
    assert.strictEqual((await history.resolveFollow(r.dir, { paths: ['src/Old.java'] })).follow, true);

    const folder = await git.log(r.dir, { paths: ['src'] }, 0, 100, ['main'], []);
    assert.deepStrictEqual(folder.map(c => c.hash), [c4, c3, c1]);
    const unfollowed = await git.log(r.dir, { paths: ['src/New.java'], follow: false }, 0, 100, ['main'], []);
    assert.deepStrictEqual(unfollowed.map(c => c.hash), [c4, c3]);
    const paged = await git.log(r.dir, { paths: ['src/New.java'] }, 1, 1, ['main'], []);
    assert.deepStrictEqual(paged.map(c => c.hash), [c3]);
});

test('followed history stops where git would jump to a copy source', async () => {
    const r = repo();
    r.write('a.txt', '');
    r.write('x.txt', 'abc\n');
    r.commit('first');
    r.write('b.txt', '');
    const c2 = r.commit('second adds another empty file');
    r.g('mv', 'b.txt', 'c.txt');
    const c3 = r.commit('rename');
    const res = await git.log(r.dir, { paths: ['c.txt'] }, 0, 100, ['main'], []);
    assert.deepStrictEqual(res.map(c => c.hash), [c3, c2]);
    const paged = await git.log(r.dir, { paths: ['c.txt'] }, 1, 100, ['main'], []);
    assert.deepStrictEqual(paged.map(c => c.hash), [c2]);
});

test('line range history (-L) returns only commits touching the lines, across renames', async () => {
    const r = repo();
    r.write('a.txt', lines(10).join('\n') + '\n');
    const c1 = r.commit('add');
    const l2 = lines(10);
    l2[1] = 'changed 2';
    r.write('a.txt', l2.join('\n') + '\n');
    r.commit('touch line 2');
    r.g('mv', 'a.txt', 'b.txt');
    r.commit('rename');
    const l4 = [...l2];
    l4[4] = 'changed 5';
    r.write('b.txt', l4.join('\n') + '\n');
    const c4 = r.commit('touch line 5');
    r.g('tag', 'v1');
    const l5 = [...l4];
    l5[8] = 'changed 9';
    r.write('b.txt', l5.join('\n') + '\n');
    r.commit('touch line 9');

    const res = await git.log(r.dir, { lineRange: { path: 'b.txt', start: 4, end: 6 } }, 0, 100, ['main'], []);
    assert.deepStrictEqual(res.map(c => c.subject), ['touch line 5', 'add']);
    assert.strictEqual(res[0].hash, c4);
    assert.strictEqual(res[1].hash, c1);
    assert.strictEqual(res[0].parents.length, 1);
    assert.ok(res[0].refs.some(x => x.type === 'tag' && x.name === 'v1'));
    const ch = await git.mergedChanges(r.dir, [res[0]]);
    assert.deepStrictEqual(ch.map(x => `${x.status} ${x.path}`), ['M b.txt']);

    const one = await git.log(r.dir, { lineRange: { path: 'b.txt', start: 9, end: 9 } }, 0, 100, ['main'], []);
    assert.deepStrictEqual(one.map(c => c.subject), ['touch line 9', 'add']);
    const paged = await git.log(r.dir, { lineRange: { path: 'b.txt', start: 4, end: 6 } }, 1, 10, ['main'], []);
    assert.deepStrictEqual(paged.map(c => c.subject), ['add']);
    const byText = await git.log(r.dir, { text: 'line 5', lineRange: { path: 'b.txt', start: 4, end: 6 } }, 0, 10, ['main'], []);
    assert.deepStrictEqual(byText.map(c => c.subject), ['touch line 5']);

    const args = git.logArgs({ lineRange: { path: 'b.txt', start: 4, end: 6 }, paths: ['x'] }, 0, 10);
    assert.ok(args.includes('-L4,6:b.txt'));
    assert.ok(!args.includes('x'), 'no pathspec with -L');
    assert.ok(!args.includes('--branches'), 'one starting commit with -L');
});

test('stripPatches drops diff text printed after -L records', () => {
    const h1 = 'a'.repeat(40);
    const h2 = 'b'.repeat(40);
    const rec = (h, s) => `${h}\x1f\x1fA\x1fa@x\x1f1\x1fA\x1fa@x\x1f1\x1f\x1f\x1f\x1f${s}\x1e`; // incl. empty signature fields
    const out = rec(h1, 'one') + '\n\ndiff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1 +1 @@\n-x\n+y\n' + rec(h2, 'two') + '\n\ndiff --git a/f b/f\n+z\n';
    const commits = git.parseLog(history.stripPatches(out));
    assert.deepStrictEqual(commits.map(c => [c.hash, c.subject]), [[h1, 'one'], [h2, 'two']]);
    // -s output passes through unchanged
    assert.deepStrictEqual(git.parseLog(history.stripPatches(rec(h1, 'one') + '\n')).map(c => c.hash), [h1]);
});

test('get from revision writes the version after the change, or deletes it', async () => {
    const r = repo();
    r.write('a.txt', 'v1\n');
    r.write('gone.txt', 'g\n');
    r.commit('c1');
    r.write('a.txt', 'v2\n');
    r.write('dir/new.txt', 'n\n');
    fs.unlinkSync(path.join(r.dir, 'gone.txt'));
    const c2 = r.commit('c2');
    r.write('a.txt', 'local edit\n');
    fs.rmSync(path.join(r.dir, 'dir'), { recursive: true });
    r.write('gone.txt', 'back\n');

    const parents = [r.g('rev-parse', `${c2}^`)];
    const changes = await git.mergedChanges(r.dir, [{ hash: c2, parents }]);
    const res = await history.getFromRevision(r.dir, changes);
    assert.deepStrictEqual(res.map(x => `${x.action} ${x.path}`), ['written a.txt', 'written dir/new.txt', 'deleted gone.txt']);
    assert.strictEqual(fs.readFileSync(path.join(r.dir, 'a.txt'), 'utf8'), 'v2\n');
    assert.strictEqual(fs.readFileSync(path.join(r.dir, 'dir/new.txt'), 'utf8'), 'n\n');
    assert.ok(!fs.existsSync(path.join(r.dir, 'gone.txt')));
    // deleting an already missing file is a no-op
    const again = await history.getFromRevision(r.dir, changes.filter(c => !c.after));
    assert.deepStrictEqual(again.map(x => x.action), ['none']);
});

test('mapLine moves a line past inserted, deleted and changed hunks', () => {
    const diff = [
        '@@ -2,0 +3,2 @@', // two lines inserted after old line 2
        '@@ -5,2 +6,0 @@', // old lines 5-6 deleted
        '@@ -9,3 +9,1 @@', // old lines 9-11 replaced by one line
    ].join('\n');
    assert.deepStrictEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(l => history.mapLine(diff, l)),
        [1, 2, 5, 6, 7, 7, 7, 8, 9, 9, 9, 10]);
    assert.strictEqual(history.mapLine('', 7), 7);
    assert.strictEqual(history.mapLine('@@ -1 +1,3 @@', 1), 1);
    assert.strictEqual(history.mapLine('@@ -1 +1,3 @@', 2), 4);
});

test('workingLine maps a line of an older revision to the working tree file', async () => {
    const { dir, write, commit } = repo();
    write('a.txt', 'one\ntwo\nthree\nfour\n');
    const first = commit('first');
    write('a.txt', 'zero\none\ntwo\nthree-changed\nfour\n');
    commit('second');
    write('a.txt', 'header\nzero\none\ntwo\nthree-changed\nfour\n'); // uncommitted
    assert.strictEqual(await history.workingLine(dir, first, 'a.txt', 2), 4); // two
    assert.strictEqual(await history.workingLine(dir, first, 'a.txt', 3), 5); // three → three-changed
    assert.strictEqual(await history.workingLine(dir, first, 'a.txt', 4), 6); // four
});
