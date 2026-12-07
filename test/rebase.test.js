'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const rebase = require('../src/rebase');
const { buildTodo, checkOrder } = require('../src/rebase-editor');

function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-rebase-'));
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
    g('init', '-q', '-b', 'main');
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    const write = (f, c) => fs.writeFileSync(path.join(dir, f), c);
    const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
    const commit = (msg, file, content) => {
        write(file || msg, content === undefined ? msg : content);
        g('add', '-A');
        g('commit', '-q', '-m', msg);
        return g('rev-parse', 'HEAD');
    };
    const subjects = () => g('log', '--format=%s').split('\n'); // newest first
    const message = rev => g('log', '-1', '--format=%B', rev).trim();
    return { dir, g, write, read, commit, subjects, message };
}

// the dialog result: [[sha, action, message?]], oldest first
function order(items) {
    return items.map(([sha, action, message]) => ({ sha, action, message }));
}

async function runDialog(r, base, items) {
    const { plan, error } = rebase.planFromDialog(order(items));
    assert.strictEqual(error, undefined);
    return rebase.runPlan(r.dir, base, plan);
}

test('todo: explicit order is written verbatim with amend and break lines', () => {
    const todo = 'pick aaaaaaa one\npick bbbbbbb two\npick ccccccc three\n\n# Rebase ...\n';
    const out = buildTodo(todo, { order: [
        { sha: 'cccccccc11', action: 'pick' },
        { sha: 'aaaaaaaa11', action: 'reword', msgFile: '/tmp/m "1"' },
        { sha: 'bbbbbbbb11', action: 'squash', msgFile: '/tmp/m2' },
    ] }).split('\n');
    assert.deepStrictEqual(out.slice(0, 5), [
        'pick cccccccc11',
        'pick aaaaaaaa11',
        'exec git commit --amend --only --no-verify --allow-empty -F "/tmp/m \\"1\\""',
        'fixup bbbbbbbb11',
        'exec git commit --amend --only --no-verify --allow-empty -F "/tmp/m2"',
    ]);
    assert.deepStrictEqual(buildTodo('pick aaaaaaa one\n', { order: [{ sha: 'aaaaaaa1', action: 'edit', msgFile: 'f' }] }).trim().split('\n'),
        ['pick aaaaaaa1', 'exec git commit --amend --only --no-verify --allow-empty -F "f"', 'break']);
    assert.strictEqual(buildTodo('pick aaaaaaa one\n', { order: [{ sha: 'aaaaaaa1', action: 'edit' }] }).trim(), 'edit aaaaaaa1');
});

test('todo: plans that lose or invent commits are refused', () => {
    const todo = 'pick aaaaaaa one\npick bbbbbbb two\n';
    assert.throws(() => buildTodo(todo, { order: [{ sha: 'aaaaaaa1', action: 'pick' }] }), /missing/);
    assert.throws(() => buildTodo(todo, { order: [{ sha: 'aaaaaaa1', action: 'pick' }, { sha: 'bbbbbbb1', action: 'pick' }, { sha: 'ddddddd1', action: 'pick' }] }), /not part/);
    assert.match(checkOrder([{ sha: 'a', action: 'fixup' }, { sha: 'b', action: 'pick' }]), /first commit/);
    assert.match(checkOrder([{ sha: 'a', action: 'drop' }, { sha: 'b', action: 'squash' }]), /first commit/);
    assert.match(checkOrder([{ sha: 'a', action: 'merge' }]), /Unknown/);
    assert.strictEqual(checkOrder([{ sha: 'a', action: 'pick' }, { sha: 'b', action: 'fixup' }]), null);
});

test('todo: legacy plan format still works', () => {
    const out = buildTodo('pick aaaaaaa one\npick bbbbbbb two\npick ccccccc three\n', {
        drop: ['bbbbbbbb1'], squash: { target: 'aaaaaaaa1', items: ['cccccccc1'], msgFile: 'm' },
    });
    assert.deepStrictEqual(out.split('\n').slice(0, 4), [
        'pick aaaaaaa one', 'fixup ccccccc three', 'exec git commit --amend --only --no-verify --allow-empty -F "m"', 'drop bbbbbbb two',
    ]);
});

test('dialog plan: unchanged order is no plan, invalid order an error', () => {
    assert.deepStrictEqual(rebase.planFromDialog(order([['a', 'pick'], ['b', 'pick']]), ['a', 'b']), { plan: null });
    assert.ok(rebase.planFromDialog(order([['b', 'pick'], ['a', 'pick']]), ['a', 'b']).plan);
    assert.match(rebase.planFromDialog(order([['a', 'squash'], ['b', 'pick']]), ['a', 'b']).error, /first commit/);
});

