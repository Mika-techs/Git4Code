'use strict';
(function () {
    const vscode = acquireVsCodeApi();

    const ICON = {
        refresh: '<svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3"/></svg>',
        stash: '<svg viewBox="0 0 16 16"><path d="M2.5 9.5v4h11v-4M8 2v8M5 7l3 3 3-3"/></svg>',
        apply: '<svg viewBox="0 0 16 16"><path d="M2.5 6.5v-4h11v4M8 14V6M5 9l3-3 3 3"/></svg>',
        pop: '<svg viewBox="0 0 16 16"><path d="M2.5 6.5v-4h11v4M8 14V6M5 9l3-3 3 3M3 14h3"/></svg>',
        drop: '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6 4.5V2.5h4v2M4.5 4.5l.7 9h5.6l.7-9"/></svg>',
        branch: '<svg viewBox="0 0 16 16"><circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4"/></svg>',
        clear: '<svg viewBox="0 0 16 16"><path d="M3 3l10 10M13 3L3 13"/></svg>',
        index: '<svg viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11"/><path d="M5 8l2 2 4-4"/></svg>',
        folder: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-icon-foreground)"><path d="M1.5 3.5h5l1.5 1.5h6.5v8h-13z"/></svg>',
        file: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-icon-foreground)"><path d="M3.5 1.5h6l3 3v10h-9z"/><path d="M9.5 1.5v3h3"/></svg>',
        diff: '<svg viewBox="0 0 16 16"><path d="M5 2v8M1 6h8M7 14h8"/></svg>',
        tree: '<svg viewBox="0 0 16 16"><path d="M2 3h5M4 3v10h4M4 8h4"/><rect x="9" y="6.5" width="5" height="3"/><rect x="9" y="11.5" width="5" height="3"/></svg>',
        expand: '<svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg>',
        collapse: '<svg viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"/></svg>',
    };

    const saved = vscode.getState() || {};
    const ui = Object.assign({ listWidth: 0.5, groupByDir: true, reinstateIndex: false }, saved.ui || {});
    const st = {
        repo: null,
        repoName: '',
        stashes: [],
        sel: null, // hash of the selected stash
        changes: [],
        changeSel: new Set(),
        collapsedDirs: new Set(),
        req: 0,
        busy: false,
    };

    const $ = id => document.getElementById(id);

    function persist() {
        vscode.setState({ ui });
    }

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function el(tag, attrs, html) {
        const e = document.createElement(tag);
        for (const k in attrs || {}) {
            if (k === 'class') {
                e.className = attrs[k];
            } else {
                e.setAttribute(k, attrs[k]);
            }
        }
        if (html !== undefined) {
            e.innerHTML = html;
        }
        return e;
    }

    function pad(n) {
        return n < 10 ? '0' + n : '' + n;
    }

    function fmtDate(sec) {
        const d = new Date(sec * 1000);
        const now = new Date();
        const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
        const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
        if (sameDay(d, now)) {
            return `Today ${time}`;
        }
        const y = new Date(now);
        y.setDate(now.getDate() - 1);
        if (sameDay(d, y)) {
            return `Yesterday ${time}`;
        }
        return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}, ${time}`;
    }

    // ---------- layout ----------

    $('app').innerHTML = `
<div class="toolbar" id="toolbar">
  <span class="icon-btn" data-act="refresh" title="Refresh">${ICON.refresh}</span>
  <span class="icon-btn" data-act="stash" title="Stash Changes…">${ICON.stash}</span>
  <span class="sep"></span>
  <span class="icon-btn needs-sel" data-act="apply" title="Apply">${ICON.apply}</span>
  <span class="icon-btn needs-sel" data-act="pop" title="Pop">${ICON.pop}</span>
  <span class="icon-btn needs-sel" data-act="branch" title="Unstash as Branch…">${ICON.branch}</span>
  <span class="icon-btn needs-sel" data-act="drop" title="Drop (Delete)">${ICON.drop}</span>
  <span class="icon-btn" data-act="clear" title="Clear All Stashes">${ICON.clear}</span>
  <span class="sep"></span>
  <span class="chip${ui.reinstateIndex ? ' active' : ''}" id="tIndex" title="Apply and Pop also restore the staged state (--index)">${ICON.index}<span class="v">Reinstate index</span></span>
  <span class="spacer"></span>
  <span class="repo-name" id="repoName"></span>
