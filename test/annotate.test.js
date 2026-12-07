'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const blameLib = require('../src/blame');

let clock = 1700000000;

function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-annotate-'));
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
    g('init', '-q', '-b', 'main');
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    const write = (f, c) => {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.writeFileSync(path.join(dir, f), c);
    };
    // every commit one day later, optionally by another author
    const commit = (msg, author) => {
        clock += 86400;
        const date = `${clock} +0000`;
        g('add', '-A');
        execFileSync('git', ['commit', '-q', '-m', msg, ...(author ? ['--author', author] : [])], {
            cwd: dir, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        });
        return g('rev-parse', 'HEAD');
    };
    return { dir, g, write, commit };
}

test('blame at a revision ignores the working copy', async () => {
    const r = repo();
    r.write('f.txt', 'a\nb\n');
    const c1 = r.commit('first');
    r.write('f.txt', 'a\nB\nc\n');
    const c2 = r.commit('second');
    r.write('f.txt', 'dirty\n');
    const at1 = await blameLib.blame(r.dir, 'f.txt', 'ignored\n', { rev: c1 });
    assert.deepStrictEqual(at1.lines, [c1, c1]);
    const at2 = await blameLib.blame(r.dir, 'f.txt', undefined, { rev: c2 });
    assert.deepStrictEqual(at2.lines, [c1, c2, c2]);
    assert.deepStrictEqual(at2.origLines, [1, 2, 3]);
    assert.strictEqual(at2.commits.get(c2).previous, c1);
    assert.strictEqual(at2.commits.get(c1).previous, undefined);
    await assert.rejects(blameLib.blame(r.dir, 'missing.txt', undefined, { rev: c2 }));
});

test('blame args per option', () => {
    assert.deepStrictEqual(blameLib.blameArgs('f.txt', {}), ['blame', '--porcelain', '--contents', '-', '--', 'f.txt']);
    assert.deepStrictEqual(blameLib.blameArgs('f.txt', { rev: 'abc', ignoreWhitespace: true }),
        ['blame', '--porcelain', '-w', 'abc', '--', 'f.txt']);
    assert.deepStrictEqual(blameLib.blameFlags({ ignoreWhitespace: true, detectMovedWithinFile: true, detectMovedAcrossFiles: true }),
        ['-w', '-M', '-C']);
    assert.deepStrictEqual(blameLib.blameFlags({ detectMovedAcrossFiles: true }), ['-C']);
    assert.deepStrictEqual(blameLib.blameFlags(undefined), []);
});

test('previous revision stepping goes back to the first commit', async () => {
    const r = repo();
    r.write('old.txt', 'one\n');
    const c1 = r.commit('first');
    r.g('mv', 'old.txt', 'f.txt');
    r.write('f.txt', 'one\ntwo\n');
    const c2 = r.commit('rename and add');
    r.write('f.txt', 'ONE\ntwo\n');
    const c3 = r.commit('change one');

    let res = await blameLib.blame(r.dir, 'f.txt', undefined, { rev: c3 });
    assert.strictEqual(res.lines[0], c3);
    let prev = blameLib.previousRevision(res, res.lines[0]);
    assert.deepStrictEqual(prev, { rev: c2, path: 'f.txt' });

    res = await blameLib.blame(r.dir, prev.path, undefined, { rev: prev.rev });
    assert.deepStrictEqual(res.lines, [c1, c2]);
    prev = blameLib.previousRevision(res, res.lines[1]);
    assert.deepStrictEqual(prev, { rev: c1, path: 'old.txt' }); // follows the rename
    res = await blameLib.blame(r.dir, prev.path, undefined, { rev: prev.rev });
    assert.deepStrictEqual(res.lines, [c1]);
    assert.strictEqual(blameLib.previousRevision(res, c1), null); // the file's first commit
    assert.strictEqual(blameLib.previousRevision(res, 'f'.repeat(40)), null);
});

test('-w ignores whitespace changes', async () => {
    const r = repo();
    r.write('f.txt', 'a\nb\n');
    const c1 = r.commit('first');
    r.write('f.txt', 'a\n    b\n');
    const c2 = r.commit('indent');
    assert.deepStrictEqual((await blameLib.blame(r.dir, 'f.txt', undefined, { rev: c2 })).lines, [c1, c2]);
    assert.deepStrictEqual((await blameLib.blame(r.dir, 'f.txt', undefined, { rev: c2, ignoreWhitespace: true })).lines, [c1, c1]);
    // also for the working copy contents
    assert.deepStrictEqual((await blameLib.blame(r.dir, 'f.txt', '\ta\n    b\n', { ignoreWhitespace: true })).lines, [c1, c1]);
});

const block = (p, n) => Array.from({ length: n }, (_, i) => `${p} line number ${i} with enough text to be moved`).join('\n') + '\n';

