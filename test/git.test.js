'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../src/git');
const { layout } = require('../media/graph');

function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-test-'));
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000' } }).trim();
    g('init', '-q', '-b', 'main');
    g('config', 'user.name', 'Tester');
    g('config', 'user.email', 't@example.com');
    g('config', 'commit.gpgsign', 'false');
    const write = (f, c) => {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.writeFileSync(path.join(dir, f), c);
    };
    const commit = msg => {
        g('add', '-A');
        g('commit', '-q', '-m', msg);
        return g('rev-parse', 'HEAD');
    };
    return { dir, g, write, commit };
}

async function commitsOf(dir) {
    const r = await git.refs(dir);
    return git.log(dir, {}, 0, 100, r.local.map(b => b.name), r.remote.map(b => b.name));
}

test('log parses commits, parents and refs', async () => {
    const r = repo();
    r.write('a.txt', '1\n');
    const c1 = r.commit('first');
    r.write('a.txt', '2\n');
    const c2 = r.commit('second: with | odd chars');
    r.g('tag', 'v1');
    const log = await commitsOf(r.dir);
    assert.strictEqual(log.length, 2);
    assert.strictEqual(log[0].hash, c2);
    assert.deepStrictEqual(log[0].parents, [c1]);
    assert.strictEqual(log[0].subject, 'second: with | odd chars');
    assert.ok(log[0].refs.some(x => x.type === 'branch' && x.name === 'main' && x.current));
    assert.ok(log[0].refs.some(x => x.type === 'tag' && x.name === 'v1'));
    assert.deepStrictEqual(log[1].parents, []);
});

test('log filters by text, author and path', async () => {
    const r = repo();
    r.write('a.txt', '1');
    r.commit('Fix APP-1 thing');
    r.write('b.txt', '1');
    r.commit('other change');
    const byText = await git.log(r.dir, { text: 'app-1' }, 0, 10, ['main'], []);
    assert.deepStrictEqual(byText.map(c => c.subject), ['Fix APP-1 thing']);
    const caseSensitive = await git.log(r.dir, { text: 'app-1', matchCase: true }, 0, 10, ['main'], []);
    assert.strictEqual(caseSensitive.length, 0);
    const byPath = await git.log(r.dir, { paths: ['b.txt'] }, 0, 10, ['main'], []);
    assert.deepStrictEqual(byPath.map(c => c.subject), ['other change']);
    const byUser = await git.log(r.dir, { users: ['Nobody'] }, 0, 10, ['main'], []);
    assert.strictEqual(byUser.length, 0);
    const regex = await git.log(r.dir, { text: '^Fix [A-Z]+-[0-9]', regex: true }, 0, 10, ['main'], []);
    assert.strictEqual(regex.length, 1);
});

test('merged changes of non-adjacent commits: before of oldest, after of newest', async () => {
    const r = repo();
    r.write('a.txt', 'v1\n');
    r.write('keep.txt', 'k\n');
    r.commit('c1');
    r.write('a.txt', 'v2\n');
    const c2 = r.commit('c2');
    r.write('b.txt', 'new\n');
    r.commit('c3 not selected');
    r.write('a.txt', 'v4\n');
    r.write('c.txt', 'tmp\n');
    const c4 = r.commit('c4');
    fs.unlinkSync(path.join(r.dir, 'c.txt'));
    fs.unlinkSync(path.join(r.dir, 'keep.txt'));
    const c5 = r.commit('c5');
    const all = await commitsOf(r.dir);
    const pick = hs => all.filter(c => hs.includes(c.hash)); // newest first
    const ch = await git.mergedChanges(r.dir, pick([c2, c4, c5]));
    const byPath = Object.fromEntries(ch.map(x => [x.path, x]));
    // a.txt: before c2 (v1) -> after c4 (v4)
    assert.strictEqual(byPath['a.txt'].status, 'M');
    assert.strictEqual(byPath['a.txt'].after.ref, c4);
    assert.strictEqual((await git.show(r.dir, byPath['a.txt'].before.ref, 'a.txt')).toString(), 'v1\n');
    // c.txt added in c4 and deleted in c5: not shown
    assert.ok(!byPath['c.txt']);
    // keep.txt deleted in c5
    assert.strictEqual(byPath['keep.txt'].status, 'D');
    // b.txt only in the unselected c3
    assert.ok(!byPath['b.txt']);
});

