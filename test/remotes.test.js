'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const remotes = require('../src/remotes');

const ENV = { ...process.env, GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000', GIT_TERMINAL_PROMPT: '0' };

function setup() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-remotes-'));
    const bare = path.join(base, 'remote.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    const dir = path.join(base, 'work');
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(dir, 'a.txt'), '1\n');
    g('add', '-A');
    g('commit', '-q', '-m', 'init');
    execFileSync('git', ['--git-dir', bare, 'fetch', '-q', dir, 'main:main'], { stdio: 'ignore' });
    return { base, bare, dir, g };
}

test('parseRemotes', () => {
    const out = 'origin\thttps://example.com/a.git (fetch)\norigin\tgit@example.com:a.git (push)\nup\t/tmp/x y (fetch)\nup\t/tmp/x y (push)\n';
    assert.deepStrictEqual(remotes.parseRemotes(out), [
        { name: 'origin', fetchUrl: 'https://example.com/a.git', pushUrl: 'git@example.com:a.git' },
        { name: 'up', fetchUrl: '/tmp/x y', pushUrl: '/tmp/x y' },
    ]);
    assert.deepStrictEqual(remotes.parseRemotes(''), []);
});

test('validateName', () => {
    assert.strictEqual(remotes.validateName('upstream', ['origin']), null);
    assert.match(remotes.validateName('', []), /Enter a name/);
    assert.match(remotes.validateName('origin', ['origin']), /already exists/);
    assert.strictEqual(remotes.validateName('origin', ['origin'], 'origin'), null);
    for (const bad of ['a b', 'a..b', '-x', 'x/', 'x.lock', 'a:b']) {
        assert.match(remotes.validateName(bad, []), /not a valid/, bad);
    }
    assert.match(remotes.validateUrl(' '), /Enter a URL/);
});

test('editCommands', () => {
    const old = { name: 'origin', fetchUrl: 'u1' };
    assert.deepStrictEqual(remotes.editCommands(old, { name: 'origin', url: 'u1' }), []);
    assert.deepStrictEqual(remotes.editCommands(old, { name: 'up', url: 'u2' }), [['remote', 'rename', 'origin', 'up'], ['remote', 'set-url', 'up', 'u2']]);
});

test('add, fetch, edit and remove a remote', async () => {
    const { dir, bare, base, g } = setup();
    await remotes.add(dir, 'origin', bare);
    await remotes.fetch(dir, 'origin');
    assert.deepStrictEqual(await remotes.list(dir), [{ name: 'origin', fetchUrl: bare, pushUrl: bare }]);
    assert.strictEqual(await remotes.trackingBranchCount(dir, 'origin'), 1);

    const other = path.join(base, 'other.git');
    await remotes.edit(dir, (await remotes.list(dir))[0], { name: 'upstream', url: other });
    assert.deepStrictEqual((await remotes.list(dir)).map(r => [r.name, r.fetchUrl]), [['upstream', other]]);
    assert.ok(g('for-each-ref', '--format=%(refname)', 'refs/remotes/upstream/').includes('refs/remotes/upstream/main'));

    await remotes.remove(dir, 'upstream');
    assert.deepStrictEqual(await remotes.list(dir), []);
    assert.strictEqual(g('for-each-ref', 'refs/remotes'), '');
});
