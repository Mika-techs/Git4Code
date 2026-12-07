'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../src/git');
const { syncMarkers } = require('../src/markers');
const { layout } = require('../media/graph');
const { view, passRuns, LONG_EDGE } = require('../media/graph-view');

/**
 * Synthetic history in log order: a main line m0..m(n-1) with a branch tip after every third main commit whose
 * parent is `reach` commits further down (long edges), and every tenth main commit a merge of a short side
 * branch (short edges).
 */
function history(n, reach) {
    const commits = [];
    for (let i = 0; i < n; i++) {
        const parents = i < n - 1 ? ['m' + (i + 1)] : [];
        if (i % 10 === 5 && i + 3 < n) {
            parents.push('s' + i);
        }
        commits.push({ hash: 'm' + i, parents });
        if (i % 10 === 5 && i + 3 < n) {
            commits.push({ hash: 's' + i, parents: ['m' + (i + 3)] });
        }
        if (i % 3 === 0 && i + reach < n) {
            commits.push({ hash: 't' + i, parents: ['m' + (i + reach)] });
        }
    }
    return commits;
}

function points(row, y) {
    const xs = new Set();
    for (const g of row.segs) {
        if (g.y1 === y) {
            xs.add(g.x1);
        }
        if (g.y2 === y) {
            xs.add(g.x2);
        }
    }
    return [...xs].sort((a, b) => a - b);
}

function assertContinuous(rows) {
    for (let i = 0; i + 1 < rows.length; i++) {
        assert.deepStrictEqual(points(rows[i], 1), points(rows[i + 1], 0), `edges continue from row ${i} to ${i + 1}`);
    }
    for (const r of rows) {
        assert.ok(r.col >= 0 && r.col < r.width, 'node inside the row width');
        for (const g of r.segs) {
            assert.ok(g.x1 < r.width && g.x2 < r.width, 'segments inside the row width');
        }
    }
}

const maxWidth = rows => Math.max(...rows.map(r => r.width));

test('raw layout of the synthetic history is wide, the view with cut long edges is narrow', () => {
    const commits = history(400, 70);
    const raw = layout(commits).rows;
    assert.ok(maxWidth(raw) > 15, `raw width ${maxWidth(raw)}`);
    const cut = view(raw);
    assert.strictEqual(cut.length, raw.length);
    assert.ok(maxWidth(cut) <= 5, `view width ${maxWidth(cut)}`);
    assertContinuous(cut);
    // every tip edge is cut: one down arrow per tip, pointing at its parent's row
    const index = new Map(commits.map((c, i) => [c.hash, i]));
    const down = cut.flatMap((r, i) => (r.arrows || []).filter(a => a.dir === 'down').map(a => ({ i, target: a.target })));
    const tips = commits.filter(c => c.hash.startsWith('t'));
    assert.strictEqual(down.length, tips.length);
    for (const d of down) {
        assert.ok(commits[d.target].hash.startsWith('m'));
        assert.ok(d.target - d.i >= LONG_EDGE);
    }
    const up = cut.flatMap((r, i) => (r.arrows || []).filter(a => a.dir === 'up').map(a => ({ i, target: a.target })));
    assert.strictEqual(up.length, tips.length);
    for (const u of up) {
        assert.ok(commits[u.target].hash.startsWith('t'));
        assert.ok(index.has(commits[u.target].hash));
    }
});

test('short edges are never cut, and Show Long Edges keeps all edges', () => {
    const commits = history(200, 10);
    const raw = layout(commits).rows;
    const cut = view(raw);
    assert.ok(cut.every(r => r.arrows.length === 0));
    const full = view(layout(history(400, 70)).rows, { longEdges: true });
    assert.ok(full.every(r => r.arrows.length === 0));
    assertContinuous(full);
    // the same number of segments as the raw layout, only moved to compact columns
    const raw2 = layout(history(400, 70)).rows;
    assert.deepStrictEqual(full.map(r => r.segs.length), raw2.map(r => r.segs.length));
    full.forEach((r, i) => assert.ok(r.width <= raw2[i].width));
});

test('compaction drops empty columns between lanes', () => {
    // a lane opened in column 1 and 2, column 1 ends early: column 2 moves left
    const commits = [
        { hash: 'a', parents: ['d'] },
        { hash: 'b', parents: ['c'] },
        { hash: 'x', parents: ['d'] },
        { hash: 'c', parents: ['d'] },
        { hash: 'y', parents: ['d'] },
        { hash: 'd', parents: [] },
    ];
    const raw = layout(commits).rows;
    const v = view(raw, { longEdges: true });
    assertContinuous(v);
    assert.ok(maxWidth(v) <= maxWidth(raw));
    for (const r of v) {
        // every column of a row is used by the node or a segment
        const used = new Set([r.col]);
        for (const g of r.segs) {
            used.add(g.x1);
            used.add(g.x2);
        }
        assert.strictEqual(used.size, r.width);
    }
});

test('view of paged layouts equals the view of the whole layout', () => {
    const commits = history(500, 70);
    const whole = view(layout(commits).rows);
    let state = null;
    let rows = [];
    for (let s = 0; s < commits.length; s += 97) {
        const res = layout(commits.slice(s, s + 97), state);
        state = res.state;
        rows = rows.concat(res.rows);
    }
    // parentMissing is per page in the layout, everything else must match
    const strip = rs => rs.map(r => ({ ...r, parentMissing: undefined }));
    assert.deepStrictEqual(strip(view(rows)), strip(whole));
});

