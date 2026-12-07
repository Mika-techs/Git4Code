'use strict';
// Branches pane model: the rows of the branch tree (favorites, grouping by directory, "my branches"),
// ahead/behind tooltips and compare ranges. No DOM, so it can be tested on its own.
(function (root) {
    function favKey(ref) {
        return ref.type + ':' + ref.name;
    }

    /** main and master are favorites until the user changes the list. */
    function defaultFavorites(refs) {
        const res = [];
        if (!refs) {
            return res;
        }
        for (const b of refs.local || []) {
            if (b.name === 'main' || b.name === 'master') {
                res.push('local:' + b.name);
            }
        }
        for (const b of refs.remote || []) {
            if (/^[^/]+\/(main|master)$/.test(b.name)) {
                res.push('remote:' + b.name);
            }
        }
        return res;
    }

    /** "[ahead 2, behind 1]" -> {ahead: 2, behind: 1, gone: false} */
    function parseTrack(track) {
        const t = track || '';
        const a = t.match(/ahead (\d+)/);
        const b = t.match(/behind (\d+)/);
        return { ahead: a ? Number(a[1]) : 0, behind: b ? Number(b[1]) : 0, gone: /gone/.test(t) };
    }

    function trackLabel(track) {
        if (!track) {
            return '';
        }
        return track.replace('ahead ', '↑').replace('behind ', '↓').replace(/[[\]]/g, '');
    }

    function plural(n, w) {
        return `${n} ${w}${n === 1 ? '' : 's'}`;
    }

    function trackText(upstream, track) {
        const t = parseTrack(track);
        if (t.gone) {
            return `Upstream ${upstream} is gone`;
        }
        if (!t.ahead && !t.behind) {
            return `Up to date with ${upstream}`;
        }
        const parts = [];
        if (t.ahead) {
            parts.push(`${plural(t.ahead, 'commit')} ahead of`);
        }
        if (t.behind) {
            parts.push(`${plural(t.behind, 'commit')} behind`);
        }
        return `${parts.join(', ')} ${upstream}`;
    }

    /** Tooltip of a branch row: name, tracking relationship with ahead/behind counts. */
    function branchTooltip(b, type, refs) {
        const lines = [b.name];
        if (type === 'local') {
            if (b.upstream) {
                lines.push(`Tracks ${b.upstream}`);
                lines.push(trackText(b.upstream, b.track));
            } else {
                lines.push('No upstream branch');
            }
        } else if (type === 'remote' && refs) {
            for (const l of refs.local || []) {
                if (l.upstream === b.name) {
                    const t = parseTrack(l.track);
                    lines.push(`Tracked by ${l.name}` + (t.ahead || t.behind ? ` (${l.name}: ${trackLabel(l.track)})` : ' (up to date)'));
                }
            }
        }
        return lines.join('\n');
    }

    /**
     * Rows of the branches pane.
     * opts: {filter: string, collapsed: Set, groupByDir: bool, favorites: Set of "type:name",
     *        mine: Set of "type:name" | null (only these local/remote branches), ignoreCollapsed: bool,
     *        keyPrefix: string (prefix of all group keys, e.g. one repository of the combined log)}
     */
    function buildBranchTree(refs, opts) {
        const o = opts || {};
        const rows = [];
        if (!refs) {
            return rows;
        }
        const collapsed = o.ignoreCollapsed ? new Set() : (o.collapsed || new Set());
        const favorites = o.favorites || new Set();
        const groupByDir = o.groupByDir !== false;
        const q = (o.filter || '').toLowerCase();
        const P = o.keyPrefix || '';
        const match = n => !q || n.toLowerCase().includes(q);
        const isMine = (type, b) => !o.mine || type === 'tag' || o.mine.has(type + ':' + b.name) ||
            (type === 'local' && b.name === refs.current);
        rows.push({ kind: 'item', depth: 0, label: 'HEAD (Current Branch)', ref: { name: 'HEAD', type: 'head' }, hash: refs.head, desc: refs.current || 'detached' });
        const group = (key, label, list, type, depth, stripPrefix) => {
            const items = list.filter(b => match(b.name) && isMine(type, b));
            if (!items.length) {
                return;
            }
            rows.push({ kind: 'group', depth, label, key });
            if (collapsed.has(key)) {
                return;
            }
            // folders by "/" (feature/x)
            const tree = { dirs: new Map(), items: [] };
            for (const b of items) {
                const rel = stripPrefix ? b.name.slice(stripPrefix.length) : b.name;
                const parts = groupByDir ? rel.split('/') : [rel];
                let node = tree;
                for (let i = 0; i < parts.length - 1; i++) {
                    if (!node.dirs.has(parts[i])) {
                        node.dirs.set(parts[i], { dirs: new Map(), items: [] });
                    }
                    node = node.dirs.get(parts[i]);
                }
                node.items.push({ b, leaf: parts[parts.length - 1], fav: favorites.has(type + ':' + b.name) });
            }
            const itemRow = (it, d) => {
                const b = it.b;
                const row = {
                    kind: 'item', depth: d, label: it.leaf, ref: { name: b.name, type }, hash: b.hash,
                    current: type === 'local' && b.name === refs.current, fav: it.fav,
                    track: type === 'local' ? trackLabel(b.track) : '', upstream: b.upstream,
                    tooltip: branchTooltip(b, type, refs),
                };
                rows.push(row);
            };
            const walk = (node, d, pathKey) => {
                const ordered = node.items.slice().sort((a, b) => a.leaf.localeCompare(b.leaf));
                for (const it of ordered.filter(x => x.fav)) {
                    itemRow(it, d);
                }
                for (const [n, sub] of [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
                    const k = pathKey + '/' + n;
                    rows.push({ kind: 'group', depth: d, label: n, key: k, folder: true });
                    if (!collapsed.has(k) || q) {
                        walk(sub, d + 1, k);
                    }
                }
                for (const it of ordered.filter(x => !x.fav)) {
                    itemRow(it, d);
                }
            };
            walk(tree, depth + 1, key);
        };
        group(P + 'local', 'Local', refs.local || [], 'local', 0, '');
        const remotes = new Map();
        for (const b of refs.remote || []) {
            const rn = b.name.slice(0, b.name.indexOf('/'));
            if (!remotes.has(rn)) {
                remotes.set(rn, []);
            }
            remotes.get(rn).push(b);
        }
        if ((refs.remote || []).some(b => match(b.name) && isMine('remote', b))) {
            rows.push({ kind: 'group', depth: 0, label: 'Remote', key: P + 'remote' });
            if (!collapsed.has(P + 'remote')) {
                for (const [rn, list] of remotes) {
                    group(P + 'remote:' + rn, rn, list, 'remote', 1, rn + '/');
                }
            }
        }
        group(P + 'tags', 'Tags', (refs.tags || []).slice().reverse(), 'tag', 0, '');
        return rows;
    }

    /** Keys of all group and folder nodes (for Collapse All). */
    function allGroupKeys(refs, opts) {
        return buildBranchTree(refs, Object.assign({}, opts, { ignoreCollapsed: true, filter: '' }))
            .filter(n => n.kind === 'group').map(n => n.key);
    }

    // ---------- compare ranges ("a..b": commits in b that are not in a) ----------

    function splitRange(range) {
        if (!range || range.includes('...')) {
            return null;
        }
        const m = /^(.+?)\.\.(.+)$/.exec(range);
        return m ? { from: m[1], to: m[2] } : null;
    }

    function swapRange(range) {
        const r = splitRange(range);
        return r ? `${r.to}..${r.from}` : range;
    }

    function rangeLabel(range) {
        const r = splitRange(range);
        return r ? `${r.to} not in ${r.from}` : range;
    }

    const api = {
        favKey, defaultFavorites, parseTrack, trackLabel, trackText, branchTooltip, buildBranchTree, allGroupKeys,
        splitRange, swapRange, rangeLabel,
    };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.BranchTree = api;
    }
})(typeof window !== 'undefined' ? window : this);
