'use strict';
// Branches popup, the Merge, Rebase, Conflicts and Manage Remotes dialogs (media/dialogs.js) and Apply Patch.
// `view` is the GitLogView acting on one repository (GitLogView.at): repoRoot, refInfo, write, post, branchAction.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const git = require('./git');
const merge = require('./merge');
const remotes = require('./remotes');
const patch = require('./patch');
const branches = require('./branches');
const pushView = require('./push-view');
const rebaseActions = require('./rebase-actions');
const BranchTree = require('../media/branchtree');

const MESSAGES = new Set([
    'mergeRun', 'rebaseRun',
    'conflictsRefresh', 'conflictsAccept', 'conflictsMerge', 'conflictsResolved', 'conflictsContinue', 'conflictsAbort',
    'remotesAdd', 'remotesEdit', 'remotesRemove', 'remotesFetch',
]);

const OP_LABEL = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-Pick', revert: 'Revert' };

function handles(type) {
    return MESSAGES.has(type);
}

/** The dialogs live in the log view: show it first. */
async function focusLog() {
    await vscode.commands.executeCommand('git4code.log.focus');
}

function refNames(refs) {
    return {
        local: refs.local.map(b => b.name),
        remote: refs.remote.map(b => b.name),
        tags: refs.tags.map(t => t.name),
    };
}

async function guardOperation(view, what) {
    const op = await merge.operationInProgress(view.repoRoot);
    if (op) {
        const choice = await vscode.window.showWarningMessage(`${what}: a ${op} is in progress. Finish or abort it first.`,
            'Resolve Conflicts…');
        if (choice) {
            await openConflicts(view);
        }
        return false;
    }
    return true;
}

// ---------- Branches popup ----------

let popupAt = 0;

async function branchesPopup(view) {
    const cwd = view.repoRoot;
    if (Date.now() - popupAt < 600) {
        return undefined; // the webview key handler and the keybinding can both fire for one key press
    }
    popupAt = Date.now();
    if (!cwd) {
        return vscode.window.showWarningMessage('No Git repository.');
    }
    const refs = await git.refs(cwd);
    view.refInfo = refs;
    const recent = await branches.recent(cwd, refs.local.map(b => b.name), refs.current, 5);
    const favs = new Set(view.favorites(cwd) || BranchTree.defaultFavorites(refs));
    const op = await merge.operationInProgress(cwd);
    const sep = label => ({ label, kind: vscode.QuickPickItemKind.Separator });
    const fav = ref => (favs.has(BranchTree.favKey(ref)) ? '$(star-full) ' : '');
    const byFav = type => (a, b) => (favs.has(`${type}:${b.name}`) - favs.has(`${type}:${a.name}`)) || a.name.localeCompare(b.name);
    const localItem = b => ({
        label: `${b.name === refs.current ? '$(check)' : '$(git-branch)'} ${fav({ type: 'local', name: b.name })}${b.name}`,
        description: [BranchTree.trackLabel(b.track), b.upstream].filter(Boolean).join('  '),
        ref: { type: 'local', name: b.name },
    });
    const items = [];
    if (op) {
        items.push({ label: `$(warning) Resolve Conflicts… (${op} in progress)`, run: 'conflicts' });
    }
    items.push(
        { label: '$(repo-pull) Update Project…', run: 'update' },
        { label: '$(repo-push) Push…', run: 'push' },
        { label: '$(add) New Branch…', run: 'newBranch' },
        { label: '$(tag) Checkout Tag or Revision…', run: 'checkoutRevision' },
    );
    if (recent.length) {
        items.push(sep('Recent'), ...recent.map(n => localItem(refs.local.find(b => b.name === n))));
    }
    items.push(sep('Local'), ...[...refs.local].sort(byFav('local')).map(localItem));
    if (refs.remote.length) {
        items.push(sep('Remote'), ...[...refs.remote].sort(byFav('remote')).map(b => ({
            label: `$(cloud) ${fav({ type: 'remote', name: b.name })}${b.name}`, ref: { type: 'remote', name: b.name },
        })));
    }
    if (refs.tags.length) {
        items.push(sep('Tags'), ...[...refs.tags].sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
            .map(t => ({ label: `$(tag) ${t.name}`, ref: { type: 'tag', name: t.name } })));
    }
    const pick = await vscode.window.showQuickPick(items, {
        title: `Branches${refs.current ? ` (on ${refs.current})` : ' (HEAD detached)'}`,
        placeHolder: 'Search branches and actions',
        matchOnDescription: false,
    });
    if (!pick) {
        return undefined;
    }
    if (pick.run) {
        return popupRun(view, pick.run);
    }
    const actions = branches.popupActions(pick.ref, refs);
    const act = await vscode.window.showQuickPick(actions, { title: pick.ref.name, placeHolder: `Action for ${pick.ref.name}` });
    if (!act) {
        return undefined;
    }
    if (act.action === 'push') {
        await focusLog();
    }
    return view.branchAction(act.action, { ...pick.ref, repo: cwd });
}

