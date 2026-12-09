'use strict';
// Diff preview of the selected file in the changes tree.
// Side-by-side (aligned rows, filler rows for one-sided lines) or unified, virtualized rows, synchronized scrolling.
// Uses window.LineDiff (diff.js). log.js creates it with DiffPreview.create({ui, persist, post, applyLayout}).
(function (root) {
    const ICON = {
        prev: '<svg viewBox="0 0 16 16"><path d="M8 13V3M4 7l4-4 4 4"/></svg>',
        next: '<svg viewBox="0 0 16 16"><path d="M8 3v10M4 9l4 4 4-4"/></svg>',
        unified: '<svg viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11"/><path d="M5 6h6M5 10h6"/></svg>',
        open: '<svg viewBox="0 0 16 16"><path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M12 9.5v4H2.5V4h4"/></svg>',
        close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    };
    const OVERSCAN = 30;

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function short(ref) {
        return ref ? ref.slice(0, 8) : '';
    }

    function changeKey(ch) {
        return JSON.stringify([ch.path, ch.before, ch.after]);
    }

    function textWidth(lines) {
        let max = 0;
        for (const l of lines) {
            let w = l.length;
            if (l.indexOf('\t') >= 0) {
                w += 3 * (l.split('\t').length - 1);
            }
            if (w > max) {
                max = w;
            }
        }
        return max;
    }

    const FONT_STYLE = [[1, 'dv-i'], [2, 'dv-b'], [4, 'dv-u'], [8, 'dv-s']];

    /** Line content with the syntax colors (toks) and the changed character ranges (cls 'ins' / 'del'). */
    function lineHtml(text, ranges, cls, toks) {
        if ((!ranges || !ranges.length) && (!toks || !toks.length)) {
            return esc(text);
        }
        let out = '';
        for (const [s, e, color, style, changed] of root.LineDiff.lineSegments(text.length, ranges, toks)) {
            const c = [];
            if (color) {
                c.push('dv-c' + color);
            }
            for (const [bit, name] of FONT_STYLE) {
                if (style & bit) {
                    c.push(name);
                }
            }
            if (changed) {
                c.push('dv-w', cls);
            }
            const t = esc(text.slice(s, e));
            out += c.length ? `<span class="${c.join(' ')}">${t}</span>` : t;
        }
        return out;
    }

    // one rule per color of the theme; the classes are what lineHtml puts on the tokens
    function colorCss(colors) {
        let css = '';
        (colors || []).forEach((c, i) => {
            if (i > 1 && /^#[0-9a-f]{3,8}$/i.test(c)) {
                css += `.dv .dv-c${i}{color:${c}}`;
            }
        });
        return css;
    }

    function create(opts) {
        const ui = opts.ui;
        const defaults = { showDiffPreview: true, previewPos: 'right', previewWidth: 520, previewHeight: 280, previewUnified: false };
        for (const k in defaults) {
            if (ui[k] === undefined) {
                ui[k] = defaults[k];
            }
        }

        const split = document.createElement('div');
        split.id = 'previewSplit';
        const pane = document.createElement('div');
        pane.id = 'previewPane';
        pane.className = 'pane dv';
        pane.tabIndex = 0;
        pane.innerHTML = `
<div class="pane-header dv-head">
  <span class="title dv-title"></span><span class="dv-count"></span>
  <span class="icon-btn" data-a="prev" title="Previous Difference (Shift+F7)">${ICON.prev}</span>
  <span class="icon-btn" data-a="next" title="Next Difference (F7)">${ICON.next}</span>
  <span class="icon-btn" data-a="unified" title="Unified Viewer">${ICON.unified}</span>
  <span class="icon-btn" data-a="open" title="Open in Editor (Ctrl+D)">${ICON.open}</span>
  <span class="icon-btn" data-a="close" title="Hide Diff Preview">${ICON.close}</span>
</div>
<div class="dv-note"></div>
<div class="dv-body"></div>`;
        const q = s => pane.querySelector(s);
        const body = q('.dv-body');

        const st = {
            wanted: [],       // selected changes
            key: null,        // key of the change shown / requested
            change: null,
            req: 0,
            timer: null,
            diff: null,       // LineDiff.diffTexts result
            rows: null,       // [{l, r, k: 'eq'|'mod'|'del'|'ins', h}]
            hunkRows: [],
            cur: -1,          // current difference
            inline: new Map(),
            hl: null,         // syntax tokens {a: [...], b: [...]} per line, from the 'fileHighlight' message
            scrollers: [],
            lh: 18,
            message: '',
        };

        function visible() {
            return ui.showDiffPreview && ui.showDetails !== false;
        }

        // ---------- layout ----------
        function layout() {
            const main = document.getElementById('main');
            const app = document.getElementById('app');
            if (!main || !app) {
                return;
            }
            // a narrow panel has no room for a preview beside the log: put it below instead, and in a
            // panel that is also low, leave it out so the log stays usable
            const mode = fitMode();
            const right = mode === 'right';
            split.className = right ? 'splitter' : 'hsplitter';
            if (right) {
                if (pane.parentNode !== main) {
                    main.appendChild(split);
                    main.appendChild(pane);
                }
                pane.style.width = ui.previewWidth + 'px';
                pane.style.height = '';
            } else {
                if (pane.parentNode !== app) {
                    main.after(split, pane);
                }
                pane.style.height = Math.min(ui.previewHeight, Math.floor(window.innerHeight * 0.45)) + 'px';
                pane.style.width = '';
            }
            const show = visible() && mode !== 'none';
            split.style.display = show ? '' : 'none';
            pane.style.display = show ? '' : 'none';
            q('[data-a="unified"]').classList.toggle('on', !!ui.previewUnified);
            if (show) {
                load();
                requestAnimationFrame(renderWindows);
            }
        }

        function fitMode() {
            if (ui.previewPos !== 'bottom' && window.innerWidth >= 1700) {
                return 'right';
            }
            return window.innerHeight >= 520 ? 'bottom' : 'none';
        }

        let lastMode = null;
        window.addEventListener('resize', () => {
            const m = fitMode();
            if (m !== lastMode) {
                lastMode = m;
                layout();
            }
        });

        split.addEventListener('mousedown', e => {
            e.preventDefault();
            split.classList.add('drag');
            const move = ev => {
                if (pane.parentNode === document.getElementById('main')) {
                    const r = document.getElementById('main').getBoundingClientRect();
                    ui.previewWidth = Math.round(Math.max(200, Math.min(r.right - ev.clientX, window.innerWidth * 0.75)));
                    pane.style.width = ui.previewWidth + 'px';
                } else {
                    const r = document.getElementById('app').getBoundingClientRect();
                    ui.previewHeight = Math.round(Math.max(80, Math.min(r.bottom - ev.clientY, window.innerHeight * 0.8)));
                    pane.style.height = ui.previewHeight + 'px';
                }
                renderWindows();
            };
            const up = () => {
                split.classList.remove('drag');
                window.removeEventListener('mousemove', move);
                window.removeEventListener('mouseup', up);
                opts.persist();
                if (opts.applyLayout) {
                    opts.applyLayout();
                }
            };
            window.addEventListener('mousemove', move);
            window.addEventListener('mouseup', up);
        });

        // ---------- selection / loading ----------
        function select(changes) {
            st.wanted = changes || [];
            if (visible()) {
                load();
            }
        }

        function load() {
            const ch = st.wanted.length === 1 ? st.wanted[0] : null;
            const key = ch ? changeKey(ch) : (st.wanted.length ? 'multi' : 'none');
            if (key === st.key) {
                return;
            }
            st.key = key;
            st.change = ch;
            st.req++;
            clearTimeout(st.timer);
            if (!ch) {
                showMessage(st.wanted.length > 1 ? `${st.wanted.length} files selected` : 'Select a file to see its diff');
                return;
            }
            renderHeader();
            const req = st.req;
            // short delay so that arrowing through the tree does not load every file
            st.timer = setTimeout(() => {
                if (req === st.req) {
                    opts.post({ type: 'loadFileDiff', change: ch, requestId: req });
                }
            }, 60);
            setTimeout(() => {
                if (req === st.req && !st.diff && !st.message) {
                    body.innerHTML = '<div class="empty">Loading…</div>';
                }
            }, 250);
            st.diff = null;
            st.message = '';
        }

        function onMessage(m) {
            if (m.requestId !== st.req) {
                return;
            }
            if (m.type === 'fileHighlight') {
                return onHighlight(m);
            }
            if (m.error) {
                return showMessage(m.error, true);
            }
            if (m.tooLarge) {
                return showMessage('File is too large for the diff preview', true);
            }
            if (m.binary) {
                return showMessage('Binary file. Use Open in Editor to compare.', true);
            }
            st.diff = root.LineDiff.diffTexts(m.before, m.after);
            st.diff.hasA = m.before !== null;
            st.diff.hasB = m.after !== null;
            st.inline = new Map();
            st.hl = null;
            st.rows = null;
            st.cur = st.diff.hunks.length ? 0 : -1;
            render(true);
        }

        let colorStyle = null;

        function onHighlight(m) {
            if (!st.diff) {
                return;
            }
            if (!colorStyle) {
                colorStyle = document.createElement('style');
                document.head.appendChild(colorStyle);
            }
            colorStyle.textContent = colorCss(m.colors);
            st.hl = { a: m.a || [], b: m.b || [] };
            renderWindows(true);
        }

        function showMessage(text, keepHeader) {
            st.diff = null;
            st.rows = null;
            st.message = text;
            st.scrollers = [];
            if (!keepHeader) {
                st.change = null;
            }
            renderHeader();
            q('.dv-note').textContent = '';
            body.innerHTML = `<div class="empty">${esc(text)}</div>`;
        }

        // ---------- header ----------
        function renderHeader() {
            const ch = st.change;
            const title = q('.dv-title');
            if (!ch) {
                title.innerHTML = 'Diff Preview';
                q('.dv-count').textContent = '';
            } else {
                const i = ch.path.lastIndexOf('/');
                const name = ch.path.slice(i + 1);
                const dir = i >= 0 ? ch.path.slice(0, i) : '';
                const ren = ch.oldPath && ch.oldPath !== ch.path ? `<span class="dv-dir">← ${esc(ch.oldPath)}</span>` : '';
                title.innerHTML = `<span class="status-${esc(ch.status)}">${esc(name)}</span> <span class="dv-dir">${esc(dir)}</span>${ren}`;
                title.title = ch.path;
                const n = st.diff ? st.diff.hunks.length : 0;
                q('.dv-count').textContent = !st.diff ? '' : (n === 0 ? 'No differences' : (st.cur >= 0 ? `${st.cur + 1} of ${n}` : `${n}`) + ` difference${n === 1 ? '' : 's'}`);
            }
            const has = !!(st.diff && st.diff.hunks.length);
            q('[data-a="prev"]').classList.toggle('disabled', !has || st.cur <= 0);
            q('[data-a="next"]').classList.toggle('disabled', !has || st.cur >= st.diff.hunks.length - 1);
            q('[data-a="open"]').classList.toggle('disabled', !ch);
        }

        function renderNote() {
            const d = st.diff;
            const notes = [];
            const eolName = { lf: 'LF', crlf: 'CRLF', mixed: 'mixed' };
            if (d.hasA && d.hasB && d.eolA !== d.eolB && eolName[d.eolA] && eolName[d.eolB]) {
                notes.push(`Line separators differ: ${eolName[d.eolA]} → ${eolName[d.eolB]}`);
            }
            if (d.hasA && d.hasB && d.a.length && d.b.length && d.finalNewlineA !== d.finalNewlineB) {
                notes.push(d.finalNewlineB ? 'Newline at end of file added' : 'No newline at end of file');
            }
            if (!d.hunks.length && !notes.length) {
                notes.push('Contents are identical');
            }
            q('.dv-note').textContent = notes.join(' · ');
        }

        // ---------- rows ----------
        function buildRows() {
            const d = st.diff;
            const unified = !!ui.previewUnified;
            const rows = [];
            const hunkRows = [];
            let pa = 0;
            let pb = 0;
            const equal = (to) => {
                while (pa < to) {
                    rows.push({ l: pa++, r: pb++, k: 'eq', h: -1 });
                }
            };
            d.hunks.forEach((h, hi) => {
                equal(h.aStart);
                hunkRows.push(rows.length);
                const na = h.aEnd - h.aStart;
                const nb = h.bEnd - h.bStart;
                if (unified) {
                    for (let i = 0; i < na; i++) {
                        rows.push({ l: h.aStart + i, r: -1, k: 'del', h: hi, o: i });
                    }
                    for (let i = 0; i < nb; i++) {
                        rows.push({ l: -1, r: h.bStart + i, k: 'ins', h: hi, o: i });
                    }
                    if (!na && !nb) {
                        rows.push({ l: -1, r: -1, k: 'eq', h: hi });
                    }
                } else {
                    const k = na && nb ? 'mod' : (na ? 'del' : 'ins');
                    for (let i = 0; i < Math.max(na, nb); i++) {
                        rows.push({ l: i < na ? h.aStart + i : -1, r: i < nb ? h.bStart + i : -1, k, h: hi, o: i });
                    }
                }
                pa = h.aEnd;
                pb = h.bEnd;
            });
            equal(d.a.length);
            st.rows = rows;
            st.hunkRows = hunkRows;
        }

        function inlineFor(hi) {
            if (!st.inline.has(hi)) {
                const h = st.diff.hunks[hi];
                let r = null;
                if (h.aEnd > h.aStart && h.bEnd > h.bStart && h.aEnd - h.aStart <= 500 && h.bEnd - h.bStart <= 500) {
                    r = root.LineDiff.wordDiffBlock(st.diff.a.slice(h.aStart, h.aEnd), st.diff.b.slice(h.bStart, h.bEnd));
                }
                st.inline.set(hi, r);
            }
            return st.inline.get(hi);
        }

        // side: 'a' | 'b' | 'u' (unified)
        function rowHtml(row, side) {
            const d = st.diff;
            if (side === 'u') {
                const del = row.k === 'del';
                const ins = row.k === 'ins';
                const text = del ? d.a[row.l] : (row.r >= 0 ? d.b[row.r] : '');
                const w = row.h >= 0 ? inlineFor(row.h) : null;
                const ranges = w ? (del ? w.a[row.o] : (ins ? w.b[row.o] : null)) : null;
                const nl = row.l >= 0 ? row.l + 1 : '';
                const nr = row.r >= 0 ? row.r + 1 : '';
                const toks = st.hl && (del ? st.hl.a[row.l] : (row.r >= 0 ? st.hl.b[row.r] : null));
                return `<div class="dv-row ${row.k}"><span class="dv-ln"><span>${nl}</span><span>${nr}</span></span><span class="dv-tx">${lineHtml(text, ranges, del ? 'del' : 'ins', toks)}</span></div>`;
            }
            const idx = side === 'a' ? row.l : row.r;
            if (idx < 0) {
                return '<div class="dv-row filler"><span class="dv-ln"></span><span class="dv-tx"></span></div>';
            }
            const lines = side === 'a' ? d.a : d.b;
            let cls = 'eq';
            let ranges = null;
            if (row.k !== 'eq') {
                cls = side === 'a' ? 'del' : 'ins';
                if (row.k === 'mod') {
                    const w = inlineFor(row.h);
                    ranges = w ? (side === 'a' ? w.a : w.b)[idx - (side === 'a' ? d.hunks[row.h].aStart : d.hunks[row.h].bStart)] : null;
                }
            }
            const toks = st.hl && (side === 'a' ? st.hl.a : st.hl.b)[idx];
            return `<div class="dv-row ${cls}"><span class="dv-ln">${idx + 1}</span><span class="dv-tx">${lineHtml(lines[idx], ranges, cls, toks)}</span></div>`;
        }

        // ---------- rendering ----------
        function makeScroller(side, lines, gutterCh) {
            const el = document.createElement('div');
            el.className = 'dv-scroll dv-' + side;
            el.style.setProperty('--gutter', gutterCh + 'ch');
            el.innerHTML = '<div class="dv-sizer"><div class="dv-win"></div></div>';
            const sizer = el.firstChild;
            sizer.style.height = (st.rows.length * st.lh) + 'px';
            sizer.style.width = `calc(${textWidth(lines) + 4}ch + ${gutterCh}ch + 24px)`;
            const sc = { side, el, win: sizer.firstChild, first: -1, last: -1 };
            el.addEventListener('scroll', () => {
                for (const o of st.scrollers) {
                    if (o !== sc && o.el.scrollTop !== el.scrollTop) {
                        o.el.scrollTop = el.scrollTop;
                    }
                }
                renderWindow(sc);
            });
            return sc;
        }

        function measureLineHeight() {
            const probe = document.createElement('div');
            probe.className = 'dv-row';
            probe.style.cssText = 'position:absolute;visibility:hidden';
            probe.innerHTML = '<span class="dv-tx">Xg</span>';
            body.appendChild(probe);
            const h = probe.getBoundingClientRect().height;
            probe.remove();
            return h > 4 ? Math.ceil(h) : 18;
        }

        function render(scrollToFirst) {
            renderHeader();
            const d = st.diff;
            if (!d) {
                return;
            }
            renderNote();
            buildRows();
            body.innerHTML = '';
            body.style.removeProperty('--dv-lh');
            st.lh = measureLineHeight();
            body.style.setProperty('--dv-lh', st.lh + 'px');
            const digits = String(Math.max(d.a.length, d.b.length, 1)).length;
            if (ui.previewUnified) {
                body.className = 'dv-body unified';
                st.scrollers = [makeScroller('u', d.a.concat(d.b), 2 * digits + 3)];
            } else {
                body.className = 'dv-body split';
                st.scrollers = [makeScroller('a', d.a, digits + 2), makeScroller('b', d.b, digits + 2)];
            }
            for (const s of st.scrollers) {
                body.appendChild(s.el);
            }
            if (scrollToFirst && st.cur >= 0) {
                goTo(st.cur);
            } else {
                renderWindows();
            }
        }

        function renderWindow(sc) {
            if (!st.rows) {
                return;
            }
            const h = sc.el.clientHeight || 400;
            const top = Math.floor(sc.el.scrollTop / st.lh);
            const first = Math.max(0, top - OVERSCAN);
            const last = Math.min(st.rows.length, top + Math.ceil(h / st.lh) + OVERSCAN);
            if (first === sc.first && last === sc.last) {
                return;
            }
            sc.first = first;
            sc.last = last;
            let html = '';
            for (let i = first; i < last; i++) {
                const row = st.rows[i];
                const cur = row.h >= 0 && row.h === st.cur ? ' cur' : '';
                html += cur ? rowHtml(row, sc.side).replace('class="dv-row ', 'class="dv-row cur ') : rowHtml(row, sc.side);
            }
            sc.win.style.top = (first * st.lh) + 'px';
            sc.win.innerHTML = html;
        }

        function renderWindows(force) {
            for (const s of st.scrollers) {
                if (force) {
                    s.first = -1;
                }
                renderWindow(s);
            }
        }

        // ---------- navigation ----------
        function goTo(hi) {
            if (!st.diff || hi < 0 || hi >= st.hunkRows.length) {
                return;
            }
            st.cur = hi;
            renderHeader();
            const sc = st.scrollers[st.scrollers.length - 1];
            if (sc) {
                const view = sc.el.clientHeight || 400;
                const y = Math.max(0, st.hunkRows[hi] * st.lh - view / 3);
                for (const s of st.scrollers) {
                    s.el.scrollTop = y;
                }
            }
            renderWindows(true);
        }

        function action(a) {
            switch (a) {
                case 'prev':
                    goTo(st.cur - 1);
                    break;
                case 'next':
                    goTo(st.cur + 1);
                    break;
                case 'unified':
                    ui.previewUnified = !ui.previewUnified;
                    opts.persist();
                    q('[data-a="unified"]').classList.toggle('on', ui.previewUnified);
                    render(false);
                    goTo(st.cur);
                    break;
                case 'open':
                    if (st.change) {
                        opts.post({ type: 'openDiff', change: st.change });
                    }
                    break;
                case 'close':
                    setShown(false);
                    break;
            }
        }

        q('.dv-head').addEventListener('click', e => {
            const b = e.target.closest('.icon-btn');
            if (b && !b.classList.contains('disabled')) {
                action(b.dataset.a);
            }
        });
        pane.addEventListener('keydown', e => {
            const ctrl = e.ctrlKey || e.metaKey;
            if (e.key === 'F7') {
                e.preventDefault();
                action(e.shiftKey ? 'prev' : 'next');
            } else if (ctrl && (e.key === 'd' || e.key === 'D')) {
                e.preventDefault();
                action('open');
            }
        });
        pane.addEventListener('dblclick', e => {
            if (!e.target.closest('.dv-head') && st.change) {
                action('open');
            }
        });
        if (typeof ResizeObserver !== 'undefined') {
            new ResizeObserver(() => renderWindows()).observe(body);
        }

        function after() {
            opts.persist();
            if (opts.applyLayout) {
                opts.applyLayout();
            } else {
                layout();
            }
            if (opts.onChange) {
                opts.onChange();
            }
        }

        /** Shows or hides the preview (the toolbar toggle, the header close button and the View Options menu). */
        function setShown(show) {
            ui.showDiffPreview = !!show;
            after();
        }

        function menuItems() {
            return [
                { label: 'Show Diff Preview', checked: ui.showDiffPreview, action: () => setShown(!ui.showDiffPreview) },
                { label: 'Diff Preview: Right', checked: ui.previewPos !== 'bottom', enabled: ui.showDiffPreview, action: () => { ui.previewPos = 'right'; after(); } },
                { label: 'Diff Preview: Bottom', checked: ui.previewPos === 'bottom', enabled: ui.showDiffPreview, action: () => { ui.previewPos = 'bottom'; after(); } },
            ];
        }

        showMessage('Select a file to see its diff');
        st.key = 'none';
        return { layout, select, onMessage, menuItems, setShown, isShown: () => !!ui.showDiffPreview, element: pane };
    }

    root.DiffPreview = { create };
})(typeof window !== 'undefined' ? window : this);
