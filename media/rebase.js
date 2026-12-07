'use strict';
// Interactive Rebase dialog. The host posts {type: 'rebaseDialog', id, title, branch, commits} (oldest
// first); the answer is {type: 'messageResult', id, value: [{sha, action, message?}] | null}, oldest first.
(function () {
    const ACTIONS = [
        { id: 'pick', label: 'Pick', key: 'p' },
        { id: 'edit', label: 'Edit', key: 'e' },
        { id: 'reword', label: 'Reword', key: 'r' },
        { id: 'squash', label: 'Squash', key: 's' },
        { id: 'fixup', label: 'Fixup', key: 'f' },
        { id: 'drop', label: 'Drop', key: 'd' },
    ];

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function el(tag, cls, html) {
        const e = document.createElement(tag);
        if (cls) {
            e.className = cls;
        }
        if (html !== undefined) {
            e.innerHTML = html;
        }
        return e;
    }

    function fmtDate(t) {
        const d = new Date(t * 1000);
        const p = n => String(n).padStart(2, '0');
        return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}, ${p(d.getHours())}:${p(d.getMinutes())}`;
    }

    /** Groups of rows that end up as one commit: head (pick/edit/reword) and the following squash/fixup rows. */
    function groups(rows) {
        const out = [];
        let cur = null;
        for (const r of rows) {
            if (r.action === 'drop') {
                continue;
            }
            if ((r.action === 'squash' || r.action === 'fixup') && cur) {
                cur.members.push(r);
            } else {
                cur = { head: r, members: [] };
                out.push(cur);
            }
        }
        return out;
    }

    function currentMessage(r) {
        return r.action === 'reword' && r.newMessage !== undefined ? r.newMessage : r.message;
    }

    function defaultGroupMessage(g) {
        return [currentMessage(g.head), ...g.members.filter(m => m.action === 'squash').map(m => m.message)].join('\n\n');
    }

    function problem(rows) {
        const first = rows.find(r => r.action !== 'drop');
        if (!first) {
            return 'All commits are dropped.';
        }
        if (first.action === 'squash' || first.action === 'fixup') {
            return 'The first commit cannot be squashed or fixed up.';
        }
        return null;
    }

    function open(m) {
        const post = window.git4codePost;
        const orig = m.commits.map(c => Object.assign({ action: 'pick' }, c));
        let rows = orig.map(c => Object.assign({}, c));
        const groupMsg = new Map(); // head hash -> edited message of a squash group
        const sel = new Set();
        let anchor = null;
        let dragHash = null;

        const back = el('div', 'modal-back');
        const dlg = el('div', 'modal rb-dialog');
        dlg.appendChild(el('h3', null, `${esc(m.title)} <span class="rb-branch">${esc(m.branch || '')}</span>`));

        const bar = el('div', 'rb-bar');
        for (const a of ACTIONS) {
            const b = el('button', `btn rb-act rb-${a.id}`, `${a.label}<span class="rb-key">${a.key.toUpperCase()}</span>`);
            b.title = `${a.label} the selected commits (${a.key.toUpperCase()})`;
            b.addEventListener('click', () => setAction(a.id));
            bar.appendChild(b);
        }
        bar.appendChild(el('span', 'rb-sep'));
        const up = el('button', 'btn', '↑ Up');
        up.title = 'Move up (Alt+Up)';
        up.addEventListener('click', () => move(-1));
        const down = el('button', 'btn', '↓ Down');
        down.title = 'Move down (Alt+Down)';
        down.addEventListener('click', () => move(1));
        bar.append(up, down);
        bar.appendChild(el('span', 'rb-hint', 'Oldest commit on top · drag rows or Alt+↑/↓ to reorder'));
        dlg.appendChild(bar);

        const list = el('div', 'rb-list');
        list.tabIndex = 0;
        dlg.appendChild(list);

        const foot = el('div', 'btns rb-foot');
        const reset = el('button', 'btn', 'Reset');
        const msg = el('span', 'rb-problem');
        const cancel = el('button', 'btn', 'Cancel');
        const start = el('button', 'btn primary', 'Start Rebasing');
        foot.append(reset, msg, cancel, start);
        dlg.appendChild(foot);
        back.appendChild(dlg);
        document.body.appendChild(back);

        function close(value) {
            back.remove();
            post({ type: 'messageResult', id: m.id, value });
        }

        function idx(hash) {
            return rows.findIndex(r => r.hash === hash);
        }

        function setAction(action) {
            if (!sel.size) {
                return;
            }
            let focusArea = null;
            for (const r of rows) {
                if (!sel.has(r.hash)) {
                    continue;
                }
                r.action = action;
                if (action === 'reword' && r.newMessage === undefined) {
                    r.newMessage = r.message;
                    focusArea = r.hash;
                }
            }
            render();
            if (focusArea) {
                const ta = list.querySelector(`textarea[data-hash="${focusArea}"]`);
                if (ta) {
                    ta.focus();
                }
            }
        }

        function move(delta) {
            if (!sel.size) {
                return;
            }
            const order = delta < 0 ? rows.map((r, i) => i) : rows.map((r, i) => rows.length - 1 - i);
            for (const i of order) {
                const j = i + delta;
                if (!sel.has(rows[i].hash) || j < 0 || j >= rows.length || sel.has(rows[j].hash)) {
                    continue;
                }
                [rows[i], rows[j]] = [rows[j], rows[i]];
            }
            render();
        }

        function moveTo(hashes, target, after) {
            const moving = rows.filter(r => hashes.includes(r.hash));
            const rest = rows.filter(r => !hashes.includes(r.hash));
            let at = rest.findIndex(r => r.hash === target);
            if (at < 0) {
                return;
            }
            if (after) {
                at++;
            }
            rest.splice(at, 0, ...moving);
            rows = rest;
            render();
        }

        function click(e, hash) {
            if (e.shiftKey && anchor) {
                const a = idx(anchor);
                const b = idx(hash);
                if (!e.ctrlKey && !e.metaKey) {
                    sel.clear();
                }
                for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
                    sel.add(rows[i].hash);
                }
            } else if (e.ctrlKey || e.metaKey) {
                if (sel.has(hash)) {
                    sel.delete(hash);
                } else {
                    sel.add(hash);
                }
                anchor = hash;
            } else {
                sel.clear();
                sel.add(hash);
                anchor = hash;
            }
            render();
        }

        function editor(cls, label, value, hash, onInput) {
            const box = el('div', `rb-editor ${cls}`);
            box.appendChild(el('div', 'rb-editor-label', esc(label)));
            const ta = el('textarea');
            ta.value = value;
            ta.dataset.hash = hash;
            ta.rows = Math.min(8, Math.max(3, value.split('\n').length + 1));
            ta.addEventListener('input', () => onInput(ta.value));
            ta.addEventListener('keydown', e => {
                e.stopPropagation();
                if (e.key === 'Escape') {
                    list.focus();
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    submit();
                }
            });
            box.appendChild(ta);
            return box;
        }

        function render() {
            const scroll = list.scrollTop;
            list.innerHTML = '';
            const gs = groups(rows);
            const lastOf = new Map(); // last member hash -> group with squash members
            for (const g of gs) {
                if (g.members.some(x => x.action === 'squash')) {
                    lastOf.set(g.members[g.members.length - 1].hash, g);
                }
            }
            const inGroup = new Set(gs.flatMap(g => g.members.map(x => x.hash)));
            rows.forEach((r, i) => {
                const changedPos = orig[i].hash !== r.hash;
                const row = el('div', `rb-row a-${r.action}${sel.has(r.hash) ? ' sel' : ''}`);
                row.draggable = true;
                row.dataset.hash = r.hash;
                row.appendChild(el('span', 'rb-grip', '⋮⋮'));
                const s = el('select', 'rb-select');
                for (const a of ACTIONS) {
                    const o = el('option', null, a.label);
                    o.value = a.id;
                    s.appendChild(o);
                }
                s.value = r.action;
                s.addEventListener('mousedown', e => e.stopPropagation());
                s.addEventListener('change', () => {
                    if (!sel.has(r.hash)) {
                        sel.clear();
                        sel.add(r.hash);
                    }
                    setAction(s.value);
                });
                row.appendChild(s);
                row.appendChild(el('span', 'rb-hash', esc(r.hash.slice(0, 8))));
                const subj = el('span', 'rb-subject');
                if (inGroup.has(r.hash)) {
                    subj.appendChild(el('span', 'rb-link', '↳ '));
                }
                subj.appendChild(el('span', 'rb-text', esc(currentMessage(r).split('\n')[0])));
                row.appendChild(subj);
                row.appendChild(el('span', 'rb-moved', changedPos ? 'moved' : ''));
                row.appendChild(el('span', 'rb-author', esc(r.author)));
                row.appendChild(el('span', 'rb-date', esc(fmtDate(r.date))));
                row.title = r.message;
                row.addEventListener('mousedown', e => {
                    if (e.button === 0) {
                        click(e, r.hash);
                    }
                });
                row.addEventListener('dragstart', e => {
                    dragHash = r.hash;
                    if (!sel.has(r.hash)) {
                        sel.clear();
                        sel.add(r.hash);
                    }
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', r.hash);
                });
                row.addEventListener('dragover', e => {
                    if (!dragHash) {
                        return;
                    }
                    e.preventDefault();
                    const rect = row.getBoundingClientRect();
                    const after = e.clientY > rect.top + rect.height / 2;
                    list.querySelectorAll('.drop-before, .drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
                    row.classList.add(after ? 'drop-after' : 'drop-before');
                });
                row.addEventListener('drop', e => {
                    e.preventDefault();
                    const after = row.classList.contains('drop-after');
                    const moving = rows.filter(x => sel.has(x.hash)).map(x => x.hash);
                    dragHash = null;
                    if (!moving.includes(r.hash)) {
                        moveTo(moving, r.hash, after);
                    } else {
                        render();
                    }
                });
                row.addEventListener('dragend', () => {
                    dragHash = null;
                    list.querySelectorAll('.drop-before, .drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
                });
                list.appendChild(row);
                if (r.action === 'reword') {
                    list.appendChild(editor('rb-reword', 'New commit message', r.newMessage !== undefined ? r.newMessage : r.message, r.hash, v => {
                        r.newMessage = v;
                        row.querySelector('.rb-text').textContent = v.split('\n')[0];
                    }));
                }
                const g = lastOf.get(r.hash);
                if (g) {
                    const key = g.head.hash;
                    const value = groupMsg.has(key) ? groupMsg.get(key) : defaultGroupMessage(g);
                    list.appendChild(editor('rb-squash', `Message of the combined commit (${g.members.length + 1} commits)`, value, 'g' + key, v => groupMsg.set(key, v)));
                }
            });
            list.scrollTop = scroll;
            const p = problem(rows);
            msg.textContent = p || '';
            start.disabled = !!p;
        }

        function result() {
            const items = rows.map(r => {
                const o = { sha: r.hash, action: r.action };
                if (r.action === 'reword') {
                    if (r.newMessage === undefined || r.newMessage.trim() === r.message.trim()) {
                        o.action = 'pick';
                    } else {
                        o.message = r.newMessage;
                    }
                }
                return o;
            });
            for (const g of groups(rows)) {
                if (!g.members.some(x => x.action === 'squash')) {
                    continue;
                }
                const last = g.members[g.members.length - 1];
                const text = groupMsg.has(g.head.hash) ? groupMsg.get(g.head.hash) : defaultGroupMessage(g);
                items.find(o => o.sha === last.hash).message = text;
            }
            return items;
        }

        function submit() {
            if (problem(rows)) {
                return;
            }
            close(result());
        }

        reset.addEventListener('click', () => {
            rows = orig.map(c => Object.assign({}, c));
            groupMsg.clear();
            render();
        });
        cancel.addEventListener('click', () => close(null));
        start.addEventListener('click', submit);
        back.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.preventDefault();
                close(null);
            } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                submit();
            }
        });
        list.addEventListener('keydown', e => {
            if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                e.preventDefault();
                move(e.key === 'ArrowUp' ? -1 : 1);
                return;
            }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                const cur = anchor ? idx(anchor) : -1;
                const next = Math.max(0, Math.min(rows.length - 1, cur + (e.key === 'ArrowUp' ? -1 : 1)));
                if (e.shiftKey && anchor) {
                    sel.add(rows[next].hash);
                } else {
                    sel.clear();
                    sel.add(rows[next].hash);
                }
                anchor = rows[next].hash;
                render();
                return;
            }
            if (e.ctrlKey || e.metaKey || e.altKey) {
                return;
            }
            const a = ACTIONS.find(x => x.key === e.key.toLowerCase());
            if (a) {
                e.preventDefault();
                setAction(a.id);
            } else if (e.key === 'Delete') {
                e.preventDefault();
                setAction('drop');
            }
        });

        if (rows.length) {
            sel.add(rows[0].hash);
            anchor = rows[0].hash;
        }
        render();
        setTimeout(() => list.focus(), 0);
    }

    window.addEventListener('message', ev => {
        const m = ev.data;
        if (m && m.type === 'rebaseDialog') {
            open(m);
        }
    });

    window.git4codeRebaseDialog = { groups, problem, open };
})();
