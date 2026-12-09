'use strict';
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const os = require('os');
const git = require('./git');
const blameLib = require('./blame');
const history = require('./history');
const branchesLib = require('./branches');
const pushView = require('./push-view');
const pushLib = require('./push');
const { syncMarkers } = require('./markers');
const filters = require('../media/filters');
const rebaseLib = require('./rebase');
const rebaseActions = require('./rebase-actions');
const actions = require('./actions');
const mergeLib = require('./merge');
const { StashView } = require('./stash');
const { ConsoleView } = require('./console');
const multi = require('./multirepo');
const { parseJsonc, buildFileIcons } = require('./file-icons');
const highlight = require('./highlight');

const SCHEME = 'git4code';
const PAGE = 1000;

// ---------- file icon theme for the file trees in the webviews ----------

class FileIconTheme {
    constructor(context) {
        this.emitter = new vscode.EventEmitter();
        this.cache = null; // {uri, json}: the parsed theme file
        const fire = () => this.emitter.fire();
        context.subscriptions.push(
            this.emitter,
            vscode.workspace.onDidChangeConfiguration(e => {
                if (e.affectsConfiguration('workbench.iconTheme') || e.affectsConfiguration('files.associations')) {
                    fire();
                }
            }),
            vscode.window.onDidChangeActiveColorTheme(fire),
            vscode.extensions.onDidChange(() => {
                this.cache = null;
                fire();
            }),
        );
    }

    themes() {
        const out = [];
        for (const ext of vscode.extensions.all) {
            for (const t of ((ext.packageJSON || {}).contributes || {}).iconThemes || []) {
                if (t && t.id && t.path) {
                    out.push({ id: t.id, ext, file: vscode.Uri.joinPath(ext.extensionUri, t.path) });
                }
            }
        }
        return out;
    }

    /** Webview options that also let it load the icons of every installed icon theme. */
    options(media) {
        const roots = new Map(this.themes().map(t => [t.ext.extensionUri.toString(), t.ext.extensionUri]));
        return { enableScripts: true, localResourceRoots: [media, ...roots.values()] };
    }

    /** Sends the icons to a webview view now (call on 'ready') and whenever the theme changes. */
    attach(view, media) {
        const send = () => this.send(view, media).catch(() => undefined);
        const sub = this.emitter.event(send);
        view.onDidDispose(() => sub.dispose());
        return send;
    }

    async send(view, media) {
        const id = vscode.workspace.getConfiguration('workbench').get('iconTheme');
        const theme = id ? this.themes().find(t => t.id === id) : null;
        if (!theme) {
            view.webview.postMessage({ type: 'fileIcons', icons: null });
            return;
        }
        const root = theme.ext.extensionUri.toString();
        if (!(view.webview.options.localResourceRoots || []).some(u => u.toString() === root)) {
            // installed after the view opened; widening the roots reloads the view, which then asks again
            view.webview.options = this.options(media);
            return;
        }
        if (!this.cache || this.cache.uri !== theme.file.toString()) {
            const text = Buffer.from(await vscode.workspace.fs.readFile(theme.file)).toString('utf8');
            this.cache = { uri: theme.file.toString(), json: parseJsonc(text) };
        }
        const K = vscode.ColorThemeKind;
        const kind = { [K.Light]: 'light', [K.HighContrast]: 'hc', [K.HighContrastLight]: 'hcLight' }[vscode.window.activeColorTheme.kind] || 'dark';
        const dir = vscode.Uri.joinPath(theme.file, '..');
        const languages = vscode.extensions.all.flatMap(e => ((e.packageJSON || {}).contributes || {}).languages || []);
        const icons = buildFileIcons(this.cache.json, {
            kind,
            resolve: p => view.webview.asWebviewUri(vscode.Uri.joinPath(dir, String(p))).toString(),
            languages: languages.filter(l => l && l.id),
            fileAssociations: vscode.workspace.getConfiguration('files').get('associations'),
        });
        view.webview.postMessage({ type: 'fileIcons', icons });
    }
}

// ---------- syntax highlighting of the diff preview ----------

class SyntaxColors {
    constructor(context) {
        this.emitter = new vscode.EventEmitter();
        this.highlighter = null;
        this.theme = null; // {id, key, rules}
        const reset = () => {
            this.highlighter = null;
            this.theme = null;
            this.emitter.fire();
        };
        context.subscriptions.push(
            this.emitter,
            vscode.workspace.onDidChangeConfiguration(e => {
                if (['workbench.colorTheme', 'workbench.preferredDarkColorTheme', 'workbench.preferredLightColorTheme',
                    'workbench.preferredHighContrastColorTheme', 'workbench.preferredHighContrastLightColorTheme',
                    'window.autoDetectColorScheme', 'editor.tokenColorCustomizations', 'files.associations']
                    .some(k => e.affectsConfiguration(k))) {
                    reset();
                }
            }),
            vscode.window.onDidChangeActiveColorTheme(reset),
            vscode.extensions.onDidChange(reset),
        );
    }

    contributions(key) {
        return vscode.extensions.all.flatMap(ext => (((ext.packageJSON || {}).contributes || {})[key] || [])
            .filter(c => c && typeof c === 'object')
            .map(c => ({ c, ext })));
    }

    themeId() {
        const wb = vscode.workspace.getConfiguration('workbench');
        if (vscode.workspace.getConfiguration('window').get('autoDetectColorScheme')) {
            const K = vscode.ColorThemeKind;
            const pref = {
                [K.Light]: 'preferredLightColorTheme',
                [K.Dark]: 'preferredDarkColorTheme',
                [K.HighContrast]: 'preferredHighContrastColorTheme',
                [K.HighContrastLight]: 'preferredHighContrastLightColorTheme',
            }[vscode.window.activeColorTheme.kind];
            if (pref && wb.get(pref)) {
                return wb.get(pref);
            }
        }
        return wb.get('colorTheme');
    }

    async loadTheme(engine) {
        const id = this.themeId();
        if (this.theme && this.theme.id === id) {
            return this.theme;
        }
        const found = this.contributions('themes').find(({ c }) => c.path && (c.id || c.label) === id);
        if (!found) {
            return null;
        }
        const file = vscode.Uri.joinPath(found.ext.extensionUri, found.c.path).fsPath;
        const theme = await highlight.loadTheme(file, f => fs.promises.readFile(f, 'utf8'),
            text => engine.tm.parseRawGrammar(text, 'theme.plist'));
        const custom = vscode.workspace.getConfiguration('editor').get('tokenColorCustomizations');
        const rules = highlight.themeRules(theme, id, custom);
        this.theme = { id, key: id + '\n' + JSON.stringify(custom || {}), rules };
        return this.theme;
    }

    /**
     * Tokens of both sides of a file for the diff preview, or null when the file has no grammar or the tokenizer
     * of VS Code cannot be loaded.
     */
    async tokenize(filePath, before, after, cancelled) {
        const engine = await highlight.loadEngine(vscode.env.appRoot);
        if (!engine) {
            return null;
        }
        if (!this.highlighter) {
            const grammars = this.contributions('grammars').filter(({ c }) => c.path).map(({ c, ext }) =>
                Object.assign({}, c, { path: vscode.Uri.joinPath(ext.extensionUri, c.path).fsPath }));
            this.highlighter = new highlight.Highlighter(engine, grammars);
        }
        const text = after !== null ? after : before;
        const firstLine = text ? text.slice(0, 200).split('\n')[0] : '';
        const languages = this.contributions('languages').map(({ c }) => c);
        const lang = highlight.languageForPath(filePath, languages, vscode.workspace.getConfiguration('files').get('associations'), firstLine);
        const scope = lang && this.highlighter.scopeFor(lang);
        const theme = scope && await this.loadTheme(engine);
        if (!theme) {
            return null;
        }
        return this.highlighter.tokenize([before, after], scope, theme, { cancelled });
    }
}

// ---------- read-only file contents at a revision ----------

function revUri(repoRoot, ref, filePath) {
    const query = JSON.stringify({ repo: repoRoot, ref: ref || '' });
    const label = ref ? ref.slice(0, 8) : 'empty';
    return vscode.Uri.from({ scheme: SCHEME, path: '/' + filePath, query, fragment: label });
}

class RevisionContentProvider {
    async provideTextDocumentContent(uri) {
        const { repo, ref } = JSON.parse(uri.query);
        if (!ref) {
            return '';
        }
        const buf = await git.show(repo, ref, uri.path.slice(1));
        return buf.toString('utf8');
    }
}

function sideUri(repoRoot, side) {
    if (!side) {
        return undefined;
    }
    if (side.ref === null) {
        return vscode.Uri.file(path.join(repoRoot, side.path)); // working tree
    }
    return revUri(repoRoot, side.ref, side.path);
}

function short(h) {
    return h ? h.slice(0, 8) : '';
}

// ---------- the log view ----------

class GitLogView {
    constructor(context) {
        this.context = context;
        this.view = null;
        this.repos = [];
        this.repoRoot = null;
        this.commits = new Map(); // hash -> commit, for loaded pages
        this.refInfo = null;
        this.gitApi = null;
        this.refreshTimer = null;
        this.pendingFilter = null;
        this.lastWrite = 0;
        this.root = this; // per-repository contexts (see at()) delegate to this object
        this.selection = context.workspaceState.get('git4code.repos', null); // repositories shown in the log
        this.refInfos = new Map(); // repo -> refs, combined log
        this.cursors = new Map(); // requestId -> paging cursor of the combined log
        this.prompts = new Map();
        this.picking = null;
    }

    /** The repositories shown in the log: one (as before), or several for the combined log. */
    selectedRepos() {
        const sel = (this.selection || []).filter(r => this.repos.includes(r));
        return sel.length > 1 ? sel : (this.repoRoot ? [this.repoRoot] : []);
    }

    combined() {
        return this.selectedRepos().length > 1;
    }

    postRepos() {
        this.post({ type: 'repos', repos: this.repos, current: this.repoRoot, selected: this.selectedRepos() });
    }

    /** Shows the given repositories (one or several) and remembers the choice for the workspace. */
    selectRepos(repos) {
        const sel = [...new Set((repos || []).filter(r => this.repos.includes(r)))];
        if (!sel.length) {
            return;
        }
        if (!sel.includes(this.repoRoot)) {
            this.repoRoot = sel[0];
        }
        this.selection = sel.length > 1 ? sel : [sel[0]];
        this.context.workspaceState.update('git4code.repos', this.selection);
        this.commits.clear();
        this.cursors.clear();
        this.refInfos.clear();
        this.refInfo = null;
        this.postRepos();
    }