test('merged changes follow renames', async () => {
    const r = repo();
    r.write('src/Old.java', 'class Old {\n  int a;\n  int b;\n  int c;\n}\n');
    r.commit('c1');
    r.g('mv', 'src/Old.java', 'src/New.java');
    const c2 = r.commit('rename');
    r.write('src/New.java', 'class Old {\n  int a;\n  int b;\n  int c;\n  int d;\n}\n');
    const c3 = r.commit('edit');
    const all = await commitsOf(r.dir);
    const ch = await git.mergedChanges(r.dir, all.filter(c => [c2, c3].includes(c.hash)));
    assert.strictEqual(ch.length, 1);
    assert.strictEqual(ch[0].status, 'R');
    assert.strictEqual(ch[0].oldPath, 'src/Old.java');
    assert.strictEqual(ch[0].path, 'src/New.java');
    assert.strictEqual(ch[0].after.ref, c3);
});

test('root commit changes', async () => {
    const r = repo();
    r.write('a.txt', '1');
    r.commit('root');
    const all = await commitsOf(r.dir);
    const ch = await git.mergedChanges(r.dir, all);
    assert.strictEqual(ch.length, 1);
    assert.strictEqual(ch[0].status, 'A');
    assert.strictEqual(ch[0].before, null);
});

test('diff with working tree', async () => {
    const r = repo();
    r.write('a.txt', '1');
    const c1 = r.commit('c1');
    r.write('a.txt', '2');
    const ch = await git.diffChanges(r.dir, c1, null);
    assert.strictEqual(ch.length, 1);
    assert.strictEqual(ch[0].after.ref, null);
});

test('graph layout: branch and merge', async () => {
    const r = repo();
    r.write('a', '1');
    r.commit('base');
    r.g('checkout', '-q', '-b', 'feature');
    r.write('b', '1');
    r.commit('feature 1');
    r.g('checkout', '-q', 'main');
    r.write('c', '1');
    r.commit('main 1');
    r.g('merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');
    const all = await commitsOf(r.dir);
    const { rows } = layout(all);
    assert.strictEqual(rows.length, 4);
    assert.strictEqual(rows[0].col, 0); // merge
    // the merge draws two edges down
    assert.strictEqual(rows[0].segs.filter(s => s.y1 === 0.5).length, 2);
    // the two parents sit on different columns
    const cols = new Set(rows.slice(1, 3).map(x => x.col));
    assert.strictEqual(cols.size, 2);
    // the side branch joins the base lane right below its commit
    const side = rows[1].col === 1 ? rows[1] : rows[2];
    assert.ok(side.segs.some(s => s.y1 === 0.5 && s.x1 === 1 && s.x2 === 0));
    assert.strictEqual(rows[3].col, 0);
    // no lane left open at the end
    assert.ok(rows.every(x => x.width <= 2));
});

test('graph layout pages continue', async () => {
    const commits = [];
    for (let i = 0; i < 10; i++) {
        commits.push({ hash: 'h' + i, parents: i < 9 ? ['h' + (i + 1)] : [] });
    }
    const all = layout(commits).rows;
    const a = layout(commits.slice(0, 4));
    const b = layout(commits.slice(4), a.state);
    const paged = a.rows.concat(b.rows);
    assert.deepStrictEqual(paged.map(x => x.col), all.map(x => x.col));
});

function rebase(dir, base, plan) {
    const editor = path.join(__dirname, '..', 'src', 'rebase-editor.js');
    execFileSync('git', ['-c', `sequence.editor="${process.execPath}" "${editor}"`, 'rebase', '-i', '--autostash', '--no-update-refs', base], {
        cwd: dir, env: { ...process.env, GIT4CODE_PLAN: JSON.stringify(plan), GIT_EDITOR: 'true' }, stdio: 'pipe',
    });
}

