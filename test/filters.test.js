'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const F = require('../media/filters');
const git = require('../src/git');

test('shortDate and dateLabel', () => {
    assert.strictEqual(F.shortDate('2026-11-01'), '01.11.26');
    assert.strictEqual(F.shortDate('2026-11-01 00:00:00'), '01.11.26');
    assert.strictEqual(F.shortDate('7 days ago'), '7 days ago');
    assert.strictEqual(F.dateLabel('2026-11-01', '2026-11-15'), '01.11.26 – 15.11.26');
    assert.strictEqual(F.dateLabel('2026-11-01', ''), 'Since 01.11.26');
    assert.strictEqual(F.dateLabel('', '2026-11-15'), 'Until 15.11.26');
    assert.strictEqual(F.dateLabel('', ''), '');
});

test('isoDay takes the date of an ISO value only', () => {
    assert.strictEqual(F.isoDay('2026-11-01 00:00:00'), '2026-11-01');
    assert.strictEqual(F.isoDay('30 days ago'), '');
    assert.strictEqual(F.isoDay(''), '');
});

test('dateRange covers whole days and swaps reversed bounds', () => {
    assert.deepStrictEqual(F.dateRange('2026-11-01', '2026-11-15'),
        { since: '2026-11-01 00:00:00', until: '2026-11-15 23:59:59', sinceLabel: '01.11.26 – 15.11.26' });
    assert.deepStrictEqual(F.dateRange('2026-11-15', '2026-11-01'),
        { since: '2026-11-01 00:00:00', until: '2026-11-15 23:59:59', sinceLabel: '01.11.26 – 15.11.26' });
    assert.deepStrictEqual(F.dateRange('', '2026-11-15'), { since: '', until: '2026-11-15 23:59:59', sinceLabel: 'Until 15.11.26' });
    assert.deepStrictEqual(F.dateRange('', ''), { since: '', until: '', sinceLabel: '' });
});