</div>
<div class="main" id="main">
  <div class="busy" id="busy" hidden></div>
  <div class="pane" id="listPane">
    <div class="stash-head"><div class="s-ref">Stash</div><div class="s-msg">Message</div><div class="s-branch">Branch</div><div class="s-date">Date</div></div>
    <div class="scroll" id="list" tabindex="0"></div>
  </div>
  <div class="splitter" id="split1"></div>
  <div class="pane" id="changesPane" style="flex:1">
    <div class="pane-header"><span class="title" id="changesTitle">Changes</span>
      <span class="icon-btn" id="btnShowDiff" title="Show Diff (Ctrl+D)">${ICON.diff}</span>
      <span class="icon-btn${ui.groupByDir ? ' on' : ''}" id="btnGroup" title="Group by Directory">${ICON.tree}</span>
      <span class="icon-btn" id="btnExpand" title="Expand All">${ICON.expand}</span>
      <span class="icon-btn" id="btnCollapse" title="Collapse All">${ICON.collapse}</span>
    </div>
    <div class="scroll" id="changes" tabindex="0"></div>
  </div>
</div>`;

    function applyLayout() {
        $('listPane').style.width = Math.round(ui.listWidth * 100) + '%';
    }
    applyLayout();

    $('split1').addEventListener('mousedown', e => {
        e.preventDefault();
        const s = $('split1');
        s.classList.add('drag');
        const move = ev => {
            ui.listWidth = Math.max(0.15, Math.min(0.85, ev.clientX / window.innerWidth));
            applyLayout();
        };
        const up = () => {
            s.classList.remove('drag');
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
            persist();
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
    });

    for (const id of ['list', 'changes']) {
        const p = $(id);
        p.addEventListener('focus', () => p.classList.add('focused'));
        p.addEventListener('blur', () => p.classList.remove('focused'));
    }

    // ---------- context menu ----------

    let openMenuEl = null;
    function closeMenu() {
        if (openMenuEl) {
            openMenuEl.remove();
            openMenuEl = null;
        }
    }

    /** items: {label, action, enabled=true, kb} | '-' */
    function showMenu(items, x, y) {
        closeMenu();
        const m = el('div', { class: 'menu' });
        for (const it of items) {
            if (it === '-') {
                m.appendChild(el('div', { class: 'msep' }));
                continue;
            }
            const en = it.enabled !== false;
            const row = el('div', { class: 'item' + (en ? '' : ' disabled') },
                `<span class="chk">${it.checked ? '✓' : ''}</span><span class="lbl">${esc(it.label)}</span>${it.kb ? `<span class="kb">${esc(it.kb)}</span>` : ''}`);
            if (en) {
                row.addEventListener('mousedown', e => e.preventDefault());
                row.addEventListener('click', () => {
                    closeMenu();
                    it.action();
                });
            }
            m.appendChild(row);
        }
        document.body.appendChild(m);
        const r = m.getBoundingClientRect();
        m.style.left = Math.max(2, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
        m.style.top = Math.max(2, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
        openMenuEl = m;
        m.tabIndex = -1;
        setTimeout(() => m.focus(), 0);
        m.addEventListener('keydown', e => {
            const its = [...m.querySelectorAll('.item:not(.disabled)')];
            let i = its.findIndex(x => x.classList.contains('hl'));
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                its.forEach(x => x.classList.remove('hl'));
                i = e.key === 'ArrowDown' ? (i + 1) % its.length : (i <= 0 ? its.length - 1 : i - 1);
                its[i].classList.add('hl');
            } else if (e.key === 'Enter' && i >= 0) {
                its[i].click();
            } else if (e.key === 'Escape') {
                closeMenu();
            }
        });
    }
    document.addEventListener('mousedown', e => {
        if (openMenuEl && !openMenuEl.contains(e.target)) {
            closeMenu();
        }
    });
    window.addEventListener('blur', closeMenu);

    // ---------- actions ----------

    function selected() {
        return st.stashes.find(s => s.hash === st.sel) || null;
    }

    function act(name) {
        const s = selected();
        switch (name) {
            case 'refresh':
                return vscode.postMessage({ type: 'refresh' });
            case 'stash':
                return openStashDialog();
            case 'clear':
                return vscode.postMessage({ type: 'action', action: 'clear' });
            case 'showDiff':
                return showAllDiffs(false);
            default:
                if (s) {
                    vscode.postMessage({ type: 'action', action: name, hash: s.hash, options: { index: ui.reinstateIndex } });
                }
                return undefined;
        }
    }

    function stashMenu(x, y) {
        const has = !!selected();
        showMenu([
            { label: 'Apply', enabled: has, action: () => act('apply') },
            { label: 'Pop', enabled: has, action: () => act('pop') },
            { label: 'Unstash as Branch…', enabled: has, action: () => act('branch') },
            '-',
            { label: 'Show Diff', kb: 'Ctrl+D', enabled: has && st.changes.length > 0, action: () => act('showDiff') },
            { label: 'Copy Revision Number', enabled: has, action: () => act('copyHash') },
            '-',
            { label: 'Drop', kb: 'Delete', enabled: has, action: () => act('drop') },
            { label: 'Clear', enabled: st.stashes.length > 0, action: () => act('clear') },
            '-',
            { label: 'Stash Changes…', action: () => act('stash') },
            { label: 'Refresh', action: () => act('refresh') },
        ], x, y);
    }

    $('toolbar').addEventListener('click', e => {
        const b = e.target.closest('[data-act]');
        if (b && !b.classList.contains('disabled')) {
            act(b.dataset.act);
        }
    });
    $('tIndex').addEventListener('click', () => {
        ui.reinstateIndex = !ui.reinstateIndex;
        $('tIndex').classList.toggle('active', ui.reinstateIndex);
        persist();
    });

    // ---------- stash dialog ----------

    function openStashDialog() {
        if (document.querySelector('.modal-back')) {
            return;
        }
        const back = el('div', { class: 'modal-back' });
        back.innerHTML = `<div class="modal stash-dialog">
