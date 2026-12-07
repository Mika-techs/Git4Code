'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../src/git');
const branches = require('../src/branches');
const tree = require('../media/branchtree');

async function runAll(cwd, commands) {
    for (const args of commands) {
        await git.run(cwd, args);
    }
}

function repo(dir) {
    dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-test-'));
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000' } }).trim();
    if (!fs.existsSync(path.join(dir, '.git'))) {
        g('init', '-q', '-b', 'main');
    }
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    const write = (f, c) => {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.writeFileSync(path.join(dir, f), c);
    };
    const commit = (msg, author) => {
        g('add', '-A');
        if (author) {
            g('-c', `user.name=${author}`, '-c', `user.email=${author.toLowerCase()}@example.com`, 'commit', '-q', '-m', msg);
        } else {
            g('commit', '-q', '-m', msg);
        }
        return g('rev-parse', 'HEAD');
    };
    return { dir, g, write, commit };
}

const REFS = {
    current: 'feature/b',
    head: 'h2',
    local: [
        { name: 'zeta', hash: 'h1', upstream: '', track: '' },
        { name: 'main', hash: 'h1', upstream: 'origin/main', track: '[behind 3]' },
        { name: 'feature/b', hash: 'h2', upstream: 'origin/feature/b', track: '[ahead 2, behind 1]' },
        { name: 'feature/a', hash: 'h3', upstream: 'origin/feature/a', track: '[gone]' },
    ],
    remote: [
        { name: 'origin/main', hash: 'h0' },
        { name: 'origin/feature/b', hash: 'h4' },
        { name: 'upstream/master', hash: 'h5' },
    ],
    tags: [{ name: 'v1', hash: 'h0' }, { name: 'v2', hash: 'h1' }],
};

const labels = rows => rows.map(r => (r.kind === 'group' ? '+' : '') + '  '.repeat(r.depth) + r.label);

// ---------- tree model ----------

test('default favorites are main and master, local and remote', () => {
    assert.deepStrictEqual(tree.defaultFavorites(REFS), ['local:main', 'remote:origin/main', 'remote:upstream/master']);
});

test('tree groups by directory with favorites first', () => {
    const rows = tree.buildBranchTree(REFS, { favorites: new Set(['local:main', 'local:feature/b']) });
    assert.deepStrictEqual(labels(rows), [
        'HEAD (Current Branch)',
        '+Local', '  main', '+  feature', '    b', '    a', '  zeta',
        '+Remote', '+  origin', '+    feature', '      b', '    main', '+  upstream', '    master',
        '+Tags', '  v1', '  v2',
    ]);
    const main = rows.find(r => r.ref && r.ref.name === 'main');
    assert.strictEqual(main.fav, true);
    assert.strictEqual(main.track, '↓3');
    assert.strictEqual(rows.find(r => r.ref && r.ref.name === 'feature/b').current, true);
});

test('tree without directory grouping is flat, favorites still first', () => {
    const rows = tree.buildBranchTree(REFS, { groupByDir: false, favorites: new Set(['local:zeta']), collapsed: new Set(['remote', 'tags']) });
    assert.deepStrictEqual(labels(rows), [
        'HEAD (Current Branch)',
        '+Local', '  zeta', '  feature/a', '  feature/b', '  main',
        '+Remote', '+Tags',
    ]);
});

test('collapsed nodes, filter and collapse-all keys', () => {
    const rows = tree.buildBranchTree(REFS, { collapsed: new Set(['local/feature', 'remote']) });
    assert.ok(!rows.some(r => r.ref && r.ref.name === 'feature/a'));
    const filtered = tree.buildBranchTree(REFS, { filter: 'feat', collapsed: new Set(['local/feature']) });
    // a filter opens folders
    assert.ok(filtered.some(r => r.ref && r.ref.name === 'feature/a'));
    assert.ok(!filtered.some(r => r.key === 'tags'));
    assert.deepStrictEqual(tree.allGroupKeys(REFS, { collapsed: new Set(['local']) }).sort(), [
        'local', 'local/feature', 'remote', 'remote:origin', 'remote:origin/feature', 'remote:upstream', 'tags',
    ]);
});

