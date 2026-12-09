'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { splitLines, diffLines, diffTexts, wordDiff, wordDiffBlock, lineSegments } = require('../media/diff');

// applies hunks to a and checks that the result is b, and that unchanged lines really are equal
function check(a, b, hunks) {
    let pa = 0;
    let pb = 0;
    const out = [];
    for (const h of hunks) {
        assert.ok(h.aStart >= pa && h.bStart >= pb, 'hunks are ordered');
        assert.strictEqual(h.aStart - pa, h.bStart - pb, 'equal gap on both sides');
        for (let i = pa; i < h.aStart; i++) {
            assert.strictEqual(a[i], b[pb + i - pa]);
            out.push(a[i]);
        }
        out.push(...b.slice(h.bStart, h.bEnd));
        assert.ok(h.aEnd > h.aStart || h.bEnd > h.bStart, 'hunk is not empty');
        pa = h.aEnd;
        pb = h.bEnd;
    }
    out.push(...a.slice(pa));
    assert.deepStrictEqual(out, b);
}

function lines(n, prefix) {
    return Array.from({ length: n }, (_, i) => `${prefix || 'line'} ${i} ${'x'.repeat(i % 7)}`);
}

test('identical files have no hunks', () => {
    const a = lines(100);
    assert.deepStrictEqual(diffLines(a, a.slice()), []);
    assert.deepStrictEqual(diffLines([], []), []);
    assert.deepStrictEqual(diffTexts('x\ny\n', 'x\ny\n').hunks, []);
});

test('insert, delete and modify', () => {
    const a = ['a', 'b', 'c', 'd', 'e'];
    assert.deepStrictEqual(diffLines(a, ['a', 'b', 'X', 'c', 'd', 'e']), [{ aStart: 2, aEnd: 2, bStart: 2, bEnd: 3 }]);
    assert.deepStrictEqual(diffLines(a, ['a', 'c', 'd', 'e']), [{ aStart: 1, aEnd: 2, bStart: 1, bEnd: 1 }]);
    assert.deepStrictEqual(diffLines(a, ['a', 'b', 'C', 'd', 'e']), [{ aStart: 2, aEnd: 3, bStart: 2, bEnd: 3 }]);
    assert.deepStrictEqual(diffLines([], ['a', 'b']), [{ aStart: 0, aEnd: 0, bStart: 0, bEnd: 2 }]);
    assert.deepStrictEqual(diffLines(['a', 'b'], []), [{ aStart: 0, aEnd: 2, bStart: 0, bEnd: 0 }]);
    const b = ['0', 'a', 'B', 'c', 'e', 'f'];
    const h = diffLines(a, b);
    check(a, b, h);
    assert.strictEqual(h.length, 4);
});

test('new and deleted files (null sides)', () => {
    assert.deepStrictEqual(diffTexts(null, 'a\nb\n').hunks, [{ aStart: 0, aEnd: 0, bStart: 0, bEnd: 2 }]);
    assert.deepStrictEqual(diffTexts('a\n', null).hunks, [{ aStart: 0, aEnd: 1, bStart: 0, bEnd: 0 }]);
});

test('common prefix and suffix are trimmed (repeated lines stay put)', () => {
    const a = ['}', '}', 'x', '}', '}'];
    const b = ['}', '}', 'x', 'y', '}', '}'];
    assert.deepStrictEqual(diffLines(a, b), [{ aStart: 3, aEnd: 3, bStart: 3, bEnd: 4 }]);
    const big = lines(1000);
    const big2 = big.slice();
    big2[500] = 'changed';
    assert.deepStrictEqual(diffLines(big, big2), [{ aStart: 500, aEnd: 501, bStart: 500, bEnd: 501 }]);
});

test('random edits produce a valid diff', () => {
    let seed = 42;
    const rnd = n => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed % n;
    };
    for (let round = 0; round < 50; round++) {
        const a = Array.from({ length: rnd(60) }, () => 'l' + rnd(8));
        const b = a.slice();
        for (let e = rnd(10); e > 0; e--) {
            const p = rnd(b.length + 1);
            if (rnd(2)) {
                b.splice(p, 0, 'n' + rnd(8));
            } else {
                b.splice(p, 1);
            }
        }
        check(a, b, diffLines(a, b));
    }
});

test('falls back to patience anchors / replace when the edit limit is hit', () => {
    const a = lines(300, 'a');
    const b = lines(300, 'b');
    // completely different: one replaced block
    assert.deepStrictEqual(diffLines(a, b, { maxEdits: 10 }), [{ aStart: 0, aEnd: 300, bStart: 0, bEnd: 300 }]);
    // unique common lines anchor the diff
    const a2 = a.slice();
    const b2 = b.slice();
    a2[150] = 'anchor';
    b2[150] = 'anchor';
    const h = diffLines(a2, b2, { maxEdits: 10 });
    check(a2, b2, h);
    assert.deepStrictEqual(h, [{ aStart: 0, aEnd: 150, bStart: 0, bEnd: 150 }, { aStart: 151, aEnd: 300, bStart: 151, bEnd: 300 }]);
});