    /** Makes sure the log shows `repo` (a file's history, Show in Git Log): kept if the combined log has it. */
    focusRepo(repo) {
        if (!repo || this.selectedRepos().includes(repo)) {
            if (repo && repo !== this.repoRoot && !this.combined()) {
                this.selectRepos([repo]);
            }
            return;
        }
        this.selectRepos([repo]);
    }

    /**
     * The view acting on one repository: an object delegating to this view whose repoRoot and refInfo are
     * that repository's, so all actions (and src/push-view.js, src/rebase-actions.js) run there.
     */
    async at(repo) {
        const root = this.root;
        let ctx = root;
        if (repo && repo !== root.repoRoot) {
            ctx = Object.create(root);
            ctx.repoRoot = repo;
            ctx.refInfo = root.refInfos.get(repo) || null;
        }
        if (!ctx.refInfo && ctx.repoRoot) {
            ctx.refInfo = await git.refs(ctx.repoRoot).catch(() => null);
        }
        return ctx;
    }

    /** The repository of a commit of the log (combined log: its own; otherwise the current one). */
    repoOfHash(hash) {
        const c = this.commits.get(hash);
        return (c && c.repo) || null;
    }

    /** The repository to act on: the hint (selected commit or branch), the only one, or a quick pick. */
    async pickRepo(hint, placeHolder) {
        if (hint && this.repos.includes(hint)) {
            return hint;
        }
        if (!this.combined()) {
            return this.repoRoot;
        }
        if (this.picking) {
            return this.picking; // the webview key and the keybinding can both ask
        }
        const names = multi.repoNames(this.repos);
        const items = this.selectedRepos().map(r => ({ label: names.get(r), description: r, repo: r }));
        this.picking = Promise.resolve(vscode.window.showQuickPick(items, { placeHolder: placeHolder || 'Repository' }))
            .then(p => (p ? p.repo : null));
        try {
            return await this.picking;
        } finally {
            this.picking = null;
        }
    }

    async initGitApi() {
        const ext = vscode.extensions.getExtension('vscode.git');
        if (!ext) {
            return;
        }
        const exports = ext.isActive ? ext.exports : await ext.activate();
        this.gitApi = exports.getAPI(1);
        const hook = repo => {
            this.context.subscriptions.push(repo.state.onDidChange(() => {
                if (this.selectedRepos().includes(repo.rootUri.fsPath)) {
                    this.scheduleRefresh();
                }
            }));
        };
        this.gitApi.repositories.forEach(hook);
        this.context.subscriptions.push(this.gitApi.onDidOpenRepository(r => {
            hook(r);
            this.updateRepos();
        }));
        this.context.subscriptions.push(this.gitApi.onDidCloseRepository(() => this.updateRepos()));
    }

    updateRepos() {
        const roots = this.gitApi ? this.gitApi.repositories.map(r => r.rootUri.fsPath) : [];
        if (!roots.length) {
            for (const f of vscode.workspace.workspaceFolders || []) {
                if (fs.existsSync(path.join(f.uri.fsPath, '.git'))) {
                    roots.push(f.uri.fsPath);
                }
            }
        }
        this.repos = [...new Set(roots)].sort();
        const sel = (this.selection || []).filter(r => this.repos.includes(r));
        if (sel.length && !sel.includes(this.repoRoot)) {
            this.repoRoot = sel.includes(this.pickDefaultRepo()) ? this.pickDefaultRepo() : sel[0];
        }
        if (!this.repoRoot || !this.repos.includes(this.repoRoot)) {
            this.repoRoot = this.pickDefaultRepo();
        }
        this.postRepos();
    }

    pickDefaultRepo() {
        const ed = vscode.window.activeTextEditor;
        if (ed && ed.document.uri.scheme === 'file') {
            const f = ed.document.uri.fsPath;
            const match = this.repos.filter(r => f.startsWith(r + path.sep)).sort((a, b) => b.length - a.length)[0];
            if (match) {
                return match;
            }
        }
        return this.repos[0] || null;
    }

    repoFor(fsPath) {
        return this.repos.filter(r => fsPath === r || fsPath.startsWith(r + path.sep)).sort((a, b) => b.length - a.length)[0];
    }

