'use strict';
// Lane layout for the commit graph. Lanes keep their column for their whole length,
// a freed column is reused by the next new lane.
// Each row gets: col (node column), color, and segments to draw:
//   {x1, y1, x2, y2, color} with x in columns and y in {0: top, 0.5: middle, 1: bottom}.
(function (root) {
    function layout(commits, state) {
        // state lets paging continue the layout: {lanes: [hash|null], colors: [int], nextColor}
        const st = state || { lanes: [], colors: [], nextColor: 0 };
        const lanes = st.lanes;
        const colors = st.colors;
        const rows = [];
        const known = new Set(commits.map(c => c.hash));
        for (const c of commits) {
            const segs = [];
            let col = lanes.indexOf(c.hash);
            const isNewLane = col === -1;
            if (isNewLane) {
                col = lanes.indexOf(null);
                if (col === -1) {
                    col = lanes.length;
                    lanes.push(null);
                }
                colors[col] = st.nextColor++;
            }
            const before = lanes.slice();
            const color = colors[col];
            // lanes arriving from above
            for (let j = 0; j < before.length; j++) {
                const h = before[j];
                if (h === null) {
                    continue;
                }
                if (h === c.hash) {
                    segs.push({ x1: j, y1: 0, x2: col, y2: 0.5, color: colors[j] });
                    if (j !== col) {
                        lanes[j] = null;
                    }
                }
            }
            // place parents
            const parents = c.parents || [];
            lanes[col] = parents.length ? parents[0] : null;
            const out = [];
            if (parents.length) {
                out.push({ col, color });
            }
            for (let p = 1; p < parents.length; p++) {
                const ph = parents[p];
                let k = lanes.indexOf(ph);
                if (k === -1) {
                    k = lanes.indexOf(null);
                    if (k === -1 || k === col) {
                        k = lanes.length;
                        lanes.push(null);
                    }
                    lanes[k] = ph;
                    colors[k] = st.nextColor++;
                }
                out.push({ col: k, color: colors[k] });
            }
            // the first parent may already be on another lane (branch joins there)
            if (parents.length) {
                const other = lanes.findIndex((h, j) => h === parents[0] && j !== col);
                if (other !== -1 && other < col) {
                    lanes[col] = null;
                    out[0] = { col: other, color: colors[other] };
                }
            }
            // pass-through lanes
            for (let j = 0; j < before.length; j++) {
                const h = before[j];
                if (h !== null && h !== c.hash && j !== col) {
                    segs.push({ x1: j, y1: 0, x2: j, y2: 1, color: colors[j] });
                }
            }
            for (const o of out) {
                segs.push({ x1: col, y1: 0.5, x2: o.col, y2: 1, color: o.color });
            }
            while (lanes.length && lanes[lanes.length - 1] === null) {
                lanes.pop();
            }
            let width = Math.max(before.length, lanes.length, col + 1);
            rows.push({ col, color, segs, width, parentMissing: parents.some(p => !known.has(p)) });
        }
        return { rows, state: st };
    }

    const api = { layout };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.GraphLayout = api;
    }
})(typeof window !== 'undefined' ? window : this);
