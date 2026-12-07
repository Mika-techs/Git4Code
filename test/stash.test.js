'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../src/git');
const stash = require('../src/stash-git');
const { CommandLog, commandLine } = require('../src/console-log');

function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-stash-test-'));
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000' } }).trim();
    g('init', '-q', '-b', 'main');
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    const write = (f, c) => {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.writeFileSync(path.join(dir, f), c);
    };
    const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
    const exists = f => fs.existsSync(path.join(dir, f));
    const commit = msg => {
        g('add', '-A');
        g('commit', '-q', '-m', msg);
        return g('rev-parse', 'HEAD');
    };
    return { dir, g, write, read, exists, commit };
}

/** repo with a commit and two stashes: stash@{1} = "first" (a.txt), stash@{0} = WIP (b.txt + untracked new.txt) */
function repoWithStashes() {
    const r = repo();
    r.write('a.txt', '1\n');
    r.write('b.txt', 'b\n');
    r.write('dir/c.txt', 'c\n');
    r.commit('init');
    r.write('a.txt', '2\n');
    r.g('stash', 'push', '-m', 'first');
    r.write('b.txt', 'b2\n');
    r.g('rm', '-q', 'dir/c.txt');
    r.write('new/u.txt', 'untracked\n');
    r.g('stash', 'push', '--include-untracked');
    return r;
}

// ---------- list ----------

test('parseStashList parses ref, branch, message and parents', () => {
    const FS = '\x1f';
    const RS = '\x1e';
    const out = ['stash@{0}', 'h0', 'p1 p2 p3', '1700000000', 'WIP on main: abc1234 init'].join(FS) + RS + '\n'
        + ['stash@{1}', 'h1', 'p1 p2', '1700000100', 'On feature/x: fix: the thing'].join(FS) + RS + '\n';
    const list = stash.parseStashList(out);
    assert.strictEqual(list.length, 2);
    assert.deepStrictEqual(list[0], { ref: 'stash@{0}', index: 0, hash: 'h0', parents: ['p1', 'p2', 'p3'], date: 1700000000, branch: 'main', message: 'abc1234 init', wip: true });
    assert.strictEqual(list[1].index, 1);
    assert.strictEqual(list[1].branch, 'feature/x');
    assert.strictEqual(list[1].message, 'fix: the thing');
    assert.strictEqual(list[1].wip, false);
    assert.deepStrictEqual(stash.parseStashList(''), []);
});

test('list reads stashes of a real repository', async () => {
    const r = repoWithStashes();
    const list = await stash.list(r.dir);
    assert.strictEqual(list.length, 2);
    assert.strictEqual(list[0].ref, 'stash@{0}');
    assert.strictEqual(list[0].branch, 'main');
    assert.match(list[0].message, /init$/);
    assert.strictEqual(list[0].parents.length, 3, 'untracked stash has a third parent');
    assert.strictEqual(list[0].hash, r.g('rev-parse', 'stash@{0}'));
    assert.strictEqual(list[1].message, 'first');
    assert.strictEqual(list[1].parents.length, 2);
    assert.deepStrictEqual(await stash.list(repo().dir), []);
});

// ---------- files ----------

test('files lists tracked changes and untracked files of a stash', async () => {
    const r = repoWithStashes();
    const [s0, s1] = await stash.list(r.dir);
    const f0 = await stash.files(r.dir, s0);
    assert.deepStrictEqual(f0.map(c => [c.path, c.status, c.untracked]), [
        ['b.txt', 'M', false],
        ['dir/c.txt', 'D', false],
        ['new/u.txt', 'A', true],
    ]);
    const b = f0[0];
    assert.deepStrictEqual(b.before, { ref: s0.parents[0], path: 'b.txt' });
    assert.deepStrictEqual(b.after, { ref: s0.hash, path: 'b.txt' });
    assert.strictEqual(f0[1].after, null);
    const u = f0[2];
    assert.strictEqual(u.before, null);
    assert.strictEqual(u.after.ref, s0.parents[2]);
    // the revisions the diff opens really hold the stashed contents
    assert.strictEqual((await git.show(r.dir, b.after.ref, 'b.txt')).toString(), 'b2\n');
    assert.strictEqual((await git.show(r.dir, b.before.ref, 'b.txt')).toString(), 'b\n');
    assert.strictEqual((await git.show(r.dir, u.after.ref, 'new/u.txt')).toString(), 'untracked\n');
    const f1 = await stash.files(r.dir, s1);
    assert.deepStrictEqual(f1.map(c => [c.path, c.status, c.untracked]), [['a.txt', 'M', false]]);
});

