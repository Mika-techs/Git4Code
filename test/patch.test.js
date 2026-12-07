'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const patch = require('../src/patch');

const ENV = { ...process.env, GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000', GIT_TERMINAL_PROMPT: '0' };

function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-patch-'));
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    g('init', '-q', '-b', 'main');
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    const write = (f, c) => fs.writeFileSync(path.join(dir, f), c);
    const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
    const commit = msg => {
        g('add', '-A');
        g('commit', '-q', '-m', msg);
    };
    return { dir, g, write, read, commit };
}

/** A repository with a.txt and b.txt, and a patch (from a later commit) that changes both and renames c.txt to d.txt. */
function withPatch() {
    const r = repo();
    r.write('a.txt', 'a1\na2\na3\n');
    r.write('b.txt', 'b1\n');
    r.write('c.txt', 'c1\nc2\nc3\nc4\n');
    r.commit('init');
    r.write('a.txt', 'a1\nA2\na3\n');
    r.write('b.txt', 'b1\nb2\n');
    r.g('mv', 'c.txt', 'd.txt');
    r.commit('change');
    const text = r.g('format-patch', '-1', '-M', '--stdout', 'HEAD');
    r.g('reset', '-q', '--hard', 'HEAD~1');
    return { r, text };
}

test('parseNumstat', () => {
    const out = '1\t1\ta.txt\0' + '-\t-\timg.png\0' + '0\t0\t\0old name.txt\0new name.txt\0';
    assert.deepStrictEqual(patch.parseNumstat(out), [
        { path: 'a.txt', oldPath: null, added: 1, deleted: 1 },
        { path: 'img.png', oldPath: null, added: null, deleted: null },
        { path: 'new name.txt', oldPath: 'old name.txt', added: 0, deleted: 0 },
    ]);
});

test('includeArgs', () => {
    const files = [{ path: 'a.txt' }, { path: 'x[1]*.txt' }];
    assert.deepStrictEqual(patch.includeArgs(files, ['a.txt', 'x[1]*.txt']), []);
    assert.deepStrictEqual(patch.includeArgs(files, ['x[1]*.txt']), ['--include=x\\[1\\]\\*.txt']);
});

test('patchFiles lists the files of a patch; text without changes is refused', async () => {
    const { r, text } = withPatch();
    const files = await patch.patchFiles(r.dir, text);
    assert.deepStrictEqual(files.map(f => [f.path, f.oldPath]), [['a.txt', null], ['b.txt', null], ['d.txt', null]]);
    await assert.rejects(patch.patchFiles(r.dir, 'just some text\n'), /No valid patches|no changes/);
});

test('applyPatch applies all or only the selected files to the working tree', async () => {
    const { r, text } = withPatch();
    const files = await patch.patchFiles(r.dir, text);
    assert.deepStrictEqual(await patch.applyPatch(r.dir, text, files, ['b.txt']), { threeWay: false, conflicts: false });
    assert.strictEqual(r.read('a.txt'), 'a1\na2\na3\n');
    assert.strictEqual(r.read('b.txt'), 'b1\nb2\n');

    r.g('checkout', '-q', '--', '.');
    assert.deepStrictEqual(await patch.applyPatch(r.dir, text, files, ['a.txt', 'd.txt']), { threeWay: false, conflicts: false });
    assert.strictEqual(r.read('a.txt'), 'a1\nA2\na3\n');
    assert.strictEqual(r.read('b.txt'), 'b1\n');
    assert.ok(fs.existsSync(path.join(r.dir, 'd.txt')) && !fs.existsSync(path.join(r.dir, 'c.txt')));
});

test('applyPatch falls back to a three-way merge and reports conflicts', async () => {
    const { r, text } = withPatch();
    r.write('b.txt', 'B1\n'); // the context of the b.txt hunk changed: plain apply fails
    r.commit('local');
    const files = await patch.patchFiles(r.dir, text);
    const res = await patch.applyPatch(r.dir, text, files, files.map(f => f.path));
    assert.deepStrictEqual(res, { threeWay: true, conflicts: true });
    assert.match(r.read('b.txt'), /<<<<<<< /);
});

test('applyPatch throws when the patch does not fit at all', async () => {
    const r = repo();
    r.write('z.txt', 'z\n');
    r.commit('init');
    const text = 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-x\n+y\n';
    const files = await patch.patchFiles(r.dir, text);
    await assert.rejects(patch.applyPatch(r.dir, text, files, ['a.txt']), /a\.txt/);
});