test('rebase commits are listed oldest first with full messages', async () => {
    const r = repo();
    const base = r.commit('base');
    r.commit('one');
    r.g('commit', '-q', '--allow-empty', '-m', 'two', '-m', 'body of two');
    const list = await rebase.rebaseCommits(r.dir, base);
    assert.deepStrictEqual(list.map(c => c.subject), ['one', 'two']);
    assert.strictEqual(list[1].message, 'two\n\nbody of two');
    assert.strictEqual(list[0].author, 'Tester');
    const all = await rebase.rebaseCommits(r.dir, '--root');
    assert.deepStrictEqual(all.map(c => c.subject), ['base', 'one', 'two']);
});

test('reorder commits', async () => {
    const r = repo();
    const base = r.commit('base');
    const c1 = r.commit('one');
    const c2 = r.commit('two');
    const c3 = r.commit('three');
    await runDialog(r, base, [[c3, 'pick'], [c1, 'pick'], [c2, 'pick']]);
    assert.deepStrictEqual(r.subjects(), ['two', 'one', 'three', 'base']);
    assert.strictEqual(r.read('three'), 'three');
});

test('edit message (reword) and drop in one go', async () => {
    const r = repo();
    const base = r.commit('base');
    const c1 = r.commit('one');
    const c2 = r.commit('two');
    const c3 = r.commit('three');
    await runDialog(r, base, [[c1, 'reword', 'one reworded\n\nwith body'], [c2, 'drop'], [c3, 'pick']]);
    assert.deepStrictEqual(r.subjects(), ['three', 'one reworded', 'base']);
    assert.strictEqual(r.message('HEAD~1'), 'one reworded\n\nwith body');
    assert.ok(!fs.existsSync(path.join(r.dir, 'two')));
});

test('squash with message, fixup keeps the message', async () => {
    const r = repo();
    const base = r.commit('base');
    const c1 = r.commit('one');
    const c2 = r.commit('two');
    const c3 = r.commit('three');
    const c4 = r.commit('four');
    // three moves up and is squashed into one with an edited message; four is a fixup of two
    await runDialog(r, base, [[c1, 'pick'], [c3, 'squash', 'one and three\n\nsquashed'], [c2, 'pick'], [c4, 'fixup']]);
    assert.deepStrictEqual(r.subjects(), ['two', 'one and three', 'base']);
    assert.strictEqual(r.message('HEAD~1'), 'one and three\n\nsquashed');
    assert.strictEqual(r.g('show', '--format=', '--name-only', 'HEAD~1'), 'one\nthree');
    assert.strictEqual(r.g('show', '--format=', '--name-only', 'HEAD'), 'four\ntwo');
});

test('squash without message combines the messages', async () => {
    const r = repo();
    const base = r.commit('base');
    const c1 = r.commit('one');
    const c2 = r.commit('two');
    await runDialog(r, base, [[c1, 'pick'], [c2, 'squash']]);
    assert.deepStrictEqual(r.subjects(), ['one', 'base']);
    assert.strictEqual(r.message('HEAD'), 'one\n\ntwo');
});

test('edit stops the rebase, continue finishes it', async () => {
    const r = repo();
    const base = r.commit('base');
    const c1 = r.commit('one');
    const c2 = r.commit('two');
    await runDialog(r, base, [[c1, 'edit'], [c2, 'pick']]);
    assert.ok(await rebase.rebaseInProgress(r.dir));
    assert.strictEqual(r.message('HEAD'), 'one');
    r.write('one', 'amended');
    r.g('commit', '-q', '-a', '--amend', '--no-edit');
    await rebase.continueRebase(r.dir);
    assert.ok(!await rebase.rebaseInProgress(r.dir));
    assert.deepStrictEqual(r.subjects(), ['two', 'one', 'base']);
    assert.strictEqual(r.g('show', 'HEAD~1:one'), 'amended');
});

test('autostash keeps uncommitted changes', async () => {
    const r = repo();
    const base = r.commit('base', 'f', 'base\n');
    const c1 = r.commit('one');
    const c2 = r.commit('two');
    r.write('f', 'local change\n');
    r.write('untracked', 'u');
    r.write('staged', 's');
    r.g('add', 'staged');
    await runDialog(r, base, [[c2, 'pick'], [c1, 'pick']]);
    assert.deepStrictEqual(r.subjects(), ['one', 'two', 'base']);
    assert.strictEqual(r.read('f'), 'local change\n');
    assert.strictEqual(r.read('untracked'), 'u');
    assert.ok(fs.existsSync(path.join(r.dir, 'staged')));
});

test('a refused plan leaves the branch alone', async () => {
    const r = repo();
    const base = r.commit('base');
    const c1 = r.commit('one');
    r.commit('two');
    const head = r.g('rev-parse', 'HEAD');
    await assert.rejects(rebase.runPlan(r.dir, base, { order: [{ sha: c1, action: 'pick' }] }));
    assert.ok(!await rebase.rebaseInProgress(r.dir));
    assert.strictEqual(r.g('rev-parse', 'HEAD'), head);
});

