'use strict';
// History rewriting dialogs on top of src/rebase.js: Interactive Rebase dialog, Fixup…, Squash Into…,
// Continue Rebase. `view` is the GitLogView (repoRoot, refInfo, write, rewriteBase, promptMessage, post, prompts).
const vscode = require('vscode');
const git = require('./git');
const rebase = require('./rebase');

function short(h) {
    return h ? h.slice(0, 8) : '';
}

async function ensureRefs(view) {
    if (!view.refInfo) {
        view.refInfo = await git.refs(view.repoRoot);
    }
}

/** Asks the webview for a result of a dialog; resolves through view.resolvePrompt ('messageResult'). */
function ask(view, msg) {
    return new Promise(resolve => {
        const id = String(Math.random());
        view.prompts = view.prompts || new Map();
        view.prompts.set(id, resolve);
        view.post(Object.assign({ id }, msg));
    });
}

/** After a rebase step finished without error: if it stopped (edit/break), offer to continue. */
async function offerContinue(view, res) {
    if (res === undefined || !await rebase.rebaseInProgress(view.repoRoot)) {
        return;
    }
    const head = (await git.run(view.repoRoot, ['log', '-1', '--format=%h %s']).catch(() => '')).trim();
    const choice = await vscode.window.showInformationMessage(
        `Rebase stopped for editing at ${head}. Amend the commit, then continue.`, 'Continue Rebase', 'Abort Rebase');
    if (choice === 'Continue Rebase') {
        return continueRebase(view);
    }
    if (choice === 'Abort Rebase') {
        return view.write('Abort Rebase', () => git.run(view.repoRoot, ['rebase', '--abort']));
    }
}

async function continueRebase(view) {
    if (!await rebase.rebaseInProgress(view.repoRoot)) {
        return vscode.window.showInformationMessage('No rebase in progress.');
    }
    const res = await view.write('Continue Rebase', () => rebase.continueRebase(view.repoRoot));
    return offerContinue(view, res);
}

async function interactiveRebase(view, commit) {
    const cwd = view.repoRoot;
    await ensureRefs(view);
    const base = await view.rewriteBase([commit]);
    if (!base) {
        return;
    }
    const commits = await rebase.rebaseCommits(cwd, base);
    const items = await ask(view, {
        type: 'rebaseDialog',
        title: `Rebasing ${commits.length} commit${commits.length === 1 ? '' : 's'} onto ${base === '--root' ? 'root' : short(base)}`,
        branch: view.refInfo.current || 'HEAD',
        commits: commits.map(c => ({ hash: c.hash, author: c.author, date: c.date, subject: c.subject, message: c.message })),
    });
    if (!items) {
        return;
    }
    const { plan, error } = rebase.planFromDialog(items, commits.map(c => c.hash));
    if (error) {
        return vscode.window.showWarningMessage(error);
    }
    if (!plan) {
        return;
    }
    const res = await view.write('Interactive Rebase', () => rebase.runPlan(cwd, base, plan));
    return offerContinue(view, res);
}

/** Fixup… (squash = false) and Squash Into… (squash = true) with the staged changes. */
async function fixupInto(view, commit, squash) {
    const cwd = view.repoRoot;
    const label = squash ? 'Squash Into' : 'Fixup';
    if (await rebase.rebaseInProgress(cwd)) {
        return vscode.window.showWarningMessage('A rebase is in progress. Continue or abort it first.');
    }
    let stageAll = false;
    if (!await rebase.hasStaged(cwd)) {
        if (!await rebase.hasTrackedChanges(cwd)) {
            return vscode.window.showInformationMessage(`${label}: there are no changes to commit.`);
        }
        const choice = await vscode.window.showWarningMessage(`${label}: no changes are staged.`,
            { modal: true, detail: 'Stage all changes of tracked files and commit them?' }, 'Stage All and Commit');
        if (choice !== 'Stage All and Commit') {
            return;
        }
        stageAll = true;
    }
    await ensureRefs(view);
    const base = await view.rewriteBase([commit]);
    if (!base) {
        return;
    }
    let message;
    if (squash) {
        const d = await git.commitDetails(cwd, commit.hash);
        message = await view.promptMessage(`Squash Into ${short(commit.hash)}: commit message`, d.body);
        if (!message || !message.trim()) {
            return;
        }
    }
    return view.write(label, () => rebase.fixupInto(cwd, commit.hash, base, { squash, message, stageAll }));
}

module.exports = { interactiveRebase, fixupInto, continueRebase };