<h3>Stash Changes</h3>
<label class="field">Message<input class="filter-input" id="dMsg" placeholder="Optional message"></label>
<label class="check"><input type="checkbox" id="dUntracked"> Include untracked files</label>
<label class="check"><input type="checkbox" id="dKeep"> Keep index</label>
<div class="btns"><button class="btn" id="dCancel">Cancel</button><button class="btn primary" id="dOk">Create Stash</button></div>
</div>`;
        document.body.appendChild(back);
        const close = () => back.remove();
        const ok = () => {
            const options = { message: $('dMsg').value, includeUntracked: $('dUntracked').checked, keepIndex: $('dKeep').checked };
            close();
            vscode.postMessage({ type: 'stashChanges', options });
        };
        $('dCancel').addEventListener('click', close);
        $('dOk').addEventListener('click', ok);
        back.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                close();
            } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
                ok();
            }
        });
        setTimeout(() => $('dMsg').focus(), 0);
    }

    // ---------- stash list ----------

    function renderToolbar() {
        const has = !!selected();
        document.querySelectorAll('.needs-sel').forEach(b => b.classList.toggle('disabled', !has));
        document.querySelector('[data-act="clear"]').classList.toggle('disabled', !st.stashes.length);
        $('repoName').textContent = st.repoName || '';
        $('repoName').title = st.repo || '';
    }

    function renderList() {
        const box = $('list');
        if (!st.repo) {
            box.innerHTML = '<div class="empty">No Git repository.</div>';
        } else if (!st.stashes.length) {
            box.innerHTML = '<div class="empty">No stashes. Use Stash Changes… to put away local changes.</div>';
        } else {
            box.innerHTML = st.stashes.map(s => `<div class="stash-row${s.hash === st.sel ? ' sel' : ''}" data-hash="${s.hash}" title="${esc(s.ref)}: ${esc(s.message)}">