test('fixup into an older commit with staged changes', async () => {
    const r = repo();
    const base = r.commit('base');
    const c1 = r.commit('one', 'a.txt', 'a1\n');
    r.commit('two', 'b.txt', 'b1\n');
    r.write('a.txt', 'a1 fixed\n');
    r.g('add', 'a.txt');
    r.write('b.txt', 'b1 unstaged\n'); // not part of the fixup, autostashed
    assert.ok(await rebase.hasStaged(r.dir));
    await rebase.fixupInto(r.dir, c1, base);
    assert.deepStrictEqual(r.subjects(), ['two', 'one', 'base']);
    assert.strictEqual(r.g('show', 'HEAD~1:a.txt'), 'a1 fixed');
    assert.strictEqual(r.g('show', 'HEAD:b.txt'), 'b1');
    assert.strictEqual(r.read('b.txt'), 'b1 unstaged\n');
    assert.strictEqual(r.g('status', '--porcelain'), 'M b.txt');
});

test('fixup with stage all of tracked changes', async () => {
    const r = repo();
    const base = r.commit('base');
    const c1 = r.commit('one', 'a.txt', 'a1\n');
    r.commit('two', 'b.txt', 'b1\n');
    r.write('a.txt', 'a2\n');
    r.write('new.txt', 'untracked stays');
    assert.ok(!await rebase.hasStaged(r.dir));
    assert.ok(await rebase.hasTrackedChanges(r.dir));
    await rebase.fixupInto(r.dir, c1, base, { stageAll: true });
    assert.deepStrictEqual(r.subjects(), ['two', 'one', 'base']);
    assert.strictEqual(r.g('show', 'HEAD~1:a.txt'), 'a2');
    assert.strictEqual(r.g('status', '--porcelain'), '?? new.txt');
});

test('squash into an older commit with a new message', async () => {
    const r = repo();
    const base = r.commit('base');
    const c1 = r.commit('one', 'a.txt', 'a1\n');
    r.commit('two', 'b.txt', 'b1\n');
    r.write('a.txt', 'a2\n');
    r.g('add', 'a.txt');
    await rebase.fixupInto(r.dir, c1, base, { squash: true, message: 'one, improved\n\nmore text' });
    assert.deepStrictEqual(r.subjects(), ['two', 'one, improved', 'base']);
    assert.strictEqual(r.message('HEAD~1'), 'one, improved\n\nmore text');
    assert.strictEqual(r.g('show', 'HEAD~1:a.txt'), 'a2');
});

test('root commit: reorder, reword, drop', async () => {
    const r = repo();
    const c0 = r.commit('root');
    const c1 = r.commit('one');
    const c2 = r.commit('two');
    await runDialog(r, '--root', [[c1, 'pick'], [c0, 'reword', 'old root'], [c2, 'pick']]);
    assert.deepStrictEqual(r.subjects(), ['two', 'old root', 'one']);
    assert.strictEqual(r.g('rev-list', '--max-parents=0', 'HEAD').split('\n').length, 1);
    const list = await rebase.rebaseCommits(r.dir, '--root');
    await runDialog(r, '--root', [[list[0].hash, 'drop'], [list[1].hash, 'pick'], [list[2].hash, 'pick']]);
    assert.deepStrictEqual(r.subjects(), ['two', 'old root']);
    // legacy plan on the root commit (Edit Commit Message of the root)
    const root = r.g('rev-list', '--max-parents=0', 'HEAD');
    const msg = rebase.tmpMessage('root again');
    await rebase.runPlan(r.dir, '--root', { reword: { [root]: msg } });
    assert.deepStrictEqual(r.subjects(), ['two', 'root again']);
});

test('root commit: squash into root and fixup into root', async () => {
    const r = repo();
    const c0 = r.commit('root', 'a.txt', 'a0\n');
    const c1 = r.commit('one');
    await runDialog(r, '--root', [[c0, 'pick'], [c1, 'squash', 'everything']]);
    assert.deepStrictEqual(r.subjects(), ['everything']);
    r.commit('two');
    const root = r.g('rev-list', '--max-parents=0', 'HEAD');
    r.write('a.txt', 'a fixed\n');
    r.g('add', 'a.txt');
    await rebase.fixupInto(r.dir, root, '--root');
    assert.deepStrictEqual(r.subjects(), ['two', 'everything']);
    assert.strictEqual(r.g('show', 'HEAD~1:a.txt'), 'a fixed');
    r.write('a.txt', 'a squashed\n');
    r.g('add', 'a.txt');
    await rebase.fixupInto(r.dir, r.g('rev-parse', 'HEAD~1'), '--root', { squash: true, message: 'root reworded' });
    assert.deepStrictEqual(r.subjects(), ['two', 'root reworded']);
    assert.strictEqual(r.g('show', 'HEAD~1:a.txt'), 'a squashed');
});