test('date range filter selects commits by author date in git log', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-fx-'));
    const g = (args, env) => execFileSync('git', args, { cwd: dir, env: { ...process.env, ...env } });
    g(['init', '-q', '-b', 'main']);
    g(['config', 'user.name', 'T']);
    g(['config', 'user.email', 't@x']);
    for (const [i, d] of ['2026-10-31T12:00:00', '2026-11-01T08:00:00', '2026-11-15T22:00:00', '2026-11-16T01:00:00'].entries()) {
        fs.writeFileSync(path.join(dir, 'f'), String(i));
        g(['add', 'f']);
        g(['commit', '-q', '-m', `c${i}`], { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d });
    }
    const r = F.dateRange('2026-11-01', '2026-11-15');
    const commits = await git.log(dir, { since: r.since, until: r.until }, 0, 100, ['main'], []);
    assert.deepStrictEqual(commits.map(c => c.subject), ['c2', 'c1']);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('parseTreeEntries reads ls-tree -z output, folders first', () => {
    const out = '100644 blob aaaa\tsrc/z.js\0' +
        '040000 tree bbbb\tsrc/lib\0' +
        '100644 blob cccc\tsrc/a b\tc.js\0' +
        '160000 commit dddd\tsrc/sub\0';
    assert.deepStrictEqual(F.parseTreeEntries(out), [
        { name: 'lib', path: 'src/lib', dir: true },
        { name: 'a b\tc.js', path: 'src/a b\tc.js', dir: false },
        { name: 'sub', path: 'src/sub', dir: false },
        { name: 'z.js', path: 'src/z.js', dir: false },
    ]);
    assert.deepStrictEqual(F.parseTreeEntries(''), []);
});

test('parseTreeEntries on a real repository', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-fx-'));
    const g = args => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    g(['init', '-q']);
    g(['config', 'user.name', 'T']);
    g(['config', 'user.email', 't@x']);
    fs.mkdirSync(path.join(dir, 'src', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'README.md'), 'x');
    fs.writeFileSync(path.join(dir, 'src', 'ä.js'), 'x');
    fs.writeFileSync(path.join(dir, 'src', 'deep', 'x.js'), 'x');
    g(['add', '.']);
    g(['commit', '-q', '-m', 'init']);
    assert.deepStrictEqual(F.parseTreeEntries(g(['ls-tree', '-z', 'HEAD'])).map(e => [e.path, e.dir]), [['src', true], ['README.md', false]]);
    assert.deepStrictEqual(F.parseTreeEntries(g(['ls-tree', '-z', 'HEAD', '--', 'src/'])).map(e => [e.path, e.dir]), [['src/deep', true], ['src/ä.js', false]]);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('matchPaths finds folders and files, name matches first', () => {
    const files = ['src/git.js', 'src/extension.js', 'media/log.js', 'test/git.test.js', 'docs/src-notes.md'];
    const r = F.matchPaths(files, 'git', 10);
    assert.deepStrictEqual(r.map(e => e.path), ['src/git.js', 'test/git.test.js']);
    assert.deepStrictEqual(F.matchPaths(files, 'SRC', 10).map(e => [e.path, e.dir]),
        [['src', true], ['docs/src-notes.md', false], ['src/git.js', false], ['src/extension.js', false]]);
    assert.deepStrictEqual(F.matchPaths(files, '', 10), []);
    assert.strictEqual(F.matchPaths(files, 's', 2).length, 2);
});

test('matchScore ranks exact, prefix, part prefix, substring', () => {
    assert.strictEqual(F.matchScore('main', 'main'), 0);
    assert.strictEqual(F.matchScore('main-fix', 'main'), 1);
    assert.strictEqual(F.matchScore('origin/main', 'main'), 2);
    assert.strictEqual(F.matchScore('domain', 'main'), 3);
    assert.strictEqual(F.matchScore('dev', 'main'), -1);
});

const SOURCES = {
    branches: ['main', 'release-26.4.x', 'origin/main', 'origin/release-26.4.x', 'feature/maintenance'],
    tags: [{ name: 'v26.4.0', hash: '9fc7' }, { name: 'v26.4.1', hash: '6f45' }, { name: 'v1' }],
    recent: ['main menu fix', 'BJAVA2-123'],
};

test('suggest ranks matches and keeps kinds', () => {
    const r = F.suggest('main', SOURCES);
    assert.deepStrictEqual(r.map(s => `${s.kind}:${s.value}`), [
        'branch:main',
        'recent:main menu fix',
        'branch:origin/main',
        'branch:feature/maintenance',
    ]);
    assert.deepStrictEqual(F.suggest('26.4', SOURCES).map(s => s.value),
        ['release-26.4.x', 'origin/release-26.4.x', 'v26.4.0', 'v26.4.1']);
});

test('suggest keeps the source order among equal matches', () => {
    const r = F.suggest('v', { tags: [{ name: 'v3' }, { name: 'v1' }, { name: 'v2' }] });
    assert.deepStrictEqual(r.map(s => s.value), ['v3', 'v1', 'v2']);
});

test('suggest offers a hash for hex text and recent searches without text', () => {
    const r = F.suggest('9fc76', SOURCES);
    assert.deepStrictEqual(r[0], { kind: 'hash', label: 'Go to hash 9fc76', value: '9fc76' });
    assert.strictEqual(F.suggest('abc', SOURCES).some(s => s.kind === 'hash'), false);
    assert.deepStrictEqual(F.suggest('', SOURCES).map(s => s.kind + ':' + s.value), ['recent:main menu fix', 'recent:BJAVA2-123']);
    assert.deepStrictEqual(F.suggest('zzz', SOURCES), []);
    // the exact text itself is not offered again as a recent search
    assert.strictEqual(F.suggest('bjava2-123', SOURCES).length, 0);
});

test('suggest limits per kind and overall', () => {
    const many = { branches: Array.from({ length: 30 }, (_, i) => `b${i}`), tags: Array.from({ length: 30 }, (_, i) => ({ name: `bt${i}` })) };
    const r = F.suggest('b', many);
    assert.strictEqual(r.filter(s => s.kind === 'branch').length, 8);
    assert.strictEqual(r.filter(s => s.kind === 'tag').length, 7);
    assert.strictEqual(r.length, 15);
    assert.strictEqual(F.suggest('b', many, 5).length, 5);
});

test('pushRecent keeps the newest ten without duplicates', () => {
    let l = [];
    for (let i = 0; i < 12; i++) {
        l = F.pushRecent(l, `s${i}`);
    }
    assert.strictEqual(l.length, 10);
    assert.strictEqual(l[0], 's11');
    l = F.pushRecent(l, ' s5 ');
    assert.deepStrictEqual(l.slice(0, 2), ['s5', 's11']);
    assert.strictEqual(l.filter(x => x === 's5').length, 1);
    assert.deepStrictEqual(F.pushRecent(['a'], '  '), ['a']);
});

test('parsePathList trims, drops trailing slashes and duplicates', () => {
    assert.deepStrictEqual(F.parsePathList(' src/ , media/log.js,,src'), ['src', 'media/log.js']);
    assert.deepStrictEqual(F.parsePathList(''), []);
});