<div class="s-ref">${esc(s.ref)}</div><div class="s-msg">${esc(s.message)}</div><div class="s-branch">${esc(s.branch)}</div><div class="s-date">${fmtDate(s.date)}</div></div>`).join('');
        }
        renderToolbar();
    }

    function select(hash) {
        if (st.sel === hash) {
            return;
        }
        st.sel = hash;
        st.changes = [];
        st.changeSel.clear();
        renderList();
        const row = document.querySelector(`.stash-row[data-hash="${hash}"]`);
        if (row) {
            row.scrollIntoView({ block: 'nearest' });
        }
        if (hash) {
            renderChanges(true);
            vscode.postMessage({ type: 'loadFiles', hash, requestId: ++st.req });
        } else {
            renderChanges(false);
        }
    }

    $('list').addEventListener('mousedown', e => {
        const row = e.target.closest('.stash-row');
        if (row) {
            select(row.dataset.hash);
        }
    });
    $('list').addEventListener('dblclick', e => {
        if (e.target.closest('.stash-row')) {
            showAllDiffs(false);
        }
    });
    $('list').addEventListener('contextmenu', e => {
        e.preventDefault();
        const row = e.target.closest('.stash-row');
        if (row) {
            select(row.dataset.hash);
        }
        stashMenu(e.clientX, e.clientY);
    });
    $('list').addEventListener('keydown', e => {
        const i = st.stashes.findIndex(s => s.hash === st.sel);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const n = e.key === 'ArrowDown' ? Math.min(st.stashes.length - 1, i + 1) : Math.max(0, i - 1);
            if (st.stashes[n]) {
                select(st.stashes[n].hash);
            }
        } else if (e.key === 'Delete') {
            act('drop');
        } else if (e.key === 'Enter' || ((e.ctrlKey || e.metaKey) && e.key === 'd')) {
            e.preventDefault();
            showAllDiffs(false);
        } else if (e.key === 'F5') {
            act('refresh');
        } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
            e.preventDefault();
            const r = document.querySelector('.stash-row.sel');
            const b = (r || $('list')).getBoundingClientRect();
            stashMenu(b.left + 40, b.bottom);
        }
    });

    // ---------- changes tree ----------

    function countFiles(node) {
        let n = node.files.length;
        for (const s of node.dirs.values()) {
            n += countFiles(s);
        }
        return n;
    }

    function changeTree() {
        const list = [];
        if (!ui.groupByDir) {
            st.changes.forEach((ch, idx) => list.push({ kind: 'file', depth: 0, ch, idx, label: ch.path.split('/').pop(), desc: ch.path.includes('/') ? ch.path.slice(0, ch.path.lastIndexOf('/')) : '' }));
            return list;
        }
        const root = { dirs: new Map(), files: [] };
        st.changes.forEach((ch, idx) => {
            const parts = ch.path.split('/');
            let node = root;
            for (let i = 0; i < parts.length - 1; i++) {
                if (!node.dirs.has(parts[i])) {
                    node.dirs.set(parts[i], { dirs: new Map(), files: [] });
                }
                node = node.dirs.get(parts[i]);
            }
            node.files.push({ ch, idx, name: parts[parts.length - 1] });
        });
        const walk = (node, depth, prefix) => {
            for (const [name, sub] of [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
                let label = name;
                let cur = sub;
                let p = prefix ? prefix + '/' + name : name;
                while (cur.files.length === 0 && cur.dirs.size === 1) {
                    const [n2, s2] = [...cur.dirs.entries()][0];
                    label += '/' + n2;
                    p += '/' + n2;
                    cur = s2;
                }
                list.push({ kind: 'dir', depth, label, path: p, count: countFiles(cur) });
                if (!st.collapsedDirs.has(p)) {
                    walk(cur, depth + 1, p);
                }
            }
            for (const f of node.files.sort((a, b) => a.name.localeCompare(b.name))) {
                list.push({ kind: 'file', depth, ch: f.ch, idx: f.idx, label: f.name });
            }
        };
        walk(root, 0, '');
        return list;
    }

    let visible = [];
    function renderChanges(loading) {
        const box = $('changes');
        const s = selected();
        const untracked = st.changes.filter(c => c.untracked).length;
        $('changesTitle').innerHTML = s && !loading
            ? `Changes <span class="file-count">${st.changes.length} file${st.changes.length === 1 ? '' : 's'}${untracked ? ` · ${untracked} untracked` : ''}</span>`
            : 'Changes';
        if (!s) {
            box.innerHTML = `<div class="empty">${st.stashes.length ? 'Select a stash to see its changes.' : ''}</div>`;
            return;
        }
        if (loading) {
            box.innerHTML = '<div class="empty">Loading…</div>';
            return;
        }
        if (!st.changes.length) {
            box.innerHTML = '<div class="empty">No changes.</div>';
            return;
        }
        visible = changeTree();
        box.innerHTML = visible.map((n, vi) => {
            const indent = 4 + n.depth * 14;
            if (n.kind === 'dir') {
                const open = !st.collapsedDirs.has(n.path);
                return `<div class="tree-row" data-v="${vi}" style="padding-left:${indent}px"><span class="tw">${open ? '▼' : '▶'}</span><span class="ic">${FileIcons.iconHtml(n.label, open ? 'folderExpanded' : 'folder', ICON.folder)}</span><span class="name">${esc(n.label)}</span><span class="desc">${n.count} file${n.count === 1 ? '' : 's'}</span></div>`;
            }
            const ch = n.ch;
            const sel = st.changeSel.has(n.idx) ? ' sel' : '';
            const status = ch.untracked ? 'U' : ch.status;
            const ren = ch.status === 'R' && ch.oldPath ? `<span class="desc">← ${esc(ch.oldPath)}</span>` : '';
            const desc = n.desc ? `<span class="desc">${esc(n.desc)}</span>` : '';
            const tag = ch.untracked ? '<span class="desc">untracked</span>' : '';
            return `<div class="tree-row${sel}" data-v="${vi}" style="padding-left:${indent}px" title="${esc(ch.path)}"><span class="tw"></span><span class="ic">${FileIcons.iconHtml(ch.path, 'file', ICON.file)}</span><span class="name status-${status}">${esc(n.label)}</span>${ren}${desc}${tag}</div>`;
        }).join('');
    }

    function showAllDiffs(onlySelected) {
        const s = selected();
        if (!s || !st.changes.length) {
            return;
        }
        const changes = onlySelected && st.changeSel.size ? [...st.changeSel].sort((a, b) => a - b).map(i => st.changes[i]) : st.changes;
        vscode.postMessage({ type: 'openAllDiffs', hash: s.hash, changes });
    }

    function openDiff(idx) {
        vscode.postMessage({ type: 'openDiff', hash: st.sel, change: st.changes[idx] });
    }

    let anchor = null;
    $('changes').addEventListener('mousedown', e => {
        const row = e.target.closest('.tree-row');
        if (!row) {
            return;
        }
        const n = visible[Number(row.dataset.v)];
        if (n.kind === 'dir') {
            if (e.button === 0) {
                if (st.collapsedDirs.has(n.path)) {
                    st.collapsedDirs.delete(n.path);
                } else {
                    st.collapsedDirs.add(n.path);
                }
                renderChanges(false);
            }
            return;
        }
        if (e.ctrlKey || e.metaKey) {
            if (st.changeSel.has(n.idx)) {
                st.changeSel.delete(n.idx);
            } else {
                st.changeSel.add(n.idx);
            }
            anchor = n.idx;
        } else if (e.shiftKey && anchor !== null) {
            const files = visible.filter(v => v.kind === 'file').map(v => v.idx);
            const a = files.indexOf(anchor);
            const b = files.indexOf(n.idx);
            st.changeSel = new Set(files.slice(Math.min(a, b), Math.max(a, b) + 1));
        } else if (!(e.button === 2 && st.changeSel.has(n.idx))) {
            st.changeSel = new Set([n.idx]);
            anchor = n.idx;
        }
        renderChanges(false);
    });
    $('changes').addEventListener('dblclick', e => {
        const row = e.target.closest('.tree-row');
        const n = row && visible[Number(row.dataset.v)];
        if (n && n.kind === 'file') {
            openDiff(n.idx);
        }
    });
    $('changes').addEventListener('contextmenu', e => {
        e.preventDefault();
        const has = st.changeSel.size > 0;
        showMenu([
            { label: 'Show Diff', kb: 'Ctrl+D', enabled: has, action: () => (st.changeSel.size === 1 ? openDiff([...st.changeSel][0]) : showAllDiffs(true)) },
            { label: 'Show Diff for All Files', enabled: st.changes.length > 0, action: () => showAllDiffs(false) },
        ], e.clientX, e.clientY);
    });
    $('changes').addEventListener('keydown', e => {
        if (e.key === 'Enter' || ((e.ctrlKey || e.metaKey) && e.key === 'd')) {
            e.preventDefault();
            if (st.changeSel.size === 1) {
                openDiff([...st.changeSel][0]);
            } else {
                showAllDiffs(true);
            }
        }
    });
    $('btnShowDiff').addEventListener('click', () => showAllDiffs(false));
    $('btnGroup').addEventListener('click', () => {
        ui.groupByDir = !ui.groupByDir;
        $('btnGroup').classList.toggle('on', ui.groupByDir);
        persist();
        renderChanges(false);
    });
    $('btnExpand').addEventListener('click', () => {
        st.collapsedDirs.clear();
        renderChanges(false);
    });
    $('btnCollapse').addEventListener('click', () => {
        for (const n of changeTree()) {
            if (n.kind === 'dir') {
                st.collapsedDirs.add(n.path);
            }
        }
        renderChanges(false);
    });

    // ---------- messages ----------

    window.addEventListener('message', ev => {
        const m = ev.data;
        switch (m.type) {
            case 'fileIcons':
                FileIcons.setTheme(m.icons);
                renderChanges();
                break;
            case 'stashes': {
                const repoChanged = m.repo !== st.repo;
                st.repo = m.repo;
                st.repoName = m.repoName || '';
                st.stashes = m.stashes || [];
                const keep = !repoChanged && st.stashes.some(s => s.hash === st.sel);
                const next = keep ? st.sel : (st.stashes[0] ? st.stashes[0].hash : null);
                if (next !== st.sel || repoChanged) {
                    st.sel = undefined;
                    select(next);
                } else {
                    renderList();
                    renderChanges(false);
                }
                break;
            }
            case 'files':
                if (m.requestId === st.req && m.hash === st.sel) {
                    st.changes = m.changes;
                    st.changeSel.clear();
                    renderChanges(false);
                }
                break;
            case 'busy':
                st.busy = m.busy;
                $('busy').hidden = !m.busy;
                break;
            case 'openStashDialog':
                openStashDialog();
                break;
        }
    });

    renderList();
    renderChanges(false);
    vscode.postMessage({ type: 'ready' });
})();