test('only my branches keeps the current branch and tags', () => {
    const rows = tree.buildBranchTree(REFS, { mine: new Set(['local:zeta', 'remote:origin/feature/b']) });
    const names = rows.filter(r => r.kind === 'item').map(r => r.ref.type + ':' + r.ref.name);
    assert.deepStrictEqual(names, ['head:HEAD', 'local:feature/b', 'local:zeta', 'remote:origin/feature/b', 'tag:v1', 'tag:v2']);
    assert.ok(!rows.some(r => r.key === 'remote:upstream'));
});

test('tooltips show the tracking relationship with ahead/behind', () => {
    const t = name => tree.buildBranchTree(REFS, {}).find(r => r.ref && r.ref.type !== 'head' && r.ref.name === name).tooltip;
    assert.strictEqual(t('feature/b'), 'feature/b\nTracks origin/feature/b\n2 commits ahead of, 1 commit behind origin/feature/b');
    assert.strictEqual(t('main'), 'main\nTracks origin/main\n3 commits behind origin/main');
    assert.strictEqual(t('feature/a'), 'feature/a\nTracks origin/feature/a\nUpstream origin/feature/a is gone');
    assert.strictEqual(t('zeta'), 'zeta\nNo upstream branch');
    assert.strictEqual(t('origin/feature/b'), 'origin/feature/b\nTracked by feature/b (feature/b: ↑2, ↓1)');
    assert.strictEqual(t('origin/main'), 'origin/main\nTracked by main (main: ↓3)');
    assert.strictEqual(tree.trackText('o/x', ''), 'Up to date with o/x');
});

test('compare range swaps sides', () => {
    assert.strictEqual(tree.swapRange('main..feature/x'), 'feature/x..main');
    assert.strictEqual(tree.rangeLabel('main..feature/x'), 'feature/x not in main');
    assert.strictEqual(tree.rangeLabel(tree.swapRange('main..feature/x')), 'main not in feature/x');
    assert.strictEqual(tree.swapRange('a...b'), 'a...b');
    assert.strictEqual(tree.splitRange('HEAD'), null);
});

// ---------- host side ----------

test('track and update command construction', () => {
    assert.deepStrictEqual(branches.trackArgs('feat', 'origin/feat'), ['branch', '--set-upstream-to=origin/feat', 'feat']);
    assert.deepStrictEqual(branches.updateCommands('main', { remote: 'origin', remoteRef: 'refs/heads/main' }, true),
        [['fetch', '--no-write-fetch-head', 'origin'], ['merge', '--ff-only', 'main@{upstream}']]);
    assert.deepStrictEqual(branches.updateCommands('dev', { remote: 'origin', remoteRef: 'refs/heads/develop' }, false),
        [['fetch', '--no-write-fetch-head', 'origin', 'refs/heads/develop:refs/heads/dev']]);
    assert.strictEqual(branches.updateCommands('dev', { remote: '', remoteRef: '' }, false), null);
    assert.strictEqual(branches.updateCommands('main', { remote: '', remoteRef: '' }, true), null);
    assert.deepStrictEqual(branches.trackCandidates('b', ['origin/a', 'origin/HEAD', 'up/b', 'origin/b']), ['origin/b', 'up/b', 'origin/a']);
});

test('computeMyBranches walks the commits unique to each branch', () => {
    const commits = [
        { hash: 'x3', parents: ['x2'], name: 'Other', email: 'o@e' },
        { hash: 'x2', parents: ['x1'], name: 'Other', email: 'o@e' },
        { hash: 'x1', parents: ['base'], name: 'Me', email: 'me@e' },
        { hash: 'y1', parents: ['base'], name: 'Other', email: 'o@e' },
        { hash: 'z1', parents: ['base'], name: 'Someone', email: 'ME@E' },
    ];
    const tips = [{ key: 'local:x', hash: 'x3' }, { key: 'local:y', hash: 'y1' }, { key: 'remote:o/z', hash: 'z1' }, { key: 'local:main', hash: 'base' }];
    assert.deepStrictEqual(branches.computeMyBranches(tips, commits, { name: 'Me', email: 'me@e' }), ['local:x', 'remote:o/z']);
    assert.deepStrictEqual(branches.computeMyBranches(tips, commits, { name: 'Me', email: '' }, 2), []);
});

