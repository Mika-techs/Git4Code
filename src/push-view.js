'use strict';
// Host side of the Push and Update Project dialogs (the dialogs themselves live in media/push.js).

const vscode = require('vscode');
const git = require('./git');
const push = require('./push');

const UPDATE_KEY = 'git4code.update'; // globalState: {mode: 'merge'|'rebase', dontShow: boolean}

const MESSAGES = new Set(['openPush', 'pushOutgoing', 'pushCommitFiles', 'pushRun', 'openUpdate', 'updateRun']);

let lastOpen = { kind: '', at: 0 };

/** The webview keydown and the view-scoped keybinding can both fire for one key press. */
function once(kind) {
    const now = Date.now();
    if (lastOpen.kind === kind && now - lastOpen.at < 600) {
        return false;
    }
    lastOpen = { kind, at: now };
    return true;
}

function handles(type) {
    return MESSAGES.has(type);
}

async function currentBranch(view) {
    const r = view.refInfo || await git.refs(view.repoRoot);
    return r.current;
}

async function openPush(view, branch) {
    const cwd = view.repoRoot;
    if (!cwd || !once('push')) {
        return;
    }
    const name = branch || await currentBranch(view);
    if (!name) {
        return vscode.window.showWarningMessage('Push needs a local branch; HEAD is detached.');
    }
    const info = await push.pushInfo(cwd, name);
    if (!info.remotes.length) {
        return vscode.window.showWarningMessage('The repository has no remote.');
    }
    info.repo = cwd; // sent back with the dialog's messages (combined log of several repositories)
    view.post({ type: 'pushDialog', info });
}

function updateSettings(view) {
    return view.context.globalState.get(UPDATE_KEY, { mode: 'rebase', dontShow: false });
}

async function updateProject(view, forceDialog) {
    if (!view.repoRoot || !once('update')) {
        return;
    }
    const s = updateSettings(view);
    if (s.dontShow && !forceDialog) {
        return runUpdate(view, s.mode);
    }
    view.post({ type: 'updateDialog', mode: s.mode, dontShow: !!s.dontShow, repo: view.repoRoot });
}

function runUpdate(view, mode) {
    const cwd = view.repoRoot;
    return view.write(`Update Project (${mode === 'merge' ? 'merge' : 'rebase'})`, () => push.update(cwd, mode));
}

async function onMessage(view, m) {
    const cwd = view.repoRoot;
    switch (m.type) {
        case 'openPush':
            return openPush(view, m.branch);
        case 'pushOutgoing': {
            const out = await push.outgoing(cwd, m.branch, m.remote, m.target);
            return view.post({ type: 'pushOutgoing', requestId: m.requestId, ...out });
        }
        case 'pushCommitFiles': {
            const changes = (await git.mergedChanges(cwd, [{ hash: m.hash, parents: m.parents || [] }])).map(ch => Object.assign(ch, { repo: cwd }));
            return view.post({ type: 'pushCommitFiles', hash: m.hash, changes });
        }
        case 'pushRun': {
            const target = (m.target || '').trim() || m.branch;
            return view.write(`Push ${m.branch} → ${m.remote}/${target}`, async () => {
                await push.push(cwd, { remote: m.remote, branch: m.branch, target, tags: m.tags, force: !!m.force });
                vscode.window.setStatusBarMessage(`Pushed ${m.branch} to ${m.remote}/${target}`, 4000);
            });
        }
        case 'openUpdate':
            return updateProject(view, !!m.force);
        case 'updateRun': {
            const mode = m.mode === 'merge' ? 'merge' : 'rebase';
            await view.context.globalState.update(UPDATE_KEY, { mode, dontShow: !!m.dontShow });
            return runUpdate(view, mode);
        }
    }
}

module.exports = { handles, onMessage, openPush, updateProject, UPDATE_KEY };
