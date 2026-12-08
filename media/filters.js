'use strict';
// Log filters: the folder/file tree picker for the Paths filter, the date range dialog, and the
// suggestion dropdown under the search box. The pure helpers at the top are also used by the extension host and
// the tests (node); the UI part runs in the webview only.
(function (root) {
    const HASH_RE = /^[0-9a-f]{4,40}$/i;
    const ICON = {
        dir: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-icon-foreground)"><path d="M1.5 3.5h5l1.5 1.5h6.5v8h-13z"/></svg>',
        file: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-icon-foreground)"><path d="M3.5 1.5h6l3 3v10h-9z"/><path d="M9.5 1.5v3h3"/></svg>',
        branch: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-git4code-ref-local, var(--vscode-charts-yellow, #cca700))"><circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4"/></svg>',
        tag: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-git4code-ref-tag, var(--vscode-charts-green, #89d185))"><path d="M2 2h6l6 6-6 6-6-6z"/><circle cx="5" cy="5" r="1"/></svg>',
        recent: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-icon-foreground)"><circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/></svg>',
        hash: '<svg viewBox="0 0 16 16" style="stroke:var(--vscode-charts-purple)"><path d="M5.5 2l-1 12M11.5 2l-1 12M2.5 6h11M2 10h11"/></svg>',
    };

    // ---------- pure helpers ----------

    function pad2(n) {
        return n < 10 ? '0' + n : '' + n;
    }

    /** '2026-11-01' (or '2026-11-01 00:00:00') -> '01.11.26'; anything else is returned unchanged. */
    function shortDate(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
        return m ? `${m[3]}.${m[2]}.${m[1].slice(2)}` : (iso || '');
    }

    /** The date part ('2026-11-01') of a since/until value, or '' when it is not an ISO date (e.g. '7 days ago'). */
    function isoDay(value) {
        const m = /^(\d{4}-\d{2}-\d{2})/.exec(value || '');
        return m ? m[1] : '';
    }

    /** Chip label for a from-to date range: '01.11.26 – 15.11.26', 'Since 01.11.26', 'Until 15.11.26' or ''. */
    function dateLabel(from, to) {
        if (from && to) {
            return `${shortDate(from)} – ${shortDate(to)}`;
        }
        if (from) {
            return `Since ${shortDate(from)}`;
        }
        if (to) {
            return `Until ${shortDate(to)}`;
        }
        return '';
    }

    /**
     * Filter fields for a range of whole days. git reads a bare date as "that day at the current time",
     * so the bounds get explicit times.
     */
    function dateRange(from, to) {
        if (from && to && from > to) {
            [from, to] = [to, from];
        }
        return {
            since: from ? `${from} 00:00:00` : '',
            until: to ? `${to} 23:59:59` : '',
            sinceLabel: dateLabel(from, to),
        };
    }

    /**
     * Parses `git ls-tree -z HEAD -- <dir>/` output ("<mode> <type> <hash>\t<path>\0" records) into
     * [{name, path, dir}], folders first, then by name.
     */
    function parseTreeEntries(out) {
        const entries = [];
        for (const rec of (out || '').split('\0')) {
            const tab = rec.indexOf('\t');
            if (tab < 0) {
                continue;
            }
            const meta = rec.slice(0, tab).split(' ');
            const p = rec.slice(tab + 1);
            if (!p) {
                continue;
            }
            entries.push({ name: p.split('/').pop(), path: p, dir: meta[1] === 'tree' });
        }
        return sortEntries(entries);
    }

    function sortEntries(entries) {
        return entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) : (a.dir ? -1 : 1)));
    }

    /**
     * Folders and files of a repository file list (`git ls-tree -r --name-only HEAD`) whose path contains query
     * (case-insensitive). Entries whose name matches come before those matching only in a parent folder.
     */
    function matchPaths(files, query, limit) {
        const q = (query || '').trim().toLowerCase();
        const max = limit || 300;
        if (!q) {
            return [];
        }
        const dirs = new Set();
        const hits = [];
        for (const f of files) {
            if (!f) {
                continue;
            }
            const parts = f.split('/');
            for (let i = 1; i < parts.length; i++) {
                const d = parts.slice(0, i).join('/');
                if (!dirs.has(d)) {
                    dirs.add(d);
                    if (d.toLowerCase().includes(q)) {
                        hits.push({ name: parts[i - 1], path: d, dir: true });
                    }
                }
            }
            if (f.toLowerCase().includes(q)) {
                hits.push({ name: parts[parts.length - 1], path: f, dir: false });
            }
        }
        const rank = e => (e.name.toLowerCase().includes(q) ? 0 : 1);
        hits.sort((a, b) => rank(a) - rank(b) || (a.dir === b.dir ? 0 : (a.dir ? -1 : 1)) || a.path.length - b.path.length || (a.path < b.path ? -1 : 1));
        return hits.slice(0, max);
    }

    /** 0 exact, 1 prefix, 2 prefix of a name part (after / - _ .), 3 substring, -1 no match. */
    function matchScore(name, q) {
        const n = name.toLowerCase();
        if (n === q) {
            return 0;
        }
        if (n.startsWith(q)) {
            return 1;
        }
        const i = n.indexOf(q);
        if (i < 0) {
            return -1;
        }
        return /[/\-_.]/.test(n[i - 1]) || n.split(/[/\-_.]/).some(part => part.startsWith(q)) ? 2 : 3;
    }

    /**
     * Suggestions for the search box. sources: {branches: string[], tags: [{name, hash}], recent: string[]}.
     * Returns [{kind: 'hash'|'recent'|'branch'|'tag', label, value}]: a hash-like text first, then matches ranked
     * by how well they match (exact, prefix, name-part prefix, substring), recent searches before refs, then shorter
     * names, then source order (so pass tags newest first).
     * Without text only the recent searches are offered.
     */
    function suggest(text, sources, limit) {
        const s = sources || {};
        const max = limit || 15;
        const q = (text || '').trim().toLowerCase();
        const out = [];
        if (!q) {
            for (const r of (s.recent || []).slice(0, max)) {
                out.push({ kind: 'recent', label: r, value: r });
            }
            return out;
        }
        if (HASH_RE.test(q)) {
            out.push({ kind: 'hash', label: `Go to hash ${text.trim()}`, value: text.trim() });
        }
        const kindOrder = { recent: 0, branch: 1, tag: 2 };
        const perKind = { recent: 5, branch: 8, tag: 8 };
        const cands = [];
        const add = (kind, name, value) => {
            const sc = matchScore(name, q);
            if (sc >= 0 && !(kind === 'recent' && name.toLowerCase() === q)) {
                cands.push({ kind, label: name, value, sc, i: cands.length });
            }
        };
        for (const r of s.recent || []) {
            add('recent', r, r);
        }
        for (const b of s.branches || []) {
            add('branch', b, b);
        }
        for (const t of s.tags || []) {
            add('tag', t.name, t.name);
        }
        cands.sort((a, b) => a.sc - b.sc || kindOrder[a.kind] - kindOrder[b.kind] || a.label.length - b.label.length || a.i - b.i);
        const count = {};
        for (const c of cands) {
            count[c.kind] = (count[c.kind] || 0) + 1;
            if (count[c.kind] <= perKind[c.kind] && out.length < max) {
                out.push({ kind: c.kind, label: c.label, value: c.value });
            }
        }
        return out;
    }

    /** Puts text at the front of a recent-searches list (no duplicates, at most max entries). */
    function pushRecent(list, text, max) {
        const t = (text || '').trim();
        if (!t) {
            return (list || []).slice();
        }
        return [t].concat((list || []).filter(x => x !== t)).slice(0, max || 10);
    }

    /** Comma-separated path text -> clean, de-duplicated list. */
    function parsePathList(text) {
        const seen = new Set();
        for (const p of (text || '').split(',')) {
            const s = p.trim().replace(/\/+$/, '');
            if (s) {
                seen.add(s);
            }
        }
        return [...seen];
    }

    const api = { shortDate, isoDay, dateLabel, dateRange, parseTreeEntries, sortEntries, matchPaths, matchScore, suggest, pushRecent, parsePathList, HASH_RE };

    // ---------- webview UI ----------

    /**
     * deps: {st, post, reload, rememberPaths, persist, esc, el}. st.filter is the live filter,
     * st.recentSearches the persisted search history.
     */
    function ui(deps) {
        const { st, post, reload, esc, el } = deps;
        let req = 0;
        const pending = new Map();

        function request(msg) {
            return new Promise(resolve => {
                const id = ++req;
                pending.set(id, resolve);
                post(Object.assign({}, msg, { requestId: id }));
            });
        }

        window.addEventListener('message', ev => {
            const m = ev.data;
            if (m && (m.type === 'tree' || m.type === 'treeSearch') && pending.has(m.requestId)) {
                const r = pending.get(m.requestId);
                pending.delete(m.requestId);
                r(m.entries || []);
            }
        });

        function dialog(title, cls) {
            const back = el('div', { class: 'modal-back' });
            const m = el('div', { class: 'modal ' + (cls || '') });
            m.appendChild(el('h3', null, esc(title)));
            back.appendChild(m);
            document.body.appendChild(back);
            return { back, m };
        }

        function buttons(m, onCancel, onOk, extra) {
            const btns = el('div', { class: 'btns' });
            if (extra) {
                btns.appendChild(extra);
                btns.appendChild(el('span', { class: 'spacer' }));
            }
            const cancel = el('button', { class: 'btn' }, 'Cancel');
            const ok = el('button', { class: 'btn primary' }, 'OK');
            cancel.addEventListener('click', onCancel);
            ok.addEventListener('click', onOk);
            btns.append(cancel, ok);
            m.appendChild(btns);
            return ok;
        }

        // ----- date range -----

        function openDateDialog() {
            const f = st.filter;
            const { back, m } = dialog('Select Period', 'fx-date');
            const row = el('div', { class: 'fx-range' });
            row.innerHTML = `<label>From <input type="date" class="filter-input" id="fxFrom" value="${esc(isoDay(f.since))}"></label>
                <label>To <input type="date" class="filter-input" id="fxTo" value="${esc(isoDay(f.until))}"></label>`;
            m.appendChild(row);
            const from = row.querySelector('#fxFrom');
            const to = row.querySelector('#fxTo');
            const close = () => back.remove();
            const apply = () => {
                close();
                Object.assign(f, dateRange(from.value, to.value));
                reload();
            };
            buttons(m, close, apply);
            m.addEventListener('keydown', e => {
                if (e.key === 'Escape') {
                    close();
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    apply();
                }
            });
            setTimeout(() => from.focus(), 0);
        }

        // ----- folders and files -----

        function openPathsDialog() {
            const f = st.filter;
            const selected = new Set(f.paths);
            const children = new Map();   // dir ('' = root) -> entries
            const expanded = new Set();
            const { back, m } = dialog('Select Folders and Files', 'fx-paths');
            const q = el('input', { class: 'filter-input fx-q', placeholder: 'Filter by name or path' });
            const tree = el('div', { class: 'fx-tree', tabindex: '0' });
            const text = el('input', { class: 'filter-input fx-text', placeholder: 'Paths relative to the repository, comma-separated' });
            text.value = f.paths.join(', ');
            m.append(q, tree, el('div', { class: 'fx-hint' }, 'Selected paths (editable):'), text);
            let query = '';
            let results = null;

            const syncText = () => {
                text.value = [...selected].join(', ');
            };
            const row = (e, depth, showPath) => {
                const r = el('div', { class: 'fx-row', style: `padding-left:${4 + depth * 16}px`, 'data-p': e.path });
                const tw = e.dir && !showPath ? (expanded.has(e.path) ? '▾' : '▸') : '';
                r.innerHTML = `<span class="fx-tw">${tw}</span><input type="checkbox"${selected.has(e.path) ? ' checked' : ''}>` +
                    `<span class="fx-ic">${e.dir ? FileIcons.iconHtml(e.path, 'folder', ICON.dir) : FileIcons.iconHtml(e.path, 'file', ICON.file)}</span><span class="fx-name">${esc(showPath ? e.path : e.name)}</span>`;
                const cb = r.querySelector('input');
                cb.addEventListener('change', () => {
                    if (cb.checked) {
                        selected.add(e.path);
                    } else {
                        selected.delete(e.path);
                    }
                    syncText();
                });
                const toggle = () => {
                    if (!e.dir || showPath) {
                        return;
                    }
                    if (expanded.has(e.path)) {
                        expanded.delete(e.path);
                        render();
                    } else {
                        expanded.add(e.path);
                        load(e.path);
                    }
                };
                r.querySelector('.fx-tw').addEventListener('click', toggle);
                r.addEventListener('dblclick', ev => {
                    if (ev.target !== cb) {
                        if (e.dir && !showPath) {
                            toggle();
                        } else {
                            cb.click();
                        }
                    }
                });
                return r;
            };
            const render = () => {
                const top = tree.scrollTop;
                tree.innerHTML = '';
                if (query) {
                    if (!results) {
                        tree.appendChild(el('div', { class: 'fx-empty' }, 'Searching…'));
                    } else if (!results.length) {
                        tree.appendChild(el('div', { class: 'fx-empty' }, 'Nothing found'));
                    }
                    for (const e of results || []) {
                        tree.appendChild(row(e, 0, true));
                    }
                } else {
                    const walk = (dir, depth) => {
                        const list = children.get(dir);
                        if (!list) {
                            tree.appendChild(el('div', { class: 'fx-empty', style: `padding-left:${24 + depth * 16}px` }, 'Loading…'));
                            return;
                        }
                        for (const e of list) {
                            tree.appendChild(row(e, depth, false));
                            if (e.dir && expanded.has(e.path)) {
                                walk(e.path, depth + 1);
                            }
                        }
                    };
                    walk('', 0);
                }
                tree.scrollTop = top;
            };
            const load = dir => {
                if (children.has(dir)) {
                    render();
                    return;
                }
                render();
                request({ type: 'listTree', dir }).then(entries => {
                    children.set(dir, entries);
                    render();
                });
            };
            let qt = null;
            q.addEventListener('input', () => {
                clearTimeout(qt);
                qt = setTimeout(() => {
                    query = q.value.trim();
                    results = null;
                    render();
                    if (query) {
                        const asked = query;
                        request({ type: 'searchTree', query }).then(entries => {
                            if (asked === query) {
                                results = entries;
                                render();
                            }
                        });
                    }
                }, 200);
            });
            text.addEventListener('input', () => {
                selected.clear();
                for (const p of parsePathList(text.value)) {
                    selected.add(p);
                }
                tree.querySelectorAll('.fx-row').forEach(r => {
                    r.querySelector('input').checked = selected.has(r.dataset.p);
                });
            });
            const close = () => back.remove();
            const apply = () => {
                close();
                f.paths = parsePathList(text.value);
                if (deps.rememberPaths) {
                    deps.rememberPaths(f.paths);
                }
                reload();
            };
            buttons(m, close, apply);
            m.addEventListener('keydown', e => {
                if (e.key === 'Escape') {
                    close();
                } else if (e.key === 'Enter' && e.target.type !== 'checkbox') {
                    e.preventDefault();
                    apply();
                }
            });
            // open the folders of already selected paths
            for (const p of f.paths) {
                const parts = p.split('/');
                for (let i = 1; i < parts.length; i++) {
                    expanded.add(parts.slice(0, i).join('/'));
                }
            }
            load('');
            for (const d of expanded) {
                load(d);
            }
            setTimeout(() => q.focus(), 0);
        }

        // ----- search box suggestions -----

        let drop = null;
        let items = [];
        let hl = -1;
        let wasOpen = false;
        let hlKey = '';   // highlighted suggestion, restored when the toolbar rebuild re-opens the dropdown

        function closeSuggest() {
            if (drop) {
                drop.remove();
                drop = null;
            }
            items = [];
            hl = -1;
        }

        function sources() {
            const refs = st.refs || { local: [], remote: [], tags: [] };
            return {
                branches: refs.local.map(b => b.name).concat(refs.remote.map(b => b.name)),
                tags: refs.tags.slice().reverse(),
                recent: st.recentSearches || [],
            };
        }

        function rememberSearch(text) {
            const next = pushRecent(st.recentSearches, text, 10);
            if (next.join('\n') !== (st.recentSearches || []).join('\n')) {
                st.recentSearches = next;
                if (deps.persist) {
                    deps.persist();
                }
            }
        }

        function choose(it) {
            const f = st.filter;
            closeSuggest();
            wasOpen = false;
            if (it.kind === 'branch') {
                f.text = '';
                f.branches = [it.value];
            } else {
                // hash, tag (the host resolves it to its commit) or a recent search
                f.text = it.value;
                if (it.kind === 'recent') {
                    rememberSearch(it.value);
                }
            }
            reload();
        }

        function showSuggest(input, list) {
            closeSuggest();
            if (!list.length) {
                return;
            }
            items = list;
            drop = el('div', { class: 'menu fx-suggest' });
            const kindLabel = { hash: '', recent: 'recent', branch: 'branch', tag: 'tag' };
            list.forEach((it, i) => {
                const r = el('div', { class: 'item', 'data-i': String(i) },
                    `<span class="fx-k">${ICON[it.kind]}</span><span class="lbl">${esc(it.label)}</span><span class="kb">${kindLabel[it.kind]}</span>`);
                r.addEventListener('mousedown', e => {
                    e.preventDefault();
                    choose(it);
                });
                drop.appendChild(r);
            });
            document.body.appendChild(drop);
            const keep = list.findIndex(it => it.kind + ':' + it.value === hlKey);
            if (keep >= 0) {
                highlight(keep);
            }
            const rc = input.getBoundingClientRect();
            drop.style.left = rc.left + 'px';
            drop.style.top = (rc.bottom + 3) + 'px';
            drop.style.minWidth = Math.max(260, rc.width) + 'px';
        }

        function highlight(i) {
            if (!drop) {
                return;
            }
            const rows = drop.querySelectorAll('.item');
            rows.forEach(r => r.classList.remove('hl'));
            hl = i;
            hlKey = items[i] ? items[i].kind + ':' + items[i].value : '';
            if (rows[i]) {
                rows[i].classList.add('hl');
                rows[i].scrollIntoView({ block: 'nearest' });
            }
        }

        /** Call right after creating the search input, before its own key handlers are added. */
        function attachSuggest(input) {
            closeSuggest();
            const update = () => {
                showSuggest(input, suggest(input.value, sources()));
                wasOpen = !!drop;
            };
            input.addEventListener('input', () => {
                hlKey = '';
                update();
            });
            input.addEventListener('blur', () => setTimeout(() => {
                if (!input.isConnected) {
                    return;   // replaced by a toolbar rebuild, not left by the user
                }
                closeSuggest();
                wasOpen = false;
                if (input.value.trim() && input.value === st.filter.text) {
                    rememberSearch(input.value);
                }
            }, 0));
            input.addEventListener('keydown', e => {
                if (e.key === 'ArrowDown' && e.altKey) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    update();
                    return;
                }
                if (!drop) {
                    if (e.key === 'Enter') {
                        rememberSearch(input.value);
                    }
                    return;
                }
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    const n = items.length;
                    highlight(e.key === 'ArrowDown' ? (hl + 1) % n : (hl <= 0 ? n - 1 : hl - 1));
                } else if (e.key === 'Enter') {
                    if (hl >= 0) {
                        e.preventDefault();
                        e.stopImmediatePropagation();
                        choose(items[hl]);
                    } else {
                        closeSuggest();
                        wasOpen = false;
                        rememberSearch(input.value);
                    }
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    closeSuggest();
                    wasOpen = false;
                }
            });
            // the toolbar is rebuilt on every reload: keep the dropdown open on the new input
            if (wasOpen) {
                setTimeout(() => {
                    if (document.activeElement === input) {
                        update();
                    } else {
                        wasOpen = false;
                    }
                }, 0);
            }
        }

        return { openDateDialog, openPathsDialog, attachSuggest, closeSuggest };
    }

    api.ui = ui;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.IJFilters = api;
    }
})(typeof window !== 'undefined' ? window : this);