test('myBranches finds branches with my commits not in main', async () => {
    const r = repo();
    r.write('a.txt', '1\n');
    r.commit('base', 'Other');
    r.g('checkout', '-q', '-b', 'mine');
    r.write('b.txt', '1\n');
    r.commit('my work');
    r.write('b.txt', '2\n');
    r.commit('review fix', 'Other');
    r.g('checkout', '-q', '-b', 'theirs', 'main');
    r.write('c.txt', '1\n');
    r.commit('their work', 'Other');
    r.g('checkout', '-q', 'main');
    r.write('d.txt', '1\n');
    r.commit('my commit on main');
    r.g('branch', 'merged');
    const keys = await branches.myBranches(r.dir, { name: 'Tester', email: 't@example.com' });
    assert.deepStrictEqual(keys.sort(), ['local:mine']);
});

test('update selected fast-forwards a branch that is not checked out', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-test-'));
    const bare = path.join(tmp, 'remote.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    fs.mkdirSync(path.join(tmp, 'a'));
    const a = repo(path.join(tmp, 'a'));
    a.write('f.txt', '1\n');
    a.commit('one');
    a.g('checkout', '-q', '-b', 'dev');
    a.write('g.txt', '1\n');
    a.commit('dev one');
    a.g('remote', 'add', 'origin', bare);
    a.g('push', '-q', '-u', 'origin', 'main', 'dev');

    execFileSync('git', ['clone', '-q', bare, path.join(tmp, 'b')]);
    const b = repo(path.join(tmp, 'b'));
    b.g('branch', '-q', '--track', 'dev', 'origin/dev');
    // new commits upstream on dev and main
    a.write('g.txt', '2\n');
    const devTip = a.commit('dev two');
    a.g('checkout', '-q', 'main');
    a.write('f.txt', '2\n');
    const mainTip = a.commit('two');
    a.g('push', '-q', 'origin', 'main', 'dev');

    // dev is not checked out in b: fetch into it
    const up = await branches.upstreamOf(b.dir, 'dev');
    assert.deepStrictEqual(up, { remote: 'origin', remoteRef: 'refs/heads/dev' });
    await runAll(b.dir, branches.updateCommands('dev', up, false));
    assert.strictEqual(b.g('rev-parse', 'dev'), devTip);
    assert.strictEqual(b.g('symbolic-ref', '--short', 'HEAD'), 'main');

    // main is current: fetch + merge --ff-only, FETCH_HEAD with several branches for merge (concurrent fetch) ignored
    fs.writeFileSync(path.join(b.dir, '.git', 'FETCH_HEAD'), `${devTip}\t\tbranch 'dev' of origin\n${mainTip}\t\tbranch 'main' of origin\n`);
    await runAll(b.dir, branches.updateCommands('main', await branches.upstreamOf(b.dir, 'main'), true));
    assert.strictEqual(b.g('rev-parse', 'HEAD'), mainTip);

    // a diverged branch is refused, not merged
    b.g('checkout', '-q', 'dev');
    b.write('h.txt', 'local\n');
    b.commit('local only');
    b.g('checkout', '-q', 'main');
    a.g('checkout', '-q', 'dev');
    a.write('g.txt', '3\n');
    a.commit('dev three');
    a.g('push', '-q', 'origin', 'dev');
    await assert.rejects(runAll(b.dir, branches.updateCommands('dev', up, false)));

    // track branch
    b.g('branch', '-q', 'solo');
    assert.deepStrictEqual(await branches.upstreamOf(b.dir, 'solo'), { remote: '', remoteRef: '' });
    await git.run(b.dir, branches.trackArgs('solo', 'origin/main'));
    assert.deepStrictEqual(await branches.upstreamOf(b.dir, 'solo'), { remote: 'origin', remoteRef: 'refs/heads/main' });
    const refs = await git.refs(b.dir);
    assert.strictEqual(refs.local.find(x => x.name === 'solo').upstream, 'origin/main');
});

