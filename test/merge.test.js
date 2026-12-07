'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const merge = require('../src/merge');

const ENV = { ...process.env, GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000', GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' };

function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-merge-'));
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    g('init', '-q', '-b', 'main');
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    const write = (f, c) => fs.writeFileSync(path.join(dir, f), c);
    const commit = msg => {
        g('add', '-A');
        g('commit', '-q', '-m', msg);
        return g('rev-parse', 'HEAD');
    };
    return { dir, g, write, commit };
}

/** main and feature both change a.txt; feature deletes d.txt that main changes. */
function conflicted() {
    const r = repo();
    r.write('a.txt', 'base\n');
    r.write('d.txt', 'd\n');
    r.commit('init');
    r.g('checkout', '-q', '-b', 'feature');
    r.write('a.txt', 'feature\n');
    fs.unlinkSync(path.join(r.dir, 'd.txt'));
    r.commit('feature change');
    r.g('checkout', '-q', 'main');
    r.write('a.txt', 'main\n');
    r.write('d.txt', 'd changed\n');
    r.commit('main change');
    return r;
}

test('mergeArgs', () => {
    assert.deepStrictEqual(merge.mergeArgs({ branch: 'feature' }), ['merge', '--no-edit', 'feature']);
    assert.deepStrictEqual(merge.mergeArgs({ branch: 'f', mode: 'noFf', noCommit: true, noVerify: true, message: 'Hi\n\nthere' }),
        ['merge', '--no-ff', '--no-commit', '--no-verify', '-m', 'Hi\n\nthere', 'f']);
    assert.deepStrictEqual(merge.mergeArgs({ branch: 'f', mode: 'ffOnly', noCommit: true, message: 'x' }), ['merge', '--ff-only', '--no-edit', 'f']);
    assert.deepStrictEqual(merge.mergeArgs({ branch: 'f', mode: 'squash', message: 'x', allowUnrelated: true }),
        ['merge', '--squash', '--allow-unrelated-histories', 'f']);
    assert.throws(() => merge.mergeArgs({ branch: ' ' }), /Select a branch/);
});

test('rebaseArgs', () => {
    assert.deepStrictEqual(merge.rebaseArgs({ upstream: 'main' }), ['rebase', '--autostash', 'main']);
    assert.deepStrictEqual(merge.rebaseArgs({ upstream: 'main', branch: 'topic', onto: 'next', rebaseMerges: true, autostash: false }),
        ['rebase', '--no-autostash', '--rebase-merges', '--onto', 'next', 'main', 'topic']);
    assert.deepStrictEqual(merge.rebaseArgs({ root: true, onto: 'main' }), ['rebase', '--autostash', '--onto', 'main', '--root']);
    assert.throws(() => merge.rebaseArgs({}), /rebase onto/);
});

test('parseUnmerged', () => {
    const out = '100644 aaa 1\ta.txt\x00100644 bbb 2\ta.txt\x00100644 ccc 3\ta.txt\x00' +
        '100644 ddd 1\td.txt\x00100644 eee 2\td.txt\x00' +
        '100644 fff 2\tnew file.txt\x00100644 ggg 3\tnew file.txt\x00';
    assert.deepStrictEqual(merge.parseUnmerged(out), [
        { path: 'a.txt', base: true, ours: 'modified', theirs: 'modified' },
        { path: 'd.txt', base: true, ours: 'modified', theirs: 'deleted' },
        { path: 'new file.txt', base: false, ours: 'added', theirs: 'added' },
    ]);
    assert.deepStrictEqual(merge.parseUnmerged(''), []);
});

test('hasConflictMarkers', () => {
    assert.ok(merge.hasConflictMarkers('a\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> f\nb\n'));
    assert.ok(!merge.hasConflictMarkers('a\nx\n'));
    assert.ok(!merge.hasConflictMarkers('<<<<<<<<<< not a marker\n'));
});