    scheduleRefresh() {
        // our own actions refresh explicitly; skip the echo right after them
        if (Date.now() - this.lastWrite < 1500) {
            return;
        }
        clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => this.post({ type: 'externalChange' }), 400);
    }

    resolveWebviewView(view) {
        this.view = view;
        const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
        view.webview.options = this.fileIcons.options(media);
        this.sendFileIcons = this.fileIcons.attach(view, media);
        const u = f => view.webview.asWebviewUri(vscode.Uri.joinPath(media, f));
        const nonce = String(Math.random()).slice(2);
        view.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${view.webview.cspSource}; img-src ${view.webview.cspSource};">
<link rel="stylesheet" href="${u('log.css')}"><link rel="stylesheet" href="${u('push.css')}">
<link rel="stylesheet" href="${u('filters.css')}">
<link rel="stylesheet" href="${u('rebase.css')}"><link rel="stylesheet" href="${u('dialogs.css')}"></head><body>
<div id="app"></div>
<script nonce="${nonce}" src="${u('graph.js')}"></script>
<script nonce="${nonce}" src="${u('file-icons.js')}"></script>
<script nonce="${nonce}" src="${u('branchtree.js')}"></script>
<script nonce="${nonce}" src="${u('graph-view.js')}"></script>
<script nonce="${nonce}" src="${u('filters.js')}"></script>
<script nonce="${nonce}" src="${u('diff.js')}"></script>
<script nonce="${nonce}" src="${u('preview.js')}"></script>
<script nonce="${nonce}" src="${u('log.js')}"></script>
<script nonce="${nonce}" src="${u('push.js')}"></script>
<script nonce="${nonce}" src="${u('rebase.js')}"></script>
<script nonce="${nonce}" src="${u('dialogs.js')}"></script>
</body></html>`;
        view.webview.onDidReceiveMessage(m => this.onMessage(m).catch(e => this.showError(e)));
        view.onDidChangeVisibility(() => {
            if (view.visible) {
                this.post({ type: 'externalChange' });
            }
        });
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

    async show(filter) {
        await vscode.commands.executeCommand('git4code.log.focus');
        if (filter) {
            this.post({ type: 'setFilter', filter });
        }
    }

    // ----- messages from the webview -----

    async onMessage(m) {
        const cwd = this.repoRoot;
        if (pushView.handles(m.type)) {
            // the dialogs carry their repository; opening one in the combined log asks which (unless a hint is given)
            let repo = m.repo;
            if (!repo && (m.type === 'openPush' || m.type === 'openUpdate')) {
                repo = await this.pickRepo(m.hint, m.type === 'openPush' ? 'Push: repository' : 'Update Project: repository');
                if (!repo) {
                    return undefined;
                }
            }
            return pushView.onMessage(await this.at(repo || cwd), m);
        }
        if (actions.handles(m.type)) {
            return actions.onMessage(await this.at(m.repo || cwd), m);
        }
        switch (m.type) {
            case 'ready':
                this.sendFileIcons();
                this.updateRepos();
                this.post({ type: 'config', config: this.uiConfig() });
                if (this.pendingFilter) {
                    this.post({ type: 'setFilter', filter: this.pendingFilter });
                    this.pendingFilter = null;
                }
                return;
            case 'selectRepo':
                return this.selectRepos([m.repo]);
            case 'selectRepos':
                return this.selectRepos(m.repos);
            case 'loadRefs':
                return this.loadRefs();
            case 'loadLog':
                return this.loadLog(m.filter, m.skip, m.requestId, { signatures: !!m.signatures });
            case 'loadChanges':
                return this.loadChanges(m.hashes, m.requestId, m.parent, m.repo);
            case 'loadDetails':
                return this.loadDetails(m.hash, m.requestId, m.repo);
            case 'loadContaining': {
                const repo = this.repoOfHash(m.hash) || m.repo || cwd;
                return this.post({ type: 'containing', hash: m.hash, branches: await git.containingBranches(repo, m.hash) });
            }
            case 'loadReach': {
                const lists = await Promise.all(this.selectedRepos().map(r => git.run(r, ['rev-list', '-n', '50000', 'HEAD']).catch(() => '')));
                return this.post({ type: 'reach', hashes: lists.join('\n').split('\n').filter(Boolean) });
            }
            case 'openDiff':
                return this.openDiff(m.change, m.title);
            case 'loadFileDiff':
                return this.loadFileDiff(m.change, m.requestId);
            case 'openAllDiffs':
                return this.openAllDiffs(m.changes, m.title);
            case 'commitAction':
                return this.commitActionIn(m.action, m.hashes, m.parent, m.repo);
            case 'branchAction':
                return (await this.at(m.ref.repo || cwd)).branchAction(m.action, m.ref);
            case 'fileAction':
                return (await this.at(this.changesRepo(m.changes) || cwd)).fileAction(m.action, m.changes, m.hashes);
            case 'toolbar':
                return this.toolbarAction(m.action, m.repo);
            case 'messageResult':
                return this.resolvePrompt(m.id, m.value);
            case 'openBranches': {
                const repo = await this.pickRepo(m.hint, 'Branches: repository');
                return repo ? actions.branchesPopup(await this.at(repo)) : undefined;
            }
            case 'setFavorites':
                return this.saveFavorites(m.repo, m.favorites);
            case 'loadMyBranches':
                return this.loadMyBranches();
            case 'listTree':
                return this.listTree(m.dir, m.requestId);
            case 'searchTree':
                return this.searchTree(m.query, m.requestId);
            case 'saveConfig':
                return this.context.globalState.update('git4code.ui', m.config);
            case 'error':
                return vscode.window.showErrorMessage(m.message);
        }
    }

    uiConfig() {
        return this.context.globalState.get('git4code.ui', null);
    }

    async loadRefs() {
        const cwd = this.repoRoot;
        if (!cwd) {
            return;
        }
        if (this.combined()) {
            return this.loadAllRefs();
        }
        const [r, authors, me, sync] = await Promise.all([git.refs(cwd), git.authors(cwd).catch(() => []), git.config(cwd, 'user.name'),
            syncMarkers(cwd).catch(() => null)]);
        this.refInfo = r;
        this.post({ type: 'refs', refs: r, authors, me, favorites: this.favorites(cwd), sync });
    }

    /** Combined log: refs, sync markers and favorites per repository; authors of all of them. */
    async loadAllRefs() {
        const repos = this.selectedRepos();
        const per = await Promise.all(repos.map(async repo => {
            const [refs, authors, sync] = await Promise.all([git.refs(repo).catch(() => null), git.authors(repo).catch(() => []),
                syncMarkers(repo).catch(() => null)]);
            return { repo, refs, authors, sync, favorites: this.favorites(repo) };
        }));
        const me = await git.config(this.repoRoot, 'user.name');
        this.refInfos = new Map(per.filter(p => p.refs).map(p => [p.repo, p.refs]));
        const primary = per.find(p => p.repo === this.repoRoot) || per[0];
        this.refInfo = primary.refs;
        const authors = [...new Set([].concat(...per.map(p => p.authors)))];
        this.post({
            type: 'refs', refs: primary.refs, authors, me, favorites: primary.favorites, sync: primary.sync,
            multi: per.filter(p => p.refs).map(p => ({ repo: p.repo, refs: p.refs, sync: p.sync, favorites: p.favorites })),
        });
    }

    // favorite branches per repository; null = never changed (main/master are favorites then)
    favorites(repo) {
        const all = this.context.globalState.get('git4code.favorites', {});
        return Object.prototype.hasOwnProperty.call(all, repo) ? all[repo] : null;
    }

    saveFavorites(repo, favorites) {
        const all = { ...this.context.globalState.get('git4code.favorites', {}) };
        all[repo || this.repoRoot] = favorites;
        return this.context.globalState.update('git4code.favorites', all);
    }

    async loadMyBranches() {
        for (const cwd of this.selectedRepos()) {
            const [name, email] = await Promise.all([git.config(cwd, 'user.name'), git.config(cwd, 'user.email')]);
            const keys = await branchesLib.myBranches(cwd, { name, email });
            this.post({ type: 'myBranches', repo: cwd, keys });
        }
    }

    async loadLog(filter, skip, requestId, logOptions) {
        const cwd = this.repoRoot;
        if (!cwd) {
            return this.post({ type: 'log', requestId, commits: [], skip, done: true, noRepo: true });
        }
        // commits of every tab stay known to the actions; bounded
        if (this.commits.size > 200000) {
            this.commits.clear();
        }
        if (this.combined()) {
            return this.loadCombinedLog(filter, skip, requestId, logOptions);
        }
        if (!this.refInfo) {
            this.refInfo = await git.refs(cwd);
        }
        // a hash typed into the search box: go to that commit in the unfiltered log
        let hashHit = null;
        let effective = filter;
        // a tag name (picked from the search suggestions) goes to the tag's commit the same way
        const typed = filter && filter.text ? filter.text.trim() : '';
        if (typed && (/^[0-9a-f]{4,40}$/i.test(typed) || (this.refInfo.tags || []).some(t => t.name === typed))) {
            const full = (await git.run(cwd, ['rev-parse', '--verify', '--quiet', filter.text.trim() + '^{commit}'], { okCodes: [1, 128] })).trim();
            if (full) {
                hashHit = full;
                effective = { ...filter, text: '' };
            }
        }
        const localNames = this.refInfo.local.map(b => b.name);
        const remoteNames = this.refInfo.remote.map(b => b.name);
        let commits = await git.log(cwd, effective, skip, PAGE, localNames, remoteNames, logOptions);
        if (hashHit && skip === 0 && !commits.some(c => c.hash === hashHit)) {
            // older than the first page: load pages until it shows up (bounded)
            let s = PAGE;
            while (commits.length === s && s < 50 * PAGE && !commits.some(c => c.hash === hashHit)) {
                const more = await git.log(cwd, effective, s, PAGE, localNames, remoteNames, logOptions);
                commits = commits.concat(more);
                s += PAGE;
            }
        }
        for (const c of commits) {
            c.repo = cwd;
            this.commits.set(c.hash, c);
        }
        this.post({ type: 'log', requestId, commits, skip, done: commits.length % PAGE !== 0 || commits.length === 0, hashHit });
    }

    /** The combined log of several repositories: per-repository pages merged by date (src/multirepo.js). */
    async loadCombinedLog(filter, skip, requestId, logOptions) {
        const repos = this.selectedRepos();
        await Promise.all(repos.filter(r => !this.refInfos.has(r)).map(async r => {
            const refs = await git.refs(r).catch(() => null);
            if (refs) {
                this.refInfos.set(r, refs);
            }
        }));
        let effective = filter || {};
        let hashHit = null;
        const typed = effective.text ? effective.text.trim() : '';
        if (typed && (/^[0-9a-f]{4,40}$/i.test(typed) || repos.some(r => ((this.refInfos.get(r) || {}).tags || []).some(t => t.name === typed)))) {
            for (const r of repos) {
                const full = (await git.run(r, ['rev-parse', '--verify', '--quiet', typed + '^{commit}'], { okCodes: [1, 128] }).catch(() => '')).trim();
                if (full) {
                    hashHit = full;
                    effective = { ...effective, text: '' };
                    break;
                }
            }
        }
        const fetchPage = async (repo, s, n) => {
            const refs = this.refInfos.get(repo) || { local: [], remote: [], tags: [] };
            const f = multi.filterForRepo(effective, refs);
            if (!f) {
                return [];
            }
            // a path, branch or line range of one repository is no error in the others
            return git.log(repo, f, s, n, refs.local.map(b => b.name), refs.remote.map(b => b.name), logOptions).catch(() => []);
        };
        let cursor = skip > 0 ? this.cursors.get(requestId) : null;
        if (!cursor || cursor.emitted !== skip || cursor.key !== JSON.stringify(effective)) {
            cursor = multi.createCursor(repos);
            cursor.key = JSON.stringify(effective);
            if (skip > 0) {
                await multi.nextPage(cursor, fetchPage, skip, PAGE); // the cursor is gone: read up to here again
            }
        }
        this.cursors.delete(requestId);
        this.cursors.set(requestId, cursor);
        while (this.cursors.size > 20) {
            this.cursors.delete(this.cursors.keys().next().value);
        }
        let { commits, done } = await multi.nextPage(cursor, fetchPage, PAGE, PAGE);
        if (hashHit && skip === 0) {
            // older than the first page: load pages until it shows up (bounded)
            while (!done && commits.length < 50 * PAGE && !commits.some(c => c.hash === hashHit)) {
                const more = await multi.nextPage(cursor, fetchPage, PAGE, PAGE);
                commits = commits.concat(more.commits);
                done = more.done;
            }
        }
        for (const c of commits) {
            this.commits.set(c.hash, c);
        }
        this.post({ type: 'log', requestId, commits, skip, done, hashHit });
    }

    // ----- folder/file picker of the Paths filter -----

    async listTree(dir, requestId) {
        const args = ['ls-tree', '-z', 'HEAD'];
        if (dir) {
            args.push('--', dir.replace(/\/+$/, '') + '/');
        }
        const out = await git.run(this.repoRoot, args, { okCodes: [128] }).catch(() => '');
        this.post({ type: 'tree', requestId, dir, entries: filters.parseTreeEntries(out) });
    }

    async searchTree(query, requestId) {
        const out = await git.run(this.repoRoot, ['ls-tree', '-r', '-z', '--name-only', 'HEAD'], { okCodes: [128] }).catch(() => '');
        this.post({ type: 'treeSearch', requestId, query, entries: filters.matchPaths(out.split('\0'), query, 300) });
    }

    async loadChanges(hashes, requestId, parent, repoHint) {
        const commits = await this.commitsOf(hashes, repoHint);
        const changes = await this.changesOf(commits, parent);
        this.post({ type: 'changes', requestId, hashes, changes, parent: parent || 0 });
    }

    /** The commits of the given hashes (log order kept); ones no longer cached are read from their repository. */
    async commitsOf(hashes, repoHint) {
        const missing = hashes.filter(h => !this.commits.has(h));
        if (missing.length) {
            const repo = repoHint || this.repoRoot;
            const out = await git.run(repo, ['log', '--no-walk=unsorted', `--format=${git.LOG_FORMAT_NO_SIG}`, ...missing, '--'], { okCodes: [128] }).catch(() => '');
            for (const c of git.parseLog(out)) {
                c.repo = repo;
                this.commits.set(c.hash, c);
            }
        }
        return hashes.map(h => this.commits.get(h)).filter(Boolean);
    }

    /**
     * One merge commit with a parent index > 0: its changes against that parent; otherwise the merged changes,
     * per repository (combined log). Every change carries the repository it belongs to.
     */
    async changesOf(commits, parent) {
        if (!commits.length) {
            return [];
        }
        const tag = (repo, list) => list.map(ch => Object.assign(ch, { repo }));
        if (parent > 0 && commits.length === 1 && commits[0].parents.length > parent) {
            const repo = commits[0].repo || this.repoRoot;
            return tag(repo, await pushLib.parentChanges(repo, commits[0].hash, commits[0].parents, parent));
        }
        const groups = multi.groupByRepo(commits, c => c.repo, this.repoRoot);
        if (groups.size === 1) {
            const [repo, list] = [...groups.entries()][0];
            return tag(repo, await git.mergedChanges(repo, list));
        }
        const all = [];
        for (const [repo, list] of groups) {
            all.push(...tag(repo, await git.mergedChanges(repo, list)));
        }
        return all;
    }

    /** The repository of changes (all from one commit selection; the first one decides). */
    changesRepo(changes) {
        const ch = (changes || []).find(c => c && c.repo);
        return ch ? ch.repo : null;
    }

    async loadDetails(hash, requestId, repoHint) {
        const d = await git.commitDetails(this.repoOfHash(hash) || repoHint || this.repoRoot, hash);
        this.post({ type: 'details', requestId, details: d });
    }

    // ----- diffs -----

    diffTitle(change) {
        const name = path.basename(change.path);
        const l = change.before ? (change.before.ref ? short(change.before.ref) : 'Local') : 'none';
        const r = change.after ? (change.after.ref ? short(change.after.ref) : 'Local') : 'deleted';
        return `${name} (${l}) ↔ (${r})`;
    }

    async openDiff(change, title) {
        const cwd = change.repo || this.repoRoot;
        const left = change.before ? sideUri(cwd, change.before) : revUri(cwd, '', change.path);
        const right = change.after ? sideUri(cwd, change.after) : revUri(cwd, '', change.path);
        await vscode.commands.executeCommand('vscode.diff', left, right, title || this.diffTitle(change), { preview: false });
    }

    // contents of both sides for the diff preview in the webview
    async loadFileDiff(change, requestId) {
        const cwd = change.repo || this.repoRoot;
        const LIMIT = 2 * 1024 * 1024;
        const read = async side => {
            if (!side) {
                return null;
            }
            if (side.ref === null) {
                return fs.promises.readFile(path.join(cwd, side.path)).catch(() => null);
            }
            return git.show(cwd, side.ref, side.path);
        };
        const res = { type: 'fileDiff', requestId, before: null, after: null, binary: false, tooLarge: false };
        try {
            const [b, a] = await Promise.all([read(change.before), read(change.after)]);
            const bufs = [b, a].filter(Boolean);
            res.tooLarge = bufs.some(x => x.length > LIMIT);
            res.binary = !res.tooLarge && bufs.some(x => x.subarray(0, 8000).includes(0));
            if (!res.tooLarge && !res.binary) {
                res.before = b ? b.toString('utf8') : null;
                res.after = a ? a.toString('utf8') : null;
            }
        } catch (e) {
            res.error = e && e.message ? e.message : String(e);
        }
        this.post(res);
        this.lastDiff = res.error || res.tooLarge || res.binary ? null : { change, res };
        this.highlightDiff();
    }

    // syntax colors for the diff preview follow the file contents, so the plain diff shows without waiting
    async highlightDiff() {
        const last = this.lastDiff;
        if (!last || !this.syntax) {
            return;
        }
        const stale = () => this.lastDiff !== last;
        try {
            const r = await this.syntax.tokenize(last.change.path, last.res.before, last.res.after, stale);
            if (r && !stale()) {
                this.post({ type: 'fileHighlight', requestId: last.res.requestId, colors: r.colors, a: r.sides[0], b: r.sides[1] });
            }
        } catch (e) {
            // the preview stays plain
        }
    }

    async openAllDiffs(changes, title) {
        const resources = changes.map(ch => {
            const cwd = ch.repo || this.repoRoot;
            return [
                vscode.Uri.file(path.join(cwd, ch.path)),
                ch.before ? sideUri(cwd, ch.before) : undefined,
                ch.after ? sideUri(cwd, ch.after) : undefined,
            ];
        });
        await vscode.commands.executeCommand('vscode.changes', title || `Changes (${changes.length} files)`, resources);
    }

    // ----- prompts shown inside the webview (multi-line commit message) -----

    promptMessage(title, initial) {
        return new Promise(resolve => {
            const id = String(Math.random());
            this.prompts = this.prompts || new Map();
            this.prompts.set(id, resolve);
            this.post({ type: 'promptMessage', id, title, initial });
        });
    }

    resolvePrompt(id, value) {
        const r = this.prompts && this.prompts.get(id);
        if (r) {
            this.prompts.delete(id);
            r(value);
        }
    }

    // ----- running write operations -----

    async write(title, fn) {
        this.post({ type: 'busy', busy: true, label: title });
        try {
            this.root.lastWrite = Date.now();
            const res = await vscode.window.withProgress({ location: { viewId: 'git4code.log' }, title }, fn);
            this.root.lastWrite = Date.now();
            return res;
        } catch (e) {
            const stopped = await this.operationInProgress();
            const unresolved = await mergeLib.conflicts(this.repoRoot).catch(() => []);
            if (unresolved.length) {
                // like IntelliJ: an operation that stops with conflicts opens the Conflicts dialog
                vscode.window.showWarningMessage(`${title} stopped with conflicts in ${unresolved.length} file${unresolved.length === 1 ? '' : 's'}.`);
                actions.openConflicts(this).catch(err => this.showError(err));
            } else if (stopped) {
                const choice = await vscode.window.showErrorMessage(
                    `${title} stopped: ${e.message}`, { modal: false }, 'Open Source Control', `Abort ${stopped}`);
                if (choice === 'Open Source Control') {
                    vscode.commands.executeCommand('workbench.view.scm');
                } else if (choice && choice.startsWith('Abort')) {
                    await git.run(this.repoRoot, [stopped, '--abort']).catch(err => this.showError(err));
                }
            } else {
                this.showError(e);
            }
            return undefined;
        } finally {
            this.post({ type: 'busy', busy: false });
            this.refInfo = null;
            this.root.refInfo = null;
            this.root.refInfos.clear();
            this.post({ type: 'externalChange' });
        }
    }

    operationInProgress() {
        return mergeLib.operationInProgress(this.repoRoot);
    }

    async confirm(message, detail, action) {
        const res = await vscode.window.showWarningMessage(message, { modal: true, detail }, action);
        return res === action;
    }

    sortedOldestFirst(hashes) {
        // hashes come in log order (newest first)
        return [...hashes].reverse();
    }

    // ----- commit actions -----

    /** Runs a commit action in the repository of the commits; actions on several commits need one repository. */
    async commitActionIn(action, hashes, parent, repoHint) {
        const commits = await this.commitsOf(hashes, repoHint);
        const repos = [...new Set(commits.map(c => c.repo || this.repoRoot))];
        if (repos.length > 1 && !['copyHash', 'copySubject', 'showDiff', 'showAllDiffs'].includes(action)) {
            return vscode.window.showWarningMessage('The selected commits belong to different repositories. Select commits of one repository.');
        }
        return (await this.at(repos[0] || repoHint || this.repoRoot)).commitAction(action, hashes, parent);
    }

    async commitAction(action, hashes, parent) {
        const cwd = this.repoRoot;
        const commits = hashes.map(h => this.commits.get(h)).filter(Boolean);
        const first = commits[0];
        switch (action) {
            case 'copyHash':
                await vscode.env.clipboard.writeText(hashes.join('\n'));
                vscode.window.setStatusBarMessage(`Copied ${hashes.length} revision number(s)`, 3000);
                return;
            case 'copySubject':
                await vscode.env.clipboard.writeText(commits.map(c => c.subject).join('\n'));
                return;
            case 'showDiff':
            case 'showAllDiffs': {
                const changes = await this.changesOf(commits, parent);
                return this.openAllDiffs(changes, commits.length === 1
                    ? `${short(first.hash)} ${first.subject}${parent > 0 ? ` (parent ${parent + 1})` : ''}` : `${commits.length} commits`);
            }
            case 'compareWithLocal': {
                const changes = await git.diffChanges(cwd, first.hash, null);
                if (!changes.length) {
                    return vscode.window.showInformationMessage('No differences with the working tree.');
                }
                return this.openAllDiffs(changes, `${short(first.hash)} ↔ Local`);
            }
            case 'compareCommits': {
                // two selected: diff between them, older on the left
                const [newer, older] = hashes;
                const changes = await git.diffChanges(cwd, older, newer);
                return this.openAllDiffs(changes, `${short(older)} ↔ ${short(newer)}`);
            }
            case 'createPatch': {
                const target = await vscode.window.showQuickPick(['Save to File', 'Copy to Clipboard'], { placeHolder: 'Create Patch' });
                if (!target) {
                    return;
                }
                let patch = '';
                for (const h of this.sortedOldestFirst(hashes)) {
                    patch += await git.run(cwd, ['format-patch', '-1', '--stdout', h]);
                }
                if (target === 'Copy to Clipboard') {
                    await vscode.env.clipboard.writeText(patch);
                    return vscode.window.setStatusBarMessage('Patch copied', 3000);
                }
                const uri = await vscode.window.showSaveDialog({
                    defaultUri: vscode.Uri.file(path.join(cwd, `${short(first.hash)}.patch`)),
                    filters: { Patch: ['patch', 'diff'] },
                });
                if (uri) {
                    fs.writeFileSync(uri.fsPath, patch);
                }
                return;
            }
            case 'cherryPick': {
                const args = ['cherry-pick'];
                if (commits.some(c => c.parents.length > 1)) {
                    args.push('-m', '1');
                }
                args.push(...this.sortedOldestFirst(hashes));
                return this.write('Cherry-pick', () => git.run(cwd, args));
            }
            case 'checkout': {
                if (!await this.confirm(`Checkout revision ${short(first.hash)}?`,
                    'HEAD will be detached. Uncommitted changes are kept if they do not conflict.', 'Checkout')) {
                    return;
                }
                return this.write('Checkout', () => git.run(cwd, ['checkout', first.hash]));
            }
            case 'showRepoAtRevision': {
                const files = await git.lsTree(cwd, first.hash);
                const pick = await vscode.window.showQuickPick(files, { placeHolder: `Files at ${short(first.hash)}`, matchOnDescription: true });
                if (pick) {
                    const doc = await vscode.workspace.openTextDocument(revUri(cwd, first.hash, pick));
                    await vscode.window.showTextDocument(doc, { preview: false });
                }
                return;
            }
            case 'reset': {
                const branch = this.refInfo && this.refInfo.current || 'HEAD';
                const modes = [
                    { label: 'Soft', mode: '--soft', detail: 'Files stay unchanged, differences are staged for commit' },
                    { label: 'Mixed', mode: '--mixed', detail: 'Files stay unchanged, differences are not staged' },
                    { label: 'Hard', mode: '--hard', detail: 'Files are reverted, all local changes are discarded' },
                    { label: 'Keep', mode: '--keep', detail: 'Files are reverted, local changes are kept' },
                ];
                const m = await vscode.window.showQuickPick(modes, { placeHolder: `Reset ${branch} to ${short(first.hash)}` });
                if (!m) {
                    return;
                }
                if (m.mode === '--hard' && !await this.confirm(`Hard reset ${branch} to ${short(first.hash)}?`,
                    'All uncommitted changes will be lost.', 'Reset')) {
                    return;
                }
                return this.write('Reset', () => git.run(cwd, ['reset', m.mode, first.hash]));
            }
            case 'revert': {
                const args = ['revert', '--no-edit'];
                if (commits.some(c => c.parents.length > 1)) {
                    args.push('-m', '1');
                }
                args.push(...hashes); // newest first
                return this.write('Revert', () => git.run(cwd, args));
            }
            case 'undoCommit': {
                if (first.hash !== this.refInfo.head) {
                    return vscode.window.showWarningMessage('Only the last commit of the current branch can be undone.');
                }
                if (await this.isPushed([first.hash]) && !await this.confirm('Undo a pushed commit?',
                    'The commit is already in a remote branch; pushing afterwards needs force.', 'Undo')) {
                    return;
                }
                return this.write('Undo Commit', () => git.run(cwd, ['reset', '--soft', 'HEAD~1']));
            }
            case 'editMessage':
                return this.rewordCommit(first);
            case 'squash':
                return this.squashCommits(commits);
            case 'drop':
                return this.dropCommits(commits);
            case 'interactiveRebase':
                return rebaseActions.interactiveRebase(this, first);
            case 'fixup':
                return rebaseActions.fixupInto(this, first, false);
            case 'squashInto':
                return rebaseActions.fixupInto(this, first, true);
            case 'continueRebase':
                return rebaseActions.continueRebase(this);
            case 'pushUpToHere': {
                const r = this.refInfo;
                const b = r.local.find(x => x.name === r.current);
                if (!b || !b.upstream) {
                    return vscode.window.showWarningMessage('The current branch has no upstream branch.');
                }
                const slash = b.upstream.indexOf('/');
                const remote = b.upstream.slice(0, slash);
                const rb = b.upstream.slice(slash + 1);
                if (!await this.confirm(`Push commits up to ${short(first.hash)} to ${b.upstream}?`, '', 'Push')) {
                    return;
                }
                return this.write('Push', () => git.run(cwd, ['push', remote, `${first.hash}:refs/heads/${rb}`]));
            }
            case 'newBranch': {
                const name = await vscode.window.showInputBox({ prompt: `New branch from ${short(first.hash)}`, placeHolder: 'Branch name' });
                if (!name) {
                    return;
                }
                const co = await vscode.window.showQuickPick(['Create and Checkout', 'Create'], { placeHolder: name });
                if (!co) {
                    return;
                }
                return this.write('New Branch', () => git.run(cwd, co === 'Create'
                    ? ['branch', name, first.hash] : ['checkout', '-b', name, first.hash]));
            }
            case 'newTag': {
                const name = await vscode.window.showInputBox({ prompt: `New tag on ${short(first.hash)}`, placeHolder: 'Tag name' });
                if (!name) {
                    return;
                }
                const message = await vscode.window.showInputBox({ prompt: 'Tag message (empty: lightweight tag)' });
                if (message === undefined) {
                    return;
                }
                return this.write('New Tag', () => git.run(cwd, message ? ['tag', '-a', name, '-m', message, first.hash] : ['tag', name, first.hash]));
            }
            case 'openInBrowser': {
                const url = git.webCommitUrl(await git.remoteUrl(cwd), first.hash);
                if (!url) {
                    return vscode.window.showWarningMessage('No remote with a known web URL.');
                }
                return vscode.env.openExternal(vscode.Uri.parse(url));
            }
        }
    }

    async isPushed(hashes) {
        for (const h of hashes) {
            const out = await git.run(this.repoRoot, ['branch', '-r', '--contains', h]);
            if (out.trim()) {
                return true;
            }
        }
        return false;
    }

    /** Checks for history rewriting; returns the rebase base or null. */
    async rewriteBase(commits) {
        const cwd = this.repoRoot;
        const head = this.refInfo.head;
        for (const c of commits) {
            if (!await git.isAncestor(cwd, c.hash, head)) {
                vscode.window.showWarningMessage(`Commit ${short(c.hash)} is not in the current branch.`);
                return null;
            }
        }
        const oldest = commits[commits.length - 1];
        const base = oldest.parents.length ? oldest.parents[0] : null;
        const merges = (await git.run(cwd, ['rev-list', '--merges', base ? `${base}..HEAD` : 'HEAD'])).trim();
        if (merges) {
            vscode.window.showWarningMessage('History rewriting is not possible: there are merge commits after the selected commits.');
            return null;
        }
        if (await this.isPushed(commits.map(c => c.hash)) && !await this.confirm('Rewrite pushed commits?',
            'The commits are already in a remote branch; pushing afterwards needs force.', 'Continue')) {
            return null;
        }
        return base || '--root';
    }

    async rebaseWithPlan(title, base, plan) {
        // base may be '--root'; see src/rebase.js
        return this.write(title, () => rebaseLib.runPlan(this.repoRoot, base, plan));
    }

    tmpMessage(text) {
        const f = path.join(os.tmpdir(), `git4code-msg-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
        fs.writeFileSync(f, text.endsWith('\n') ? text : text + '\n');
        return f;
    }

    async rewordCommit(c) {
        const cwd = this.repoRoot;
        const d = await git.commitDetails(cwd, c.hash);
        const msg = await this.promptMessage(`Edit Commit Message (${short(c.hash)})`, d.body);
        if (!msg || msg === d.body) {
            return;
        }
        if (c.hash === this.refInfo.head) {
            const f = this.tmpMessage(msg);
            return this.write('Edit Commit Message', () => git.run(cwd, ['commit', '--amend', '--only', '--no-verify', '-F', f]));
        }
        const base = await this.rewriteBase([c]);
        if (!base) {
            return;
        }
        return this.rebaseWithPlan('Edit Commit Message', base, { reword: { [c.hash]: this.tmpMessage(msg) } });
    }

    async squashCommits(commits) {
        if (commits.length < 2) {
            return vscode.window.showWarningMessage('Select at least two commits to squash.');
        }
        const base = await this.rewriteBase(commits);
        if (!base) {
            return;
        }
        const oldestFirst = [...commits].reverse();
        const bodies = [];
        for (const c of oldestFirst) {
            bodies.push((await git.commitDetails(this.repoRoot, c.hash)).body);
        }
        const msg = await this.promptMessage(`Squash ${commits.length} Commits`, bodies.join('\n\n'));
        if (!msg) {
            return;
        }
        return this.rebaseWithPlan('Squash Commits', base, {
            squash: { target: oldestFirst[0].hash, items: oldestFirst.slice(1).map(c => c.hash), msgFile: this.tmpMessage(msg) },
        });
    }

    async dropCommits(commits) {
        if (!await this.confirm(`Drop ${commits.length} commit(s)?`,
            commits.map(c => `${short(c.hash)} ${c.subject}`).join('\n'), 'Drop')) {
            return;
        }
        const base = await this.rewriteBase(commits);
        if (!base) {
            return;
        }
        return this.rebaseWithPlan('Drop Commits', base, { drop: commits.map(c => c.hash) });
    }

    // ----- branch actions -----

    async branchAction(action, ref) {
        const cwd = this.repoRoot;
        const current = this.refInfo && this.refInfo.current;
        const name = ref.name;
        switch (action) {
            case 'checkout': {
                if (ref.type === 'remote') {
                    const localName = name.slice(name.indexOf('/') + 1);
                    const exists = this.refInfo.local.some(b => b.name === localName);
                    if (!exists) {
                        return this.write('Checkout', () => git.run(cwd, ['checkout', '--track', name]));
                    }
                    const plan = branchesLib.remoteCheckoutPlan(await branchesLib.compareBranches(cwd, localName, name));
                    if (plan === 'same') {
                        return this.write('Checkout', () => git.run(cwd, ['checkout', localName]));
                    }
                    if (plan === 'fastForward') {
                        return this.write(`Checkout and Update ${localName}`, async () => {
                            await git.run(cwd, ['checkout', localName]);
                            await git.run(cwd, ['merge', '--ff-only', name]);
                        });
                    }
                    // the local branch has commits that are not in the remote branch: drop them or rebase them
                    const commits = await branchesLib.localOnlyCommits(cwd, localName, name, 10);
                    const drop = 'Drop Local Commits';
                    const rebase = 'Checkout and Rebase';
                    const choice = await vscode.window.showWarningMessage(
                        `Local branch '${localName}' has commits that are not in '${name}'.`,
                        {
                            modal: true,
                            detail: `${commits.join('\n')}\n\nDrop Local Commits resets '${localName}' to '${name}' (uncommitted changes are kept unless they conflict). `
                                + `Checkout and Rebase puts the local commits on top of '${name}'.`,
                        },
                        drop, rebase);
                    if (choice === drop) {
                        return this.write(`Drop Local Commits of ${localName}`, () => git.run(cwd, branchesLib.dropLocalCommitsArgs(localName, name)));
                    }
                    if (choice === rebase) {
                        return this.write(`Checkout and Rebase ${localName}`, async () => {
                            await git.run(cwd, ['checkout', localName]);
                            await git.run(cwd, ['rebase', '--autostash', name]);
                        });
                    }
                    return;
                }
                return this.write('Checkout', () => git.run(cwd, ['checkout', name]));
            }
            case 'newBranchFrom': {
                const nn = await vscode.window.showInputBox({ prompt: `New branch from ${name}`,
                    value: ref.type === 'remote' ? name.slice(name.indexOf('/') + 1) : '' });
                if (!nn) {
                    return;
                }
                return this.write('New Branch', () => git.run(cwd, ['checkout', '-b', nn, name]));
            }
            case 'checkoutAndRebase':
                return this.write('Checkout and Rebase', async () => {
                    await git.run(cwd, ['checkout', name]);
                    await git.run(cwd, ['rebase', '--autostash', current]);
                });
            case 'compareWithCurrent':
                // log of what the branch has and the current branch does not
                this.post({ type: 'setFilter', filter: { range: `${current || 'HEAD'}..${name}`, rangeLabel: `${name} not in ${current || 'HEAD'}` } });
                return;
            case 'showDiffWithCurrent': {
                const changes = await git.diffChanges(cwd, current || 'HEAD', name);
                return this.openAllDiffs(changes, `${current || 'HEAD'} ↔ ${name}`);
            }
            case 'showDiffWithWorkingTree': {
                const changes = await git.diffChanges(cwd, name, null);
                return this.openAllDiffs(changes, `${name} ↔ Local`);
            }
            case 'rebaseCurrentOnto':
                return this.write(`Rebase ${current} onto ${name}`, () => git.run(cwd, ['rebase', '--autostash', name]));
            case 'mergeIntoCurrent':
                return this.write(`Merge ${name} into ${current}`, () => git.run(cwd, ['merge', '--no-edit', name]));
            case 'pull':
                return this.write('Update', () => pushLib.update(cwd, 'rebase'));
            case 'updateSelected': {
                const up = await branchesLib.upstreamOf(cwd, name);
                const commands = branchesLib.updateCommands(name, up, name === current);
                if (!commands) {
                    return vscode.window.showWarningMessage(`${name} has no upstream branch. Use Track Branch first.`);
                }
                return this.write(`Update ${name}`, async () => {
                    for (const args of commands) {
                        await git.run(cwd, args);
                    }
                });
            }
            case 'track': {
                if (!this.refInfo) {
                    this.refInfo = await git.refs(cwd);
                }
                const items = branchesLib.trackCandidates(name, this.refInfo.remote.map(b => b.name));
                if (!items.length) {
                    return vscode.window.showWarningMessage('There are no remote branches to track.');
                }
                const pick = await vscode.window.showQuickPick(items, { placeHolder: `Remote branch for ${name} to track` });
                if (!pick) {
                    return;
                }
                return this.write('Track Branch', () => git.run(cwd, branchesLib.trackArgs(name, pick)));
            }
            case 'push':
                return pushView.openPush(this, name);
            case 'rename': {
                const nn = await vscode.window.showInputBox({ prompt: `Rename ${name}`, value: name });
                if (!nn || nn === name) {
                    return;
                }
                return this.write('Rename Branch', () => git.run(cwd, ['branch', '-m', name, nn]));
            }
            case 'delete': {
                if (ref.type === 'tag') {
                    if (!await this.confirm(`Delete tag ${name}?`, '', 'Delete')) {
                        return;
                    }
                    return this.write('Delete Tag', () => git.run(cwd, ['tag', '-d', name]));
                }
                if (ref.type === 'remote') {
                    const slash = name.indexOf('/');
                    if (!await this.confirm(`Delete remote branch ${name}?`, 'The branch is deleted on the server.', 'Delete')) {
                        return;
                    }
                    return this.write('Delete Remote Branch', () => git.run(cwd, ['push', name.slice(0, slash), '--delete', name.slice(slash + 1)]));
                }
                return this.write('Delete Branch', async () => {
                    try {
                        await git.run(cwd, ['branch', '-d', name]);
                    } catch (e) {
                        if (/not fully merged/.test(e.message) && await this.confirm(`Branch ${name} is not fully merged. Delete anyway?`, '', 'Force Delete')) {
                            await git.run(cwd, ['branch', '-D', name]);
                        } else {
                            throw e;
                        }
                    }
                });
            }
            case 'pushTag':
                return this.write('Push Tag', () => git.run(cwd, ['push', 'origin', `refs/tags/${name}`]));
        }
    }

    // ----- file (change) actions -----

    async fileAction(action, changes, hashes) {
        const cwd = this.repoRoot;
        const ch = changes[0];
        switch (action) {
            case 'showDiff':
                return this.openDiff(ch);
            case 'showAllDiffs':
                return this.openAllDiffs(changes);
            case 'compareWithLocal': {
                const side = ch.after || ch.before;
                const local = vscode.Uri.file(path.join(cwd, ch.path));
                return vscode.commands.executeCommand('vscode.diff', revUri(cwd, side.ref, side.path), local,
                    `${path.basename(ch.path)} (${short(side.ref)}) ↔ (Local)`, { preview: false });
            }
            case 'compareBeforeWithLocal': {
                if (!ch.before) {
                    return;
                }
                const local = vscode.Uri.file(path.join(cwd, ch.path));
                return vscode.commands.executeCommand('vscode.diff', revUri(cwd, ch.before.ref, ch.before.path), local,
                    `${path.basename(ch.path)} (${short(ch.before.ref)}) ↔ (Local)`, { preview: false });
            }
            case 'openRepoVersion': {
                const side = ch.after || ch.before;
                const doc = await vscode.workspace.openTextDocument(revUri(cwd, side.ref, side.path));
                return vscode.window.showTextDocument(doc, { preview: false });
            }
            case 'openFile': {
                const f = path.join(cwd, ch.path);
                if (!fs.existsSync(f)) {
                    return vscode.window.showWarningMessage(`${ch.path} does not exist in the working tree.`);
                }
                return vscode.window.showTextDocument(vscode.Uri.file(f), { preview: false });
            }
            case 'history':
                this.post({ type: 'setFilter', filter: { paths: [ch.path] } });
                return;
            case 'copyPath':
                return vscode.env.clipboard.writeText(changes.map(c => c.path).join('\n'));
            case 'getFromRevision': {
                const names = changes.map(c => path.basename(c.path)).join(', ');
                if (!await this.confirm(`Get ${changes.length} file(s) from the revision?`,
                    `The working-tree version of ${names} will be overwritten (or deleted where the revision deletes it).`, 'Get')) {
                    return;
                }
                return this.write('Get from Revision', () => history.getFromRevision(cwd, changes));
            }
            case 'revertChanges':
            case 'applyChanges': {
                // revert: undo these changes in the working tree; apply: cherry-pick only these files
                const reverse = action === 'revertChanges';
                const verb = reverse ? 'Revert' : 'Cherry-Pick';
                if (!await this.confirm(`${verb} selected changes of ${changes.length} file(s) in the working tree?`, '', verb)) {
                    return;
                }
                return this.write(`${verb} Selected Changes`, async () => {
                    let patch = '';
                    for (const c of changes) {
                        const from = c.before ? c.before.ref : '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
                        const to = c.after ? c.after.ref : '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
                        const paths = [...new Set([c.before && c.before.path, c.after && c.after.path].filter(Boolean))];
                        patch += await git.run(cwd, ['diff', '--binary', '-M', from, to, '--', ...paths]);
                    }
                    const args = ['apply', '--3way'];
                    if (reverse) {
                        args.push('-R');
                    }
                    await git.run(cwd, args, { input: patch });
                });
            }
        }
        void hashes;
    }

    // ----- toolbar -----

    async toolbarAction(action, hint) {
        const cwd = this.repoRoot;
        switch (action) {
            case 'fetch': {
                const repos = this.selectedRepos();
                return this.write('Fetch', async () => {
                    for (const r of repos.length ? repos : [cwd]) {
                        await git.run(r, ['fetch', '--all', '--prune']);
                    }
                });
            }
            case 'pull': {
                const repo = await this.pickRepo(hint, 'Update Project: repository');
                return repo ? pushView.updateProject(await this.at(repo), false) : undefined;
            }
            case 'push': {
                const repo = await this.pickRepo(hint, 'Push: repository');
                return repo ? pushView.openPush(await this.at(repo)) : undefined;
            }
            case 'commit':
                return vscode.commands.executeCommand('workbench.view.scm');
        }
    }
}