test('checkout of a remote branch: same, fast-forward, local commits dropped or rebased', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-test-'));
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', path.join(tmp, 'origin.git')]);
    fs.mkdirSync(path.join(tmp, 'a'));
    const a = repo(path.join(tmp, 'a'));
    a.write('f.txt', '1\n');
    a.commit('one');
    a.g('remote', 'add', 'origin', path.join(tmp, 'origin.git'));
    a.g('push', '-q', '-u', 'origin', 'main');

    // same commit
    assert.strictEqual(branches.remoteCheckoutPlan(await branches.compareBranches(a.dir, 'main', 'origin/main')), 'same');

    // the remote moves on: local only behind
    execFileSync('git', ['clone', '-q', path.join(tmp, 'origin.git'), path.join(tmp, 'b')]);
    const b = repo(path.join(tmp, 'b'));
    b.write('g.txt', 'remote\n');
    const remoteTip = b.commit('remote change');
    b.g('push', '-q');
    a.g('fetch', '-q');
    assert.strictEqual(branches.remoteCheckoutPlan(await branches.compareBranches(a.dir, 'main', 'origin/main')), 'fastForward');

    // local commits on top
    a.write('local.txt', 'mine\n');
    a.commit('local work');
    const counts = await branches.compareBranches(a.dir, 'main', 'origin/main');
    assert.deepStrictEqual(counts, { ahead: 1, behind: 1 });
    assert.strictEqual(branches.remoteCheckoutPlan(counts), 'localCommits');
    assert.deepStrictEqual((await branches.localOnlyCommits(a.dir, 'main', 'origin/main')).map(l => l.slice(l.indexOf(' ') + 1)), ['local work']);

    // rebase keeps the local commit on top of the remote
    a.g('checkout', '-q', '-b', 'copy');
    a.g('rebase', '-q', 'origin/main');
    assert.strictEqual(a.g('rev-parse', 'HEAD~1'), remoteTip);
    a.g('checkout', '-q', 'main');

    // drop resets main to the remote branch, keeps uncommitted changes and the upstream
    a.write('wip.txt', 'not committed\n');
    await git.run(a.dir, branches.dropLocalCommitsArgs('main', 'origin/main'));
    assert.strictEqual(a.g('rev-parse', 'main'), remoteTip);
    assert.ok(!fs.existsSync(path.join(a.dir, 'local.txt')));
    assert.ok(fs.existsSync(path.join(a.dir, 'wip.txt')));
    assert.strictEqual(a.g('rev-parse', '--abbrev-ref', 'main@{upstream}'), 'origin/main');
});

test('recentBranches takes checked out local branches from the reflog, newest first', () => {
    const reflog = [
        'checkout: moving from feature to main',
        'commit: something',
        'checkout: moving from gone to feature',
        'checkout: moving from main to gone',
        'checkout: moving from fix to main',
        'checkout: moving from main to a1b2c3d',
    ].join('\n');
    assert.deepStrictEqual(branches.recentBranches(reflog, ['main', 'feature', 'fix'], 'main', 5), ['feature', 'fix']);
    assert.deepStrictEqual(branches.recentBranches(reflog, ['main', 'feature', 'fix'], 'main', 1), ['feature']);
    assert.deepStrictEqual(branches.recentBranches('', ['main'], 'main'), []);
});

test('popupActions follow the branch type and the current branch', () => {
    const refs = { current: 'main', local: [{ name: 'main', upstream: 'origin/main' }, { name: 'topic', upstream: '' }], remote: [], tags: [] };
    const labels = ref => branches.popupActions(ref, refs).map(a => a.action);
    assert.deepStrictEqual(labels({ type: 'local', name: 'main' }),
        ['newBranchFrom', 'showDiffWithWorkingTree', 'pull', 'push', 'rename']);
    assert.deepStrictEqual(labels({ type: 'local', name: 'topic' }),
        ['checkout', 'newBranchFrom', 'checkoutAndRebase', 'compareWithCurrent', 'showDiffWithWorkingTree', 'rebaseCurrentOnto',
            'mergeIntoCurrent', 'push', 'track', 'rename', 'delete']);
    assert.deepStrictEqual(labels({ type: 'tag', name: 'v1' }),
        ['checkout', 'newBranchFrom', 'compareWithCurrent', 'showDiffWithWorkingTree', 'mergeIntoCurrent', 'pushTag', 'delete']);
    assert.strictEqual(branches.popupActions({ type: 'remote', name: 'origin/x' }, refs)[0].label, 'Checkout');
});

test('recent reads the reflog of a repository', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-recent-'));
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    g('init', '-q', '-b', 'main');
    g('-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-q', '--allow-empty', '-m', 'init');
    g('checkout', '-q', '-b', 'a');
    g('checkout', '-q', '-b', 'b');
    g('checkout', '-q', 'main');
    assert.deepStrictEqual(await branches.recent(dir, ['main', 'a', 'b'], 'main', 5), ['b', 'a']);
});
