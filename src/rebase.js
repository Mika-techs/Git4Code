'use strict';
// History rewriting with git rebase: plain Node, no VS Code API, so it can be tested on its own.
const path = require('path');
const fs = require('fs');
const os = require('os');
const git = require('./git');
const { checkOrder } = require('./rebase-editor');

const FS = '\x1f';
const RS = '\x1e';
const EDITOR = path.join(__dirname, 'rebase-editor.js');

function sequenceEditor() {
    return `"${process.execPath}" "${EDITOR}"`;
}

/** Environment for a non-interactive rebase driven by rebase-editor.js (or `true` without a plan). */
function rebaseEnv(plan) {
    const seq = plan ? sequenceEditor() : 'true';
    return { GIT4CODE_PLAN: JSON.stringify(plan || {}), GIT_SEQUENCE_EDITOR: seq, GIT_EDITOR: 'true', ELECTRON_RUN_AS_NODE: '1' };
}

/** Runs `git rebase -i` with the plan; base is a commit or '--root'. */
function runPlan(cwd, base, plan, extraArgs) {
    const env = rebaseEnv(plan);
    const args = ['-c', `sequence.editor=${env.GIT_SEQUENCE_EDITOR}`, 'rebase', '-i', '--autostash', '--no-update-refs', ...(extraArgs || []), base];
    return git.run(cwd, args, { env });
}

/** The commits a rebase onto base rewrites, oldest first: {hash, parents, author, date, subject, message}. */
async function rebaseCommits(cwd, base) {
    const range = base === '--root' ? 'HEAD' : `${base}..HEAD`;
    const out = await git.run(cwd, ['log', '--reverse', '--topo-order', `--format=%H${FS}%P${FS}%an${FS}%at${FS}%B${RS}`, range]);
    return out.split(RS).map(s => s.replace(/^\n/, '')).filter(Boolean).map(s => {
        const p = s.split(FS);
        const message = p.slice(4).join(FS).replace(/\n+$/, '');
        return { hash: p[0], parents: p[1] ? p[1].split(' ') : [], author: p[2], date: Number(p[3]), subject: message.split('\n')[0], message };
    });
}

function tmpMessage(text) {
    const f = path.join(os.tmpdir(), `git4code-msg-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
    fs.writeFileSync(f, text.endsWith('\n') ? text : text + '\n');
    return f;
}

/**
 * Turns the dialog result [{sha, action, message?}] (oldest first) into a plan {order}; messages go to temp files.
 * Returns {plan} or {error}; {plan: null} when nothing changes.
 */
function planFromDialog(items, original) {
    const order = items.map(i => {
        const o = { sha: i.sha, action: i.action };
        if (typeof i.message === 'string' && i.message.trim()) {
            o.msgFile = tmpMessage(i.message);
        }
        return o;
    });
    const error = checkOrder(order);
    if (error) {
        return { error };
    }
    const unchanged = original && order.length === original.length
        && order.every((o, k) => o.action === 'pick' && !o.msgFile && o.sha === original[k]);
    return { plan: unchanged ? null : { order } };
}

async function hasStaged(cwd) {
    return (await git.run(cwd, ['diff', '--cached', '--name-only'])).trim() !== '';
}

async function hasTrackedChanges(cwd) {
    return (await git.run(cwd, ['diff', '--name-only'])).trim() !== '';
}

/**
 * Commits the staged changes as fixup!/squash! commit of target and autosquashes it ("Fixup…" /
 * "Squash Into…"). base: target's parent or '--root'. opts: {squash, message, stageAll}.
 */
async function fixupInto(cwd, target, base, opts = {}) {
    if (opts.stageAll) {
        await git.run(cwd, ['add', '-u']);
    }
    if (opts.squash) {
        const msgFile = tmpMessage(opts.message || '');
        await git.run(cwd, ['commit', `--squash=${target}`, '-F', msgFile], { env: { GIT_EDITOR: 'true' } });
        return runPlan(cwd, base, { groupMessage: { [target]: msgFile } }, ['--autosquash']);
    }
    await git.run(cwd, ['commit', `--fixup=${target}`], { env: { GIT_EDITOR: 'true' } });
    return runPlan(cwd, base, null, ['--autosquash']);
}

function continueRebase(cwd) {
    return git.run(cwd, ['rebase', '--continue'], { env: { GIT_EDITOR: 'true' } });
}

async function rebaseInProgress(cwd) {
    const gitDir = (await git.run(cwd, ['rev-parse', '--git-dir']).catch(() => '')).trim();
    if (!gitDir) {
        return false;
    }
    const d = path.resolve(cwd, gitDir);
    return fs.existsSync(path.join(d, 'rebase-merge')) || fs.existsSync(path.join(d, 'rebase-apply'));
}

module.exports = { runPlan, rebaseEnv, rebaseCommits, planFromDialog, fixupInto, continueRebase, rebaseInProgress, hasStaged, hasTrackedChanges, tmpMessage };