// ---------- Annotate (git blame) ----------

/** The annotation options (settings `git4code.annotate.*`, see blameLib.DEFAULTS). */
function annotateOptions() {
    const cfg = vscode.workspace.getConfiguration('git4code.annotate');
    const o = {};
    for (const [key, def] of Object.entries(blameLib.DEFAULTS)) {
        o[key] = cfg.get(key, def);
    }
    return o;
}

// options that change what `git blame` / the history returns (the others only re-render)
const RELOAD_OPTIONS = ['ignoreWhitespace', 'detectMovedWithinFile', 'detectMovedAcrossFiles', 'showCommitNumber'];

class Annotator {
    constructor(context, view) {
        this.view = view;
        this.docs = new Map(); // uri string -> {repo, rel, rev, ann, result, numbers}; rev null = working copy
        this.lastSelections = new WeakMap(); // editor -> selections, to find the cursor an Alt+click added
        this.timers = new Map();
        this.highlighted = new WeakMap(); // editor -> hash of the commit under the cursor
        this.type = vscode.window.createTextEditorDecorationType({
            before: { margin: '0 1.2em 0 0', textDecoration: 'none; white-space: pre; font-style: normal; font-weight: normal' },
        });
        context.subscriptions.push(
            this.type,
            vscode.window.onDidChangeVisibleTextEditors(() => this.paintAll()),
            vscode.window.onDidChangeActiveTextEditor(() => this.updateContext()),
            vscode.window.onDidChangeTextEditorSelection(e => this.onSelection(e.textEditor, e)),
            vscode.workspace.onDidChangeTextDocument(e => this.onChange(e.document)),
            vscode.workspace.onDidSaveTextDocument(d => this.onChange(d, 0)),
            vscode.workspace.onDidCloseTextDocument(d => this.docs.delete(d.uri.toString())),
            vscode.workspace.onDidChangeConfiguration(e => {
                if (e.affectsConfiguration('git4code.annotate')) {
                    this.optionsChanged(RELOAD_OPTIONS.some(k => e.affectsConfiguration('git4code.annotate.' + k)));
                }
            }),
        );
        this.updateContext();
    }

