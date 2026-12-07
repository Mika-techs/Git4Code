'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const push = require('../src/push');

const ENV = { ...process.env, GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000', GIT_TERMINAL_PROMPT: '0' };

function gitIn(dir) {
    return (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** A bare remote with one commit on main, and two clones of it. */
function setup() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-push-'));
    const bare = path.join(base, 'remote.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    const clone = name => {
        const dir = path.join(base, name);
        execFileSync('git', ['clone', '-q', bare, dir], { stdio: 'ignore' });
        const g = gitIn(dir);
        g('config', 'user.name', 'Tester');
        g('config', 'user.email', 't@example.com');
        g('config', 'commit.gpgsign', 'false');
        g('checkout', '-q', '-B', 'main');
        const write = (f, c) => fs.writeFileSync(path.join(dir, f), c);
        const commit = msg => {
            g('add', '-A');
            g('commit', '-q', '-m', msg);
            return g('rev-parse', 'HEAD');
        };
        return { dir, g, write, commit };
    };
    const a = clone('a');
    a.write('a.txt', '1\n');
    a.commit('init');
    a.g('push', '-q', '-u', 'origin', 'main');
    const b = clone('b');
    return { bare, a, b, remote: gitIn(bare) };
}

test('outgoing commits of a tracked branch', async () => {
    const { a } = setup();
    a.write('a.txt', '2\n');
    const c1 = a.commit('second');
    a.write('a.txt', '3\n');
    const c2 = a.commit('third');
    const info = await push.pushInfo(a.dir, 'main');
    assert.strictEqual(info.remote, 'origin');
    assert.strictEqual(info.target, 'main');
    assert.strictEqual(info.upstream, 'origin/main');
    assert.strictEqual(info.isNew, false);
    assert.deepStrictEqual(info.commits.map(c => c.hash), [c2, c1]);
    assert.deepStrictEqual(info.remotes, ['origin']);
    assert.strictEqual(info.commits[0].subject, 'third');
});

test('outgoing commits of a new branch: all commits not on any remote branch', async () => {
    const { a } = setup();
    a.g('checkout', '-q', '-b', 'feature');
    a.write('f.txt', 'x\n');
    const c1 = a.commit('feature 1');
    a.write('f.txt', 'y\n');
    const c2 = a.commit('feature 2');
    const info = await push.pushInfo(a.dir, 'feature');
    assert.strictEqual(info.upstream, '');
    assert.strictEqual(info.target, 'feature');
    assert.strictEqual(info.isNew, true);
    assert.deepStrictEqual(info.commits.map(c => c.hash), [c2, c1]);
    // another target that exists on the remote: compared against it
    const toMain = await push.outgoing(a.dir, 'feature', 'origin', 'main');
    assert.strictEqual(toMain.isNew, false);
    assert.deepStrictEqual(toMain.commits.map(c => c.hash), [c2, c1]);
});

test('pushArgs builds -u, --force-with-lease and tag options', () => {
    assert.deepStrictEqual(push.pushArgs({ remote: 'origin', branch: 'f', target: 'g', tags: 'none' }),
        ['push', 'origin', 'refs/heads/f:refs/heads/g']);
    assert.deepStrictEqual(push.pushArgs({ remote: 'up', branch: 'f', setUpstream: true, force: true, tags: 'follow' }),
        ['push', '-u', '--force-with-lease', '--follow-tags', 'up', 'refs/heads/f:refs/heads/f']);
    assert.deepStrictEqual(push.pushArgs({ remote: 'o', branch: 'f', tags: 'all' }), ['push', '--tags', 'o', 'refs/heads/f:refs/heads/f']);
});

test('push of a new branch sets the upstream', async () => {
    const { a, remote } = setup();
    a.g('checkout', '-q', '-b', 'feature');
    a.write('f.txt', 'x\n');
    const c1 = a.commit('feature 1');
    await push.push(a.dir, { remote: 'origin', branch: 'feature', target: 'feature/remote-name', tags: 'none' });
    assert.strictEqual(remote('rev-parse', 'refs/heads/feature/remote-name'), c1);
    assert.deepStrictEqual(await push.upstreamOf(a.dir, 'feature'), { remote: 'origin', branch: 'feature/remote-name' });
    const after = await push.pushInfo(a.dir, 'feature');
    assert.strictEqual(after.isNew, false);
    assert.deepStrictEqual(after.commits, []);
});

test('push with follow-tags sends annotated tags of the pushed commits', async () => {
    const { a, remote } = setup();
    a.write('a.txt', '2\n');
    a.commit('second');
    a.g('tag', '-a', 'v1', '-m', 'v1');
    await push.push(a.dir, { remote: 'origin', branch: 'main', tags: 'follow' });
    assert.ok(remote('tag').split('\n').includes('v1'));
});

test('force push uses --force-with-lease: rewrites own history, refuses when the remote moved', async () => {
    const { a, b, remote } = setup();
    // rewrite a pushed commit: plain push is rejected, force-with-lease goes through
    a.write('a.txt', '2\n');
    a.commit('second');
    a.g('push', '-q');
    a.g('commit', '-q', '--amend', '-m', 'second amended');
    const amended = a.g('rev-parse', 'HEAD');
    await assert.rejects(push.push(a.dir, { remote: 'origin', branch: 'main', tags: 'none' }));
    await push.push(a.dir, { remote: 'origin', branch: 'main', tags: 'none', force: true });
    assert.strictEqual(remote('rev-parse', 'refs/heads/main'), amended);
    // someone else pushed after our last fetch: the lease is stale, force is refused
    b.g('pull', '-q', '--rebase');
    b.write('b.txt', 'b\n');
    const theirs = b.commit('from b');
    b.g('push', '-q');
    a.g('commit', '-q', '--amend', '-m', 'second amended again');
    await assert.rejects(push.push(a.dir, { remote: 'origin', branch: 'main', tags: 'none', force: true }), /stale info|rejected/);
    assert.strictEqual(remote('rev-parse', 'refs/heads/main'), theirs);
});

function diverge() {
    const env = setup();
    const { a, b } = env;
    b.g('pull', '-q', '--rebase');
    b.write('b.txt', 'b\n');
    const theirs = b.commit('remote change');
    b.g('push', '-q');
    a.write('local.txt', 'l\n');
    const mine = a.commit('local change');
    a.write('a.txt', 'uncommitted\n'); // stashed and restored by --autostash
    return { ...env, theirs, mine };
}

test('updateArgs for merge and rebase', () => {
    assert.deepStrictEqual(push.updateArgs('merge'), ['pull', '--no-rebase', '--autostash']);
    assert.deepStrictEqual(push.updateArgs('rebase'), ['pull', '--rebase', '--autostash']);
});

test('update project via rebase: linear history, local changes kept', async () => {
    const { a, theirs, mine } = diverge();
    await push.update(a.dir, 'rebase');
    const parents = a.g('log', '-1', '--format=%P').split(' ');
    assert.deepStrictEqual(parents, [theirs]);
    assert.strictEqual(a.g('log', '-1', '--format=%s'), 'local change');
    assert.notStrictEqual(a.g('rev-parse', 'HEAD'), mine);
    assert.strictEqual(fs.readFileSync(path.join(a.dir, 'a.txt'), 'utf8'), 'uncommitted\n');
});

test('integrateArgs for merge and rebase', () => {
    assert.deepStrictEqual(push.integrateArgs('merge'), ['merge', '--autostash', '--no-edit']);
    assert.deepStrictEqual(push.integrateArgs('rebase'), ['rebase', '--autostash']);
});

test('update project ignores a FETCH_HEAD with several branches marked for merge (concurrent fetch)', async () => {
    const { a, theirs } = diverge();
    const head = a.g('rev-parse', 'HEAD');
    fs.writeFileSync(path.join(a.dir, '.git', 'FETCH_HEAD'),
        `${theirs}\t\tbranch 'main' of origin\n${head}\t\tbranch 'main' of origin\n`);
    await push.update(a.dir, 'rebase');
    assert.deepStrictEqual(a.g('log', '-1', '--format=%P').split(' '), [theirs]);
});

test('update project via merge: merge commit, local changes kept', async () => {
    const { a, theirs, mine } = diverge();
    await push.update(a.dir, 'merge');
    const parents = a.g('log', '-1', '--format=%P').split(' ');
    assert.deepStrictEqual(parents, [mine, theirs]);
    assert.strictEqual(fs.readFileSync(path.join(a.dir, 'a.txt'), 'utf8'), 'uncommitted\n');
});

test('merge commit changes per parent', async () => {
    const { a } = setup();
    a.g('checkout', '-q', '-b', 'side');
    a.write('side.txt', 's\n');
    a.commit('side');
    a.g('checkout', '-q', 'main');
    a.write('main.txt', 'm\n');
    a.commit('main');
    a.g('merge', '-q', '--no-edit', 'side');
    const merge = a.g('rev-parse', 'HEAD');
    const parents = a.g('log', '-1', '--format=%P').split(' ');
    const p1 = await push.parentChanges(a.dir, merge, parents, 0);
    assert.deepStrictEqual(p1.map(c => [c.status, c.path]), [['A', 'side.txt']]);
    assert.strictEqual(p1[0].before, null);
    assert.deepStrictEqual(p1[0].after, { ref: merge, path: 'side.txt' });
    const p2 = await push.parentChanges(a.dir, merge, parents, 1);
    assert.deepStrictEqual(p2.map(c => [c.status, c.path]), [['A', 'main.txt']]);
    // a file changed against parent 2 has parent 2 as 'before'
    a.write('a.txt', 'changed on main\n');
    a.commit('main 2');
    a.g('checkout', '-q', 'side');
    a.write('x.txt', 'x\n');
    a.commit('side 2');
    a.g('checkout', '-q', 'main');
    a.g('merge', '-q', '--no-edit', 'side');
    const m2 = a.g('rev-parse', 'HEAD');
    const ps = a.g('log', '-1', '--format=%P').split(' ');
    const q2 = await push.parentChanges(a.dir, m2, ps, 1);
    const mod = q2.find(c => c.path === 'a.txt');
    assert.strictEqual(mod.status, 'M');
    assert.deepStrictEqual(mod.before, { ref: ps[1], path: 'a.txt' });
    await assert.rejects(push.parentChanges(a.dir, m2, ps, 2));
});
