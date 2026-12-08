'use strict';
// Push dialog (Ctrl+Shift+K) and Update Project dialog (Ctrl+T).
(function () {
    const { post, el, esc, fmtDate, closeMenu } = window.git4code;

    function dialogOpen() {
        return !!document.querySelector('.modal-back');
    }

    function shell(title, cls) {
        closeMenu();
        const back = el('div', { class: 'modal-back' });
        const m = el('div', { class: 'modal ' + cls, tabindex: '-1' });
        m.appendChild(el('h3', null, esc(title)));
        back.appendChild(m);
        document.body.appendChild(back);
        return { back, m, close: () => back.remove() };
    }

    function buttons(m, okLabel, onCancel, onOk) {
        const btns = el('div', { class: 'btns' });
        const cancel = el('button', { class: 'btn' }, 'Cancel');
        const ok = el('button', { class: 'btn primary' }, esc(okLabel));
        cancel.addEventListener('click', onCancel);
        ok.addEventListener('click', onOk);
        btns.append(cancel, ok);
        m.appendChild(btns);
        return ok;
    }

    // shared with media/dialogs.js
    window.git4code.dialog = { shell, buttons, dialogOpen };

    // ---------- push ----------
    let push = null; // {info, sel, req, ...dom}

    function openPushDialog(info) {
        if (dialogOpen()) {
            return;
        }
        const d = shell('Push Commits', 'push-dialog');
        const target = el('div', { class: 'push-target' });
        const remoteHtml = info.remotes.length > 1
            ? `<select class="push-remote">${info.remotes.map(r => `<option${r === info.remote ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>`
            : `<span class="push-remote-name">${esc(info.remote)}</span>`;
        target.innerHTML = `<span class="ic">${window.git4code.ICON.branch}</span><span class="push-local">${esc(info.branch)}</span>` +
            `<span class="arrow">→</span>${remoteHtml}<span class="colon">:</span>` +
            `<input class="filter-input push-branch" value="${esc(info.target)}" spellcheck="false" title="Target branch on the remote">` +
            '<span class="push-new" title="The branch does not exist on the remote yet; it is created and set as upstream">New</span>';
        d.m.appendChild(target);
        const body = el('div', { class: 'push-body' });
        const commits = el('div', { class: 'push-commits', tabindex: '0' });
        const files = el('div', { class: 'push-files' });
        body.append(commits, files);
        d.m.appendChild(body);
        const opts = el('div', { class: 'push-opts' });
        opts.innerHTML = '<label><input type="checkbox" class="push-tags"> Push tags:</label>' +
            '<select class="push-tags-mode" disabled><option value="all">All</option><option value="follow" selected>Current Branch</option></select>' +
            '<label title="git push --force-with-lease: refused when the remote branch has commits you have not fetched"><input type="checkbox" class="push-force"> Force push (--force-with-lease)</label>';
        d.m.appendChild(opts);
        push = { info, sel: -1, req: 0, d, commits, files, target };
        const q = s => d.m.querySelector(s);
        const doPush = () => {
            const remote = q('.push-remote') ? q('.push-remote').value : info.remote;
            const branch = q('.push-branch').value.trim() || info.branch;
            const tags = q('.push-tags').checked ? q('.push-tags-mode').value : 'none';
            post({ type: 'pushRun', repo: info.repo, branch: info.branch, remote, target: branch, tags, force: q('.push-force').checked });
            closePush();
        };
        push.okBtn = buttons(d.m, 'Push', closePush, doPush);
        q('.push-tags').addEventListener('change', () => {
            q('.push-tags-mode').disabled = !q('.push-tags').checked;
        });
        q('.push-force').addEventListener('change', () => {
            push.okBtn.textContent = q('.push-force').checked ? 'Force Push' : 'Push';
            push.okBtn.classList.toggle('danger', q('.push-force').checked);
        });
        let t = null;
        const retarget = () => {
            clearTimeout(t);
            t = setTimeout(() => {
                push.req++;
                post({
                    type: 'pushOutgoing', repo: info.repo, requestId: push.req, branch: info.branch,
                    remote: q('.push-remote') ? q('.push-remote').value : info.remote,
                    target: q('.push-branch').value.trim() || info.branch,
                });
            }, 250);
        };
        q('.push-branch').addEventListener('input', retarget);
        if (q('.push-remote')) {
            q('.push-remote').addEventListener('change', retarget);
        }
        commits.addEventListener('mousedown', e => {
            const r = e.target.closest('.push-commit');
            if (r) {
                selectCommit(Number(r.dataset.i));
            }
        });
        commits.addEventListener('keydown', e => {
            const n = push.info.commits.length;
            if (e.key === 'ArrowDown' && n) {
                e.preventDefault();
                selectCommit(Math.min(n - 1, push.sel + 1));
            } else if (e.key === 'ArrowUp' && n) {
                e.preventDefault();
                selectCommit(Math.max(0, push.sel - 1));
            }
        });
        files.addEventListener('dblclick', e => {
            const r = e.target.closest('.push-file');
            if (r && push.changes) {
                post({ type: 'openDiff', change: push.changes[Number(r.dataset.i)] });
            }
        });
        d.m.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                closePush();
            } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                doPush();
            }
        });
        renderPushCommits();
        if (info.commits.length) {
            selectCommit(0);
        }
        setTimeout(() => commits.focus(), 0);
    }

    function closePush() {
        if (push) {
            push.d.close();
            push = null;
        }
    }

    function renderPushCommits() {
        const p = push;
        const info = p.info;
        p.target.querySelector('.push-new').style.display = info.isNew ? '' : 'none';
        const n = info.commits.length;
        let html = `<div class="push-head">${esc(info.branch)} <span class="desc">${n ? `${n} commit${n === 1 ? '' : 's'}${n >= 1000 ? '+' : ''}` : 'nothing to push'}</span></div>`;
        info.commits.forEach((c, i) => {
            html += `<div class="push-commit${i === p.sel ? ' sel' : ''}" data-i="${i}" title="${esc(c.hash)}">` +
                `<span class="subj">${esc(c.subject)}</span><span class="desc">${esc(c.author)} · ${esc(fmtDate(c.date))}</span></div>`;
        });
        p.commits.innerHTML = html;
        if (!n) {
            p.files.innerHTML = '<div class="empty">No commits to push.</div>';
        }
    }

    function selectCommit(i) {
        const p = push;
        const c = p.info.commits[i];
        if (!c) {
            return;
        }
        p.sel = i;
        p.changes = null;
        renderPushCommits();
        const row = p.commits.querySelector(`.push-commit[data-i="${i}"]`);
        if (row) {
            row.scrollIntoView({ block: 'nearest' });
        }
        p.files.innerHTML = '<div class="empty">Loading…</div>';
        post({ type: 'pushCommitFiles', repo: p.info.repo, hash: c.hash, parents: c.parents });
    }

    function renderPushFiles(m) {
        const p = push;
        const c = p && p.info.commits[p.sel];
        if (!c || c.hash !== m.hash) {
            return;
        }
        p.changes = m.changes;
        if (!m.changes.length) {
            p.files.innerHTML = '<div class="empty">No changes.</div>';
            return;
        }
        p.files.innerHTML = `<div class="push-head">${m.changes.length} file${m.changes.length === 1 ? '' : 's'} <span class="desc">${esc(c.hash.slice(0, 8))}</span></div>` +
            m.changes.map((ch, i) => {
                const slash = ch.path.lastIndexOf('/');
                const dir = slash >= 0 ? ch.path.slice(0, slash) : '';
                return `<div class="push-file" data-i="${i}" title="${esc(ch.path)} (double-click: Show Diff)">` +
                    `<span class="ic">${FileIcons.iconHtml(ch.path, 'file', window.git4code.ICON.file)}</span><span class="name status-${esc(ch.status)}">${esc(ch.path.slice(slash + 1))}</span>` +
                    `<span class="desc">${esc(dir)}</span></div>`;
            }).join('');
    }

    // ---------- update project ----------
    function openUpdateDialog(m) {
        if (dialogOpen()) {
            return;
        }
        const d = shell('Update Project', 'update-dialog');
        const box = el('div', { class: 'update-opts' });
        const radio = (value, label, hint) => `<label class="radio"><input type="radio" name="upd" value="${value}"${m.mode === value ? ' checked' : ''}> ${esc(label)}` +
            `<span class="desc">${esc(hint)}</span></label>`;
        box.innerHTML = '<div class="group-title">Update Type</div>' +
            radio('merge', 'Merge incoming changes into the current branch', 'git pull --no-rebase') +
            radio('rebase', 'Rebase the current branch on top of incoming changes', 'git pull --rebase') +
            '<div class="hint">Uncommitted local changes are stashed before the update and restored afterwards (--autostash).</div>' +
            `<label class="dont-show"><input type="checkbox" class="upd-dont"${m.dontShow ? ' checked' : ''}> Don't show again` +
            '<span class="desc">(View Options → Update Project Options… shows it again)</span></label>';
        d.m.appendChild(box);
        const run = () => {
            const sel = d.m.querySelector('input[name="upd"]:checked');
            post({ type: 'updateRun', repo: m.repo, mode: sel ? sel.value : 'rebase', dontShow: d.m.querySelector('.upd-dont').checked });
            d.close();
        };
        buttons(d.m, 'OK', () => d.close(), run);
        d.m.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                d.close();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                run();
            }
        });
        setTimeout(() => {
            const sel = d.m.querySelector('input[name="upd"]:checked');
            (sel || d.m).focus();
        }, 0);
    }

    // ---------- keys: Ctrl+Shift+K push, Ctrl+T update (log view focused) ----------
    window.addEventListener('keydown', e => {
        const ctrl = e.ctrlKey || e.metaKey;
        if (!ctrl || e.altKey || dialogOpen()) {
            return;
        }
        if (e.shiftKey && e.code === 'KeyK') {
            e.preventDefault();
            post({ type: 'openPush', hint: window.git4code.repoHint ? window.git4code.repoHint() : null });
        } else if (!e.shiftKey && e.code === 'KeyT') {
            e.preventDefault();
            post({ type: 'openUpdate', hint: window.git4code.repoHint ? window.git4code.repoHint() : null });
        }
    });

    window.addEventListener('message', ev => {
        const m = ev.data;
        switch (m.type) {
            case 'pushDialog':
                openPushDialog(m.info);
                break;
            case 'pushOutgoing':
                if (push && m.requestId === push.req) {
                    push.info = { ...push.info, commits: m.commits, isNew: m.isNew };
                    push.sel = -1;
                    renderPushCommits();
                    if (m.commits.length) {
                        selectCommit(0);
                    }
                }
                break;
            case 'pushCommitFiles':
                renderPushFiles(m);
                break;
            case 'updateDialog':
                openUpdateDialog(m);
                break;
        }
    });
})();