    updateContext() {
        const ed = vscode.window.activeTextEditor;
        vscode.commands.executeCommand('setContext', 'git4code.annotated', !!(ed && this.docs.has(ed.document.uri.toString())));
    }

    async toggle(uri) {
        const ed = uri ? vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === uri.toString()) : vscode.window.activeTextEditor;
        if (!ed) {
            return;
        }
        const key = ed.document.uri.toString();
        if (this.docs.has(key)) {
            this.docs.delete(key);
            this.paintAll();
            this.updateContext();
            return;
        }
        await this.annotate(ed.document);
    }

    /** Annotates a working copy file or a read-only git4code: revision. Returns false when it could not. */
    async annotate(doc) {
        let target;
        if (doc.uri.scheme === SCHEME) {
            const { repo, ref } = JSON.parse(doc.uri.query);
            if (!ref) {
                vscode.window.showInformationMessage('Nothing to annotate: the file does not exist in this revision.');
                return false;
            }
            target = { repo, rel: doc.uri.path.slice(1), rev: ref };
        } else if (doc.uri.scheme === 'file') {
            const repo = this.view.repoFor(doc.uri.fsPath);
            if (!repo) {
                vscode.window.showWarningMessage('The file is not in a Git repository.');
                return false;
            }
            target = { repo, rel: path.relative(repo, doc.uri.fsPath).split(path.sep).join('/'), rev: null };
        } else {
            vscode.window.showWarningMessage('Annotate works on files of a Git repository.');
            return false;
        }
        try {
            await this.load(doc, target);
        } catch (e) {
            vscode.window.showErrorMessage(`Annotate: ${e.message}`);
            return false;
        }
        this.updateContext();
        return true;
    }

    async load(doc, target) {
        const opts = annotateOptions();
        const result = await blameLib.blame(target.repo, target.rel, doc.getText(), { ...opts, rev: target.rev });
        const numbers = opts.showCommitNumber
            ? blameLib.commitNumbers(await blameLib.fileHistory(target.repo, target.rel, target.rev)) : null;
        const entry = { repo: target.repo, rel: target.rel, rev: target.rev, result, numbers };
        this.render(entry, opts);
        this.docs.set(doc.uri.toString(), entry);
        this.paintAll();
    }

    render(entry, opts) {
        entry.ann = blameLib.annotations(entry.result, { ...opts, numbers: entry.numbers || undefined });
        entry.hovers = [];
    }

    optionsChanged(reload) {
        const opts = annotateOptions();
        for (const [key, entry] of this.docs) {
            const doc = vscode.workspace.textDocuments.find(d => d.uri.toString() === key);
            if (reload && doc) {
                this.load(doc, entry).catch(e => vscode.window.showErrorMessage(`Annotate: ${e.message}`));
            } else {
                this.render(entry, opts);
            }
        }
        this.paintAll();
    }

    onChange(doc, delay) {
        const key = doc.uri.toString();
        const entry = this.docs.get(key);
        if (!entry || entry.rev) {
            return; // revisions are read-only
        }
        clearTimeout(this.timers.get(key));
        this.timers.set(key, setTimeout(() => {
            this.load(doc, entry).catch(() => {});
        }, delay === undefined ? 600 : delay));
    }

    /** The line's commit and where it came from, as passed to the hover commands. */
    /** The commit ref of an annotated line: from the line number menu ({lineNumber, uri}) or the cursor line. */
    refAt(arg) {
        const uri = arg && arg.uri ? arg.uri : null;
        const ed = uri ? vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === uri.toString())
            : vscode.window.activeTextEditor;
        if (!ed) {
            return null;
        }
        const entry = this.docs.get(ed.document.uri.toString());
        if (!entry) {
            return null;
        }
        const line = arg && arg.lineNumber ? arg.lineNumber - 1 : ed.selection.active.line;
        const a = entry.ann.lines[line];
        if (!a || !a.hash) {
            vscode.window.setStatusBarMessage('This line is not committed yet', 3000);
            return null;
        }
        return this.lineRef(entry, line);
    }

    lineRef(entry, i) {
        const a = entry.ann.lines[i];
        if (!a || !a.hash) {
            return null;
        }
        const src = entry.result.sources[i] || {};
        const prev = blameLib.previousRevision(entry.result, a.hash, i);
        return {
            repo: entry.repo, hash: a.hash, path: src.filename || entry.rel, previous: prev ? prev.rev : null,
            previousPath: prev ? prev.path : null, line: entry.result.origLines[i] || i + 1,
        };
    }

    hover(entry, i) {
        if (entry.hovers[i]) {
            return entry.hovers[i];
        }
        const ref = this.lineRef(entry, i);
        const c = entry.result.commits.get(ref.hash);
        const arg = o => encodeURIComponent(JSON.stringify([o]));
        const d = new Date(c.authorTime * 1000);
        const when = d.toLocaleDateString('de-DE') + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
        const num = entry.numbers && entry.numbers.has(ref.hash) ? ` · #${entry.numbers.get(ref.hash)}` : '';
        const md = new vscode.MarkdownString(
            `**${escapeMd(c.summary || '')}**\n\n` +
            `\`${ref.hash.slice(0, 10)}\` ${escapeMd(c.author)} <${escapeMd(c.authorEmail || '')}> · ${when}${num}\n\n` +
            (ref.previous ? `[Annotate Previous Revision](command:git4code.annotatePrevious?${arg(ref)}) · ` : '') +
            `[Show in Git Log](command:git4code.annotateShowInLog?${arg(ref)}) · ` +
            `[Show Diff](command:git4code.annotateShowDiff?${arg(ref)}) · ` +
            `[Show Commit Changes](command:git4code.annotateShowCommit?${arg(ref)}) · ` +
            `[Copy Revision Number](command:git4code.annotateCopyHash?${arg(ref)}) · ` +
            '[Options…](command:git4code.annotateOptions)');
        md.isTrusted = true;
        entry.hovers[i] = md;
        return md;
    }

    /** "Annotate Previous Revision": hover link (ref), line number menu ({lineNumber, uri}) or the cursor line. */
    async annotatePrevious(arg) {
        let ref = arg && arg.hash ? arg : null;
        if (!ref) {
            const uri = arg && arg.uri ? arg.uri : (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri);
            const entry = uri && this.docs.get(uri.toString());
            if (!entry) {
                return;
            }
            const ed = vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === uri.toString());
            const line = arg && arg.lineNumber ? arg.lineNumber - 1 : (ed ? ed.selection.active.line : 0);
            ref = this.lineRef(entry, line);
            if (!ref) {
                return vscode.window.showInformationMessage('The line is not committed yet.');
            }
        }
        if (!ref.previous) {
            return vscode.window.showInformationMessage(`No previous revision: ${short(ref.hash)} added the file.`);
        }
        const doc = await vscode.workspace.openTextDocument(revUri(ref.repo, ref.previous, ref.previousPath));
        const line = Math.min(Math.max(0, (ref.line || 1) - 1), Math.max(0, doc.lineCount - 1));
        const pos = new vscode.Position(line, 0);
        await vscode.window.showTextDocument(doc, { preview: false, selection: new vscode.Range(pos, pos) });
        if (!this.docs.has(doc.uri.toString())) {
            await this.annotate(doc);
        }
    }

    /** The annotation "Options", as a quick pick that stays open while toggling. */
    showOptions() {
        const qp = vscode.window.createQuickPick();
        qp.title = 'Annotation Options';
        qp.placeholder = 'Select to toggle; Escape to close';
        const items = () => {
            const o = annotateOptions();
            const sep = label => ({ label, kind: vscode.QuickPickItemKind.Separator });
            const radio = (label, key, value) => ({ label: (o[key] === value ? '$(circle-filled) ' : '$(circle-outline) ') + label, key, value });
            const check = (label, key, description) => ({ label: (o[key] ? '$(check) ' : '$(blank) ') + label, key, value: !o[key], description });
            return [
                sep('Color'),
                radio('Color by Age', 'colorBy', 'age'),
                radio('Color by Author', 'colorBy', 'author'),
                radio('No Colors', 'colorBy', 'none'),
                sep('Show'),
                check('Date', 'showDate'),
                check('Author', 'showAuthor'),
                check('Revision', 'showRevision'),
                check('Commit Number', 'showCommitNumber'),
                sep('Date Format'),
                radio('dd.MM.yy', 'dateFormat', 'short'),
                radio('Relative (3 months ago)', 'dateFormat', 'relative'),
                sep('Blame'),
                check('Ignore Whitespace', 'ignoreWhitespace', '-w'),
                check('Detect Movements within File', 'detectMovedWithinFile', '-M'),
                check('Detect Movements across Files', 'detectMovedAcrossFiles', '-C'),
            ];
        };
        qp.items = items();
        qp.onDidAccept(async () => {
            const it = qp.selectedItems[0];
            if (!it || !it.key) {
                return;
            }
            await vscode.workspace.getConfiguration('git4code.annotate').update(it.key, it.value, vscode.ConfigurationTarget.Global);
            const idx = qp.items.indexOf(it);
            qp.items = items();
            qp.activeItems = [qp.items[idx]];
        });
        qp.onDidHide(() => qp.dispose());
        qp.show();
    }

    onSelection(ed, e) {
        const entry = this.docs.get(ed.document.uri.toString());
        if (!entry) {
            return;
        }
        if (e && this.altClickOnAnnotation(ed, entry, e)) {
            return;
        }
        const a = entry.ann.lines[ed.selection.active.line];
        const hash = a ? a.hash : null;
        if (hash !== this.highlighted.get(ed)) {
            this.paint(ed);
        }
    }

    /**
     * Alt+click on the annotation column opens the line's commit in the Git Log. VS Code reports no mouse events for
     * decorations (and drops double-clicks on them), but Alt+click adds a cursor at the start of the clicked line:
     * that added cursor is taken back and the commit shown. Returns true when it handled the event.
     */
    altClickOnAnnotation(ed, entry, e) {
        const before = this.lastSelections.get(ed);
        this.lastSelections.set(ed, e.selections);
        if (!before || e.kind !== vscode.TextEditorSelectionChangeKind.Mouse || e.selections.length !== before.length + 1) {
            return false;
        }
        const added = e.selections.filter(s => !before.some(b => b.isEqual(s)));
        if (added.length !== 1 || !added[0].isEmpty || added[0].active.character !== 0) {
            return false;
        }
        const ref = this.lineRef(entry, added[0].active.line);
        if (!ref) {
            return false;
        }
        const keep = e.selections.filter(s => s !== added[0]);
        this.lastSelections.set(ed, keep);
        ed.selections = keep;
        vscode.commands.executeCommand('git4code.annotateShowInLog', ref);
        return true;
    }

    paintAll() {
        for (const ed of vscode.window.visibleTextEditors) {
            this.paint(ed);
        }
    }

    paint(ed) {
        if (!this.lastSelections.has(ed)) {
            this.lastSelections.set(ed, ed.selections);
        }
        const entry = this.docs.get(ed.document.uri.toString());
        if (!entry) {
            ed.setDecorations(this.type, []);
            return;
        }
        const width = entry.ann.width;
        const cur = entry.ann.lines[ed.selection.active.line];
        const highlight = cur ? cur.hash : null; // the lines of the commit under the cursor
        this.highlighted.set(ed, highlight);
        const opts = [];
        const n = Math.min(ed.document.lineCount, entry.ann.lines.length || ed.document.lineCount);
        for (let i = 0; i < ed.document.lineCount; i++) {
            const a = i < n ? entry.ann.lines[i] : null;
            const label = a && a.label ? a.label : '';
            const text = ' ' + label.padEnd(width, ' ') + ' ';
            const hot = !!(a && a.hash && a.hash === highlight);
            let color = new vscode.ThemeColor(blameLib.TEXT);
            let backgroundColor = 'transparent';
            if (a && a.color) {
                backgroundColor = new vscode.ThemeColor(hot ? blameLib.HIGHLIGHT : a.color);
            } else if (a && a.hash) {
                color = new vscode.ThemeColor(hot ? 'editorLineNumber.activeForeground' : 'editorLineNumber.foreground');
                if (hot) {
                    backgroundColor = new vscode.ThemeColor('editor.selectionHighlightBackground');
                }
            }
            opts.push({
                range: new vscode.Range(i, 0, i, 0),
                hoverMessage: a && a.hash ? this.hover(entry, i) : undefined,
                renderOptions: { before: { contentText: text, color, backgroundColor } },
            });
        }
        ed.setDecorations(this.type, opts);
    }
}