async function popupRun(view, run) {
    const cwd = view.repoRoot;
    switch (run) {
        case 'conflicts':
            return openConflicts(view);
        case 'update':
            await focusLog();
            return pushView.updateProject(view, false);
        case 'push':
            await focusLog();
            return pushView.openPush(view);
        case 'newBranch': {
            const name = await vscode.window.showInputBox({ prompt: 'New branch from HEAD (checked out)', placeHolder: 'Branch name' });
            if (!name) {
                return undefined;
            }
            return view.write('New Branch', () => git.run(cwd, ['checkout', '-b', name.trim()]));
        }
        case 'checkoutRevision': {
            const rev = await vscode.window.showInputBox({
                prompt: 'Tag, revision or other reference to check out (HEAD is detached)',
                placeHolder: 'v1.0, a1b2c3d, HEAD~2',
                validateInput: v => (v.trim() ? null : 'Enter a reference'),
            });
            if (!rev) {
                return undefined;
            }
            const full = (await git.run(cwd, ['rev-parse', '--verify', '--quiet', `${rev.trim()}^{commit}`], { okCodes: [1, 128] })).trim();
            if (!full) {
                return vscode.window.showWarningMessage(`'${rev.trim()}' is not a commit in this repository.`);
            }
            return view.write(`Checkout ${rev.trim()}`, () => git.run(cwd, ['checkout', '--detach', full]));
        }
    }
    return undefined;
}

// ---------- Merge and Rebase dialogs ----------

async function openMerge(view, branch) {
    const cwd = view.repoRoot;
    if (!await guardOperation(view, 'Merge')) {
        return;
    }
    const refs = await git.refs(cwd);
    await focusLog();
    view.post({ type: 'mergeDialog', repo: cwd, current: refs.current || 'HEAD', branch: branch || '', refs: refNames(refs) });
}

async function runMerge(view, m) {
    const cwd = view.repoRoot;
    let args;
    try {
        args = merge.mergeArgs(m);
    } catch (e) {
        return vscode.window.showWarningMessage(e.message);
    }
    const current = (view.refInfo && view.refInfo.current) || 'HEAD';
    const res = await view.write(`Merge ${m.branch} into ${current}`, () => git.run(cwd, args));
    if (res !== undefined && (m.mode === 'squash' || m.noCommit)) {
        const choice = await vscode.window.showInformationMessage(
            `The changes of ${m.branch} are merged into the working tree and staged, not committed yet.`, 'Open Source Control');
        if (choice) {
            vscode.commands.executeCommand('workbench.view.scm');
        }
    }
    return res;
}

async function openRebase(view, upstream) {
    const cwd = view.repoRoot;
    if (!await guardOperation(view, 'Rebase')) {
        return;
    }
    const refs = await git.refs(cwd);
    const cur = refs.local.find(b => b.name === refs.current);
    await focusLog();
    view.post({
        type: 'rebaseOptionsDialog', repo: cwd, current: refs.current || '', upstream: upstream || (cur && cur.upstream) || '',
        refs: refNames(refs),
    });
}

async function runRebase(view, m) {
    const cwd = view.repoRoot;
    let args;
    try {
        args = merge.rebaseArgs(m);
    } catch (e) {
        return vscode.window.showWarningMessage(e.message);
    }
    const branch = (m.branch || '').trim() || (view.refInfo && view.refInfo.current) || 'HEAD';
    const target = m.root ? 'root' : (m.onto || '').trim() || m.upstream;
    return view.write(`Rebase ${branch} onto ${target}`, () => git.run(cwd, args, { env: { GIT_EDITOR: 'true' } }));
}

// ---------- Conflicts dialog ----------

async function conflictsState(view) {
    const cwd = view.repoRoot;
    const op = await merge.operationInProgress(cwd);
    const files = await merge.conflicts(cwd);
    const sides = await merge.conflictSides(cwd, op);
    return { type: 'conflictsDialog', repo: cwd, op, opLabel: op ? OP_LABEL[op] : '', files, ...sides };
}

