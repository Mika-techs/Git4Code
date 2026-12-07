'use strict';
// Merge and Rebase dialogs, the Conflicts dialog and Manage Remotes (host side: src/actions.js).
(function () {
    const { post, el, esc } = window.git4code;
    const { shell, buttons, dialogOpen } = window.git4code.dialog;

    let listId = 0;

    /** An input with the repository's branches and tags as suggestions. */
    function refInput(refs, value, placeholder) {
        const id = 'dlg-refs-' + (++listId);
        const wrap = el('span', { class: 'dlg-ref' });
        const input = el('input', { class: 'filter-input dlg-input', list: id, spellcheck: 'false', placeholder: placeholder || '' });
        input.value = value || '';
        const dl = el('datalist', { id });
        dl.innerHTML = [...refs.local, ...refs.remote, ...refs.tags].map(n => `<option value="${esc(n)}">`).join('');
        wrap.append(input, dl);
        return { wrap, input };
    }

    function row(label, control) {
        const r = el('label', { class: 'dlg-row' }, `<span class="dlg-label">${esc(label)}</span>`);
        r.appendChild(control);
        return r;
    }

    function check(cls, label, flag, checked) {
        return `<label class="dlg-opt"><input type="checkbox" class="${cls}"${checked ? ' checked' : ''}> ${esc(label)}` +
            `<span class="desc">${esc(flag)}</span></label>`;
    }

    function radio(name, value, label, flag, checked) {
        return `<label class="dlg-opt"><input type="radio" name="${name}" value="${value}"${checked ? ' checked' : ''}> ${esc(label)}` +
            `<span class="desc">${esc(flag)}</span></label>`;
    }

    /** Escape closes, Ctrl+Enter (or Enter outside a text area) confirms. */
    function keys(d, onOk) {
        d.m.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                d.close();
            } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || e.target.tagName === 'INPUT')) {
                e.preventDefault();
                onOk();
            }
        });
    }

    // ---------- Merge ----------
    function openMerge(m) {
        if (dialogOpen()) {
            return;
        }
        const d = shell(`Merge into ${m.current}`, 'dlg merge-dialog');
        const branch = refInput(m.refs, m.branch, 'Branch, tag or revision to merge');
        d.m.appendChild(row('Merge', branch.wrap));
        const box = el('div', { class: 'dlg-opts' });
        box.innerHTML = '<div class="group-title">Fast-Forward</div>' +
            radio('mmode', 'default', 'Fast-forward when possible, otherwise create a merge commit', 'git merge', true) +
            radio('mmode', 'noFf', 'Always create a merge commit', '--no-ff') +
            radio('mmode', 'ffOnly', 'Fast-forward only', '--ff-only') +
            radio('mmode', 'squash', 'Squash all commits into the working tree, do not commit', '--squash') +
            '<div class="group-title">Options</div>' +
            check('m-nocommit', 'Do not commit the merge result', '--no-commit') +
            check('m-noverify', 'Skip commit hooks', '--no-verify') +
            check('m-unrelated', 'Allow unrelated histories', '--allow-unrelated-histories') +
            '<div class="group-title">Commit Message</div>';
        const msg = el('textarea', { class: 'm-msg', placeholder: 'Default: Merge branch \'…\'', spellcheck: 'false' });
        box.appendChild(msg);
        d.m.appendChild(box);
        const q = s => d.m.querySelector(s);
        const mode = () => (q('input[name="mmode"]:checked') || {}).value || 'default';
        const sync = () => {
            const noMessage = mode() === 'ffOnly' || mode() === 'squash';
            q('.m-nocommit').disabled = noMessage;
            msg.disabled = noMessage;
        };
        box.addEventListener('change', sync);
        const run = () => {
            const b = branch.input.value.trim();
            if (!b) {
                branch.input.focus();
                return;
            }
            post({
                type: 'mergeRun', repo: m.repo, branch: b, mode: mode(), noCommit: q('.m-nocommit').checked,
                noVerify: q('.m-noverify').checked, allowUnrelated: q('.m-unrelated').checked, message: msg.value,
            });
            d.close();
        };
        buttons(d.m, 'Merge', () => d.close(), run);
        keys(d, run);
        sync();
        setTimeout(() => branch.input.focus(), 0);
    }

    // ---------- Rebase ----------
    function openRebase(m) {
        if (dialogOpen()) {
            return;
        }
        const d = shell('Rebase', 'dlg rebase-options-dialog');
        const branch = refInput({ local: m.refs.local, remote: [], tags: [] }, m.current, m.current ? '' : 'Branch to rebase (HEAD is detached)');
        const upstream = refInput(m.refs, m.upstream, 'Branch to rebase onto');
        const onto = refInput(m.refs, '', 'New base');
        d.m.append(row('Rebase', branch.wrap), row('Onto', upstream.wrap));
        const box = el('div', { class: 'dlg-opts' });
        box.innerHTML = '<div class="group-title">Options</div>' +
            check('r-onto', 'Replay onto another base, starting after the branch above', '--onto') +
            '<div class="dlg-sub r-onto-row"></div>' +
            check('r-root', 'Rebase all commits of the branch, up to the root', '--root') +
            check('r-merges', 'Keep merge commits', '--rebase-merges') +
            check('r-autostash', 'Stash local changes before and restore them after', '--autostash', true) +
            '<div class="hint">The commits of the branch that are not in the "Onto" branch are replayed on top of it.</div>';
        box.querySelector('.r-onto-row').appendChild(onto.wrap);
        d.m.appendChild(box);
        const q = s => d.m.querySelector(s);
        const sync = () => {
            q('.r-onto-row').style.display = q('.r-onto').checked ? '' : 'none';
            upstream.input.disabled = q('.r-root').checked;
        };
        box.addEventListener('change', sync);
        const run = () => {
            const root = q('.r-root').checked;
            if (!root && !upstream.input.value.trim()) {
                upstream.input.focus();
                return;
            }
            const b = branch.input.value.trim();
            post({
                type: 'rebaseRun', repo: m.repo, branch: b === m.current ? '' : b, upstream: upstream.input.value.trim(),
                onto: q('.r-onto').checked ? onto.input.value.trim() : '', root, rebaseMerges: q('.r-merges').checked,
                autostash: q('.r-autostash').checked,
            });
            d.close();
        };
        buttons(d.m, 'Rebase', () => d.close(), run);
        keys(d, run);
        sync();
        setTimeout(() => (m.upstream ? branch.input : upstream.input).focus(), 0);
    }

    // ---------- Conflicts ----------
    let cf = null; // {d, st, sel: Set<path>, anchor, list, ...}

    const STATE = { modified: 'Modified', added: 'Added', deleted: 'Deleted' };

    function openConflicts(st) {
        if (cf) {
            return updateConflicts(st);
        }
        if (dialogOpen()) {
            return;
        }
        const d = shell('Conflicts', 'dlg conflicts-dialog');
        const title = el('div', { class: 'cf-title' });
        const body = el('div', { class: 'cf-body' });
        const list = el('div', { class: 'cf-list', tabindex: '0' });
        const side = el('div', { class: 'cf-side' });
        const btn = (label, fn, cls) => {
            const b = el('button', { class: 'btn' + (cls ? ' ' + cls : '') }, esc(label));
            b.addEventListener('click', fn);
            side.appendChild(b);
            return b;
        };
        body.append(list, side);
        d.m.append(title, body);
        const foot = el('div', { class: 'btns cf-foot' });
        const abort = el('button', { class: 'btn cf-abort' });
        const close = el('button', { class: 'btn' }, 'Close');
        const cont = el('button', { class: 'btn primary' });
        foot.append(abort, close, cont);
        d.m.appendChild(foot);
        cf = { d, st, sel: new Set(), anchor: -1, list, title, abort, cont };
        cf.yours = btn('Accept Yours', () => accept('ours'));
        cf.theirs = btn('Accept Theirs', () => accept('theirs'));
        cf.merge = btn('Merge…', () => mergeFile());
        cf.resolved = btn('Mark Resolved', () => {
            if (cf.sel.size) {
                post({ type: 'conflictsResolved', repo: cf.st.repo, paths: [...cf.sel] });
            }
        });
        abort.addEventListener('click', () => post({ type: 'conflictsAbort', repo: cf.st.repo }));
        close.addEventListener('click', closeConflicts);
        cont.addEventListener('click', () => post({ type: 'conflictsContinue', repo: cf.st.repo }));
        list.addEventListener('mousedown', e => {
            const r = e.target.closest('.cf-row');
            if (!r) {
                return;
            }
            const i = Number(r.dataset.i);
            const p = cf.st.files[i].path;
            if (e.detail === 2) {
                cf.sel = new Set([p]);
                renderConflicts();
                mergeFile();
                return;
            }
            if (e.shiftKey && cf.anchor >= 0) {
                const [a, b] = [Math.min(cf.anchor, i), Math.max(cf.anchor, i)];
                cf.sel = new Set(cf.st.files.slice(a, b + 1).map(f => f.path));
            } else if (e.ctrlKey || e.metaKey) {
                if (cf.sel.has(p)) {
                    cf.sel.delete(p);
                } else {
                    cf.sel.add(p);
                }
                cf.anchor = i;
            } else {
                cf.sel = new Set([p]);
                cf.anchor = i;
            }
            renderConflicts();
        });
        list.addEventListener('keydown', e => {
            const n = cf.st.files.length;
            if (!n) {
                return;
            }
            const cur = cf.anchor < 0 ? -1 : cf.anchor;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const i = e.key === 'ArrowDown' ? Math.min(n - 1, cur + 1) : Math.max(0, cur - 1);
                cf.sel = new Set([cf.st.files[i].path]);
                cf.anchor = i;
                renderConflicts();
            } else if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) {
                e.preventDefault();
                cf.sel = new Set(cf.st.files.map(f => f.path));
                renderConflicts();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                mergeFile();
            }
        });
        d.m.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                closeConflicts();
            }
        });
        updateConflicts(st);
        setTimeout(() => list.focus(), 0);
    }

    function closeConflicts() {
        if (cf) {
            cf.d.close();
            cf = null;
        }
    }

    function accept(sideName) {
        if (cf.sel.size) {
            post({ type: 'conflictsAccept', repo: cf.st.repo, side: sideName, paths: [...cf.sel] });
        }
    }

    function mergeFile() {
        const p = [...cf.sel][0];
        const f = p && cf.st.files.find(x => x.path === p);
        if (f) {
            post({ type: 'conflictsMerge', repo: cf.st.repo, path: f.path });
        }
    }

    function updateConflicts(st) {
        if (!cf) {
            return;
        }
        if (!st.op && !st.files.length) {
            closeConflicts(); // everything resolved and nothing to continue
            return;
        }
        cf.st = st;
        const paths = new Set(st.files.map(f => f.path));
        cf.sel = new Set([...cf.sel].filter(p => paths.has(p)));
        if (!cf.sel.size && st.files.length) {
            cf.sel.add(st.files[0].path);
        }
        cf.anchor = st.files.findIndex(f => cf.sel.has(f.path));
        renderConflicts();
    }

    function renderConflicts() {
        const { st } = cf;
        cf.title.textContent = st.title || 'Conflicts';
        const head = `<div class="cf-row cf-head"><span class="cf-name">Name</span>` +
            `<span class="cf-state" title="git's &quot;ours&quot; side">Yours (${esc(st.ours)})</span>` +
            `<span class="cf-state" title="git's &quot;theirs&quot; side">Theirs (${esc(st.theirs)})</span></div>`;
        const rows = st.files.map((f, i) => {
            const slash = f.path.lastIndexOf('/');
            return `<div class="cf-row${cf.sel.has(f.path) ? ' sel' : ''}" data-i="${i}" title="${esc(f.path)} (double-click: Merge…)">` +
                `<span class="cf-name"><span class="name">${esc(f.path.slice(slash + 1))}</span>` +
                `<span class="desc">${esc(slash >= 0 ? f.path.slice(0, slash) : '')}</span></span>` +
                `<span class="cf-state st-${f.ours}">${STATE[f.ours]}</span><span class="cf-state st-${f.theirs}">${STATE[f.theirs]}</span></div>`;
        }).join('');
        cf.list.innerHTML = head + (rows || `<div class="empty">All conflicts are resolved.${st.op ? ` Continue the ${esc(st.op)}.` : ''}</div>`);
        const none = !cf.sel.size;
        cf.yours.disabled = none;
        cf.theirs.disabled = none;
        cf.resolved.disabled = none;
        const one = [...cf.sel][0];
        const f = one && st.files.find(x => x.path === one);
        cf.merge.disabled = cf.sel.size !== 1 || !f || f.ours === 'deleted' || f.theirs === 'deleted';
        cf.abort.style.display = st.op ? '' : 'none';
        cf.abort.textContent = `Abort ${st.opLabel || ''}`;
        cf.cont.style.display = st.op ? '' : 'none';
        cf.cont.textContent = `Continue ${st.opLabel || ''}`;
        cf.cont.disabled = st.files.length > 0;
    }

    // ---------- Manage Remotes ----------
    let rm = null; // {d, st, sel, list, form}

    function openRemotes(st) {
        if (rm) {
            return updateRemotes(st);
        }
        if (dialogOpen()) {
            return;
        }
        const d = shell('Git Remotes', 'dlg remotes-dialog');
        const body = el('div', { class: 'cf-body' });
        const list = el('div', { class: 'cf-list', tabindex: '0' });
        const side = el('div', { class: 'cf-side' });
        const btn = (label, fn) => {
            const b = el('button', { class: 'btn' }, esc(label));
            b.addEventListener('click', fn);
            side.appendChild(b);
            return b;
        };
        body.append(list, side);
        const form = el('div', { class: 'rm-form' });
        form.innerHTML = '<div class="group-title rm-form-title"></div>' +
            '<label class="dlg-row"><span class="dlg-label">Name</span><input class="filter-input dlg-input rm-name" spellcheck="false"></label>' +
            '<label class="dlg-row"><span class="dlg-label">URL</span><input class="filter-input dlg-input rm-url" spellcheck="false" ' +
            'placeholder="https://… or git@host:path.git"></label>' +
            '<label class="dlg-opt rm-fetch-row"><input type="checkbox" class="rm-fetch" checked> Fetch after adding</label>' +
            '<div class="btns"><button class="btn rm-cancel">Cancel</button><button class="btn primary rm-ok">OK</button></div>';
        d.m.append(body, form);
        const foot = el('div', { class: 'btns' });
        const close = el('button', { class: 'btn' }, 'Close');
        foot.appendChild(close);
        d.m.appendChild(foot);
        rm = { d, st, sel: null, list, form, editing: null };
        rm.add = btn('Add…', () => showForm(null));
        rm.edit = btn('Edit…', () => rm.sel && showForm(rm.st.remotes.find(r => r.name === rm.sel)));
        rm.remove = btn('Remove', () => rm.sel && post({ type: 'remotesRemove', repo: rm.st.repo, name: rm.sel }));
        rm.fetch = btn('Fetch', () => rm.sel && post({ type: 'remotesFetch', repo: rm.st.repo, name: rm.sel }));
        const q = s => form.querySelector(s);
        const submit = () => {
            const name = q('.rm-name').value.trim();
            const url = q('.rm-url').value.trim();
            if (!name) {
                return q('.rm-name').focus();
            }
            if (!url) {
                return q('.rm-url').focus();
            }
            if (rm.editing) {
                post({ type: 'remotesEdit', repo: rm.st.repo, old: rm.editing.name, name, url });
            } else {
                post({ type: 'remotesAdd', repo: rm.st.repo, name, url, fetch: q('.rm-fetch').checked });
            }
        };
        q('.rm-ok').addEventListener('click', submit);
        q('.rm-cancel').addEventListener('click', hideForm);
        form.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            } else if (e.key === 'Escape') {
                e.stopPropagation();
                hideForm();
            }
        });
        close.addEventListener('click', closeRemotes);
        list.addEventListener('mousedown', e => {
            const r = e.target.closest('.cf-row[data-name]');
            if (!r) {
                return;
            }
            rm.sel = r.dataset.name;
            renderRemotes();
            if (e.detail === 2) {
                showForm(rm.st.remotes.find(x => x.name === rm.sel));
            }
        });
        list.addEventListener('keydown', e => {
            const names = rm.st.remotes.map(r => r.name);
            const i = names.indexOf(rm.sel);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                rm.sel = names[e.key === 'ArrowDown' ? Math.min(names.length - 1, i + 1) : Math.max(0, i - 1)] || null;
                renderRemotes();
            } else if (e.key === 'Delete' && rm.sel) {
                post({ type: 'remotesRemove', repo: rm.st.repo, name: rm.sel });
            } else if (e.key === 'Enter' && rm.sel) {
                showForm(rm.st.remotes.find(x => x.name === rm.sel));
            }
        });
        d.m.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                closeRemotes();
            }
        });
        hideForm();
        updateRemotes(st);
        setTimeout(() => list.focus(), 0);
    }

    function showForm(remote) {
        rm.editing = remote || null;
        const q = s => rm.form.querySelector(s);
        q('.rm-form-title').textContent = remote ? `Edit Remote ${remote.name}` : 'Add Remote';
        q('.rm-name').value = remote ? remote.name : (rm.st.remotes.length ? '' : 'origin');
        q('.rm-url').value = remote ? remote.fetchUrl : '';
        q('.rm-fetch-row').style.display = remote ? 'none' : '';
        rm.form.style.display = '';
        setTimeout(() => (remote || !q('.rm-name').value ? q('.rm-name') : q('.rm-url')).focus(), 0);
    }

    function hideForm() {
        rm.editing = null;
        rm.form.style.display = 'none';
        rm.list.focus();
    }

    function closeRemotes() {
        if (rm) {
            rm.d.close();
            rm = null;
        }
    }

    function updateRemotes(st) {
        if (!rm) {
            return;
        }
        rm.st = st;
        if (!st.remotes.some(r => r.name === rm.sel)) {
            rm.sel = st.remotes.length ? st.remotes[0].name : null;
        }
        if (st.formDone) {
            hideForm();
        }
        renderRemotes();
    }

    function renderRemotes() {
        const rows = rm.st.remotes.map(r => {
            const push = r.pushUrl && r.pushUrl !== r.fetchUrl ? `<span class="desc">push: ${esc(r.pushUrl)}</span>` : '';
            return `<div class="cf-row${r.name === rm.sel ? ' sel' : ''}" data-name="${esc(r.name)}" title="${esc(r.fetchUrl)}">` +
                `<span class="rm-name-col">${esc(r.name)}</span><span class="rm-url-col">${esc(r.fetchUrl)}${push}</span></div>`;
        }).join('');
        rm.list.innerHTML = '<div class="cf-row cf-head"><span class="rm-name-col">Name</span><span class="rm-url-col">URL</span></div>' +
            (rows || '<div class="empty">No remotes. Add one to push and fetch.</div>');
        const none = !rm.sel;
        rm.edit.disabled = none;
        rm.remove.disabled = none;
        rm.fetch.disabled = none;
    }

    // Branches… (Ctrl+Shift+`): a keybinding never sees this key while the webview has focus
    window.addEventListener('keydown', e => {
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === 'Backquote' && !dialogOpen()) {
            e.preventDefault();
            post({ type: 'openBranches', hint: window.git4code.repoHint ? window.git4code.repoHint() : null });
        }
    });

    window.addEventListener('message', ev => {
        const m = ev.data;
        switch (m.type) {
            case 'mergeDialog':
                openMerge(m);
                break;
            case 'rebaseOptionsDialog':
                openRebase(m);
                break;
            case 'conflictsDialog':
                if (m.open) {
                    openConflicts(m);
                } else if (cf && cf.st.repo === m.repo) {
                    updateConflicts(m);
                }
                break;
            case 'remotesDialog':
                if (m.open) {
                    openRemotes(m);
                } else if (rm && rm.st.repo === m.repo) {
                    updateRemotes(m);
                }
                break;
            case 'externalChange':
                // files resolved in the merge editor or Source Control
                if (cf) {
                    post({ type: 'conflictsRefresh', repo: cf.st.repo });
                }
                break;
        }
    });
})();
