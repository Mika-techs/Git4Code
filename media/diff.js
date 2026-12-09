'use strict';
// Line and word diff for the diff preview. Plain JS, no DOM, so node tests can require it.
// Lines: common prefix/suffix are trimmed, the rest is Myers (O(ND)) with an edit limit; when the limit is hit
// the range is split at lines that are unique on both sides (patience) and the gaps are diffed again; without
// such anchors the range becomes one replaced block. Hunks use exclusive ends: {aStart, aEnd, bStart, bEnd}.
(function (root) {
    const MAX_EDITS = 2000;
    const MAX_WORD_EDITS = 1000;
    const MAX_WORD_CHARS = 20000;

    /** Splits text into lines without terminators. Reports the line separator style and the final newline. */
    function splitLines(text) {
        if (text === null || text === undefined || text === '') {
            return { lines: [], eol: 'none', finalNewline: false };
        }
        const lines = text.split('\n');
        const finalNewline = lines[lines.length - 1] === '';
        if (finalNewline) {
            lines.pop();
        }
        let crlf = 0;
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i];
            if (l.charCodeAt(l.length - 1) === 13 && (i < lines.length - 1 || finalNewline)) {
                lines[i] = l.slice(0, -1);
                crlf++;
            }
        }
        const terminated = finalNewline ? lines.length : lines.length - 1;
        let eol = 'none';
        if (terminated > 0) {
            eol = crlf === 0 ? 'lf' : (crlf === terminated ? 'crlf' : 'mixed');
        }
        return { lines, eol, finalNewline };
    }

    function intern(a, b) {
        const ids = new Map();
        const map = arr => {
            const out = new Int32Array(arr.length);
            for (let i = 0; i < arr.length; i++) {
                let id = ids.get(arr[i]);
                if (id === undefined) {
                    id = ids.size;
                    ids.set(arr[i], id);
                }
                out[i] = id;
            }
            return out;
        };
        return [map(a), map(b)];
    }

    /**
     * Greedy Myers on a[aLo..aHi) / b[bLo..bHi). Calls match(i, j) for every common element in increasing order.
     * Returns false (without calling match) when more than maxD edits are needed.
     */
    function myers(a, aLo, aHi, b, bLo, bHi, maxD, match) {
        const n = aHi - aLo;
        const m = bHi - bLo;
        const max = Math.min(n + m, maxD);
        const off = max + 1;
        const v = new Int32Array(2 * max + 3);
        const trace = [];
        for (let d = 0; d <= max; d++) {
            trace.push(v.slice(off - d - 1, off + d + 2));
            for (let k = -d; k <= d; k += 2) {
                let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
                let y = x - k;
                while (x < n && y < m && a[aLo + x] === b[bLo + y]) {
                    x++;
                    y++;
                }
                v[off + k] = x;
                if (x >= n && y >= m) {
                    backtrack(trace, d, n, m, aLo, bLo, match);
                    return true;
                }
            }
        }
        return false;
    }

    function backtrack(trace, dEnd, n, m, aLo, bLo, match) {
        const pairs = [];
        let x = n;
        let y = m;
        for (let d = dEnd; d >= 0; d--) {
            const prev = trace[d]; // v before step d; index 0 is k = -d - 1
            const at = k => prev[k + d + 1];
            const k = x - y;
            const prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
            const prevX = d === 0 ? 0 : at(prevK);
            const prevY = d === 0 ? 0 : prevX - prevK;
            while (x > prevX && y > prevY) {
                x--;
                y--;
                pairs.push(x, y);
            }
            x = prevX;
            y = prevY;
        }
        for (let i = pairs.length - 2; i >= 0; i -= 2) {
            match(aLo + pairs[i], bLo + pairs[i + 1]);
        }
    }

    /** Lines unique in both ranges, longest increasing subsequence by position in b. */
    function patienceAnchors(a, aLo, aHi, b, bLo, bHi) {
        const count = new Map(); // id -> [countA, countB, posA, posB]
        for (let i = aLo; i < aHi; i++) {
            const c = count.get(a[i]);
            if (c) {
                c[0]++;
            } else {
                count.set(a[i], [1, 0, i, -1]);
            }
        }
        for (let j = bLo; j < bHi; j++) {
            const c = count.get(b[j]);
            if (c) {
                c[1]++;
                c[3] = j;
            }
        }
        const cand = [];
        for (let i = aLo; i < aHi; i++) {
            const c = count.get(a[i]);
            if (c[0] === 1 && c[1] === 1) {
                cand.push([i, c[3]]);
            }
        }
        if (!cand.length) {
            return [];
        }
        // LIS on b positions (patience sorting)
        const tails = [];
        const prev = new Array(cand.length);
        for (let i = 0; i < cand.length; i++) {
            let lo = 0;
            let hi = tails.length;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (cand[tails[mid]][1] < cand[i][1]) {
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            prev[i] = lo > 0 ? tails[lo - 1] : -1;
            tails[lo] = i;
        }
        const out = [];
        for (let i = tails[tails.length - 1]; i >= 0; i = prev[i]) {
            out.push(cand[i]);
        }
        return out.reverse();
    }

    function diffRange(a, aLo, aHi, b, bLo, bHi, maxD, match) {
        while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) {
            match(aLo++, bLo++);
        }
        let sa = aHi;
        let sb = bHi;
        while (sa > aLo && sb > bLo && a[sa - 1] === b[sb - 1]) {
            sa--;
            sb--;
        }
        if (aLo < sa && bLo < sb && !myers(a, aLo, sa, b, bLo, sb, maxD, match)) {
            const anchors = patienceAnchors(a, aLo, sa, b, bLo, sb);
            let pa = aLo;
            let pb = bLo;
            for (const [i, j] of anchors) {
                diffRange(a, pa, i, b, pb, j, maxD, match);
                match(i, j);
                pa = i + 1;
                pb = j + 1;
            }
            if (anchors.length) {
                diffRange(a, pa, sa, b, pb, sb, maxD, match);
            }
        }
        for (let i = sa, j = sb; i < aHi; i++, j++) {
            match(i, j);
        }
    }

    /** Matched index pairs between two sequences of ints (flat array [i0, j0, i1, j1, ...]). */
    function matchSeq(a, b, maxD) {
        const out = [];
        diffRange(a, 0, a.length, b, 0, b.length, maxD, (i, j) => out.push(i, j));
        return out;
    }

    function hunksFromMatches(pairs, n, m) {
        const hunks = [];
        let pa = 0;
        let pb = 0;
        for (let k = 0; k <= pairs.length; k += 2) {
            const i = k < pairs.length ? pairs[k] : n;
            const j = k < pairs.length ? pairs[k + 1] : m;
            if (i > pa || j > pb) {
                hunks.push({ aStart: pa, aEnd: i, bStart: pb, bEnd: j });
            }
            pa = i + 1;
            pb = j + 1;
        }
        return hunks;
    }

    /** Diff of two line arrays: the changed regions as hunks. */
    function diffLines(a, b, opts) {
        const maxD = (opts && opts.maxEdits) || MAX_EDITS;
        const [ia, ib] = intern(a, b);
        return hunksFromMatches(matchSeq(ia, ib, maxD), a.length, b.length);
    }

    /** Diff of two texts (null = side does not exist). */
    function diffTexts(before, after) {
        const A = splitLines(before);
        const B = splitLines(after);
        return {
            a: A.lines,
            b: B.lines,
            hunks: diffLines(A.lines, B.lines),
            eolA: A.eol,
            eolB: B.eol,
            finalNewlineA: A.finalNewline,
            finalNewlineB: B.finalNewline,
        };
    }

    // ---------- words ----------

    const TOKEN = /[\p{L}\p{N}_]+|[ \t]+|[^\p{L}\p{N}_ \t]/gu;

    function tokenize(lines) {
        // tokens of all lines, '\n' between lines; returns {tok, line, start}
        const tok = [];
        const line = [];
        const start = [];
        lines.forEach((l, li) => {
            if (li > 0) {
                tok.push('\n');
                line.push(li - 1);
                start.push(lines[li - 1].length);
            }
            TOKEN.lastIndex = 0;
            let mt;
            while ((mt = TOKEN.exec(l)) !== null) {
                tok.push(mt[0]);
                line.push(li);
                start.push(mt.index);
            }
        });
        return { tok, line, start };
    }

    function rangesFor(lines, t, matched) {
        const out = lines.map(() => []);
        for (let i = 0; i < t.tok.length; i++) {
            if (matched[i] || t.tok[i] === '\n') {
                continue;
            }
            const r = out[t.line[i]];
            const s = t.start[i];
            const e = s + t.tok[i].length;
            const last = r[r.length - 1];
            // join with the previous range when only blanks separate them
            if (last && /^[ \t]*$/.test(lines[t.line[i]].slice(last[1], s))) {
                last[1] = e;
            } else {
                r.push([s, e]);
            }
        }
        return out;
    }

    /**
     * Intra-line highlights for a changed block: per line of each side the changed character ranges [start, end).
     * Returns null when the block is too large to bother.
     */
    function wordDiffBlock(aLines, bLines) {
        let chars = 0;
        for (const l of aLines) {
            chars += l.length;
        }
        for (const l of bLines) {
            chars += l.length;
        }
        if (chars > MAX_WORD_CHARS) {
            return null;
        }
        const ta = tokenize(aLines);
        const tb = tokenize(bLines);
        const [ia, ib] = intern(ta.tok, tb.tok);
        const ma = new Uint8Array(ia.length);
        const mb = new Uint8Array(ib.length);
        const pairs = [];
        diffRange(ia, 0, ia.length, ib, 0, ib.length, MAX_WORD_EDITS, (i, j) => pairs.push(i, j));
        for (let k = 0; k < pairs.length; k += 2) {
            ma[pairs[k]] = 1;
            mb[pairs[k + 1]] = 1;
        }
        return { a: rangesFor(aLines, ta, ma), b: rangesFor(bLines, tb, mb) };
    }

    /** Intra-line highlights for a pair of lines: {a: [[s, e], ...], b: [[s, e], ...]}. */
    function wordDiff(a, b) {
        const r = wordDiffBlock([a], [b]);
        return r ? { a: r.a[0], b: r.b[0] } : { a: [[0, a.length]], b: [[0, b.length]] };
    }

    /**
     * Splits a line of the given length into pieces for rendering: syntax tokens ([start, color, fontStyle, ...]
     * from src/highlight.js) laid over the changed ranges ([[start, end], ...]).
     * Returns [[start, end, color, fontStyle, changed], ...]; color 0 means the default foreground.
     */
    function lineSegments(len, ranges, toks) {
        const cuts = new Set([0, len]);
        for (const [s, e] of ranges || []) {
            cuts.add(Math.min(s, len));
            cuts.add(Math.min(e, len));
        }
        for (let i = 0; toks && i < toks.length; i += 3) {
            if (toks[i] < len) {
                cuts.add(toks[i]);
            }
        }
        const pos = [...cuts].sort((x, y) => x - y);
        const out = [];
        let t = 0;
        let r = 0;
        for (let i = 0; i + 1 < pos.length; i++) {
            const s = pos[i];
            while (toks && t + 3 < toks.length && toks[t + 3] <= s) {
                t += 3;
            }
            while (ranges && r < ranges.length && ranges[r][1] <= s) {
                r++;
            }
            const tokOn = toks && toks.length && toks[t] <= s;
            const color = tokOn && toks[t + 1] > 1 ? toks[t + 1] : 0;
            const style = tokOn ? toks[t + 2] : 0;
            const changed = !!(ranges && r < ranges.length && ranges[r][0] <= s);
            const last = out[out.length - 1];
            if (last && last[2] === color && last[3] === style && last[4] === changed) {
                last[1] = pos[i + 1];
            } else {
                out.push([s, pos[i + 1], color, style, changed]);
            }
        }
        return out;
    }

    const api = { splitLines, diffLines, diffTexts, wordDiff, wordDiffBlock, lineSegments };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.LineDiff = api;
    }
})(typeof window !== 'undefined' ? window : this);
