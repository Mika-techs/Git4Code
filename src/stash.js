'use strict';
// "Stash" tab of the Git panel: stash list on the left, files of the selected stash on the right.
const vscode = require('vscode');
const path = require('path');
const stashGit = require('./stash-git');

function short(h) {
    return h ? h.slice(0, 8) : '';
}

class StashView {
    /**
     * shared: { getRepo(): string|null — the repo the log shows, revUri(repoRoot, ref, path),
     *           fileIcons: FileIconTheme (src/extension.js) }
     */
    constructor(context, shared) {
        this.context = context;
        this.shared = shared;
        this.view = null;
        this.repo = null;
        this.stashes = [];
        this.refreshTimer = null;
        this.repoWatch = null;
        this.lastWrite = 0;
    }

    getRepo() {
        return this.shared.getRepo() || null;
    }

    /** Refresh on repository state changes, like the log view. */
    async initGitApi() {
        const ext = vscode.extensions.getExtension('vscode.git');
        if (!ext) {
            return;
        }
        const exports = ext.isActive ? ext.exports : await ext.activate();
        const api = exports.getAPI(1);
        const hook = repo => {
            this.context.subscriptions.push(repo.state.onDidChange(() => {
                if (repo.rootUri.fsPath === this.repo) {
                    this.scheduleRefresh();
                }
            }));
        };
        api.repositories.forEach(hook);
        this.context.subscriptions.push(api.onDidOpenRepository(hook));
    }