test('rebase plan: drop, squash, reword', async () => {
    const r = repo();
    r.write('a', '0');
    const base = r.commit('base');
    r.write('a', '1');
    const c1 = r.commit('one');
    r.write('b', '1');
    const c2 = r.commit('two');
    r.write('c', '1');
    const c3 = r.commit('three');
    r.write('d', '1');
    r.commit('four');
    r.write('uncommitted', 'x'); // autostash keeps it

    // squash one + three (non-adjacent) with a new message
    const msg = path.join(r.dir, '..', `msg-${Date.now()}.txt`);
    fs.writeFileSync(msg, 'one and three\n\nbody line\n');
    rebase(r.dir, base, { squash: { target: c1, items: [c3], msgFile: msg } });
    let subjects = r.g('log', '--format=%s').split('\n');
    assert.deepStrictEqual(subjects, ['four', 'two', 'one and three', 'base']);
    assert.strictEqual(r.g('log', '-1', '--format=%b', 'HEAD~2'), 'body line');
    assert.ok(fs.existsSync(path.join(r.dir, 'uncommitted')));
    assert.ok(fs.existsSync(path.join(r.dir, 'c')));

    // drop "two"
    const two = r.g('log', '--format=%H', '--grep=^two$');
    rebase(r.dir, base, { drop: [two] });
    subjects = r.g('log', '--format=%s').split('\n');
    assert.deepStrictEqual(subjects, ['four', 'one and three', 'base']);
    assert.ok(!fs.existsSync(path.join(r.dir, 'b')));

    // reword the middle commit
    const mid = r.g('rev-parse', 'HEAD~1');
    fs.writeFileSync(msg, 'reworded\n');
    rebase(r.dir, base, { reword: { [mid]: msg } });
    subjects = r.g('log', '--format=%s').split('\n');
    assert.deepStrictEqual(subjects, ['four', 'reworded', 'base']);
    void c2;
});

test('amend message only keeps staged changes out', async () => {
    const r = repo();
    r.write('a', '1');
    r.commit('msg');
    r.write('a', '2');
    r.g('add', 'a');
    const msg = path.join(os.tmpdir(), `m-${Date.now()}`);
    fs.writeFileSync(msg, 'new msg\n');
    r.g('commit', '--amend', '--only', '--no-verify', '-F', msg);
    assert.strictEqual(r.g('log', '-1', '--format=%s'), 'new msg');
    assert.strictEqual(r.g('diff', '--cached', '--name-only'), 'a');
});

test('web commit url', () => {
    assert.strictEqual(git.webCommitUrl('git@gitlab.example.com:group/app.git', 'abc'), 'https://gitlab.example.com/group/app/-/commit/abc');
    assert.strictEqual(git.webCommitUrl('https://user@gitlab.example.com/group/app.git', 'abc'), 'https://gitlab.example.com/group/app/-/commit/abc');
    assert.strictEqual(git.webCommitUrl('ssh://git@gitlab.example.com:2222/group/app.git', 'abc'), 'https://gitlab.example.com/group/app/-/commit/abc');
    assert.strictEqual(git.webCommitUrl('https://github.com/jungm/faces-ls.git', 'abc'), 'https://github.com/jungm/faces-ls/commit/abc');
});

const blameLib = require('../src/blame');

test('blame: lines, unsaved edits, age colors', async () => {
    const r = repo();
    r.write('f.txt', 'a\nb\nc\n');
    const c1 = r.commit('first');
    execFileSync('git', ['commit', '--amend', '-q', '--no-edit', '--author', 'Ada Lovelace <ada@example.com>', '--date', '1600000000 +0000'], { cwd: r.dir });
    const first = r.g('rev-parse', 'HEAD');
    r.write('f.txt', 'a\nB\nc\n');
    const c2 = r.commit('second');
    const res = await blameLib.blame(r.dir, 'f.txt', 'a\nB\nc\nunsaved\n');
    assert.deepStrictEqual(res.lines.slice(0, 3), [first, c2, first]);
    assert.strictEqual(res.lines[3], blameLib.UNCOMMITTED);
    assert.strictEqual(res.commits.get(first).author, 'Ada Lovelace');
    assert.strictEqual(res.commits.get(c2).summary, 'second');
    const ann = blameLib.annotations(res);
    assert.strictEqual(ann.lines[3].label, '');
    assert.match(ann.lines[0].label, /^\d\d\.\d\d\.\d\d Lovelace$/);
    // newest commit gets the first anchor, oldest the last
    assert.strictEqual(ann.lines[1].color, blameLib.AGE_COLORS[0]);
    assert.strictEqual(ann.lines[0].color, blameLib.AGE_COLORS[4]);
    void c1;
});

test('blame helpers', () => {
    assert.strictEqual(blameLib.shortAuthor('Ada Lovelace'), 'Lovelace');
    assert.strictEqual(blameLib.shortAuthor('tom'), 'tom');
    assert.strictEqual(blameLib.ageColor(0, 1), 'git4code.annotate.age1');
    assert.strictEqual(blameLib.ageColor(2, 5), 'git4code.annotate.age3');
});