function escapeMd(s) {
    return String(s).replace(/([\\`*_{}[\]()#+\-.!|<>])/g, '\\$1');
}

function activate(context) {
    const view = new GitLogView(context);
    view.fileIcons = new FileIconTheme(context);
    view.syntax = new SyntaxColors(context);
    context.subscriptions.push(view.syntax.emitter.event(() => view.highlightDiff()));
    context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(SCHEME, new RevisionContentProvider()));
    context.subscriptions.push(vscode.window.registerWebviewViewProvider('git4code.log', view, { webviewOptions: { retainContextWhenHidden: true } }));
    view.initGitApi().then(() => view.updateRepos()).catch(() => view.updateRepos());
    registerStashAndConsole(context, view);

    const fileHistory = async (uri, makeFilter) => {
        const target = uri && uri.fsPath ? uri : vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri;
        if (!target || target.scheme !== 'file') {
            return;
        }
        const repo = view.repoFor(target.fsPath);
        if (!repo) {
            return vscode.window.showWarningMessage('The file is not in a Git repository.');
        }
        const rel = path.relative(repo, target.fsPath).split(path.sep).join('/');
        view.focusRepo(repo);
        // a folder (or the repository root) is a plain path filter; one file follows renames (see git.log)
        const filter = typeof makeFilter === 'function' ? makeFilter(rel) : { paths: rel ? [rel] : [] };
        if (!view.view) {
            view.pendingFilter = filter;
        }
        await view.show(filter);
    };

    // "Show History for Selection": git log -L over the selected lines (or the current line)
    const selectionHistory = async () => {
        const ed = vscode.window.activeTextEditor;
        if (!ed || ed.document.uri.scheme !== 'file') {
            return;
        }
        const sel = ed.selection;
        let end = sel.end.line;
        if (end > sel.start.line && sel.end.character === 0) {
            end--; // a selection ending at the start of a line does not include that line
        }
        await fileHistory(ed.document.uri, rel => ({ lineRange: { path: rel, start: sel.start.line + 1, end: end + 1 } }));
    };


    // "Edit Source" (F4) in a read-only revision or a diff side: open the working tree file at the matching line.
    // VS Code's git.openFile (what F4 is often bound to in diff editors) only knows git: and file: URIs.
    const editSource = async uri => {
        const ed = vscode.window.activeTextEditor;
        const target = uri instanceof vscode.Uri ? uri : ed && ed.document.uri;
        if (!target || target.scheme !== SCHEME) {
            return;
        }
        const { repo, ref } = JSON.parse(target.query);
        const rel = target.path.slice(1);
        const file = path.join(repo, rel);
        if (!fs.existsSync(file)) {
            return vscode.window.showWarningMessage(`${rel} does not exist in the working tree.`);
        }
        const options = { preview: false };
        if (ed && ed.document.uri.toString() === target.toString()) {
            const pos = ed.selection.active;
            const line = ref ? await history.workingLine(repo, ref, rel, pos.line + 1).catch(() => pos.line + 1) : pos.line + 1;
            const at = new vscode.Position(line - 1, pos.character);
            options.selection = new vscode.Range(at, at);
        }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
        if (options.selection) {
            options.selection = doc.validateRange(options.selection);
        }
        const shown = await vscode.window.showTextDocument(doc, options);
        shown.revealRange(shown.selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    };

    const annotator = new Annotator(context, view);
    const blameRepoFix = r => view.focusRepo(r.repo);
    context.subscriptions.push(
        vscode.commands.registerCommand('git4code.editSource', editSource),
        vscode.commands.registerCommand('git4code.annotate', uri => annotator.toggle(uri && uri.uri ? uri.uri : uri)),
        vscode.commands.registerCommand('git4code.annotateClose', uri => annotator.toggle(uri && uri.uri ? uri.uri : uri)),
        vscode.commands.registerCommand('git4code.annotateShowInLog', async r => {
            blameRepoFix(r);
            await view.show();
            view.post({ type: 'gotoHash', hash: r.hash });
        }),
        vscode.commands.registerCommand('git4code.annotateShowDiff', async r => {
            const left = r.previous ? revUri(r.repo, r.previous, r.previousPath) : revUri(r.repo, '', r.path);
            const right = revUri(r.repo, r.hash, r.path);
            await vscode.commands.executeCommand('vscode.diff', left, right,
                `${path.basename(r.path)} (${short(r.previous)}) ↔ (${short(r.hash)})`, { preview: false });
        }),
        // the commit of an annotated line: right-click on the line number (arg {lineNumber, uri}) or the cursor line
        vscode.commands.registerCommand('git4code.annotateLineShowInLog', arg => {
            const ref = annotator.refAt(arg);
            return ref && vscode.commands.executeCommand('git4code.annotateShowInLog', ref);
        }),
        vscode.commands.registerCommand('git4code.annotateLineShowCommit', arg => {
            const ref = annotator.refAt(arg);
            return ref && vscode.commands.executeCommand('git4code.annotateShowCommit', ref);
        }),
        vscode.commands.registerCommand('git4code.annotateShowCommit', async r => {
            const out = await git.run(r.repo, ['log', '-1', '--format=%P', r.hash]);
            const parents = out.trim() ? out.trim().split(' ') : [];
            const changes = await git.mergedChanges(r.repo, [{ hash: r.hash, parents }]);
            const resources = changes.map(ch => [
                vscode.Uri.file(path.join(r.repo, ch.path)),
                ch.before ? revUri(r.repo, ch.before.ref, ch.before.path) : undefined,
                ch.after ? revUri(r.repo, ch.after.ref, ch.after.path) : undefined,
            ]);
            await vscode.commands.executeCommand('vscode.changes', `${short(r.hash)} (${changes.length} files)`, resources);
        }),
        vscode.commands.registerCommand('git4code.annotateCopyHash', r => vscode.env.clipboard.writeText(r.hash)),
        vscode.commands.registerCommand('git4code.annotatePrevious', r => annotator.annotatePrevious(r)),
        vscode.commands.registerCommand('git4code.annotateOptions', () => annotator.showOptions()),
    );
    context.subscriptions.push(
        vscode.commands.registerCommand('git4code.show', () => view.show()),
        vscode.commands.registerCommand('git4code.refresh', () => view.post({ type: 'externalChange', force: true })),
        vscode.commands.registerCommand('git4code.fileHistory', uri => fileHistory(uri)),
        vscode.commands.registerCommand('git4code.selectionHistory', selectionHistory),
        vscode.commands.registerCommand('git4code.push', async () => {
            await view.show();
            const repo = await view.pickRepo(null, 'Push: repository');
            return repo ? pushView.openPush(await view.at(repo)) : undefined;
        }),
        vscode.commands.registerCommand('git4code.updateProject', async () => {
            await view.show();
            const repo = await view.pickRepo(null, 'Update Project: repository');
            return repo ? pushView.updateProject(await view.at(repo), false) : undefined;
        }),
        vscode.commands.registerCommand('git4code.updateProjectDialog', async () => {
            await view.show();
            const repo = await view.pickRepo(null, 'Update Project: repository');
            return repo ? pushView.updateProject(await view.at(repo), true) : undefined;
        }),
        vscode.commands.registerCommand('git4code.find', async () => {
            await view.show();
            view.post({ type: 'focusSearch' });
        }),
    );
    registerActions(context, view);
}

// Branches popup, Merge…, Rebase…, Resolve Conflicts…, Manage Remotes…, Apply Patch… (src/actions.js)
function registerActions(context, view) {
    // runs fn on the repository of a file, or the one shown in the log (asks in the combined log)
    const inRepo = (placeHolder, fn) => async uri => {
        const hint = uri && uri.fsPath && uri.scheme === 'file' ? view.repoFor(uri.fsPath) : null;
        const repo = await view.pickRepo(hint, placeHolder);
        return repo ? fn(await view.at(repo), uri) : undefined;
    };
    const ref = arg => (arg && typeof arg === 'object' && arg.name ? arg.name : undefined);
    context.subscriptions.push(
        vscode.commands.registerCommand('git4code.branches', inRepo('Branches: repository', v => actions.branchesPopup(v))),
        vscode.commands.registerCommand('git4code.merge', (arg) => inRepo('Merge: repository', v => actions.openMerge(v, ref(arg)))()),
        vscode.commands.registerCommand('git4code.rebase', (arg) => inRepo('Rebase: repository', v => actions.openRebase(v, ref(arg)))()),
        vscode.commands.registerCommand('git4code.resolveConflicts', inRepo('Resolve Conflicts: repository', v => actions.openConflicts(v))),
        vscode.commands.registerCommand('git4code.manageRemotes', inRepo('Manage Remotes: repository', v => actions.openRemotes(v))),
        vscode.commands.registerCommand('git4code.applyPatch', inRepo('Apply Patch: repository',
            (v, uri) => actions.applyPatch(v, uri && uri.fsPath ? uri : undefined))),
        vscode.commands.registerCommand('git4code.applyPatchFromClipboard', inRepo('Apply Patch: repository', v => actions.applyPatch(v, 'clipboard'))),
    );
}

// "Stash" and "Console" tabs; the stash view follows the repository selected in the log
function registerStashAndConsole(context, view) {
    const consoleView = new ConsoleView(context);
    const stashView = new StashView(context, { getRepo: () => view.repoRoot, revUri, fileIcons: view.fileIcons });
    stashView.initGitApi().catch(() => undefined);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('git4code.stash', stashView, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.window.registerWebviewViewProvider('git4code.console', consoleView, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.commands.registerCommand('git4code.stashRefresh', () => stashView.refresh()),
        vscode.commands.registerCommand('git4code.stashChanges', async () => {
            await vscode.commands.executeCommand('git4code.stash.focus');
            stashView.openStashDialog();
        }),
        vscode.commands.registerCommand('git4code.showStash', () => vscode.commands.executeCommand('git4code.stash.focus')),
        vscode.commands.registerCommand('git4code.showConsole', () => vscode.commands.executeCommand('git4code.console.focus')),
        vscode.commands.registerCommand('git4code.consoleClear', () => consoleView.clear()),
    );
}

function deactivate() {}

module.exports = { activate, deactivate };