// ---------- command construction ----------

test('command arguments', () => {
    assert.deepStrictEqual(stash.pushArgs({}), ['stash', 'push']);
    assert.deepStrictEqual(stash.pushArgs({ message: '  msg ', includeUntracked: true, keepIndex: true }),
        ['stash', 'push', '--include-untracked', '--keep-index', '-m', 'msg']);
    assert.deepStrictEqual(stash.pushArgs({ message: '   ' }), ['stash', 'push']);
    assert.deepStrictEqual(stash.applyArgs('stash@{2}'), ['stash', 'apply', 'stash@{2}']);
    assert.deepStrictEqual(stash.applyArgs('stash@{2}', { pop: true, index: true }), ['stash', 'pop', '--index', 'stash@{2}']);
    assert.deepStrictEqual(stash.dropArgs('stash@{1}'), ['stash', 'drop', 'stash@{1}']);
    assert.deepStrictEqual(stash.branchArgs('feat', 'stash@{0}'), ['stash', 'branch', 'feat', 'stash@{0}']);
    assert.deepStrictEqual(stash.clearArgs(), ['stash', 'clear']);
});

test('push stashes with message, untracked and keep index', async () => {
    const r = repo();
    r.write('a.txt', '1\n');
    r.commit('init');
    r.write('a.txt', 'staged\n');
    r.g('add', 'a.txt');
    r.write('u.txt', 'u\n');
    await stash.push(r.dir, { message: 'my work', includeUntracked: true, keepIndex: true });
    const [s] = await stash.list(r.dir);
    assert.strictEqual(s.message, 'my work');
    assert.strictEqual(s.parents.length, 3);
    assert.strictEqual(r.read('a.txt'), 'staged\n', 'keep index leaves the staged change');
    assert.ok(!r.exists('u.txt'), 'untracked file was stashed');
});

test('apply keeps the stash, pop removes it, --index restores staged state', async () => {
    const r = repo();
    r.write('a.txt', '1\n');
    r.commit('init');
    r.write('a.txt', '2\n');
    r.g('add', 'a.txt');
    r.g('stash', 'push');
    let [s] = await stash.list(r.dir);
    await stash.apply(r.dir, s, { index: true });
    assert.strictEqual(r.read('a.txt'), '2\n');
    assert.strictEqual(r.g('diff', '--cached', '--name-only'), 'a.txt', 'index reinstated');
    assert.strictEqual((await stash.list(r.dir)).length, 1);
    r.g('reset', '-q', '--hard');
    [s] = await stash.list(r.dir);
    await stash.apply(r.dir, s, { pop: true });
    assert.strictEqual(r.read('a.txt'), '2\n');
    assert.strictEqual(r.g('diff', '--cached', '--name-only'), '', 'without --index nothing is staged');
    assert.deepStrictEqual(await stash.list(r.dir), []);
});

test('drop removes the right stash and refuses a moved one', async () => {
    const r = repoWithStashes();
    const [s0, s1] = await stash.list(r.dir);
    await stash.drop(r.dir, s1);
    const left = await stash.list(r.dir);
    assert.deepStrictEqual(left.map(s => s.hash), [s0.hash]);
    // s1 is gone; index 1 no longer exists / s0 has not moved but a stale entry for index 0 must fail
    await assert.rejects(stash.drop(r.dir, s1), /stash list has changed/);
    await assert.rejects(stash.drop(r.dir, { ...s0, hash: s1.hash }), /stash list has changed/);
});