test('10k line files with a few changes are fast', () => {
    const a = lines(10000);
    const b = a.slice();
    b.splice(100, 1, 'changed 100');
    b.splice(2000, 0, 'inserted', 'inserted 2');
    b.splice(5000, 3);
    b[9990] = 'changed end';
    const t = Date.now();
    const h = diffLines(a, b);
    const ms = Date.now() - t;
    check(a, b, h);
    assert.strictEqual(h.length, 4);
    assert.ok(ms < 300, `took ${ms} ms`);
});

test('10k line files that are completely different stay bounded', () => {
    const a = lines(10000, 'a');
    const b = lines(10000, 'b');
    const t = Date.now();
    const h = diffLines(a, b);
    const ms = Date.now() - t;
    check(a, b, h);
    assert.ok(ms < 1500, `took ${ms} ms`);
});

test('word diff marks the changed words', () => {
    const r = wordDiff('int count = 10;', 'int total = 12;');
    assert.deepStrictEqual(r.a, [[4, 9], [12, 14]]);
    assert.deepStrictEqual(r.b, [[4, 9], [12, 14]]);
    const s = wordDiff('foo(a, b)', 'foo(a, b, c)');
    assert.deepStrictEqual(s.a, []);
    assert.deepStrictEqual(s.b, [[8, 11]]);
    assert.deepStrictEqual(wordDiff('same', 'same'), { a: [], b: [] });
    // blanks between two changed words are joined into one range
    assert.deepStrictEqual(wordDiff('a b c', 'a x y').a, [[2, 5]]);
});

test('word diff over a block maps ranges to lines', () => {
    const r = wordDiffBlock(['alpha beta', 'gamma'], ['alpha BETA', 'gamma', 'delta']);
    assert.deepStrictEqual(r.a, [[[6, 10]], []]);
    assert.deepStrictEqual(r.b, [[[6, 10]], [], [[0, 5]]]);
    assert.strictEqual(wordDiffBlock(['x'.repeat(30000)], ['y']), null);
});

test('CRLF handling', () => {
    assert.deepStrictEqual(splitLines('a\r\nb\r\n'), { lines: ['a', 'b'], eol: 'crlf', finalNewline: true });
    assert.deepStrictEqual(splitLines('a\nb'), { lines: ['a', 'b'], eol: 'lf', finalNewline: false });
    assert.deepStrictEqual(splitLines('a\r\nb\n').eol, 'mixed');
    assert.deepStrictEqual(splitLines(''), { lines: [], eol: 'none', finalNewline: false });
    // only the line separators differ: no hunks, but reported
    const d = diffTexts('a\nb\n', 'a\r\nb\r\n');
    assert.deepStrictEqual(d.hunks, []);
    assert.strictEqual(d.eolA, 'lf');
    assert.strictEqual(d.eolB, 'crlf');
    assert.deepStrictEqual(diffTexts('a\r\nb\r\n', 'a\r\nc\r\n').hunks, [{ aStart: 1, aEnd: 2, bStart: 1, bEnd: 2 }]);
});

test('lineSegments lays syntax tokens over changed ranges', () => {
    // "int n = 42;": keyword 0-3 (color 5, bold), default 3-8, number 8-10 (color 7), default 10-11
    const toks = [0, 5, 2, 3, 1, 0, 8, 7, 0, 10, 1, 0];
    assert.deepStrictEqual(lineSegments(11, [[4, 10]], toks), [
        [0, 3, 5, 2, false],
        [3, 4, 0, 0, false],
        [4, 8, 0, 0, true],
        [8, 10, 7, 0, true],
        [10, 11, 0, 0, false],
    ]);
});

test('lineSegments without tokens or ranges', () => {
    assert.deepStrictEqual(lineSegments(5, [[1, 3]], null), [[0, 1, 0, 0, false], [1, 3, 0, 0, true], [3, 5, 0, 0, false]]);
    assert.deepStrictEqual(lineSegments(5, null, [0, 4, 0]), [[0, 5, 4, 0, false]]);
    assert.deepStrictEqual(lineSegments(0, null, []), []);
    // tokens past the end of the line (the line was cut) are ignored
    assert.deepStrictEqual(lineSegments(3, null, [0, 4, 0, 5, 6, 0]), [[0, 3, 4, 0, false]]);
});
