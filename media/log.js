'use strict';
(function () {
    const vscode = acquireVsCodeApi();
    const ROW = 22;
    const LANE = 12;
    // Root column of the combined log: one color per repository
    // theme colors (contributed in package.json, defaults from the theme's charts.* colors): lanes and repository roots
    const LANE_FALLBACKS = [['charts-blue', '#3794ff'], ['charts-green', '#89d185'], ['charts-orange', '#d18616'],
        ['charts-purple', '#b180d7'], ['charts-yellow', '#cca700'], ['charts-red', '#f14c4c'], ['terminal-ansiCyan', '#11a8cd'],
        ['terminal-ansiMagenta', '#bc3fbc'], ['terminal-ansiBrightBlue', '#3b8eea'], ['terminal-ansiBrightGreen', '#23d18b']];
    const COLORS = LANE_FALLBACKS.map(([id, hex], i) => `var(--vscode-git4code-graph-lane${i + 1}, var(--vscode-${id}, ${hex}))`);
    const ROOT_COLORS = COLORS;

    // ---------- icons ----------
    const ICON = {
        refresh: '<svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3"/></svg>',
        fetch: '<svg viewBox="0 0 16 16"><path d="M8 2v9M4.5 7.5 8 11l3.5-3.5M3 14h10"/></svg>',
        pull: '<svg viewBox="0 0 16 16"><path d="M8 2v8M5 7l3 3 3-3M3 13h10"/><circle cx="8" cy="13" r="0.5"/></svg>',
        eye: '<svg viewBox="0 0 16 16"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>',
        branch: '<svg viewBox="0 0 16 16"><circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4"/></svg>',
        tag: '<svg viewBox="0 0 16 16"><path d="M2 2h6l6 6-6 6-6-6z"/><circle cx="5" cy="5" r="1"/></svg>',
        folder: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-icon-foreground)"><path d="M1.5 3.5h5l1.5 1.5h6.5v8h-13z"/></svg>',
        file: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-icon-foreground)"><path d="M3.5 1.5h6l3 3v10h-9z"/><path d="M9.5 1.5v3h3"/></svg>',
        diff: '<svg viewBox="0 0 16 16"><path d="M5 2v8M1 6h8M7 14h8"/></svg>',
        tree: '<svg viewBox="0 0 16 16"><path d="M2 3h5M4 3v10h4M4 8h4"/><rect x="9" y="6.5" width="5" height="3"/><rect x="9" y="11.5" width="5" height="3"/></svg>',
        expand: '<svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg>',
        collapse: '<svg viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"/></svg>',
        panelLeft: '<svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11"/><path d="M6 2.5v11"/></svg>',
        panelRight: '<svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11"/><path d="M10 2.5v11"/></svg>',
        diffPreview: '<svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11"/><path d="M8 2.5v11M3.5 5.5h3M3.5 8h2M9.5 5.5h3M9.5 8h3M9.5 10.5h2"/></svg>',
        push: '<svg viewBox="0 0 16 16"><path d="M8 13V4M4.5 7.5 8 4l3.5 3.5M3 2h10"/></svg>',
        newTab: '<svg viewBox="0 0 16 16"><path d="M1.5 5.5v8h13v-8M1.5 5.5V2.5h6v3"/><path d="M11 7.5v4M9 9.5h4"/></svg>',
        star: '<svg viewBox="0 0 16 16"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z"/></svg>',
    };

    // ---------- state ----------
    const saved = vscode.getState() || {};
    const ui = Object.assign({
        showBranches: true,
        showDetails: true,
        branchesWidth: 230,
        rightWidth: 380,
        detailsHeight: 0.45,
        groupByDir: true,
        highlightMine: false,
        dimNotCurrent: false,
        showAuthor: true,
        showDate: true,
        showHash: false,
        authorWidth: 140,
        dateWidth: 130,
        hashWidth: 80,
        compactRefs: false,
        branchGroupByDir: true,
        showMyBranches: false,
        showLongEdges: false,
        highlightMerges: false,
        showCommitter: false,
        showCommitDate: false,
        showSignature: false,
        committerWidth: 140,
        commitDateWidth: 130,
        signatureWidth: 70,
    }, saved.ui || {});

    function emptyFilter() {
        return { text: '', regex: false, matchCase: false, branches: [], users: [], since: '', until: '', sinceLabel: '', paths: [], range: '', rangeLabel: '' };
    }

    // ---------- log tabs: each has its own filter, commits, scroll position and selection ----------
    // The state below lives per tab; st.<key> reads and writes the active tab's (see the accessors after st).
    const TAB_KEYS = ['filter', 'commits', 'index', 'rows', 'graphState', 'view', 'done', 'loading', 'req', 'sel', 'anchor', 'focus',
        'changes', 'changesFor', 'changesParent', 'changeSel', 'changeFocus', 'details', 'pendingHashHit', 'pendingKeepSel',
        'logSignatures', 'changesReq', 'detailsReq', 'scrollTop', 'loaded', 'stale', 'noRepo'];

    function newTabState(filter) {
        return {
            filter: Object.assign(emptyFilter(), filter ? JSON.parse(JSON.stringify(filter)) : {}),
            commits: [],
            index: new Map(),
            rows: [],
            graphState: null,
            view: [],
            done: false,
            loading: false,
            req: 0,
            sel: new Set(),
            anchor: -1,
            focus: -1,
            changes: [],
            changesFor: '',
            changesParent: 0,
            changeSel: new Set(),
            changeFocus: -1,
            details: [],
            pendingHashHit: null,
            pendingKeepSel: null,
            logSignatures: undefined,
            changesReq: 0,
            detailsReq: 0,
            scrollTop: 0,
            loaded: false, // the first page arrived
            noRepo: false,
            stale: false, // true: reload keeping the selection when shown; 'reset': reload from scratch
        };
    }

    let tabSeq = 0;
    const tabs = [{ id: 'main', main: true, s: newTabState() }];
    for (const t of saved.tabs || []) {
        if (t && t.filter) {
            tabs.push({ id: 't' + (++tabSeq), s: newTabState(t.filter) });
        }
    }
    let activeTab = tabs[Math.min(Math.max(0, saved.activeTab || 0), tabs.length - 1)];

    // request ids are unique over all tabs, so an answer finds the tab that asked
    let reqSeq = 0;
    function nextReq() {
        return ++reqSeq;
    }

    const st = {
        repos: [],
        repo: null,
        selected: [], // repositories shown: one, or several (combined log)
        multi: null, // combined log: Map repo -> {refs, sync, favorites, myBranches}
        heads: null, // combined log: HEAD of every repository
        refs: null,
        authors: [],
        me: '',
        sync: { upstream: null, out: new Set(), in: new Set(), upstreamOf: null },
        collapsedDirs: new Set(),
        containing: new Map(),
        branchSel: null,
        branchFilter: '',
        favorites: null, // Set of "type:name" for the current repo
        myBranches: null, // Set of "type:name" while "Show Only My Branches" is on and loaded
        collapsedBranchNodes: new Set(saved.collapsedBranchNodes || ['tags']),
        branchRepos: new Set(saved.branchRepos || []), // repositories shown in the branches pane before (Tags start collapsed)
        focusedPane: 'log',
        busy: false,
        recentPaths: saved.recentPaths || [],
        recentSearches: saved.recentSearches || [],
    };

    for (const k of TAB_KEYS) {
        Object.defineProperty(st, k, {
            enumerable: true,
            get: () => activeTab.s[k],
            set: v => {
                activeTab.s[k] = v;
            },
        });
    }

    function persistState() {
        vscode.setState({
            ui, collapsedBranchNodes: [...st.collapsedBranchNodes], branchRepos: [...st.branchRepos], recentPaths: st.recentPaths, recentSearches: st.recentSearches,
            tabs: tabs.filter(t => !t.main).map(t => ({ filter: t.s.filter })), activeTab: tabs.indexOf(activeTab),
        });
    }

    function persist() {
        persistState();
        vscode.postMessage({ type: 'saveConfig', config: ui });
    }

    // ---------- repositories (combined log of several) ----------
    function combined() {
        return st.selected.length > 1;
    }

    /** "app", or "work/app" when two repositories share a folder name (as src/multirepo.js). */
    function repoName(repo) {
        if (!repo) {
            return '';
        }
        const base = r => r.split(/[\\/]/).filter(Boolean).pop() || r;
        const twin = st.repos.some(r => r !== repo && base(r) === base(repo));
        return twin ? repo.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : base(repo);
    }

    function rootColor(repo) {
        const i = st.repos.indexOf(repo);
        return ROOT_COLORS[(i < 0 ? 0 : i) % ROOT_COLORS.length];
    }

    function refsOf(repo) {
        return repo && st.multi && st.multi.has(repo) ? st.multi.get(repo).refs : st.refs;
    }

    /** The repository to act on in the combined log: the one of the selected commit (or branch); null: ask. */
    function repoHint() {
        if (!combined()) {
            return null;
        }
        const hs = selectedHashes();
        if (hs.length) {
            const c = st.commits[st.index.get(hs[0])];
            return c && c.repo ? c.repo : null;
        }
        const bs = st.branchSel && st.branchSel.indexOf('|') > 0 ? st.branchSel.slice(0, st.branchSel.indexOf('|')) : null;
        return bs && st.selected.includes(bs) ? bs : null;
    }

    function selectRepos(repos) {
        post({ type: 'selectRepos', repos });
    }

    function post(msg) {
        vscode.postMessage(msg);
    }
    window.git4codePost = post; // for media/rebase.js

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function el(tag, attrs, html) {
        const e = document.createElement(tag);
        if (attrs) {
            for (const k in attrs) {
                if (k === 'class') {
                    e.className = attrs[k];
                } else if (k.startsWith('on')) {
                    e.addEventListener(k.slice(2), attrs[k]);
                } else {
                    e.setAttribute(k, attrs[k]);
                }
            }
        }
        if (html !== undefined) {
            e.innerHTML = html;
        }
        return e;
    }

    // ---------- dates ----------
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

    function fmtLong(sec) {
        const d = new Date(sec * 1000);
        return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} at ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    // ---------- layout skeleton ----------
    const app = document.getElementById('app');
    app.innerHTML = `
<div class="tabs" id="tabs"></div>
<div class="toolbar" id="toolbar"></div>
<div class="main" id="main">
  <div class="pane" id="branchesPane">
    <div class="pane-header branches-head" id="branchesHead"></div>
    <input class="filter-input" id="branchFilter" placeholder="Filter branches">
    <div class="scroll" id="branches" tabindex="0"></div>
  </div>
  <div class="splitter" id="split1"></div>
  <div class="pane" id="logPane" style="flex:1">
    <div class="log-head" id="logHead"></div>
    <div class="scroll" id="logScroll" tabindex="0"><div class="log-spacer" id="logSpacer"></div></div>
  </div>
  <div class="splitter" id="split2"></div>
  <div class="pane" id="rightPane">
    <div class="pane" id="changesPane" style="flex:1">
      <div class="pane-header"><span class="title" id="changesTitle">Changes</span>
        <span class="icon-btn" id="btnShowDiff" title="Show Diff (Ctrl+D)">${ICON.diff}</span>
        <span class="icon-btn" id="btnGroup" title="Group by Directory">${ICON.tree}</span>
        <span class="icon-btn" id="btnExpand" title="Expand All">${ICON.expand}</span>
        <span class="icon-btn" id="btnCollapse" title="Collapse All">${ICON.collapse}</span>
      </div>
      <div class="scroll" id="changes" tabindex="0"></div>
    </div>
    <div class="hsplitter" id="split3"></div>
    <div class="pane" id="detailsPane">
      <div class="scroll details" id="details" tabindex="0"></div>
    </div>
  </div>
</div>`;
    const $ = id => document.getElementById(id);
    const preview = window.DiffPreview ? window.DiffPreview.create({ ui, persist, post, applyLayout, onChange: () => renderToolbar() }) : null;

    // folder/file picker, date range dialog, search suggestions (media/filters.js)
    const FX = window.IJFilters.ui({ st, post, reload: () => reload(), rememberPaths: p => rememberPaths(p), persist: () => persist(), esc, el });

    // ---------- toolbar ----------
    function renderToolbar() {
        const tb = $('toolbar');
        const f = st.filter;
        const chip = (key, label, value, active, onClear) => {
            const c = el('span', { class: 'chip' + (active ? ' active' : ''), 'data-k': key },
                `<span class="k">${esc(label)}:</span> <span class="v">${esc(value)}</span>` +
                (active ? '<span class="x" title="Clear">✕</span>' : '<span class="caret">▼</span>'));
            c.addEventListener('click', e => {
                if (e.target.classList.contains('x')) {
                    e.stopPropagation();
                    onClear();
                    return;
                }
                openFilterMenu(key, c);
            });
            return c;
        };
        // keep typing in the search box across the rebuild
        const old = $('searchInput');
        const hadFocus = old && document.activeElement === old;
        const caret = hadFocus ? [old.selectionStart, old.selectionEnd] : null;
        tb.innerHTML = '';
        if (st.repos.length > 1) {
            // Repositories filter: one repository, or several in one combined log ("All" = every repository)
            const all = st.repos.every(r => st.selected.includes(r));
            const rc = chip('repos', 'Repositories', all ? 'All' : st.selected.map(repoName).join(', '), !all, () => selectRepos(st.repos.slice()));
            rc.title = st.selected.join('\n');
            tb.appendChild(rc);
        }
        const search = el('div', { class: 'search' });
        search.innerHTML = `<input id="searchInput" placeholder="Text or hash" value="${esc(f.text)}">
            <span class="toggle ${f.regex ? 'on' : ''}" id="tRegex" title="Regex">.*</span>
            <span class="toggle ${f.matchCase ? 'on' : ''}" id="tCase" title="Match Case">Cc</span>`;
        tb.appendChild(search);
        const input = search.querySelector('input');
        FX.attachSuggest(input);
        if (hadFocus) {
            input.focus();
            input.setSelectionRange(caret[0], caret[1]);
        }
        let t = null;
        input.addEventListener('input', () => {
            clearTimeout(t);
            t = setTimeout(() => {
                if (!input.isConnected) {
                    return;   // toolbar rebuilt meanwhile (e.g. a suggestion was picked)
                }
                f.text = input.value;
                reload();
            }, 350);
        });
        input.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                clearTimeout(t);
                f.text = input.value;
                reload();
            } else if (e.key === 'Escape') {
                input.value = '';
                if (f.text) {
                    f.text = '';
                    reload();
                }
                $('logScroll').focus();
            } else if (e.key === 'ArrowDown') {
                $('logScroll').focus();
            }
        });
        search.querySelector('#tRegex').addEventListener('click', () => {
            f.regex = !f.regex;
            renderToolbar();
            if (f.text) {
                reload();
            }
        });
        search.querySelector('#tCase').addEventListener('click', () => {
            f.matchCase = !f.matchCase;
            renderToolbar();
            if (f.text) {
                reload();
            }
        });

        if (f.range) {
            const rc = chip('range', 'Range', f.rangeLabel || f.range, true, () => {
                f.range = '';
                f.rangeLabel = '';
                reload();
            });
            if (BranchTree.splitRange(f.range)) {
                // Compare with current: swap between "commits in branch not in current" and the other way round
                const swap = el('span', { class: 'swap', title: 'Swap Branches' }, '⇄');
                swap.addEventListener('click', e => {
                    e.stopPropagation();
                    f.range = BranchTree.swapRange(f.range);
                    f.rangeLabel = BranchTree.rangeLabel(f.range);
                    reload();
                });
                rc.insertBefore(swap, rc.querySelector('.x'));
            }
            tb.appendChild(rc);
        }
        if (f.lineRange) {
            const lr = f.lineRange;
            const name = lr.path.split('/').pop();
            tb.appendChild(chip('lineRange', 'History', lr.start === lr.end ? `Line ${lr.start} of ${name}` : `Lines ${lr.start}–${lr.end} of ${name}`, true, () => {
                f.lineRange = null;
                reload();
            }));
        }
        tb.appendChild(chip('branch', 'Branch', f.branches.length ? f.branches.join(', ') : 'All', f.branches.length > 0, () => {
            f.branches = [];
            reload();
        }));
        tb.appendChild(chip('user', 'User', f.users.length ? f.users.join(', ') : 'All', f.users.length > 0, () => {
            f.users = [];
            reload();
        }));
        tb.appendChild(chip('date', 'Date', f.since || f.until ? f.sinceLabel || f.since || f.until : 'All', !!(f.since || f.until), () => {
            f.since = '';
            f.until = '';
            f.sinceLabel = '';
            reload();
        }));
        tb.appendChild(chip('paths', 'Paths', f.paths.length ? f.paths.map(p => p.split('/').pop() || p).join(', ') : 'All', f.paths.length > 0, () => {
            f.paths = [];
            reload();
        }));
        tb.appendChild(el('span', { class: 'spacer' }));
        const btn = (icon, title, fn, on) => {
            const b = el('span', { class: 'icon-btn' + (on ? ' on' : ''), title }, icon);
            b.addEventListener('click', fn);
            tb.appendChild(b);
            return b;
        };
        btn(ICON.newTab, 'Open New Tab (with the current filters)', () => openTab(st.filter));
        btn(ICON.refresh, 'Refresh', () => refresh(true));
        btn(ICON.fetch, 'Fetch All Remotes', () => post({ type: 'toolbar', action: 'fetch' }));
        btn(ICON.pull, 'Update Project… (Ctrl+T)', () => post({ type: 'toolbar', action: 'pull', repo: repoHint() }));
        btn(ICON.push, 'Push… (Ctrl+Shift+K)', () => post({ type: 'toolbar', action: 'push', repo: repoHint() }));
        tb.appendChild(el('span', { class: 'sep' }));
        btn(ICON.panelLeft, 'Show Branches', () => {
            ui.showBranches = !ui.showBranches;
            applyLayout();
            persist();
            renderToolbar();
        }, ui.showBranches);
        btn(ICON.panelRight, 'Show Changes and Details', () => {
            ui.showDetails = !ui.showDetails;
            applyLayout();
            persist();
            renderToolbar();
        }, ui.showDetails);
        if (preview) {
            btn(ICON.diffPreview, 'Show Diff Preview', () => preview.setShown(!preview.isShown()), preview.isShown());
        }
        const eye = btn(ICON.eye, 'View Options', () => openViewMenu(eye));
    }

    // ---------- menus ----------
    let openMenuEl = null;

    function closeMenu() {
        if (openMenuEl) {
            openMenuEl.remove();
            openMenuEl = null;
        }
    }

    /** items: {label, action, enabled=true, checked, kb} | '-' | {header} */
    function showMenu(items, x, y, opts) {
        closeMenu();
        const m = el('div', { class: 'menu' });
        const o = opts || {};
        let filterInput = null;
        if (o.filterable) {
            filterInput = el('input', { class: 'filter-input mfilter', placeholder: 'Filter' });
            m.appendChild(filterInput);
        }
        const list = el('div');
        m.appendChild(list);
        const renderItems = q => {
            list.innerHTML = '';
            const ql = (q || '').toLowerCase();
            for (const it of items) {
                if (it === '-') {
                    if (!ql) {
                        list.appendChild(el('div', { class: 'msep' }));
                    }
                    continue;
                }
                if (it.header) {
                    if (!ql) {
                        list.appendChild(el('div', { class: 'mhead' }, esc(it.header)));
                    }
                    continue;
                }
                if (ql && !it.label.toLowerCase().includes(ql)) {
                    continue;
                }
                const en = it.enabled !== false;
                const chk = it.checkbox ? `<input type="checkbox" class="mcb"${it.checked ? ' checked' : ''}>` : (it.checked ? '✓' : '');
                const row = el('div', { class: 'item' + (en ? '' : ' disabled') },
                    `<span class="chk">${chk}</span><span class="lbl">${esc(it.label)}</span>${it.kb ? `<span class="kb">${esc(it.kb)}</span>` : ''}`);
                if (en) {
                    row.addEventListener('mousedown', e => e.preventDefault());
                    row.addEventListener('click', e => {
                        // a checkbox toggles like Ctrl+click and keeps the menu open
                        const box = it.checkbox && e.target.classList.contains('mcb');
                        const keep = it.keepOpen && (e.ctrlKey || e.metaKey || box);
                        if (!keep) {
                            closeMenu();
                        }
                        it.action(box ? { ctrlKey: true, checkbox: true } : e);
                    });
                }
                list.appendChild(row);
            }
        };
        renderItems('');
        document.body.appendChild(m);
        const r = m.getBoundingClientRect();
        m.style.left = Math.max(2, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
        m.style.top = Math.max(2, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
        openMenuEl = m;
        if (filterInput) {
            filterInput.addEventListener('input', () => renderItems(filterInput.value));
            filterInput.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    const first = list.querySelector('.item:not(.disabled)');
                    if (first) {
                        first.click();
                    }
                }
            });
            setTimeout(() => filterInput.focus(), 0);
        }
        // keyboard navigation inside the menu
        m.tabIndex = -1;
        if (!filterInput) {
            setTimeout(() => m.focus(), 0);
        }
        m.addEventListener('keydown', e => {
            const its = [...list.querySelectorAll('.item:not(.disabled)')];
            let i = its.findIndex(x => x.classList.contains('hl'));
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                its.forEach(x => x.classList.remove('hl'));
                i = e.key === 'ArrowDown' ? (i + 1) % its.length : (i <= 0 ? its.length - 1 : i - 1);
                if (its[i]) {
                    its[i].classList.add('hl');
                    its[i].scrollIntoView({ block: 'nearest' });
                }
            } else if (e.key === 'Enter' && i >= 0) {
                e.preventDefault();
                its[i].click();
            } else if (e.key === 'Escape') {
                closeMenu();
            }
        });
        return m;
    }

    document.addEventListener('mousedown', e => {
        if (openMenuEl && !openMenuEl.contains(e.target)) {
            closeMenu();
        }
    });
    window.addEventListener('blur', closeMenu);

    function anchorPos(anchor) {
        const r = anchor.getBoundingClientRect();
        return [r.left, r.bottom + 2];
    }

    function openFilterMenu(key, anchor) {
        const [x, y] = anchorPos(anchor);
        const f = st.filter;
        if (key === 'repos') {
            const all = st.repos.every(r => st.selected.includes(r));
            const items = [{ label: 'All', checked: all, action: () => selectRepos(st.repos.slice()) }, '-'];
            for (const r of st.repos) {
                items.push({
                    label: repoName(r),
                    checked: st.selected.includes(r),
                    keepOpen: true,
                    checkbox: true,
                    action: e => {
                        if (e && (e.ctrlKey || e.metaKey || e.checkbox)) {
                            const next = st.repos.filter(x => (x === r ? !st.selected.includes(r) : st.selected.includes(x)));
                            if (next.length) {
                                selectRepos(next);
                            }
                        } else {
                            selectRepos([r]);
                        }
                    },
                });
            }
            showMenu(items, x, y);
            return;
        }
        if (key === 'branch') {
            const items = [{ label: 'All', checked: !f.branches.length, action: () => { f.branches = []; reload(); } }];
            if (st.refs) {
                items.push({ label: 'HEAD (Current Branch)', checked: f.branches.includes('HEAD'), action: () => { f.branches = ['HEAD']; reload(); } });
                items.push('-', { header: 'Local' });
                for (const b of st.refs.local) {
                    items.push(branchFilterItem(b.name));
                }
                items.push('-', { header: 'Remote' });
                for (const b of st.refs.remote) {
                    items.push(branchFilterItem(b.name));
                }
                if (st.refs.tags.length) {
                    items.push('-', { header: 'Tags' });
                    for (const t of st.refs.tags.slice().reverse()) {
                        items.push(branchFilterItem(t.name));
                    }
                }
            }
            showMenu(items, x, y, { filterable: true });
        } else if (key === 'user') {
            const items = [{ label: 'All', checked: !f.users.length, action: () => { f.users = []; reload(); } }];
            if (st.me) {
                items.push(userItem(st.me, `me (${st.me})`));
            }
            items.push('-');
            for (const a of st.authors) {
                items.push(userItem(a, a));
            }
            showMenu(items, x, y, { filterable: true });
        } else if (key === 'date') {
            const set = (since, label) => () => {
                f.since = since;
                f.until = '';
                f.sinceLabel = label;
                reload();
            };
            showMenu([
                { label: 'All', checked: !f.since && !f.until, action: set('', '') },
                { label: 'Last 24 hours', checked: f.since === '24 hours ago', action: set('24 hours ago', 'Last 24 hours') },
                { label: 'Last 7 days', checked: f.since === '7 days ago', action: set('7 days ago', 'Last 7 days') },
                { label: 'Last 30 days', checked: f.since === '30 days ago', action: set('30 days ago', 'Last 30 days') },
                { label: 'Last 365 days', checked: f.since === '365 days ago', action: set('365 days ago', 'Last 365 days') },
                '-',
                { label: 'Select…', checked: !!f.until || /^\d{4}-/.test(f.since), action: () => FX.openDateDialog() },
            ], x, y);
        } else if (key === 'paths') {
            const items = [{ label: 'All', checked: !f.paths.length, action: () => { f.paths = []; reload(); } }];
            for (const p of st.recentPaths) {
                items.push({ label: p, checked: f.paths.includes(p), action: () => { f.paths = [p]; reload(); } });
            }
            items.push('-', { label: 'Select…', action: () => FX.openPathsDialog() });
            showMenu(items, x, y);
        } else if (key === 'range') {
            showMenu([{ label: 'Clear', action: () => { f.range = ''; f.rangeLabel = ''; reload(); } }], x, y);
        } else if (key === 'lineRange') {
            showMenu([
                { label: 'Show History for File', action: () => { f.paths = [f.lineRange.path]; f.lineRange = null; reload(); } },
                { label: 'Clear', action: () => { f.lineRange = null; reload(); } },
            ], x, y);
        }
    }

    function branchFilterItem(name) {
        const f = st.filter;
        return {
            label: name,
            checked: f.branches.includes(name),
            keepOpen: true,
            action: e => {
                if (e && (e.ctrlKey || e.metaKey)) {
                    f.branches = f.branches.includes(name) ? f.branches.filter(b => b !== name) : f.branches.concat(name);
                } else {
                    f.branches = [name];
                }
                reload();
            },
        };
    }

    function userItem(value, label) {
        const f = st.filter;
        return {
            label,
            checked: f.users.includes(value),
            keepOpen: true,
            checkbox: true,
            action: e => {
                if (e && (e.ctrlKey || e.metaKey || e.checkbox)) {
                    f.users = f.users.includes(value) ? f.users.filter(u => u !== value) : f.users.concat(value);
                } else {
                    f.users = [value];
                }
                reload();
            },
        };
    }

    function rememberPaths(paths) {
        for (const p of paths) {
            st.recentPaths = [p].concat(st.recentPaths.filter(x => x !== p)).slice(0, 8);
        }
        persist();
    }

    function openViewMenu(anchor) {
        const [x, y] = anchorPos(anchor);
        const tog = (key, label, after) => ({
            label,
            checked: ui[key],
            action: () => {
                ui[key] = !ui[key];
                persist();
                (after || renderLog)();
            },
        });
        showMenu([
            tog('showBranches', 'Show Branches', () => { applyLayout(); renderToolbar(); }),
            tog('showDetails', 'Show Changes and Details', () => { applyLayout(); renderToolbar(); }),
            ...(preview ? preview.menuItems() : []),
            '-',
            { header: 'Highlight' },
            tog('highlightMine', 'My Commits (bold)'),
            tog('dimNotCurrent', 'Grey Out Commits Not in Current Branch', () => { if (ui.dimNotCurrent) { post({ type: 'loadReach' }); } renderLog(); }),
            tog('highlightMerges', 'Merge Commits'),
            '-',
            { header: 'Columns' },
            tog('showAuthor', 'Author', () => { renderHead(); renderLog(); }),
            tog('showDate', 'Date', () => { renderHead(); renderLog(); }),
            tog('showHash', 'Hash', () => { renderHead(); renderLog(); }),
            tog('showCommitter', 'Committer', () => { renderHead(); renderLog(); }),
            tog('showCommitDate', 'Commit Date', () => { renderHead(); renderLog(); }),
            // signatures are only read from git while the column is shown (gpg runs per signed commit)
            tog('showSignature', 'Signature', () => { renderHead(); if (ui.showSignature) { reload(true); } else { renderLog(); } }),
            '-',
            tog('showLongEdges', 'Show Long Edges', () => { updateGraphView(); renderLog(); }),
            tog('compactRefs', 'Compact References View'),
            '-',
            { label: 'Update Project Options…', action: () => post({ type: 'openUpdate', force: true }) },
        ], x - 200, y);
    }

    // ---------- modal dialogs ----------
    function modal(title, initial, multiline, onOk) {
        const back = el('div', { class: 'modal-back' });
        const m = el('div', { class: 'modal' });
        m.appendChild(el('h3', null, esc(title)));
        const input = multiline ? el('textarea') : el('input', { class: 'filter-input', style: 'margin:0;height:26px' });
        input.value = initial || '';
        m.appendChild(input);
        const btns = el('div', { class: 'btns' });
        const cancel = el('button', { class: 'btn' }, 'Cancel');
        const ok = el('button', { class: 'btn primary' }, 'OK');
        btns.append(cancel, ok);
        m.appendChild(btns);
        back.appendChild(m);
        document.body.appendChild(back);
        const close = v => {
            back.remove();
            onOk(v);
        };
        cancel.addEventListener('click', () => close(null));
        ok.addEventListener('click', () => close(input.value));
        input.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                close(null);
            } else if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                close(input.value);
            }
        });
        setTimeout(() => {
            input.focus();
            if (!multiline) {
                input.select();
            }
        }, 0);
    }

    function askText(title, initial, fn) {
        modal(title, initial, false, v => {
            if (v !== null && v !== undefined) {
                fn(v.trim());
            }
        });
    }

    // ---------- layout / splitters ----------
    function applyLayout() {
        $('branchesPane').style.display = ui.showBranches ? '' : 'none';
        $('split1').style.display = ui.showBranches ? '' : 'none';
        $('branchesPane').style.width = ui.branchesWidth + 'px';
        $('rightPane').style.display = ui.showDetails ? '' : 'none';
        $('split2').style.display = ui.showDetails ? '' : 'none';
        $('rightPane').style.width = ui.rightWidth + 'px';
        $('changesPane').style.flex = `${1 - ui.detailsHeight} 1 0`;
        $('detailsPane').style.flex = `${ui.detailsHeight} 1 0`;
        $('btnGroup').classList.toggle('on', ui.groupByDir);
        if (preview) {
            preview.layout();
        }
        renderLog();
    }

    function dragSplitter(id, onMove) {
        const s = $(id);
        s.addEventListener('mousedown', e => {
            e.preventDefault();
            s.classList.add('drag');
            const move = ev => onMove(ev);
            const up = () => {
                s.classList.remove('drag');
                window.removeEventListener('mousemove', move);
                window.removeEventListener('mouseup', up);
                persist();
            };
            window.addEventListener('mousemove', move);
            window.addEventListener('mouseup', up);
        });
    }

    dragSplitter('split1', e => {
        ui.branchesWidth = Math.max(120, Math.min(e.clientX, window.innerWidth * 0.5));
        applyLayout();
    });
    dragSplitter('split2', e => {
        ui.rightWidth = Math.max(180, Math.min(window.innerWidth - e.clientX, window.innerWidth * 0.7));
        applyLayout();
    });
    dragSplitter('split3', e => {
        const r = $('rightPane').getBoundingClientRect();
        ui.detailsHeight = Math.max(0.1, Math.min(0.9, 1 - (e.clientY - r.top) / r.height));
        applyLayout();
    });

    // focus tracking for selection colors
    for (const id of ['branches', 'logScroll', 'changes', 'details']) {
        const p = $(id);
        p.addEventListener('focus', () => {
            st.focusedPane = id;
            p.classList.add('focused');
        });
        p.addEventListener('blur', () => p.classList.remove('focused'));
    }

    // ---------- log loading ----------
    function reload(keepSelection) {
        st.req = nextReq();
        st.loading = true;
        st.stale = false;
        st.done = false;
        st.pendingKeepSel = keepSelection ? [...st.sel] : null;
        if (!keepSelection) {
            st.sel.clear();
            st.focus = -1;
            st.anchor = -1;
        }
        renderToolbar();
        renderTabs();
        persistState();
        st.logSignatures = ui.showSignature;
        post({ type: 'loadLog', filter: st.filter, skip: 0, requestId: st.req, signatures: ui.showSignature });
    }

    function refresh(force) {
        post({ type: 'loadRefs' });
        reload(true);
        void force;
    }

    function loadMore() {
        if (st.loading || st.done) {
            return;
        }
        st.loading = true;
        post({ type: 'loadLog', filter: st.filter, skip: st.commits.length, requestId: st.req, signatures: ui.showSignature });
    }

    /** A page of the log into a tab's state (no DOM, the tab may be in the background). Returns the hash hit row or -1. */
    function applyLog(s, m) {
        s.loading = false;
        s.done = m.done;
        s.loaded = true;
        s.noRepo = !!m.noRepo;
        if (m.skip === 0) {
            s.commits = m.commits;
            const res = GraphLayout.layout(s.commits, null);
            s.rows = res.rows;
            s.graphState = res.state;
            s.index = new Map(s.commits.map((c, i) => [c.hash, i]));
            if (s.pendingKeepSel) {
                s.sel = new Set(s.pendingKeepSel.filter(h => s.index.has(h)));
                const first = [...s.sel].map(h => s.index.get(h)).sort((a, b) => a - b)[0];
                s.focus = first === undefined ? -1 : first;
                s.anchor = s.focus;
                s.pendingKeepSel = null;
            } else {
                s.scrollTop = 0;
            }
        } else {
            const res = GraphLayout.layout(m.commits, s.graphState);
            for (const c of m.commits) {
                s.index.set(c.hash, s.commits.length);
                s.commits.push(c);
            }
            s.rows = s.rows.concat(res.rows);
        }
        s.view = GraphView.view(s.rows, { longEdges: ui.showLongEdges });
        if (m.hashHit && s.index.has(m.hashHit)) {
            const i = s.index.get(m.hashHit);
            s.sel = new Set([m.hashHit]);
            s.focus = i;
            s.anchor = i;
            s.scrollTop = Math.max(0, i * ROW - 200);
            return i;
        }
        return -1;
    }

    function onLog(m) {
        const t = tabs.find(x => x.s.req === m.requestId);
        if (!t) {
            return;
        }
        if (t !== activeTab) {
            applyLog(t.s, m); // shown when the tab is activated
            return;
        }
        const scrollTop = $('logScroll').scrollTop;
        const keep = m.skip === 0 && !!st.pendingKeepSel;
        const hit = applyLog(t.s, m);
        if (m.skip === 0) {
            $('logScroll').scrollTop = keep ? scrollTop : 0;
        }
        if (hit >= 0) {
            scrollToRow(hit, true);
        }
        renderLog();
        if (m.skip === 0) {
            selectionChanged();
        }
        renderEmpty();
    }

    function renderEmpty() {
        if (st.noRepo) {
            $('logSpacer').innerHTML = '<div class="empty">No Git repository in this workspace.</div>';
        } else if (st.loaded && !st.loading && !st.commits.length) {
            $('logSpacer').innerHTML = '<div class="empty">No commits matching the filters.</div>';
        }
    }

    // ---------- tabs ----------
    /** Short summary of a filter for a tab label: the branch, or what is filtered. */
    function filterSummary(f) {
        if (f.branches && f.branches.length) {
            return f.branches.join(', ');
        }
        if (f.range) {
            return f.rangeLabel || f.range;
        }
        if (f.lineRange) {
            return 'Lines of ' + f.lineRange.path.split('/').pop();
        }
        if (f.paths && f.paths.length) {
            return f.paths.map(p => p.split('/').pop() || p).join(', ');
        }
        if (f.text) {
            return '"' + f.text + '"';
        }
        if (f.users && f.users.length) {
            return f.users.join(', ');
        }
        if (f.since || f.until) {
            return f.sinceLabel || f.since || f.until;
        }
        return '';
    }

    function tabLabel(t) {
        return t.main ? 'Log' : filterSummary(t.s.filter) || 'Log ' + (tabs.indexOf(t) + 1);
    }

    function renderTabs() {
        const box = $('tabs');
        if (tabs.length < 2) {
            box.style.display = 'none';
            box.innerHTML = '';
            return;
        }
        box.style.display = '';
        box.innerHTML = tabs.map(t => {
            const label = tabLabel(t);
            return `<span class="tab${t === activeTab ? ' active' : ''}" data-id="${esc(t.id)}" title="${esc(label)}${t.main ? '' : ' (middle-click closes)'}">` +
                `<span class="tl">${esc(label)}</span>${t.main ? '' : '<span class="tx" title="Close Tab">✕</span>'}</span>`;
        }).join('');
    }

    function tabOf(target) {
        const e = target.closest('.tab');
        return e ? tabs.find(t => t.id === e.dataset.id) : null;
    }

    $('tabs').addEventListener('mousedown', e => {
        const t = tabOf(e.target);
        if (!t) {
            return;
        }
        if (e.button === 1) {
            e.preventDefault(); // no autoscroll
            closeTab(t);
        } else if (e.button === 0 && !e.target.closest('.tx')) {
            activateTab(t);
        }
    });
    $('tabs').addEventListener('click', e => {
        const t = tabOf(e.target);
        if (t && e.target.closest('.tx')) {
            closeTab(t);
        }
    });

    /** Shows a tab: its filter in the toolbar, its rows, scroll position, selection, changes and details. */
    function activateTab(t) {
        if (t === activeTab || !tabs.includes(t)) {
            return;
        }
        activeTab.s.scrollTop = $('logScroll').scrollTop;
        activeTab = t;
        closeMenu();
        renderTabs();
        renderToolbar();
        updateGraphView();
        $('logSpacer').innerHTML = '';
        renderLog(); // sets the height, so the scroll position fits
        $('logScroll').scrollTop = st.scrollTop || 0;
        if (!st.loaded || st.stale) {
            reload(st.stale === true);
        }
        renderLog();
        renderEmpty();
        renderChanges(st.changesFor !== selectedHashes().join(','));
        renderDetails();
        selectionChanged();
        persistState();
    }

    function openTab(filter) {
        const t = { id: 't' + (++tabSeq), s: newTabState(filter) };
        tabs.push(t);
        activateTab(t);
    }

    function closeTab(t) {
        const i = tabs.indexOf(t);
        if (t.main || i < 0) {
            return;
        }
        if (t === activeTab) {
            activateTab(tabs[i - 1] || tabs[0]);
        }
        tabs.splice(i, 1);
        renderTabs();
        persistState();
    }

    /** Something changed outside the active tab's view: the other tabs reload when shown. */
    function markOtherTabsStale(reset) {
        for (const t of tabs) {
            if (t !== activeTab) {
                t.s.stale = reset ? 'reset' : (t.s.stale || true);
                if (reset) {
                    t.s.commits = [];
                    t.s.index = new Map();
                    t.s.rows = [];
                    t.s.view = [];
                    t.s.sel = new Set();
                    t.s.focus = -1;
                    t.s.anchor = -1;
                    t.s.changesFor = '';
                    t.s.changes = [];
                    t.s.details = [];
                    t.s.scrollTop = 0;
                }
            }
        }
    }

    // ---------- log rendering ----------
    function updateGraphView() {
        st.view = GraphView.view(st.rows, { longEdges: ui.showLongEdges });
    }

    function renderHead() {
        const h = $('logHead');
        h.innerHTML = '';
        if (combined()) {
            h.appendChild(el('div', { class: 'c-root', title: 'Root (repository)' }));
        }
        h.appendChild(el('div', { class: 'c-subject' }, 'Subject'));
        const col = (key, label, widthKey) => {
            const d = el('div', { class: 'c-' + key, style: `width:${ui[widthKey]}px` }, esc(label));
            const rz = el('span', { class: 'col-resize' });
            rz.addEventListener('mousedown', e => {
                e.preventDefault();
                const startX = e.clientX;
                const startW = ui[widthKey];
                const move = ev => {
                    ui[widthKey] = Math.max(widthKey === 'signatureWidth' ? 24 : 50, startW - (ev.clientX - startX));
                    renderHead();
                    renderLog();
                };
                const up = () => {
                    window.removeEventListener('mousemove', move);
                    window.removeEventListener('mouseup', up);
                    persist();
                };
                window.addEventListener('mousemove', move);
                window.addEventListener('mouseup', up);
            });
            d.appendChild(rz);
            h.appendChild(d);
        };
        if (ui.showAuthor) {
            col('author', 'Author', 'authorWidth');
        }
        if (ui.showDate) {
            col('date', 'Date', 'dateWidth');
        }
        if (ui.showHash) {
            col('hash', 'Hash', 'hashWidth');
        }
        if (ui.showCommitter) {
            col('committer', 'Committer', 'committerWidth');
        }
        if (ui.showCommitDate) {
            col('commitdate', 'Commit Date', 'commitDateWidth');
        }
        if (ui.showSignature) {
            col('signature', 'Signature', 'signatureWidth');
        }
    }

    function graphSvg(row) {
        const w = Math.max(1, row.width) * LANE + 8;
        const X = c => 8 + c * LANE;
        const Y = y => y * ROW;
        let s = `<svg class="graph" width="${w}" height="${ROW}" viewBox="0 0 ${w} ${ROW}">`;
        for (const g of row.segs) {
            const color = COLORS[g.color % COLORS.length];
            const x1 = X(g.x1);
            const x2 = X(g.x2);
            const y1 = Y(g.y1);
            const y2 = Y(g.y2);
            if (x1 === x2) {
                s += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" style="stroke:${color}" stroke-width="1.6"/>`;
            } else {
                // smooth bend for angled edges
                const my = (y1 + y2) / 2;
                s += `<path d="M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}" fill="none" style="stroke:${color}" stroke-width="1.6"/>`;
            }
        }
        for (const a of row.arrows || []) {
            // a cut long edge ("Show Long Edges" off): arrow head at the end of the stub, click jumps to the other end
            const ac = COLORS[a.color % COLORS.length];
            const ax = X(a.x);
            const ay = Y(a.y);
            const d = a.dir === 'down' ? 1 : -1;
            s += `<path class="edge-arrow" data-target="${a.target}" d="M${ax - 3.5} ${ay - 3.5 * d} L${ax} ${ay} L${ax + 3.5} ${ay - 3.5 * d}" fill="none" style="stroke:${ac}" stroke-width="1.6"><title>${a.dir === 'down' ? 'Go to parent' : 'Go to child'}</title></path>`;
        }
        const color = COLORS[row.color % COLORS.length];
        if (row.isHead) {
            s += `<circle cx="${X(row.col)}" cy="${ROW / 2}" r="4.5" style="fill:var(--bg);stroke:${color}" stroke-width="2"/>`;
        } else {
            s += `<circle cx="${X(row.col)}" cy="${ROW / 2}" r="3.6" style="fill:${color}"/>`;
        }
        return s + '</svg>';
    }

    function refsHtml(c) {
        if (!c.refs.length) {
            return '';
        }
        const parts = [];
        const names = new Set(c.refs.map(r => r.name));
        for (const r of c.refs) {
            if (r.type === 'head' || r.type === 'remoteHead') {
                continue;
            }
            if (r.type === 'remote') {
                // "origin/main" next to local "main": shown as "origin & main"
                const local = r.name.slice(r.name.indexOf('/') + 1);
                if (names.has(local) && c.refs.some(x => x.type === 'branch' && x.name === local)) {
                    continue;
                }
            }
            let cls = r.type === 'branch' ? 'local' : r.type;
            let label = r.name;
            if (r.type === 'branch') {
                const remotes = c.refs.filter(x => x.type === 'remote' && x.name.slice(x.name.indexOf('/') + 1) === r.name);
                if (remotes.length) {
                    label = remotes.map(x => x.name.slice(0, x.name.indexOf('/'))).join(' & ') + ' & ' + r.name;
                }
            }
            const icon = r.type === 'tag' ? ICON.tag : ICON.branch;
            parts.push(`<span class="ref ${cls}${r.current ? ' current' : ''}" data-ref="${esc(r.name)}" data-type="${esc(r.type)}" title="${esc(r.name)}">${icon}${ui.compactRefs ? '' : esc(label)}</span>`);
        }
        if (c.refs.some(r => r.type === 'head') && !c.refs.some(r => r.current)) {
            parts.unshift(`<span class="ref head" title="HEAD (detached)">${ICON.branch}HEAD</span>`);
        }
        return parts.length ? `<span class="refs">${parts.join('')}</span>` : '';
    }

    function syncMarker(c) {
        const up = st.sync.upstreamOf && c.repo ? st.sync.upstreamOf.get(c.repo) : st.sync.upstream;
        if (st.sync.out.has(c.hash)) {
            return `<span class="sync out" title="Not pushed to ${esc(up)} yet">↑</span>`;
        }
        if (st.sync.in.has(c.hash)) {
            return `<span class="sync in" title="Not pulled from ${esc(up)} yet">↓</span>`;
        }
        return '';
    }

    // %G?: G good, U good but unknown validity, X/Y good but expired (key), R revoked, E cannot check, B bad, N none
    const SIGNATURE = {
        G: ['good', 'Good signature'],
        U: ['good', 'Good signature, unknown validity'],
        X: ['warn', 'Good signature, expired'],
        Y: ['warn', 'Good signature, expired key'],
        R: ['warn', 'Good signature, revoked key'],
        E: ['unknown', 'Signature cannot be checked (missing key)'],
        B: ['bad', 'Bad signature'],
    };

    function signatureHtml(c) {
        const sig = SIGNATURE[c.signature];
        if (!sig) {
            return '';
        }
        const icon = sig[0] === 'bad'
            ? '<path d="M8 1.5l5.5 2v4c0 3.5-2.5 6-5.5 7-3-1-5.5-3.5-5.5-7v-4z"/><path d="M6 6l4 4M10 6l-4 4"/>'
            : '<path d="M8 1.5l5.5 2v4c0 3.5-2.5 6-5.5 7-3-1-5.5-3.5-5.5-7v-4z"/><path d="M5.5 8l2 2 3-3.5"/>';
        const title = sig[1] + (c.signer ? ': ' + c.signer : '');
        return `<span class="sig ${sig[0]}" title="${esc(title)}"><svg viewBox="0 0 16 16">${icon}</svg></span>`;
    }

    function renderLog() {
        const scroll = $('logScroll');
        const spacer = $('logSpacer');
        const n = st.commits.length;
        spacer.style.height = (n + (st.done ? 0 : 1)) * ROW + 'px';
        if (!n) {
            if (!st.loading) {
                return;
            }
            spacer.innerHTML = '<div class="empty">Loading…</div>';
            return;
        }
        const top = scroll.scrollTop;
        const h = scroll.clientHeight || 600;
        const first = Math.max(0, Math.floor(top / ROW) - 10);
        const last = Math.min(n, Math.ceil((top + h) / ROW) + 10);
        const head = st.refs && st.refs.head;
        const me = st.me;
        const reach = st.headReach;
        const roots = combined();
        let html = '';
        for (let i = first; i < last; i++) {
            const c = st.commits[i];
            const row = st.view[i] || st.rows[i];
            row.isHead = st.heads ? st.heads.has(c.hash) : c.hash === head;
            const cls = ['log-row'];
            if (st.sel.has(c.hash)) {
                cls.push('sel');
            }
            if (i === st.focus) {
                cls.push('focus');
            }
            if (ui.highlightMine && me && c.author === me) {
                cls.push('mine');
            }
            if (ui.dimNotCurrent && reach && !reach.has(c.hash)) {
                cls.push('dim');
            }
            if (ui.highlightMerges && c.parents && c.parents.length > 1) {
                cls.push('merge');
            }
            html += `<div class="${cls.join(' ')}" data-i="${i}" style="top:${i * ROW}px">` +
                (roots ? `<div class="c-root" style="background:${rootColor(c.repo)}" title="${esc(repoName(c.repo))}"></div>` : '') +
                `<div class="c-subject">${graphSvg(row)}${syncMarker(c)}<span class="subject" title="${esc(c.subject)}">${esc(c.subject)}</span>${refsHtml(c)}</div>` +
                (ui.showAuthor ? `<div class="c-author" style="width:${ui.authorWidth}px" title="${esc(c.author)} <${esc(c.authorEmail)}>">${esc(c.author)}</div>` : '') +
                (ui.showDate ? `<div class="c-date" style="width:${ui.dateWidth}px">${fmtDate(c.authorDate)}</div>` : '') +
                (ui.showHash ? `<div class="c-hash" style="width:${ui.hashWidth}px">${c.hash.slice(0, 8)}</div>` : '') +
                (ui.showCommitter ? `<div class="c-committer" style="width:${ui.committerWidth}px" title="${esc(c.committer)} <${esc(c.committerEmail)}>">${esc(c.committer)}</div>` : '') +
                (ui.showCommitDate ? `<div class="c-commitdate" style="width:${ui.commitDateWidth}px">${c.commitDate ? fmtDate(c.commitDate) : ''}</div>` : '') +
                (ui.showSignature ? `<div class="c-signature" style="width:${ui.signatureWidth}px">${signatureHtml(c)}</div>` : '') +
                '</div>';
        }
        if (!st.done) {
            html += `<div class="loading-more" style="top:${n * ROW}px">Loading…</div>`;
        }
        spacer.innerHTML = html;
        if (!st.done && last >= n - 5) {
            loadMore();
        }
    }

    $('logScroll').addEventListener('scroll', () => requestAnimationFrame(renderLog));
    window.addEventListener('resize', () => renderLog());

    function scrollToRow(i, center) {
        const s = $('logScroll');
        const y = i * ROW;
        if (center) {
            s.scrollTop = Math.max(0, y - s.clientHeight / 2);
        } else if (y < s.scrollTop) {
            s.scrollTop = y;
        } else if (y + ROW > s.scrollTop + s.clientHeight) {
            s.scrollTop = y + ROW - s.clientHeight;
        }
    }

    // ---------- selection ----------
    function selectedHashes() {
        // log order: newest first
        return [...st.sel].filter(h => st.index.has(h)).sort((a, b) => st.index.get(a) - st.index.get(b));
    }

    function repoOfHash(h) {
        const c = st.index.has(h) ? st.commits[st.index.get(h)] : null;
        return c && c.repo ? c.repo : null;
    }

    function selectSingle(i) {
        st.sel = new Set([st.commits[i].hash]);
        st.focus = i;
        st.anchor = i;
    }

    function selectRange(a, b) {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        st.sel = new Set(st.commits.slice(lo, hi + 1).map(c => c.hash));
    }

    let selTimer = null;
    function selectionChanged() {
        renderLog();
        clearTimeout(selTimer);
        selTimer = setTimeout(() => {
            const hashes = selectedHashes();
            const key = hashes.join(',');
            if (key === st.changesFor) {
                return;
            }
            st.changesFor = key;
            st.changesParent = 0;
            st.changes = [];
            st.changeSel.clear();
            st.changeFocus = -1;
            st.details = [];
            renderChanges(true);
            renderDetails();
            if (hashes.length) {
                st.changesReq = nextReq();
                post({ type: 'loadChanges', hashes, requestId: st.changesReq, parent: 0, repo: repoOfHash(hashes[0]) });
                st.detailsReq = nextReq();
                for (const h of hashes.slice(0, 20)) {
                    post({ type: 'loadDetails', hash: h, requestId: st.detailsReq, repo: repoOfHash(h) });
                }
            }
        }, 90);
    }

    $('logSpacer').addEventListener('mousedown', e => {
        const rowEl = e.target.closest('.log-row');
        if (!rowEl) {
            return;
        }
        $('logScroll').focus();
        const arrow = e.target.closest('.edge-arrow');
        if (arrow && e.button === 0 && Number(arrow.dataset.target) >= 0) {
            const t = Number(arrow.dataset.target);
            selectSingle(t);
            scrollToRow(t, true);
            selectionChanged();
            return;
        }
        const i = Number(rowEl.dataset.i);
        const h = st.commits[i].hash;
        if (e.button === 2) {
            if (!st.sel.has(h)) {
                selectSingle(i);
                selectionChanged();
            }
            return;
        }
        if (e.shiftKey && st.anchor >= 0) {
            selectRange(st.anchor, i);
            st.focus = i;
        } else if (e.ctrlKey || e.metaKey) {
            if (st.sel.has(h)) {
                st.sel.delete(h);
            } else {
                st.sel.add(h);
            }
            st.focus = i;
            st.anchor = i;
        } else {
            selectSingle(i);
        }
        selectionChanged();
        // double-click (by click count: the rows are re-rendered on the first click, so no 'dblclick' follows)
        if (e.button === 0 && e.detail === 2 && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
            commitAction('showDiff');
        }
    });

    $('logSpacer').addEventListener('contextmenu', e => {
        const refEl = e.target.closest('.ref');
        e.preventDefault();
        if (refEl && refEl.dataset.type && refEl.dataset.type !== 'head') {
            const type = refEl.dataset.type === 'branch' ? 'local' : refEl.dataset.type;
            const rowEl = refEl.closest('.log-row');
            const c = rowEl ? st.commits[Number(rowEl.dataset.i)] : null;
            const ref = { name: refEl.dataset.ref, type };
            if (c && c.repo && st.multi) {
                ref.repo = c.repo;
            }
            showMenu(branchMenuItems(ref), e.clientX, e.clientY);
            return;
        }
        if (!e.target.closest('.log-row')) {
            return;
        }
        showMenu(commitMenuItems(), e.clientX, e.clientY);
    });

    function commitAction(action) {
        const hashes = selectedHashes();
        if (!hashes.length) {
            return;
        }
        post({ type: 'commitAction', action, hashes, parent: st.changesParent, repo: repoOfHash(hashes[0]) });
    }

    function commitMenuItems() {
        const hashes = selectedHashes();
        const one = hashes.length === 1;
        const c = one ? st.commits[st.index.get(hashes[0])] : null;
        const headRefs = refsOf(c && c.repo);
        const isHead = one && headRefs && hashes[0] === headRefs.head;
        const a = (label, action, enabled, kb) => ({ label, enabled: enabled !== false, kb, action: () => commitAction(action) });
        return [
            a('Copy Revision Number', 'copyHash', true, 'Ctrl+Alt+Shift+C'),
            a('Copy Subject', 'copySubject'),
            a('Create Patch…', 'createPatch'),
            a('Cherry-Pick', 'cherryPick'),
            '-',
            a('Checkout Revision', 'checkout', one),
            a('Show Repository at Revision', 'showRepoAtRevision', one),
            a('Compare with Local', 'compareWithLocal', one),
            a('Compare Versions', 'compareCommits', hashes.length === 2),
            a('Show Diff', 'showDiff', true, 'Ctrl+D'),
            '-',
            a('Reset Current Branch to Here…', 'reset', one),
            a('Revert Commit', 'revert'),
            a('Undo Commit…', 'undoCommit', isHead),
            '-',
            a('Edit Commit Message…', 'editMessage', one, 'F2'),
            a('Fixup…', 'fixup', one),
            a('Squash Into…', 'squashInto', one),
            a('Squash Commits…', 'squash', hashes.length > 1),
            a('Drop Commits', 'drop'),
            a('Interactively Rebase from Here…', 'interactiveRebase', one),
            a('Push All up to Here…', 'pushUpToHere', one),
            '-',
            a('New Branch…', 'newBranch', one),
            a('New Tag…', 'newTag', one),
            '-',
            { label: 'Go to Parent Commit', kb: '→', enabled: one && c && c.parents.length > 0, action: () => goParent() },
            { label: 'Go to Child Commit', kb: '←', enabled: one, action: () => goChild() },
            a('Open in Browser', 'openInBrowser', one),
        ];
    }

    function goParent() {
        const hs = selectedHashes();
        if (!hs.length) {
            return;
        }
        const c = st.commits[st.index.get(hs[0])];
        const p = c && c.parents.find(x => st.index.has(x));
        if (p) {
            const i = st.index.get(p);
            selectSingle(i);
            scrollToRow(i);
            selectionChanged();
        }
    }

    function goChild() {
        const hs = selectedHashes();
        if (!hs.length) {
            return;
        }
        const h = hs[0];
        const i0 = st.index.get(h);
        for (let i = i0 - 1; i >= 0; i--) {
            if (st.commits[i].parents.includes(h)) {
                selectSingle(i);
                scrollToRow(i);
                selectionChanged();
                return;
            }
        }
    }

    $('logScroll').addEventListener('keydown', e => {
        const n = st.commits.length;
        if (!n) {
            return;
        }
        const pageRows = Math.max(1, Math.floor($('logScroll').clientHeight / ROW) - 1);
        let target = null;
        const cur = st.focus < 0 ? -1 : st.focus;
        const ctrl = e.ctrlKey || e.metaKey;
        switch (e.key) {
            case 'ArrowDown': target = Math.min(n - 1, cur + 1); break;
            case 'ArrowUp': target = Math.max(0, cur - 1); break;
            case 'PageDown': target = Math.min(n - 1, cur + pageRows); break;
            case 'PageUp': target = Math.max(0, cur - pageRows); break;
            case 'Home': target = 0; break;
            case 'End': target = n - 1; break;
            case 'ArrowRight': e.preventDefault(); goParent(); return;
            case 'ArrowLeft': e.preventDefault(); goChild(); return;
            case 'Enter': e.preventDefault(); commitAction('showDiff'); return;
            case 'F2': e.preventDefault(); commitAction('editMessage'); return;
            case 'ContextMenu': {
                e.preventDefault();
                const r = $('logScroll').getBoundingClientRect();
                showMenu(commitMenuItems(), r.left + 60, r.top + (Math.max(0, cur) * ROW - $('logScroll').scrollTop) + ROW);
                return;
            }
        }
        if (ctrl && (e.key === 'a' || e.key === 'A')) {
            e.preventDefault();
            st.sel = new Set(st.commits.map(c => c.hash));
            selectionChanged();
            return;
        }
        if (ctrl && (e.key === 'd' || e.key === 'D')) {
            e.preventDefault();
            commitAction('showDiff');
            return;
        }
        if (ctrl && e.altKey && e.shiftKey && (e.key === 'c' || e.key === 'C')) {
            e.preventDefault();
            commitAction('copyHash');
            return;
        }
        if (ctrl && (e.key === 'c' || e.key === 'C')) {
            e.preventDefault();
            commitAction('copyHash');
            return;
        }
        if (ctrl && (e.key === 'f' || e.key === 'F')) {
            e.preventDefault();
            focusSearch();
            return;
        }
        if (target === null) {
            return;
        }
        e.preventDefault();
        if (e.shiftKey && st.anchor >= 0) {
            selectRange(st.anchor, target);
            st.focus = target;
        } else {
            selectSingle(target);
        }
        scrollToRow(target);
        selectionChanged();
    });

    function focusSearch() {
        const i = $('searchInput');
        if (i) {
            i.focus();
            i.select();
        }
    }

    // ---------- changes pane ----------
    /** The path shown in the changes tree; commits of several repositories: below a folder per repository. */
    function changePath(ch, several) {
        return several && ch.repo ? repoName(ch.repo) + '/' + ch.path : ch.path;
    }

    function changeTree() {
        // returns flat list of visible nodes {kind: 'dir'|'file', depth, ...}
        const list = [];
        const several = new Set(st.changes.map(ch => ch.repo)).size > 1;
        if (!ui.groupByDir) {
            st.changes.forEach((ch, idx) => {
                const p = changePath(ch, several);
                list.push({ kind: 'file', depth: 0, ch, idx, label: p.split('/').pop(), desc: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '' });
            });
            return list;
        }
        const root = { dirs: new Map(), files: [] };
        st.changes.forEach((ch, idx) => {
            const parts = changePath(ch, several).split('/');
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
                // compress single-child directory chains: src/main/java/de
                let label = name;
                let cur = sub;
                let p = prefix ? prefix + '/' + name : name;
                while (cur.files.length === 0 && cur.dirs.size === 1) {
                    const [n2, s2] = [...cur.dirs.entries()][0];
                    label += '/' + n2;
                    p += '/' + n2;
                    cur = s2;
                }
                const count = countFiles(cur);
                list.push({ kind: 'dir', depth, label, path: p, count });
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

    function countFiles(node) {
        let n = node.files.length;
        for (const s of node.dirs.values()) {
            n += countFiles(s);
        }
        return n;
    }

    let visibleChanges = [];
    function renderChanges(loading) {
        if (preview) {
            preview.select(loading ? [] : selectedChanges());
        }
        const box = $('changes');
        const hashes = selectedHashes();
        $('changesTitle').innerHTML = hashes.length
            ? `Changes${parentSwitch(hashes)} <span class="file-count">${st.changes.length} file${st.changes.length === 1 ? '' : 's'}${hashes.length > 1 ? ` · ${hashes.length} commits` : ''}</span>`
            : 'Changes';
        if (!hashes.length) {
            box.innerHTML = '<div class="empty">Select a commit to see its changes.</div>';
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
        visibleChanges = changeTree();
        let html = '';
        visibleChanges.forEach((n, vi) => {
            const indent = 4 + n.depth * 14;
            if (n.kind === 'dir') {
                const open = !st.collapsedDirs.has(n.path);
                html += `<div class="tree-row" data-v="${vi}" style="padding-left:${indent}px"><span class="tw">${open ? '▼' : '▶'}</span><span class="ic">${FileIcons.iconHtml(n.label, open ? 'folderExpanded' : 'folder', ICON.folder)}</span><span class="name">${esc(n.label)}</span><span class="desc">${n.count} file${n.count === 1 ? '' : 's'}</span></div>`;
            } else {
                const ch = n.ch;
                const sel = st.changeSel.has(n.idx) ? ' sel' : '';
                const ren = ch.status === 'R' && ch.oldPath ? `<span class="desc">← ${esc(ch.oldPath)}</span>` : '';
                const desc = n.desc ? `<span class="desc">${esc(n.desc)}</span>` : '';
                html += `<div class="tree-row${sel}" data-v="${vi}" style="padding-left:${indent}px" title="${esc(ch.path)}"><span class="tw"></span><span class="ic">${FileIcons.iconHtml(ch.path, 'file', ICON.file)}</span><span class="name status-${ch.status}">${esc(n.label)}</span>${ren}${desc}</div>`;
            }
        });
        box.innerHTML = html;
    }

    /** A single merge commit shows its changes per parent. */
    function parentSwitch(hashes) {
        const c = hashes.length === 1 && st.index.has(hashes[0]) ? st.commits[st.index.get(hashes[0])] : null;
        if (!c || c.parents.length < 2) {
            return '';
        }
        const opts = c.parents.map((p, i) => `<option value="${i}"${i === st.changesParent ? ' selected' : ''}>Parent ${i + 1} (${esc(p.slice(0, 8))})</option>`).join('');
        return ` to <select class="parent-switch" id="parentSwitch" title="Show changes against this parent">${opts}</select>`;
    }

    $('changesTitle').addEventListener('change', e => {
        if (e.target.id !== 'parentSwitch') {
            return;
        }
        st.changesParent = Number(e.target.value);
        st.changes = [];
        st.changeSel.clear();
        st.changeFocus = -1;
        renderChanges(true);
        st.changesReq = nextReq();
        const hs = selectedHashes();
        post({ type: 'loadChanges', hashes: hs, requestId: st.changesReq, parent: st.changesParent, repo: repoOfHash(hs[0]) });
    });

    function selectedChanges() {
        return [...st.changeSel].sort((a, b) => a - b).map(i => st.changes[i]).filter(Boolean);
    }

    $('changes').addEventListener('mousedown', e => {
        const r = e.target.closest('.tree-row');
        if (!r) {
            return;
        }
        const vi = Number(r.dataset.v);
        const n = visibleChanges[vi];
        if (n.kind === 'dir') {
            if (e.button === 0) {
                if (st.collapsedDirs.has(n.path)) {
                    st.collapsedDirs.delete(n.path);
                } else {
                    st.collapsedDirs.add(n.path);
                }
                renderChanges();
            }
            return;
        }
        if (e.button === 2 && st.changeSel.has(n.idx)) {
            return;
        }
        if (e.shiftKey && st.changeFocus >= 0) {
            const a = visibleChanges.findIndex(x => x.kind === 'file' && x.idx === st.changeFocus);
            const lo = Math.min(a, vi);
            const hi = Math.max(a, vi);
            st.changeSel = new Set(visibleChanges.slice(lo, hi + 1).filter(x => x.kind === 'file').map(x => x.idx));
        } else if (e.ctrlKey || e.metaKey) {
            if (st.changeSel.has(n.idx)) {
                st.changeSel.delete(n.idx);
            } else {
                st.changeSel.add(n.idx);
            }
            st.changeFocus = n.idx;
        } else {
            st.changeSel = new Set([n.idx]);
            st.changeFocus = n.idx;
        }
        renderChanges();
        // double-click: the full diff of the file in an editor. Detected by the click count, since the tree is
        // re-rendered on the first click and the browser then fires no 'dblclick' for the replaced row.
        if (e.button === 0 && e.detail === 2 && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
            post({ type: 'openDiff', change: n.ch });
        }
    });

    function fileAction(action) {
        const changes = selectedChanges();
        if (!changes.length && action !== 'showAllDiffs') {
            return;
        }
        post({ type: 'fileAction', action, changes: changes.length ? changes : st.changes, hashes: selectedHashes() });
    }

    function fileMenuItems() {
        const ch = selectedChanges();
        const one = ch.length === 1;
        const a = (label, action, enabled, kb) => ({ label, enabled: enabled !== false, kb, action: () => fileAction(action) });
        return [
            a('Show Diff', 'showDiff', one, 'Ctrl+D'),
            a('Show Diff for Selected Files', 'showAllDiffs', ch.length > 0),
            a('Compare with Local', 'compareWithLocal', one),
            a('Compare Before with Local', 'compareBeforeWithLocal', one && !!ch[0].before),
            '-',
            a('Edit Source', 'openFile', one, 'F4'),
            a('Open Repository Version', 'openRepoVersion', one),
            '-',
            a('Revert Selected Changes', 'revertChanges', ch.length > 0),
            a('Cherry-Pick Selected Changes', 'applyChanges', ch.length > 0),
            a('Get from Revision', 'getFromRevision', ch.length > 0),
            '-',
            a('Show History', 'history', one),
            a('Copy Path', 'copyPath', ch.length > 0),
        ];
    }

    $('changes').addEventListener('contextmenu', e => {
        e.preventDefault();
        const r = e.target.closest('.tree-row');
        if (!r) {
            return;
        }
        const n = visibleChanges[Number(r.dataset.v)];
        if (n.kind === 'file') {
            showMenu(fileMenuItems(), e.clientX, e.clientY);
        }
    });

    $('changes').addEventListener('keydown', e => {
        const files = visibleChanges.filter(x => x.kind === 'file');
        if (!files.length) {
            return;
        }
        const ctrl = e.ctrlKey || e.metaKey;
        let pos = files.findIndex(x => x.idx === st.changeFocus);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            pos = e.key === 'ArrowDown' ? Math.min(files.length - 1, pos + 1) : Math.max(0, pos - 1);
            const idx = files[pos].idx;
            if (e.shiftKey) {
                st.changeSel.add(idx);
            } else {
                st.changeSel = new Set([idx]);
            }
            st.changeFocus = idx;
            renderChanges();
        } else if (e.key === 'Enter' || (ctrl && (e.key === 'd' || e.key === 'D'))) {
            e.preventDefault();
            fileAction(st.changeSel.size > 1 ? 'showAllDiffs' : 'showDiff');
        } else if (e.key === 'F4') {
            e.preventDefault();
            fileAction('openFile');
        } else if (ctrl && (e.key === 'a' || e.key === 'A')) {
            e.preventDefault();
            st.changeSel = new Set(files.map(x => x.idx));
            renderChanges();
        }
    });

    $('btnShowDiff').addEventListener('click', () => {
        if (st.changeSel.size === 1) {
            fileAction('showDiff');
        } else if (st.changeSel.size > 1) {
            fileAction('showAllDiffs');
        } else if (st.changes.length) {
            post({ type: 'openAllDiffs', changes: st.changes });
        }
    });
    $('btnGroup').addEventListener('click', () => {
        ui.groupByDir = !ui.groupByDir;
        persist();
        applyLayout();
        renderChanges();
    });
    $('btnExpand').addEventListener('click', () => {
        st.collapsedDirs.clear();
        renderChanges();
    });
    $('btnCollapse').addEventListener('click', () => {
        for (const n of changeTree()) {
            if (n.kind === 'dir') {
                st.collapsedDirs.add(n.path);
            }
        }
        renderChanges();
    });

    // ---------- details ----------
    function renderDetails() {
        const box = $('details');
        const hashes = selectedHashes();
        if (!hashes.length) {
            box.innerHTML = '<div class="empty">Select a commit to see its details.</div>';
            return;
        }
        const byHash = new Map(st.details.map(d => [d.hash, d]));
        let html = '';
        for (const h of hashes.slice(0, 20)) {
            const d = byHash.get(h);
            if (!d) {
                html += '<div class="commit"><div class="meta">Loading…</div></div>';
                continue;
            }
            const lines = d.body.split('\n');
            const subj = esc(lines[0]);
            const rest = esc(lines.slice(1).join('\n'));
            const c = st.commits[st.index.get(h)];
            const refs = c ? c.refs.filter(r => r.type !== 'head' && r.type !== 'remoteHead').map(r => r.name) : [];
            let meta = `<span class="hash" data-copy="${esc(d.hash)}" title="Copy">${esc(d.hash.slice(0, 10))}</span> ` +
                `${esc(d.author)} &lt;${esc(d.authorEmail)}&gt; on ${fmtLong(d.authorDate)}`;
            if (d.committer !== d.author || Math.abs(d.commitDate - d.authorDate) > 60) {
                meta += `<br>committed by ${esc(d.committer)} on ${fmtLong(d.commitDate)}`;
            }
            if (d.parents.length > 1) {
                meta += `<br>Merge of ${d.parents.map(p => `<a data-goto="${esc(p)}">${esc(p.slice(0, 8))}</a>`).join(', ')}`;
            }
            if (refs.length) {
                meta += `<br>${refs.map(esc).join(', ')}`;
            }
            if (combined() && c && c.repo) {
                meta += `<br><span class="root-dot" style="background:${rootColor(c.repo)}"></span>Root: <span title="${esc(c.repo)}">${esc(repoName(c.repo))}</span>`;
            }
            const cont = st.containing.get(h);
            meta += '<div class="branches">' + (cont
                ? `In ${cont.length} branch${cont.length === 1 ? '' : 'es'}: ${cont.map(esc).join(', ')}`
                : `<a data-contains="${esc(h)}">Show branches containing this commit</a>`) + '</div>';
            html += `<div class="commit"><div class="msg"><span class="subj">${subj}</span>${rest ? '\n' + rest : ''}</div><div class="meta">${meta}</div></div>`;
        }
        if (hashes.length > 20) {
            html += `<div class="meta">… and ${hashes.length - 20} more commits</div>`;
        }
        box.innerHTML = html;
    }

    $('details').addEventListener('click', e => {
        const t = e.target;
        if (t.dataset.contains) {
            post({ type: 'loadContaining', hash: t.dataset.contains, repo: repoOfHash(t.dataset.contains) });
            t.textContent = 'Loading…';
        } else if (t.dataset.goto && st.index.has(t.dataset.goto)) {
            const i = st.index.get(t.dataset.goto);
            selectSingle(i);
            scrollToRow(i, true);
            selectionChanged();
        } else if (t.dataset.copy) {
            post({ type: 'commitAction', action: 'copyHash', hashes: [t.dataset.copy] });
        }
    });

    // ---------- branches pane ----------
    let branchRows = [];

    const BICON = {
        mine: '<svg viewBox="0 0 16 16"><circle cx="8" cy="5" r="2.5"/><path d="M3 14c0-3 2.2-5 5-5s5 2 5 5"/></svg>',
        dirs: '<svg viewBox="0 0 16 16"><path d="M1.5 3.5h5l1.5 1.5h6.5v8h-13z"/></svg>',
    };

    /** Favorites of a repository (combined log) or of the current one. */
    function favoriteSet(repo) {
        const info = repo && st.multi ? st.multi.get(repo) : null;
        if (info) {
            if (!info.favorites) {
                info.favorites = new Set(BranchTree.defaultFavorites(info.refs));
            }
            return info.favorites;
        }
        if (!st.favorites) {
            st.favorites = new Set(BranchTree.defaultFavorites(st.refs));
        }
        return st.favorites;
    }

    function treeOpts(repo) {
        const info = repo && st.multi ? st.multi.get(repo) : null;
        return {
            filter: st.branchFilter,
            collapsed: st.collapsedBranchNodes,
            groupByDir: ui.branchGroupByDir,
            favorites: favoriteSet(repo),
            mine: ui.showMyBranches ? (info ? info.myBranches : st.myBranches) : null,
            keyPrefix: info ? repo + '|' : '',
        };
    }

    /** Combined log: one top-level node per repository with its HEAD, Local, Remote and Tags below. */
    function buildBranchTree() {
        if (!st.multi) {
            return BranchTree.buildBranchTree(st.refs, treeOpts());
        }
        const rows = [];
        for (const repo of st.selected) {
            const info = st.multi.get(repo);
            if (!info) {
                continue;
            }
            const key = 'repo:' + repo;
            rows.push({ kind: 'group', depth: 0, label: repoName(repo), key, repo, repoNode: true });
            if (st.collapsedBranchNodes.has(key) && !st.branchFilter) {
                continue;
            }
            for (const r of BranchTree.buildBranchTree(info.refs, treeOpts(repo))) {
                r.depth += 1;
                r.repo = repo;
                if (r.ref) {
                    r.ref = Object.assign({}, r.ref, { repo });
                }
                rows.push(r);
            }
        }
        return rows;
    }

    function allBranchGroupKeys() {
        if (!st.multi) {
            return BranchTree.allGroupKeys(st.refs, treeOpts());
        }
        const keys = [];
        for (const repo of st.selected) {
            const info = st.multi.get(repo);
            if (info) {
                keys.push('repo:' + repo, ...BranchTree.allGroupKeys(info.refs, treeOpts(repo)));
            }
        }
        return keys;
    }

    /** Selection key of a branch row; with the repository in the combined log. */
    function branchKey(n) {
        return (n.repo ? n.repo + '|' : '') + n.ref.type + ':' + n.ref.name;
    }

    function toggleFavorite(ref) {
        const favs = favoriteSet(ref.repo);
        const k = BranchTree.favKey(ref);
        if (favs.has(k)) {
            favs.delete(k);
        } else {
            favs.add(k);
        }
        post({ type: 'setFavorites', repo: ref.repo || st.repo, favorites: [...favs] });
        renderBranches();
    }

    function renderBranchesHead() {
        const h = $('branchesHead');
        h.innerHTML = `<span class="title">Branches</span>
            <span class="icon-btn${ui.showMyBranches ? ' on' : ''}" data-a="mine" title="Show Only My Branches">${BICON.mine}</span>
            <span class="icon-btn${ui.branchGroupByDir ? ' on' : ''}" data-a="dirs" title="Group by Directory">${BICON.dirs}</span>
            <span class="icon-btn" data-a="expand" title="Expand All">${ICON.expand}</span>
            <span class="icon-btn" data-a="collapse" title="Collapse All">${ICON.collapse}</span>`;
    }

    $('branchesHead').addEventListener('click', e => {
        const b = e.target.closest('.icon-btn');
        if (!b) {
            return;
        }
        const a = b.dataset.a;
        if (a === 'mine') {
            ui.showMyBranches = !ui.showMyBranches;
            st.myBranches = null;
            if (ui.showMyBranches) {
                post({ type: 'loadMyBranches' });
            }
        } else if (a === 'dirs') {
            ui.branchGroupByDir = !ui.branchGroupByDir;
        } else if (a === 'expand') {
            st.collapsedBranchNodes.clear();
        } else if (a === 'collapse') {
            for (const k of allBranchGroupKeys()) {
                st.collapsedBranchNodes.add(k);
            }
        }
        persist();
        renderBranchesHead();
        renderBranches();
    });

    function renderBranches() {
        branchRows = buildBranchTree();
        const box = $('branches');
        let html = '';
        branchRows.forEach((n, i) => {
            const indent = 4 + n.depth * 14;
            if (n.kind === 'group') {
                const open = !st.collapsedBranchNodes.has(n.key) || (n.folder && st.branchFilter);
                const dot = n.repoNode ? `<span class="root-dot" style="background:${rootColor(n.repo)}"></span>` : '';
                html += `<div class="tree-row${n.repoNode ? ' repo-node' : ''}" data-b="${i}" style="padding-left:${indent}px"${n.repoNode ? ` title="${esc(n.repo)}"` : ''}><span class="tw">${open ? '▼' : '▶'}</span>${n.folder ? `<span class="ic">${ICON.folder}</span>` : ''}${dot}<span class="name">${esc(n.label)}</span></div>`;
            } else {
                const sel = st.branchSel === branchKey(n) ? ' sel' : '';
                const cur = n.current ? ' current' : '';
                const color = n.ref.type === 'tag' ? 'var(--c-tag)' : n.ref.type === 'remote' ? 'var(--c-remote)' : n.ref.type === 'head' ? 'var(--c-head)' : 'var(--c-local)';
                const icon = (n.ref.type === 'tag' ? ICON.tag : ICON.branch).replace('<svg ', `<svg style="stroke:${color}" `);
                const canFav = n.ref.type === 'local' || n.ref.type === 'remote';
                const star = canFav ? `<span class="fav${n.fav ? ' on' : ''}" title="${n.fav ? 'Remove from Favorites' : 'Add to Favorites'}">${ICON.star}</span>` : '';
                html += `<div class="tree-row${sel}${cur}" data-b="${i}" style="padding-left:${indent}px" title="${esc(n.tooltip || n.ref.name)}"><span class="tw"></span><span class="ic">${icon}</span><span class="name">${esc(n.label)}</span>${n.track ? `<span class="track">${esc(n.track)}</span>` : ''}${n.desc ? `<span class="desc">${esc(n.desc)}</span>` : ''}${star}</div>`;
            }
        });
        box.innerHTML = html;
    }

    $('branchFilter').addEventListener('input', e => {
        st.branchFilter = e.target.value;
        renderBranches();
    });

    $('branches').addEventListener('mousedown', e => {
        const r = e.target.closest('.tree-row');
        if (!r) {
            return;
        }
        const n = branchRows[Number(r.dataset.b)];
        if (n.kind === 'item' && e.button === 0 && e.target.closest('.fav')) {
            toggleFavorite(n.ref);
            return;
        }
        if (n.kind === 'group') {
            if (e.button === 0) {
                if (st.collapsedBranchNodes.has(n.key)) {
                    st.collapsedBranchNodes.delete(n.key);
                } else {
                    st.collapsedBranchNodes.add(n.key);
                }
                persist();
                renderBranches();
            }
            return;
        }
        st.branchSel = branchKey(n);
        renderBranches();
        if (e.button === 0) {
            // navigate the log to the branch's commit
            if (n.hash && st.index.has(n.hash)) {
                const i = st.index.get(n.hash);
                selectSingle(i);
                scrollToRow(i, true);
                selectionChanged();
            }
            // double-click (by click count, see the log rows): show only this branch
            if (e.detail === 2) {
                st.filter.branches = [n.ref.name];
                reload();
            }
        }
    });


    $('branches').addEventListener('contextmenu', e => {
        e.preventDefault();
        const r = e.target.closest('.tree-row');
        if (!r) {
            return;
        }
        const n = branchRows[Number(r.dataset.b)];
        if (n.kind === 'item' && n.ref.type !== 'head') {
            showMenu(branchMenuItems(n.ref), e.clientX, e.clientY);
        }
    });

    $('branches').addEventListener('keydown', e => {
        if (!branchRows.length) {
            return;
        }
        let i = branchRows.findIndex(n => n.kind === 'item' && st.branchSel === branchKey(n));
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const dir = e.key === 'ArrowDown' ? 1 : -1;
            let j = i;
            do {
                j += dir;
            } while (j >= 0 && j < branchRows.length && branchRows[j].kind !== 'item');
            if (j >= 0 && j < branchRows.length) {
                const n = branchRows[j];
                st.branchSel = branchKey(n);
                renderBranches();
                if (n.hash && st.index.has(n.hash)) {
                    const k = st.index.get(n.hash);
                    selectSingle(k);
                    scrollToRow(k, true);
                    selectionChanged();
                }
            }
        } else if (e.key === 'Enter' && i >= 0) {
            st.filter.branches = [branchRows[i].ref.name];
            reload();
        }
    });

    function branchMenuItems(ref) {
        const r = refsOf(ref.repo) || { current: null };
        const cur = r.current || 'HEAD';
        const isCurrent = ref.type === 'local' && ref.name === r.current;
        const b = (label, action, enabled) => ({ label, enabled: enabled !== false, action: () => post({ type: 'branchAction', action, ref }) });
        if (ref.type === 'tag') {
            return [
                b('Checkout', 'checkout'),
                b('New Branch from \'' + ref.name + '\'…', 'newBranchFrom'),
                '-',
                b('Compare with \'' + cur + '\'', 'compareWithCurrent'),
                b('Show Diff with Working Tree', 'showDiffWithWorkingTree'),
                '-',
                b('Merge into \'' + cur + '\'', 'mergeIntoCurrent'),
                b('Push Tag', 'pushTag'),
                b('Delete Tag', 'delete'),
                '-',
                { label: 'Show in Log Only', action: () => { st.filter.branches = [ref.name]; reload(); } },
                { label: 'Show in New Tab', action: () => openTab({ branches: [ref.name] }) },
            ];
        }
        const lb = ref.type === 'local' ? (r.local || []).find(x => x.name === ref.name) : null;
        const fav = favoriteSet(ref.repo).has(BranchTree.favKey(ref));
        return [
            { label: fav ? 'Remove from Favorites' : 'Add to Favorites', action: () => toggleFavorite(ref) },
            '-',
            b('Checkout', 'checkout', !isCurrent),
            b('New Branch from \'' + ref.name + '\'…', 'newBranchFrom'),
            b('Checkout and Rebase onto \'' + cur + '\'', 'checkoutAndRebase', !isCurrent && ref.type === 'local'),
            '-',
            b('Compare with \'' + cur + '\'', 'compareWithCurrent', !isCurrent),
            b('Show Diff with Working Tree', 'showDiffWithWorkingTree'),
            b('Show Diff with \'' + cur + '\'', 'showDiffWithCurrent', !isCurrent),
            '-',
            b('Rebase \'' + cur + '\' onto \'' + ref.name + '\'', 'rebaseCurrentOnto', !isCurrent),
            b('Merge \'' + ref.name + '\' into \'' + cur + '\'', 'mergeIntoCurrent', !isCurrent),
            '-',
            b('Update', 'pull', isCurrent),
            b('Update Selected', 'updateSelected', !!(lb && lb.upstream)),
            b('Push…', 'push', ref.type === 'local'),
            ...(lb && !lb.upstream ? [b('Track Branch…', 'track')] : []),
            '-',
            b('Rename…', 'rename', ref.type === 'local'),
            b('Delete', 'delete', !isCurrent),
            '-',
            { label: 'Show in Log Only', action: () => { st.filter.branches = [ref.name]; reload(); } },
            { label: 'Show in New Tab', action: () => openTab({ branches: [ref.name] }) },
        ];
    }

    // ---------- global keys ----------
    window.addEventListener('keydown', e => {
        const ctrl = e.ctrlKey || e.metaKey;
        if (ctrl && (e.key === 'f' || e.key === 'F') && document.activeElement && document.activeElement.tagName !== 'INPUT') {
            e.preventDefault();
            focusSearch();
        } else if (e.key === 'F5' || (ctrl && (e.key === 'r' || e.key === 'R'))) {
            e.preventDefault();
            refresh(true);
        }
    });

    // ---------- messages from the extension ----------
    window.addEventListener('message', ev => {
        const m = ev.data;
        switch (m.type) {
            case 'repos': {
                const selected = m.selected || (m.current ? [m.current] : []);
                const changed = m.current !== st.repo || selected.join('\n') !== st.selected.join('\n');
                st.repos = m.repos;
                st.repo = m.current;
                st.selected = selected;
                renderToolbar();
                if (changed) {
                    st.refs = null;
                    st.multi = null;
                    st.heads = null;
                    st.myBranches = null;
                    st.containing.clear();
                    st.headReach = null;
                    st.commits = [];
                    st.changesFor = '';
                    markOtherTabsStale(true);
                    renderHead();
                    post({ type: 'loadRefs' });
                    reload();
                }
                break;
            }
            case 'config':
                if (m.config) {
                    Object.assign(ui, m.config);
                    renderBranchesHead();
                    updateGraphView();
                    if (ui.showSignature && st.logSignatures === false) {
                        reload(true);
                    }
                    renderHead();
                    applyLayout();
                    renderToolbar();
                }
                break;
            case 'refs':
                st.refs = m.refs;
                st.sync = {
                    upstream: m.sync && m.sync.upstream,
                    out: new Set(m.sync ? m.sync.outgoing : []),
                    in: new Set(m.sync ? m.sync.incoming : []),
                    upstreamOf: null,
                };
                st.multi = null;
                st.heads = null;
                if (m.multi) {
                    // combined log: refs per repository; branch names of all of them for the filters
                    st.multi = new Map(m.multi.map(x => [x.repo, {
                        refs: x.refs, sync: x.sync, favorites: x.favorites ? new Set(x.favorites) : null, myBranches: null,
                    }]));
                    st.heads = new Set(m.multi.map(x => x.refs.head).filter(Boolean));
                    for (const x of m.multi) {
                        if (!st.branchRepos.has(x.repo)) {
                            // a repository's Tags start collapsed, like the single repository's
                            st.branchRepos.add(x.repo);
                            st.collapsedBranchNodes.add(x.repo + '|tags');
                            persistState();
                        }
                    }
                    st.refs = mergeRefs(m.multi.map(x => x.refs), m.refs);
                    st.sync = { upstream: st.sync.upstream, out: new Set(), in: new Set(), upstreamOf: new Map() };
                    for (const x of m.multi) {
                        if (x.sync) {
                            x.sync.outgoing.forEach(h => st.sync.out.add(h));
                            x.sync.incoming.forEach(h => st.sync.in.add(h));
                            st.sync.upstreamOf.set(x.repo, x.sync.upstream);
                        }
                    }
                }
                st.authors = m.authors;
                st.me = m.me;
                st.favorites = m.favorites ? new Set(m.favorites) : null;
                if (ui.showMyBranches) {
                    post({ type: 'loadMyBranches' });
                }
                renderBranches();
                if (ui.dimNotCurrent) {
                    post({ type: 'loadReach' });
                }
                renderLog();
                break;
            case 'myBranches':
                if (st.multi && st.multi.has(m.repo) && ui.showMyBranches) {
                    st.multi.get(m.repo).myBranches = new Set(m.keys);
                    renderBranches();
                } else if (m.repo === st.repo && ui.showMyBranches) {
                    st.myBranches = new Set(m.keys);
                    renderBranches();
                }
                break;
            case 'log':
                onLog(m);
                break;
            case 'changes': {
                // the tab that asked (it may be in the background meanwhile)
                const t = tabs.find(x => x.s.changesReq === m.requestId) || activeTab;
                const s = t.s;
                if (m.hashes.join(',') !== s.changesFor || (m.parent || 0) !== s.changesParent) {
                    return;
                }
                s.changes = m.changes;
                s.changeSel = new Set();
                s.changeFocus = -1;
                if (t === activeTab) {
                    renderChanges();
                }
                break;
            }
            case 'fileDiff':
            case 'fileHighlight':
                if (preview) {
                    preview.onMessage(m);
                }
                break;
            case 'details': {
                const t = tabs.find(x => x.s.detailsReq === m.requestId);
                if (!t) {
                    return;
                }
                t.s.details.push(m.details);
                if (t === activeTab) {
                    renderDetails();
                }
                break;
            }
            case 'reach':
                st.headReach = new Set(m.hashes);
                renderLog();
                break;
            case 'containing':
                st.containing.set(m.hash, m.branches);
                renderDetails();
                break;
            case 'setFilter': {
                const f = st.filter;
                Object.assign(f, { text: '', branches: [], users: [], since: '', until: '', sinceLabel: '', paths: [], range: '', rangeLabel: '' }, m.filter);
                f.lineRange = m.filter.lineRange || null;
                if (m.filter.paths) {
                    rememberPaths(m.filter.paths);
                }
                reload();
                break;
            }
            case 'externalChange':
                st.containing.clear();
                markOtherTabsStale(false);
                refresh();
                break;
            case 'gotoHash':
                if (st.index.has(m.hash)) {
                    const i = st.index.get(m.hash);
                    selectSingle(i);
                    scrollToRow(i, true);
                    selectionChanged();
                    $('logScroll').focus();
                } else {
                    Object.assign(st.filter, { text: m.hash, branches: [], users: [], since: '', until: '', sinceLabel: '', paths: [], range: '', rangeLabel: '' });
                    st.filter.lineRange = null;
                    reload();
                }
                break;
            case 'focusSearch':
                focusSearch();
                break;
            case 'fileIcons':
                FileIcons.setTheme(m.icons);
                renderChanges();
                break;
            case 'busy':
                st.busy = m.busy;
                document.querySelectorAll('.busy').forEach(x => x.remove());
                if (m.busy) {
                    $('logPane').style.position = 'relative';
                    $('logPane').appendChild(el('div', { class: 'busy' }));
                }
                break;
            case 'promptMessage':
                modal(m.title + '  (Ctrl+Enter to confirm)', m.initial, true, v => post({ type: 'messageResult', id: m.id, value: v }));
                break;
        }
    });

    /** Branches, remote branches and tags of several repositories, each name once. */
    function mergeRefs(list, primary) {
        const uniq = key => {
            const seen = new Set();
            const out = [];
            for (const r of list) {
                for (const b of r[key] || []) {
                    if (!seen.has(b.name)) {
                        seen.add(b.name);
                        out.push(b);
                    }
                }
            }
            return out;
        };
        return { local: uniq('local'), remote: uniq('remote'), tags: uniq('tags'), current: primary ? primary.current : null, head: primary ? primary.head : null };
    }

    // ---------- API for the other webview scripts (push.js) ----------
    window.git4code = { post, el, esc, st, ICON, fmtDate, closeMenu, selectedHashes, $, repoHint, openTab };

    // ---------- start ----------
    renderTabs();
    renderBranchesHead();
    renderHead();
    applyLayout();
    renderToolbar();
    renderChanges();
    renderDetails();
    post({ type: 'ready' });
})();
