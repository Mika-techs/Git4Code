'use strict';
// Visual post-processing of the lane layout (graph.js):
//  - long edges: an edge that passes LONG_EDGE rows or more without a commit is cut ("Show Long Edges" off).
//    Only a short stub with an arrow head stays at both ends, so its column is free in between.
//  - compaction: per row, columns without anything to draw are dropped, so lanes shift left as soon as
//    a column frees up. Lanes that change column are drawn as a bend.
// Input rows come from GraphLayout.layout (whole loaded log, pages concatenated); the result has the same
// shape ({col, color, segs, width, parentMissing}) plus arrows: [{x, y, dir: 'up'|'down', color, target}].
(function (root) {
    const LONG_EDGE = 30;
    const VISIBLE = 1;
    const STUB_DOWN = 0.6; // the upper stub ends here, arrow pointing down
    const STUB_UP = 0.4; // the lower stub starts here, arrow pointing up

    function isPassThrough(g) {
        return g.x1 === g.x2 && g.y1 === 0 && g.y2 === 1;
    }

    /** Columns passing through each row: [Map(column -> color)]. */
    function passColumns(rows) {
        return rows.map(r => {
            const m = new Map();
            for (const g of r.segs) {
                if (isPassThrough(g)) {
                    m.set(g.x1, g.color);
                }
            }
            return m;
        });
    }

    /**
     * Runs of pass-through segments per column: [{x, start, end, color, open, down, up}] (end inclusive).
     * A row where another edge joins the lane (it ends at the bottom of that column) breaks the run, so the
     * join stays visible. down/up: rows where the lane ends below (a commit, -1 when not loaded) and starts above.
     */
    function passRuns(rows) {
        const pass = passColumns(rows);
        const runs = [];
        const active = new Map(); // column -> run
        for (let i = 0; i < rows.length; i++) {
            const here = new Map(pass[i]);
            for (const g of rows[i].segs) {
                if (!isPassThrough(g) && g.y2 === 1) {
                    here.delete(g.x2); // junction
                }
            }
            for (const [x, run] of active) {
                if (!here.has(x)) {
                    run.end = i - 1;
                    runs.push(run);
                    active.delete(x);
                }
            }
            for (const [x, color] of here) {
                if (!active.has(x)) {
                    active.set(x, { x, start: i, end: -1, color, open: false });
                }
            }
        }
        for (const run of active.values()) {
            run.end = rows.length - 1;
            run.open = true; // its parent is not in the loaded rows (yet)
            runs.push(run);
        }
        for (const run of runs) {
            let d = run.end + 1;
            while (d < rows.length && pass[d].has(run.x)) {
                d++;
            }
            run.down = d < rows.length ? d : -1;
            let u = run.start - 1;
            while (u >= 0 && pass[u].has(run.x)) {
                u--;
            }
            run.up = u;
        }
        return runs;
    }

    /**
     * options: {longEdges: boolean (default false = cut them), longEdge: rows (default 30)}
     * Returns new rows; the input rows are not changed.
     */
    function view(rows, options) {
        const opts = options || {};
        const longEdge = opts.longEdge || LONG_EDGE;
        const n = rows.length;
        // per row: segments to draw and arrows, still in layout columns
        const segs = rows.map(r => r.segs.slice());
        const arrows = rows.map(() => []);
        if (!opts.longEdges) {
            for (const run of passRuns(rows)) {
                const len = run.end - run.start + 1;
                if (len < longEdge) {
                    continue;
                }
                const hideFrom = run.start + VISIBLE;
                const hideTo = run.open ? run.end : run.end - VISIBLE;
                for (let i = hideFrom; i <= hideTo; i++) {
                    segs[i] = segs[i].filter(g => !(isPassThrough(g) && g.x1 === run.x));
                }
                // upper stub: the edge leaves its commit and ends in an arrow
                const up = run.start + VISIBLE - 1;
                segs[up] = segs[up].map(g => (isPassThrough(g) && g.x1 === run.x ? { x1: g.x1, y1: 0, x2: g.x2, y2: STUB_DOWN, color: g.color } : g));
                arrows[up].push({ x: run.x, y: STUB_DOWN, dir: 'down', color: run.color, target: run.down });
                if (!run.open) {
                    const lo = run.end - VISIBLE + 1;
                    segs[lo] = segs[lo].map(g => (isPassThrough(g) && g.x1 === run.x ? { x1: g.x1, y1: STUB_UP, x2: g.x2, y2: 1, color: g.color } : g));
                    arrows[lo].push({ x: run.x, y: STUB_UP, dir: 'up', color: run.color, target: run.up });
                }
            }
        }
        // columns in use at each boundary between rows (b = top of row b) and in the middle of each row
        const top = rows.map(() => new Set());
        const bottom = rows.map(() => new Set());
        for (let i = 0; i < n; i++) {
            for (const g of segs[i]) {
                for (const [x, y] of [[g.x1, g.y1], [g.x2, g.y2]]) {
                    if (y === 0) {
                        top[i].add(x);
                    } else if (y === 1) {
                        bottom[i].add(x);
                    }
                }
            }
        }
        const rank = set => {
            const m = new Map();
            [...set].sort((a, b) => a - b).forEach((x, k) => m.set(x, k));
            return m;
        };
        const boundaries = [];
        for (let b = 0; b <= n; b++) {
            const s = new Set(b < n ? top[b] : []);
            if (b > 0) {
                for (const x of bottom[b - 1]) {
                    s.add(x);
                }
            }
            boundaries.push(rank(s));
        }
        const out = [];
        for (let i = 0; i < n; i++) {
            const r = rows[i];
            const above = boundaries[i];
            const below = boundaries[i + 1];
            const midSet = new Set([...above.keys(), ...below.keys(), r.col]);
            for (const g of segs[i]) {
                for (const [x, y] of [[g.x1, g.y1], [g.x2, g.y2]]) {
                    if (y !== 0 && y !== 1) {
                        midSet.add(x);
                    }
                }
            }
            const mid = rank(midSet);
            const map = (x, y) => (y === 0 ? above : y === 1 ? below : mid).get(x);
            out.push({
                col: mid.get(r.col),
                color: r.color,
                segs: segs[i].map(g => ({ x1: map(g.x1, g.y1), y1: g.y1, x2: map(g.x2, g.y2), y2: g.y2, color: g.color })),
                arrows: arrows[i].map(a => ({ x: mid.get(a.x), y: a.y, dir: a.dir, color: a.color, target: a.target })),
                width: Math.max(1, midSet.size),
                parentMissing: r.parentMissing,
            });
        }
        return out;
    }

    const api = { view, passRuns, LONG_EDGE };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.GraphView = api;
    }
})(typeof window !== 'undefined' ? window : this);