test('-M detects lines moved within the file', async () => {
    const r = repo();
    r.write('f.txt', block('alpha', 6) + block('beta', 6));
    const c1 = r.commit('first');
    r.write('f.txt', block('beta', 6) + block('alpha', 6));
    const c2 = r.commit('swap');
    const plain = await blameLib.blame(r.dir, 'f.txt', undefined, { rev: c2 });
    assert.ok(plain.lines.includes(c2));
    const moved = await blameLib.blame(r.dir, 'f.txt', undefined, { rev: c2, detectMovedWithinFile: true });
    assert.ok(moved.lines.every(h => h === c1));
});

test('-C detects lines copied from other files', async () => {
    const r = repo();
    r.write('a.txt', block('shared', 6));
    const c1 = r.commit('first');
    r.write('a.txt', 'gone\n');
    r.write('b.txt', block('shared', 6));
    const c2 = r.commit('move to b');
    const plain = await blameLib.blame(r.dir, 'b.txt', undefined, { rev: c2 });
    assert.ok(plain.lines.every(h => h === c2));
    const copied = await blameLib.blame(r.dir, 'b.txt', undefined, { rev: c2, detectMovedAcrossFiles: true });
    assert.ok(copied.lines.every(h => h === c1));
    assert.strictEqual(copied.commits.get(c1).filename, 'a.txt');
});

test('author colors are stable and from the palette', () => {
    const a = blameLib.authorColor('ada@example.com');
    assert.strictEqual(blameLib.authorColor('ada@example.com'), a);
    assert.strictEqual(blameLib.authorColor('ADA@Example.com'), a);
    assert.ok(blameLib.AUTHOR_COLORS.includes(a));
    const colors = new Set(['a@x', 'b@x', 'c@x', 'd@x', 'e@x', 'f@x'].map(blameLib.authorColor));
    assert.ok(colors.size > 1);
    // the color of an author does not depend on the other commits of the file
    const mk = (hash, email, t) => ({ hash, author: 'X ' + email, authorEmail: email, authorTime: t });
    const res1 = { lines: ['1'.repeat(40)], commits: new Map([['1'.repeat(40), mk('1'.repeat(40), 'ada@example.com', 1)]]) };
    const res2 = {
        lines: ['2'.repeat(40), '1'.repeat(40)],
        commits: new Map([['2'.repeat(40), mk('2'.repeat(40), 'z@x', 5)], ['1'.repeat(40), mk('1'.repeat(40), 'ada@example.com', 1)]]),
    };
    assert.strictEqual(blameLib.annotations(res1, { colorBy: 'author' }).lines[0].color, a);
    assert.strictEqual(blameLib.annotations(res2, { colorBy: 'author' }).lines[1].color, a);
    assert.strictEqual(blameLib.annotations(res2, { colorBy: 'none' }).lines[1].color, null);
});

test('commit numbers follow the file history', async () => {
    const r = repo();
    r.write('old.txt', '1\n');
    const c1 = r.commit('one');
    r.write('other.txt', 'x\n');
    r.commit('unrelated');
    r.g('mv', 'old.txt', 'f.txt');
    const c3 = r.commit('rename');
    r.write('f.txt', '1\n2\n');
    const c4 = r.commit('two');
    const hist = await blameLib.fileHistory(r.dir, 'f.txt');
    assert.deepStrictEqual(hist, [c4, c3, c1]);
    const nums = blameLib.commitNumbers(hist);
    assert.strictEqual(nums.get(c1), 1);
    assert.strictEqual(nums.get(c3), 2);
    assert.strictEqual(nums.get(c4), 3);
    assert.deepStrictEqual(await blameLib.fileHistory(r.dir, 'f.txt', c3), [c3, c1]);
    assert.deepStrictEqual(await blameLib.fileHistory(r.dir, 'nope.txt'), []);

    const res = await blameLib.blame(r.dir, 'f.txt', '1\n2\n');
    const ann = blameLib.annotations(res, { showCommitNumber: true, showDate: false, showAuthor: false, numbers: nums });
    assert.deepStrictEqual(ann.lines.map(l => l.label), ['#1', '#3']);
    assert.strictEqual(ann.width, 2);
});