test('branch creates a branch at the stash base and drops the stash', async () => {
    const r = repoWithStashes();
    const [, s1] = await stash.list(r.dir);
    await stash.branch(r.dir, s1, 'from-stash');
    assert.strictEqual(r.g('rev-parse', '--abbrev-ref', 'HEAD'), 'from-stash');
    assert.strictEqual(r.g('rev-parse', 'HEAD'), s1.parents[0]);
    assert.strictEqual(r.read('a.txt'), '2\n');
    assert.strictEqual((await stash.list(r.dir)).length, 1);
});

test('clear removes all stashes', async () => {
    const r = repoWithStashes();
    await stash.clear(r.dir);
    assert.deepStrictEqual(await stash.list(r.dir), []);
});

// ---------- console ----------

test('run emits start and end command events', async () => {
    const r = repo();
    const seen = [];
    const listener = e => seen.push(e);
    git.events.on('command', listener);
    try {
        await git.run(r.dir, ['rev-parse', '--git-dir']);
        await assert.rejects(git.run(r.dir, ['rev-parse', '--verify', 'nope']));
        await git.run(r.dir, ['rev-parse', '--verify', '--quiet', 'nope'], { okCodes: [1] });
    } finally {
        git.events.off('command', listener);
    }
    assert.strictEqual(seen.length, 6);
    const [s1, e1, , e2, , e3] = seen;
    assert.strictEqual(s1.phase, 'start');
    assert.strictEqual(s1.cwd, r.dir);
    assert.deepStrictEqual(s1.args, ['rev-parse', '--git-dir']);
    assert.strictEqual(e1.phase, 'end');
    assert.strictEqual(e1.id, s1.id);
    assert.strictEqual(e1.code, 0);
    assert.strictEqual(e1.ok, true);
    assert.strictEqual(e1.stdout.trim(), '.git');
    assert.ok(e1.end >= e1.start);
    assert.strictEqual(e2.code, 128);
    assert.strictEqual(e2.ok, false);
    assert.match(e2.stderr, /nope|fatal/);
    assert.strictEqual(e3.code, 1, 'okCodes still report the real exit code');
    assert.strictEqual(e3.ok, true, 'but count as success');
    assert.ok(new Set(seen.map(e => e.id)).size === 3);
});

test('a throwing listener does not break git calls', async () => {
    const bad = () => {
        throw new Error('boom');
    };
    git.events.on('command', bad);
    try {
        assert.strictEqual((await git.run(repo().dir, ['rev-parse', '--is-inside-work-tree'])).trim(), 'true');
    } finally {
        git.events.off('command', bad);
    }
});

test('CommandLog keeps the newest entries and records results', () => {
    const log = new CommandLog(3);
    for (let i = 1; i <= 5; i++) {
        log.add({ id: i, phase: 'start', cwd: '/x/repo', args: ['status'], start: 1000 * i });
    }
    assert.deepStrictEqual(log.entries.map(e => e.id), [3, 4, 5]);
    assert.strictEqual(log.add({ id: 1, phase: 'end', start: 1000, end: 1100, code: 0 }), null, 'evicted entry ignored');
    const e = log.add({ id: 5, phase: 'end', start: 5000, end: 5042, code: 1, stdout: Buffer.from('out'), stderr: 'err' });
    assert.strictEqual(e.repo, 'repo');
    assert.strictEqual(e.running, false);
    assert.strictEqual(e.duration, 42);
    assert.strictEqual(e.code, 1);
    assert.strictEqual(e.ok, false);
    assert.strictEqual(e.stdout, 'out');
    assert.strictEqual(e.stderr, 'err');
    log.clear();
    assert.deepStrictEqual(log.entries, []);
});

test('commandLine quotes arguments like a shell', () => {
    assert.strictEqual(commandLine(['log', '--format=%H%x1f', 'a b', "it's", '', 'stash@{0}']),
        "git log --format=%H%x1f 'a b' 'it'\\''s' '' stash@{0}");
    assert.strictEqual(commandLine(['log', '--grep=\x1f']), "git log '--grep=\\x1f'");
});