    scheduleRefresh() {
        if (!this.view || !this.view.visible || Date.now() - this.lastWrite < 1500) {
            return;
        }
        clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => this.refresh().catch(e => this.showError(e)), 400);
    }

    resolveWebviewView(view) {
        this.view = view;
        this.ready = false;
        const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
        view.webview.options = this.shared.fileIcons.options(media);
        this.sendFileIcons = this.shared.fileIcons.attach(view, media);
        const u = f => view.webview.asWebviewUri(vscode.Uri.joinPath(media, f));
        const nonce = String(Math.random()).slice(2);
        view.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${view.webview.cspSource}; img-src ${view.webview.cspSource};">
<link rel="stylesheet" href="${u('log.css')}"><link rel="stylesheet" href="${u('stash.css')}"></head><body>
<div id="app"></div>
<script nonce="${nonce}" src="${u('file-icons.js')}"></script>
<script nonce="${nonce}" src="${u('stash.js')}"></script>
</body></html>`;
        view.webview.onDidReceiveMessage(m => this.onMessage(m).catch(e => this.showError(e)));
        view.onDidChangeVisibility(() => {
            if (view.visible) {
                this.refresh().catch(e => this.showError(e));
                this.watchRepo();
            } else {
                clearInterval(this.repoWatch);
            }
        });
        view.onDidDispose(() => {
            clearInterval(this.repoWatch);
            this.view = null;
            this.ready = false;
        });
        this.watchRepo();
    }

    /** Follow the repository selected in the log while visible (no git calls unless it changes). */
    watchRepo() {
        clearInterval(this.repoWatch);
        this.repoWatch = setInterval(() => {
            if (this.view && this.view.visible && this.getRepo() !== this.repo) {
                this.refresh().catch(e => this.showError(e));
            }
        }, 1000);
    }

    post(msg) {
        if (this.view) {
            this.view.webview.postMessage(msg);
        }
    }

    showError(e) {
        const msg = e && e.message ? e.message : String(e);
        vscode.window.showErrorMessage(`Git: ${msg}`);
        this.post({ type: 'busy', busy: false });
    }

    openStashDialog() {
        if (this.ready) {
            this.post({ type: 'openStashDialog' });
        } else {
            this.pendingDialog = true;
        }
    }

    async refresh() {
        this.repo = this.getRepo();
        if (!this.repo) {
            this.stashes = [];
            return this.post({ type: 'stashes', repo: null, stashes: [] });
        }
        this.stashes = await stashGit.list(this.repo).catch(() => []);
        this.post({ type: 'stashes', repo: this.repo, repoName: path.basename(this.repo), stashes: this.stashes });
    }

    find(hash) {
        const s = this.stashes.find(x => x.hash === hash);
        if (!s) {
            throw new Error('Stash not found. Refresh and try again.');
        }
        return s;
    }

    async onMessage(m) {
        switch (m.type) {
            case 'ready':
                this.ready = true;
                this.sendFileIcons();
                if (this.pendingDialog) {
                    this.pendingDialog = false;
                    this.post({ type: 'openStashDialog' });
                }
                return this.refresh();
            case 'refresh':
                return this.refresh();
            case 'loadFiles': {
                const s = this.find(m.hash);
                const changes = await stashGit.files(this.repo, s);
                return this.post({ type: 'files', hash: m.hash, requestId: m.requestId, changes });
            }
            case 'openDiff':
                return this.openDiff(m.change, m.hash);
            case 'openAllDiffs':
                return this.openAllDiffs(m.changes, m.hash);
            case 'stashChanges':
                return this.write('Stashing changes', () => stashGit.push(this.repo, m.options));
            case 'action':
                return this.action(m.action, m.hash, m.options || {});
            case 'error':
                return vscode.window.showErrorMessage(m.message);
        }
    }

    async action(action, hash, opts) {
        const cwd = this.repo;
        if (action === 'clear') {
            if (!this.stashes.length) {
                return undefined;
            }
            if (await this.confirm(`Remove all ${this.stashes.length} stashes?`, 'This cannot be undone.', 'Clear')) {
                return this.write('Clearing stashes', () => stashGit.clear(cwd));
            }
            return undefined;
        }
        const s = this.find(hash);
        const label = `${s.ref}: ${s.message}`;
        switch (action) {
            case 'apply':
                return this.write(`Applying ${s.ref}`, () => stashGit.apply(cwd, s, { index: opts.index }));
            case 'pop':
                return this.write(`Popping ${s.ref}`, () => stashGit.apply(cwd, s, { pop: true, index: opts.index }));
            case 'drop':
                if (await this.confirm(`Drop ${label}?`, 'The stash is deleted; this cannot be undone.', 'Drop')) {
                    return this.write(`Dropping ${s.ref}`, () => stashGit.drop(cwd, s));
                }
                return undefined;
            case 'branch': {
                const name = await vscode.window.showInputBox({
                    title: `Unstash ${s.ref} as Branch`,
                    prompt: 'New branch, created at the commit the stash was made on; the stash is applied and dropped',
                    placeHolder: 'Branch name',
                    validateInput: v => (!v.trim() || /[\s~^:?*[\\]|\.\.|@\{|^-|\.lock$|\/$/.test(v.trim()) ? 'Not a valid branch name' : undefined),
                });
                if (name) {
                    return this.write(`Unstashing ${s.ref} as ${name.trim()}`, () => stashGit.branch(cwd, s, name.trim()));
                }
                return undefined;
            }
            case 'copyHash':
                return vscode.env.clipboard.writeText(s.hash);
        }
        return undefined;
    }

    async confirm(message, detail, action) {
        const res = await vscode.window.showWarningMessage(message, { modal: true, detail }, action);
        return res === action;
    }

    async write(title, fn) {
        this.post({ type: 'busy', busy: true, label: title });
        try {
            this.lastWrite = Date.now();
            await vscode.window.withProgress({ location: { viewId: 'git4code.stash' }, title }, fn);
        } catch (e) {
            this.showError(e);
        } finally {
            this.lastWrite = Date.now();
            this.post({ type: 'busy', busy: false });
            await this.refresh().catch(e => this.showError(e));
        }
    }

    // ----- diffs -----

    sideUri(side, p) {
        return side ? this.shared.revUri(this.repo, side.ref, side.path) : this.shared.revUri(this.repo, '', p);
    }

    async openDiff(change, hash) {
        const s = this.find(hash);
        const title = `${path.basename(change.path)} (${short(s.parents[0])}) ↔ (${s.ref}${change.untracked ? ', untracked' : ''})`;
        await vscode.commands.executeCommand('vscode.diff', this.sideUri(change.before, change.path),
            this.sideUri(change.after, change.path), title, { preview: false });
    }

    async openAllDiffs(changes, hash) {
        const s = this.find(hash);
        const resources = changes.map(ch => [
            vscode.Uri.file(path.join(this.repo, ch.path)),
            ch.before ? this.sideUri(ch.before) : undefined,
            ch.after ? this.sideUri(ch.after) : undefined,
        ]);
        await vscode.commands.executeCommand('vscode.changes', `${s.ref}: ${s.message} (${changes.length} files)`, resources);
    }
}

module.exports = { StashView };