/** Opens the Conflicts dialog (or updates the open one). */
async function openConflicts(view) {
    const st = await conflictsState(view);
    if (!st.op && !st.files.length) {
        view.post(st);
        return vscode.window.showInformationMessage('There are no conflicts to resolve.');
    }
    await focusLog();
    view.post({ ...st, open: true });
}

async function sendConflicts(view) {
    view.post(await conflictsState(view));
}

/**
 * Closes merge editors of these files before a side is accepted: a merge editor left open would offer to save its
 * own (now stale) result over the accepted version. Returns false when the user cancelled closing one.
 */
async function closeMergeEditors(cwd, paths) {
    if (!vscode.TabInputTextMerge) {
        return true;
    }
    const want = new Set(paths.map(p => vscode.Uri.file(path.join(cwd, p)).toString()));
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs)
        .filter(t => t.input instanceof vscode.TabInputTextMerge && want.has(t.input.result.toString()));
    return tabs.length ? vscode.window.tabGroups.close(tabs) : true;
}

async function selectedConflicts(view, paths) {
    const all = await merge.conflicts(view.repoRoot);
    return all.filter(c => paths.includes(c.path));
}

async function conflictsMessage(view, m) {
    const cwd = view.repoRoot;
    switch (m.type) {
        case 'conflictsRefresh':
            return sendConflicts(view);
        case 'conflictsAccept': {
            const list = await selectedConflicts(view, m.paths || []);
            if (list.length && await closeMergeEditors(cwd, list.map(c => c.path))) {
                await view.write(m.side === 'ours' ? 'Accept Yours' : 'Accept Theirs', () => merge.accept(cwd, list, m.side));
            }
            return sendConflicts(view);
        }
        case 'conflictsMerge': {
            const uri = vscode.Uri.file(path.join(cwd, m.path));
            if (!fs.existsSync(uri.fsPath)) {
                return vscode.window.showWarningMessage(`${m.path} was deleted on one side; use Accept Yours or Accept Theirs.`);
            }
            try {
                await vscode.commands.executeCommand('git.openMergeEditor', uri);
            } catch {
                await vscode.window.showTextDocument(uri, { preview: false });
            }
            return undefined;
        }
        case 'conflictsResolved': {
            const paths = m.paths || [];
            const marked = paths.filter(p => {
                try {
                    return merge.hasConflictMarkers(fs.readFileSync(path.join(cwd, p), 'utf8'));
                } catch {
                    return false;
                }
            });
            if (marked.length && !await view.confirm(`${marked.length} file(s) still contain conflict markers. Mark them resolved anyway?`,
                marked.join('\n'), 'Mark Resolved')) {
                return undefined;
            }
            await view.write('Mark Resolved', () => merge.markResolved(cwd, paths));
            return sendConflicts(view);
        }
        case 'conflictsContinue': {
            const op = await merge.operationInProgress(cwd);
            if (!op) {
                return sendConflicts(view);
            }
            if ((await merge.conflicts(cwd)).length) {
                return vscode.window.showWarningMessage('Resolve all conflicts first.');
            }
            if (op === 'rebase') {
                await rebaseActions.continueRebase(view);
            } else {
                await view.write(`Continue ${OP_LABEL[op]}`, () => git.run(cwd, merge.continueArgs(op), { env: { GIT_EDITOR: 'true' } }));
            }
            return sendConflicts(view);
        }
        case 'conflictsAbort': {
            const op = await merge.operationInProgress(cwd);
            if (!op) {
                return sendConflicts(view);
            }
            if (!await view.confirm(`Abort the ${op}?`,
                `The branch and the working tree go back to where they were before the ${op} started. Conflicts resolved so far and `
                + 'other changes made during it are lost.', `Abort ${OP_LABEL[op]}`)) {
                return undefined;
            }
            await view.write(`Abort ${OP_LABEL[op]}`, () => git.run(cwd, merge.abortArgs(op)));
            return sendConflicts(view);
        }
    }
    return undefined;
}

// ---------- Manage Remotes ----------

async function sendRemotes(view, extra) {
    const list = await remotes.list(view.repoRoot);
    view.post({ type: 'remotesDialog', repo: view.repoRoot, remotes: list, ...(extra || {}) });
}

async function openRemotes(view) {
    await focusLog();
    return sendRemotes(view, { open: true });
}