test('a merge with conflicts: operation, sides, accept yours and theirs, continue', async () => {
    const r = conflicted();
    assert.throws(() => r.g('merge', 'feature'));
    assert.strictEqual(await merge.operationInProgress(r.dir), 'merge');
    const files = await merge.conflicts(r.dir);
    assert.deepStrictEqual(files.map(f => [f.path, f.ours, f.theirs]), [['a.txt', 'modified', 'modified'], ['d.txt', 'modified', 'deleted']]);
    const sides = await merge.conflictSides(r.dir, 'merge');
    assert.strictEqual(sides.ours, 'main');
    assert.strictEqual(sides.theirs, 'feature');
    assert.strictEqual(sides.title, 'Merging feature into main');

    await merge.accept(r.dir, [files[0]], 'theirs');
    assert.strictEqual(fs.readFileSync(path.join(r.dir, 'a.txt'), 'utf8'), 'feature\n');
    await merge.accept(r.dir, [files[1]], 'theirs'); // theirs deleted it
    assert.ok(!fs.existsSync(path.join(r.dir, 'd.txt')));
    assert.deepStrictEqual(await merge.conflicts(r.dir), []);

    r.g(...merge.continueArgs('merge'));
    assert.strictEqual(await merge.operationInProgress(r.dir), null);
    assert.strictEqual(r.g('log', '-1', '--format=%P').split(' ').length, 2);
});

test('accept yours keeps the current branch version; abort restores the branch', async () => {
    const r = conflicted();
    const head = r.g('rev-parse', 'HEAD');
    assert.throws(() => r.g('merge', '-m', 'A message of its own', 'feature'));
    assert.strictEqual((await merge.conflictSides(r.dir, 'merge')).theirs, 'feature'); // not from MERGE_MSG
    const files = await merge.conflicts(r.dir);
    await merge.accept(r.dir, files, 'ours');
    assert.strictEqual(fs.readFileSync(path.join(r.dir, 'a.txt'), 'utf8'), 'main\n');
    assert.strictEqual(fs.readFileSync(path.join(r.dir, 'd.txt'), 'utf8'), 'd changed\n');
    r.g(...merge.abortArgs('merge'));
    assert.strictEqual(await merge.operationInProgress(r.dir), null);
    assert.strictEqual(r.g('rev-parse', 'HEAD'), head);
});

test('markResolved stages edited and deleted files', async () => {
    const r = conflicted();
    assert.throws(() => r.g('merge', 'feature'));
    r.write('a.txt', 'both\n');
    fs.unlinkSync(path.join(r.dir, 'd.txt'));
    await merge.markResolved(r.dir, ['a.txt', 'd.txt']);
    assert.deepStrictEqual(await merge.conflicts(r.dir), []);
    assert.strictEqual(r.g('show', ':a.txt'), 'both');
});

test('a rebase with conflicts names the branch rebased onto as yours', async () => {
    const r = conflicted();
    r.g('checkout', '-q', 'feature');
    assert.throws(() => r.g('rebase', 'main'));
    assert.strictEqual(await merge.operationInProgress(r.dir), 'rebase');
    const sides = await merge.conflictSides(r.dir, 'rebase');
    assert.strictEqual(sides.ours, 'main');
    assert.match(sides.theirs, /feature change/);
    assert.strictEqual(sides.title, 'Rebasing feature onto main');
    r.g('rebase', '--abort');
});

test('merge and rebase run with the dialog options', async () => {
    const r = repo();
    r.write('a.txt', '1\n');
    r.commit('init');
    r.g('checkout', '-q', '-b', 'topic');
    r.write('b.txt', '1\n');
    r.commit('topic');
    r.g('checkout', '-q', 'main');
    r.g(...merge.mergeArgs({ branch: 'topic', mode: 'noFf', message: 'Merge topic, the custom way' }));
    assert.strictEqual(r.g('log', '-1', '--format=%s'), 'Merge topic, the custom way');
    assert.strictEqual(r.g('log', '-1', '--format=%P').split(' ').length, 2);

    r.g('checkout', '-q', '-b', 'other', 'HEAD~1');
    r.write('c.txt', '1\n');
    r.commit('other');
    r.g(...merge.rebaseArgs({ upstream: 'main', branch: 'other' }));
    assert.strictEqual(r.g('symbolic-ref', '--short', 'HEAD'), 'other');
    assert.strictEqual(r.g('log', '-1', '--format=%s', 'other~1'), 'Merge topic, the custom way');
});