test('an edge whose parent is not loaded keeps only its upper stub', () => {
    const commits = [{ hash: 'tip', parents: ['gone'] }];
    for (let i = 0; i < 50; i++) {
        commits.push({ hash: 'm' + i, parents: i < 49 ? ['m' + (i + 1)] : [] });
    }
    const raw = layout(commits).rows;
    const runs = passRuns(raw);
    assert.strictEqual(runs.filter(r => r.open).length, 1);
    const v = view(raw);
    const arrows = v.flatMap(r => r.arrows);
    assert.deepStrictEqual(arrows.map(a => [a.dir, a.target]), [['down', -1]]);
    assert.ok(v.slice(2).every(r => r.width === 1));
    assertContinuous(v);
});

test('parseLog reads signature fields and keeps separators in the subject', () => {
    const FS = '\x1f';
    const rec = ['h1', 'p1 p2', 'Ann', 'a@x', '100', 'Cid', 'c@x', '200', 'HEAD -> main, tag: v1', 'G', 'Ann <a@x>', 'sub' + FS + 'ject'].join(FS);
    const recNoSig = ['h2', '', 'Ann', 'a@x', '100', 'Cid', 'c@x', '200', '', '', '', 'plain'].join(FS);
    const out = git.parseLog(rec + '\x1e\n' + recNoSig + '\x1e\n');
    assert.strictEqual(out.length, 2);
    assert.deepStrictEqual(out[0].parents, ['p1', 'p2']);
    assert.strictEqual(out[0].committer, 'Cid');
    assert.strictEqual(out[0].commitDate, 200);
    assert.strictEqual(out[0].signature, 'G');
    assert.strictEqual(out[0].signer, 'Ann <a@x>');
    assert.strictEqual(out[0].subject, 'sub' + FS + 'ject');
    assert.ok(out[0].refs.some(r => r.type === 'tag' && r.name === 'v1'));
    assert.strictEqual(out[1].signature, '');
    assert.strictEqual(out[1].subject, 'plain');
    // too few fields: skipped
    assert.strictEqual(git.parseLog(['h', '', 'a'].join(FS) + '\x1e').length, 0);
});

test('logArgs asks for signatures only when wanted', () => {
    const fmt = a => a.find(x => x.startsWith('--format='));
    assert.ok(fmt(git.logArgs({}, 0, 10, { signatures: true })).includes('%G?'));
    assert.ok(!fmt(git.logArgs({}, 0, 10)).includes('%G'));
    // same number of fields either way
    const fields = f => f.split('%x1f').length;
    assert.strictEqual(fields(git.LOG_FORMAT), fields(git.LOG_FORMAT_NO_SIG));
});

function repo(dir) {
    const env = { ...process.env, GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000' };
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env }).trim();
    const commit = msg => {
        fs.writeFileSync(path.join(dir, 'f.txt'), msg + '\n');
        g('add', '-A');
        g('commit', '-q', '-m', msg);
        return g('rev-parse', 'HEAD');
    };
    return { dir, g, commit };
}

function setupUser(r) {
    r.g('config', 'user.name', 'Tester');
    r.g('config', 'user.email', 't@example.com');
    r.g('config', 'commit.gpgsign', 'false');
}

test('log with signatures: unsigned commits are N, committer fields filled', async () => {
    const r = repo(fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-graph-')));
    r.g('init', '-q', '-b', 'main');
    setupUser(r);
    r.commit('one');
    const [c] = await git.log(r.dir, {}, 0, 10, ['main'], [], { signatures: true });
    assert.strictEqual(c.signature, 'N');
    assert.strictEqual(c.committer, 'Tester');
    assert.strictEqual(c.commitDate, 1700000000);
    const [d] = await git.log(r.dir, {}, 0, 10, ['main'], []);
    assert.strictEqual(d.signature, '');
    assert.strictEqual(d.subject, 'one');
});

test('sync markers: outgoing and incoming commits against the upstream', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-sync-'));
    const origin = path.join(base, 'origin.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    const a = repo(path.join(base, 'a'));
    execFileSync('git', ['clone', '-q', origin, a.dir], { stdio: 'pipe' });
    setupUser(a);
    a.g('checkout', '-q', '-b', 'main');
    a.commit('base');
    // no upstream yet
    assert.deepStrictEqual(await syncMarkers(a.dir), { upstream: null, outgoing: [], incoming: [] });
    a.g('push', '-q', '-u', 'origin', 'main');
    const b = repo(path.join(base, 'b'));
    execFileSync('git', ['clone', '-q', origin, b.dir], { stdio: 'pipe' });
    setupUser(b);
    const theirs = b.commit('theirs');
    b.g('push', '-q', 'origin', 'main');
    const mine1 = a.commit('mine 1');
    const mine2 = a.commit('mine 2');
    a.g('fetch', '-q');
    const m = await syncMarkers(a.dir);
    assert.strictEqual(m.upstream, 'origin/main');
    assert.deepStrictEqual(m.outgoing.sort(), [mine1, mine2].sort());
    assert.deepStrictEqual(m.incoming, [theirs]);
    // detached HEAD: no upstream
    a.g('checkout', '-q', '--detach');
    assert.deepStrictEqual(await syncMarkers(a.dir), { upstream: null, outgoing: [], incoming: [] });
});