async function remotesMessage(view, m) {
    const cwd = view.repoRoot;
    const list = await remotes.list(cwd);
    const names = list.map(r => r.name);
    switch (m.type) {
        case 'remotesAdd': {
            const err = remotes.validateName(m.name, names) || remotes.validateUrl(m.url);
            if (err) {
                return vscode.window.showWarningMessage(err);
            }
            const ok = await view.write(`Add Remote ${m.name.trim()}`, async () => {
                await remotes.add(cwd, m.name, m.url);
                if (m.fetch) {
                    await remotes.fetch(cwd, m.name.trim());
                }
                return true;
            });
            return sendRemotes(view, ok ? { formDone: true } : null);
        }
        case 'remotesEdit': {
            const old = list.find(r => r.name === m.old);
            if (!old) {
                return sendRemotes(view, { formDone: true });
            }
            const err = remotes.validateName(m.name, names, m.old) || remotes.validateUrl(m.url);
            if (err) {
                return vscode.window.showWarningMessage(err);
            }
            const ok = await view.write(`Edit Remote ${m.old}`, async () => {
                await remotes.edit(cwd, old, { name: m.name, url: m.url });
                return true;
            });
            return sendRemotes(view, ok ? { formDone: true } : null);
        }
        case 'remotesRemove': {
            const n = await remotes.trackingBranchCount(cwd, m.name);
            if (!await view.confirm(`Remove remote ${m.name}?`,
                `Its ${n} remote-tracking branch${n === 1 ? '' : 'es'} (${m.name}/…) and the upstream settings that point to it are `
                + 'removed from this repository. Nothing changes on the server.', 'Remove')) {
                return undefined;
            }
            await view.write(`Remove Remote ${m.name}`, () => remotes.remove(cwd, m.name));
            return sendRemotes(view);
        }
        case 'remotesFetch':
            await view.write(`Fetch ${m.name}`, () => remotes.fetch(cwd, m.name));
            return sendRemotes(view);
    }
    return undefined;
}

// ---------- Apply Patch ----------

/** source: a file Uri, 'clipboard', or nothing (asks for a file). */
async function applyPatch(view, source) {
    const cwd = view.repoRoot;
    let text;
    let label;
    if (source === 'clipboard') {
        text = await vscode.env.clipboard.readText();
        label = 'clipboard';
    } else {
        let uri = source;
        if (!uri) {
            const picked = await vscode.window.showOpenDialog({
                canSelectMany: false, openLabel: 'Apply Patch', defaultUri: vscode.Uri.file(cwd),
                filters: { Patches: ['patch', 'diff'], 'All Files': ['*'] },
            });
            if (!picked || !picked.length) {
                return undefined;
            }
            uri = picked[0];
        }
        text = fs.readFileSync(uri.fsPath);
        label = path.basename(uri.fsPath);
    }
    if (!text.length || !text.toString().trim()) {
        return vscode.window.showWarningMessage(`Apply Patch: ${label === 'clipboard' ? 'the clipboard is empty' : `${label} is empty`}.`);
    }
    let files;
    try {
        files = await patch.patchFiles(cwd, text);
    } catch (e) {
        return vscode.window.showWarningMessage(`Apply Patch: ${label} is not a patch git can read (${e.message}).`);
    }
    const count = f => (f.added === null ? 'binary' : `+${f.added} −${f.deleted}`);
    const picks = await vscode.window.showQuickPick(files.map(f => ({
        label: f.path, description: count(f), picked: true, path: f.path,
    })), { canPickMany: true, title: `Apply Patch: ${label}`, placeHolder: `Files to apply to ${path.basename(cwd)} (${files.length})` });
    if (!picks || !picks.length) {
        return undefined;
    }
    const res = await view.write('Apply Patch', () => patch.applyPatch(cwd, text, files, picks.map(p => p.path)));
    if (!res) {
        return undefined;
    }
    if (res.conflicts) {
        vscode.window.showWarningMessage('The patch did not apply cleanly; resolve the conflicts.');
        return openConflicts(view);
    }
    const msg = `Patch applied to ${picks.length} file${picks.length === 1 ? '' : 's'}`;
    if (res.threeWay) {
        return vscode.window.showInformationMessage(`${msg} with a three-way merge; the changes are staged.`);
    }
    return vscode.window.setStatusBarMessage(msg, 4000);
}

// ---------- messages from media/dialogs.js ----------

async function onMessage(view, m) {
    switch (m.type) {
        case 'mergeRun':
            return runMerge(view, m);
        case 'rebaseRun':
            return runRebase(view, m);
    }
    if (m.type.startsWith('conflicts')) {
        return conflictsMessage(view, m);
    }
    if (m.type.startsWith('remotes')) {
        return remotesMessage(view, m);
    }
    return undefined;
}

module.exports = { handles, onMessage, branchesPopup, openMerge, openRebase, openConflicts, openRemotes, applyPatch };
