'use strict';
(function () {
    const vscode = acquireVsCodeApi();

    const ICON = {
        clear: '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6 4.5V2.5h4v2M4.5 4.5l.7 9h5.6l.7-9"/></svg>',
        scroll: '<svg viewBox="0 0 16 16"><path d="M8 2v10M4.5 8.5 8 12l3.5-3.5M3 14h10"/></svg>',
        expand: '<svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg>',
        collapse: '<svg viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"/></svg>',
    };

    const saved = vscode.getState() || {};
    const ui = Object.assign({ autoScroll: true, errorsOnly: false }, saved.ui || {});
    const st = {
        entries: [],
        byId: new Map(), // id -> { entry, node }
        open: new Set(),
        filter: '',
        max: 500,
    };

    const $ = id => document.getElementById(id);

    function persist() {
        vscode.setState({ ui });
    }

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function pad(n, w) {
        return String(n).padStart(w || 2, '0');
    }

    function fmtTime(ms) {
        const d = new Date(ms);
        return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
    }

    function fmtDuration(ms) {
        return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
    }

    $('app').innerHTML = `
<div class="toolbar">
  <span class="icon-btn" id="btnClear" title="Clear">${ICON.clear}</span>
  <span class="icon-btn${ui.autoScroll ? ' on' : ''}" id="btnScroll" title="Scroll to the End">${ICON.scroll}</span>
  <span class="icon-btn" id="btnExpand" title="Expand All">${ICON.expand}</span>
  <span class="icon-btn" id="btnCollapse" title="Collapse All">${ICON.collapse}</span>
  <span class="sep"></span>
  <div class="search"><input id="filter" placeholder="Filter commands and output"></div>
  <span class="toggle${ui.errorsOnly ? ' on' : ''}" id="tErrors" title="Show only failed commands">Errors</span>
  <span class="spacer"></span>
  <span class="count" id="count"></span>
</div>
<div class="scroll console" id="list" tabindex="0"></div>`;

    function failed(e) {
        return !e.running && (e.ok !== undefined ? !e.ok : e.code !== 0);
    }

    function matches(e) {
        if (ui.errorsOnly && !failed(e)) {
            return false;
        }
        if (!st.filter) {
            return true;
        }
        const q = st.filter.toLowerCase();
        return [e.command, e.repo, e.cwd, e.stdout, e.stderr].some(x => x && x.toLowerCase().includes(q));
    }

    function statusHtml(e) {
        if (e.running) {
            return '<span class="st running">running…</span>';
        }
        if (failed(e)) {
            return `<span class="st err">exit ${esc(e.code)}</span>`;
        }
        return e.code === 0 ? '<span class="st ok">✓</span>' : `<span class="st ok" title="Expected exit code">exit ${esc(e.code)}</span>`;
    }

    function buildNode(e) {
        const node = document.createElement('div');
        const hasOut = !e.running && (e.stdout || e.stderr);
        const open = st.open.has(e.id);
        node.className = 'entry' + (failed(e) ? ' failed' : '') + (open ? ' open' : '');
        node.dataset.id = e.id;
        let html = `<div class="line"><span class="tw">${hasOut ? (open ? '▼' : '▶') : ''}</span>`
            + `<span class="time">${fmtTime(e.time)}</span>`
            + `<span class="repo" title="${esc(e.cwd)}">${esc(e.repo)}</span>`
            + `<span class="cmd" title="${esc(e.command)}">${esc(e.command)}</span>`
            + `<span class="dur">${e.running ? '' : fmtDuration(e.duration)}</span>${statusHtml(e)}</div>`;
        if (open && hasOut) {
            if (e.stderr) {
                html += `<pre class="out stderr">${esc(e.stderr)}</pre>`;
            }
            if (e.stdout) {
                html += `<pre class="out stdout">${esc(e.stdout)}</pre>`;
            }
        }
        node.innerHTML = html;
        node.hidden = !matches(e);
        return node;
    }

    function nearBottom() {
        const l = $('list');
        return l.scrollHeight - l.scrollTop - l.clientHeight < 40;
    }

    function scrollEnd() {
        const l = $('list');
        l.scrollTop = l.scrollHeight;
    }

    function updateCount() {
        const shown = st.entries.filter(matches).length;
        const errs = st.entries.filter(failed).length;
        $('count').textContent = `${shown === st.entries.length ? st.entries.length : `${shown} of ${st.entries.length}`} command${st.entries.length === 1 ? '' : 's'}${errs ? ` · ${errs} failed` : ''}`;
    }

    function renderAll() {
        const l = $('list');
        l.innerHTML = '';
        st.byId.clear();
        if (!st.entries.length) {
            l.innerHTML = '<div class="empty">Git commands run by the extension appear here.</div>';
        }
        const frag = document.createDocumentFragment();
        for (const e of st.entries) {
            const node = buildNode(e);
            st.byId.set(e.id, { entry: e, node });
            frag.appendChild(node);
        }
        l.appendChild(frag);
        updateCount();
        if (ui.autoScroll) {
            scrollEnd();
        }
    }

    function upsert(e) {
        const stick = ui.autoScroll && nearBottom();
        const known = st.byId.get(e.id);
        if (known) {
            const idx = st.entries.indexOf(known.entry);
            if (idx >= 0) {
                st.entries[idx] = e;
            }
            const node = buildNode(e);
            known.node.replaceWith(node);
            st.byId.set(e.id, { entry: e, node });
        } else {
            if (!st.entries.length) {
                $('list').innerHTML = '';
            }
            st.entries.push(e);
            const node = buildNode(e);
            st.byId.set(e.id, { entry: e, node });
            $('list').appendChild(node);
            while (st.entries.length > st.max) {
                const old = st.entries.shift();
                const o = st.byId.get(old.id);
                if (o) {
                    o.node.remove();
                    st.byId.delete(old.id);
                }
                st.open.delete(old.id);
            }
        }
        updateCount();
        if (stick) {
            scrollEnd();
        }
    }

    function refilter() {
        for (const { entry, node } of st.byId.values()) {
            node.hidden = !matches(entry);
        }
        updateCount();
    }

    $('list').addEventListener('click', ev => {
        const line = ev.target.closest('.line');
        if (!line || window.getSelection().toString()) {
            return;
        }
        const id = Number(line.parentElement.dataset.id);
        const known = st.byId.get(id);
        if (!known || !(known.entry.stdout || known.entry.stderr)) {
            return;
        }
        if (st.open.has(id)) {
            st.open.delete(id);
        } else {
            st.open.add(id);
        }
        const node = buildNode(known.entry);
        known.node.replaceWith(node);
        known.node = node;
    });
    $('list').addEventListener('scroll', () => {
        // scrolling up pauses auto-scroll; back at the end resumes it
        const want = nearBottom();
        if (want !== ui.autoScroll) {
            ui.autoScroll = want;
            $('btnScroll').classList.toggle('on', want);
            persist();
        }
    });
    $('btnClear').addEventListener('click', () => vscode.postMessage({ type: 'clear' }));
    $('btnScroll').addEventListener('click', () => {
        ui.autoScroll = !ui.autoScroll;
        $('btnScroll').classList.toggle('on', ui.autoScroll);
        persist();
        if (ui.autoScroll) {
            scrollEnd();
        }
    });
    $('btnExpand').addEventListener('click', () => {
        for (const e of st.entries) {
            if (e.stdout || e.stderr) {
                st.open.add(e.id);
            }
        }
        renderAll();
    });
    $('btnCollapse').addEventListener('click', () => {
        st.open.clear();
        renderAll();
    });
    $('filter').addEventListener('input', () => {
        st.filter = $('filter').value;
        refilter();
    });
    $('tErrors').addEventListener('click', () => {
        ui.errorsOnly = !ui.errorsOnly;
        $('tErrors').classList.toggle('on', ui.errorsOnly);
        persist();
        refilter();
    });

    window.addEventListener('message', ev => {
        const m = ev.data;
        if (m.type === 'all') {
            st.entries = (m.entries || []).slice();
            st.max = m.max || st.max;
            st.open.clear();
            renderAll();
        } else if (m.type === 'entry') {
            upsert(m.entry);
        }
    });

    renderAll();
    vscode.postMessage({ type: 'ready' });
})();