test('labels per option set are aligned', () => {
    const now = 1700000000;
    const h1 = 'a'.repeat(40);
    const h2 = 'b'.repeat(40);
    const h3 = 'c'.repeat(40);
    const commits = new Map([
        [h1, { hash: h1, author: 'Ada Lovelace', authorEmail: 'ada@x', authorTime: now - 3 * 30 * 86400 }],
        [h2, { hash: h2, author: 'Bartholomew Verylonglastname', authorEmail: 'bl@x', authorTime: now - 2 * 86400 }],
        [h3, { hash: h3, author: 'tom', authorEmail: 'tom@x', authorTime: now - 400 * 86400 }],
    ]);
    const res = { lines: [h1, h2, h3, blameLib.UNCOMMITTED], commits };
    const numbers = new Map([[h1, 12], [h2, 13], [h3, 1]]);
    const sets = [
        {},
        { showRevision: true },
        { showCommitNumber: true, numbers },
        { dateFormat: 'relative', now },
        { showCommitNumber: true, numbers, showRevision: true, dateFormat: 'relative', now },
        { showDate: false },
        { showDate: false, showAuthor: false, showRevision: true },
    ];
    for (const opts of sets) {
        const ann = blameLib.annotations(res, opts);
        const labels = ann.lines.slice(0, 3).map(l => l.label);
        for (const l of labels) {
            assert.ok(l.length <= ann.width, `${JSON.stringify(opts)}: "${l}" > ${ann.width}`);
        }
        // the author is the last column: everything before it lines up (same offset for every line)
        if (opts.showAuthor !== false) {
            const offsets = labels.map((l, i) => l.lastIndexOf(['Lovelace', 'Verylonglas…', 'tom'][i]));
            assert.ok(offsets.every(o => o === offsets[0] && o >= 0), `${JSON.stringify(opts)}: ${JSON.stringify(labels)}`);
        }
        assert.strictEqual(ann.lines[3].label, '');
    }
    // the default: "dd.MM.yy author", author truncated at 12
    const def = blameLib.annotations(res, {});
    assert.match(def.lines[0].label, /^\d\d\.\d\d\.\d\d Lovelace$/);
    assert.match(def.lines[1].label, /^\d\d\.\d\d\.\d\d Verylonglas…$/);
    assert.strictEqual(def.width, 8 + 1 + 12);
    // all columns, in this order: number, revision, date, author
    const all = blameLib.annotations(res, { showCommitNumber: true, numbers, showRevision: true, dateFormat: 'relative', now });
    assert.deepStrictEqual(all.lines.slice(0, 3).map(l => l.label), [
        '#12 aaaaaaaa 3 months ago Lovelace',
        '#13 bbbbbbbb 2 days ago   Verylonglas…',
        '#1  cccccccc 1 year ago   tom',
    ]);
    assert.strictEqual(all.width, 3 + 1 + 8 + 1 + 12 + 1 + 12);
    // revision only
    const rev = blameLib.annotations(res, { showDate: false, showAuthor: false, showRevision: true });
    assert.strictEqual(rev.lines[2].label, 'cccccccc');
    assert.strictEqual(rev.width, 8);
    // nothing shown: an empty, colored column
    const none = blameLib.annotations(res, { showDate: false, showAuthor: false });
    assert.strictEqual(none.width, 0);
    assert.strictEqual(none.lines[0].label, '');
    assert.ok(none.lines[0].color);
});

test('relative dates', () => {
    const now = 1700000000;
    assert.strictEqual(blameLib.relativeDate(now - 10, now), 'just now');
    assert.strictEqual(blameLib.relativeDate(now - 60, now), '1 minute ago');
    assert.strictEqual(blameLib.relativeDate(now - 5 * 3600, now), '5 hours ago');
    assert.strictEqual(blameLib.relativeDate(now - 86400, now), '1 day ago');
    assert.strictEqual(blameLib.relativeDate(now - 14 * 86400, now), '2 weeks ago');
    assert.strictEqual(blameLib.relativeDate(now - 95 * 86400, now), '3 months ago');
    assert.strictEqual(blameLib.relativeDate(now - 800 * 86400, now), '2 years ago');
    assert.strictEqual(blameLib.relativeDate(now + 100, now), 'just now');
});

test('-C: source file and previous revision per line', async () => {
    const r = repo();
    r.write('a.txt', block('fromA', 6));
    r.write('b.txt', block('fromB', 6));
    const c1 = r.commit('first');
    r.write('a.txt', block('fromA', 6) + 'a2\n');
    r.write('b.txt', block('fromB', 6) + 'b2\n');
    const c2 = r.commit('touch both');
    r.write('a.txt', 'x\n');
    r.write('b.txt', 'y\n');
    r.write('c.txt', block('fromA', 6) + 'a2\n' + block('fromB', 6) + 'b2\n');
    const c3 = r.commit('merge into c');
    const res = await blameLib.blame(r.dir, 'c.txt', undefined, { rev: c3, detectMovedAcrossFiles: true });
    assert.strictEqual(res.lines[6], c2);
    assert.strictEqual(res.lines[13], c2);
    assert.strictEqual(res.sources[6].filename, 'a.txt');
    assert.strictEqual(res.sources[13].filename, 'b.txt');
    assert.deepStrictEqual(blameLib.previousRevision(res, c2, 6), { rev: c1, path: 'a.txt' });
    assert.deepStrictEqual(blameLib.previousRevision(res, c2, 13), { rev: c1, path: 'b.txt' });
    assert.strictEqual(res.sources[0].filename, res.sources[5].filename); // lines of a group share the source
});
