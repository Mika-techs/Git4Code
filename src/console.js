'use strict';
// "Console" tab of the Git panel: every git command the extension runs.
const vscode = require('vscode');
const git = require('./git');
const { CommandLog } = require('./console-log');

class ConsoleView {
    constructor(context) {
        this.context = context;
        this.view = null;
        this.log = new CommandLog();
        const listener = e => {
            const entry = this.log.add(e);
            if (entry) {
                this.post({ type: 'entry', entry });
            }
        };
        git.events.on('command', listener);
        context.subscriptions.push({ dispose: () => git.events.off('command', listener) });
    }

    resolveWebviewView(view) {
        this.view = view;
        const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
        view.webview.options = { enableScripts: true, localResourceRoots: [media] };
        const u = f => view.webview.asWebviewUri(vscode.Uri.joinPath(media, f));
        const nonce = String(Math.random()).slice(2);
        view.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${view.webview.cspSource};">
<link rel="stylesheet" href="${u('log.css')}"><link rel="stylesheet" href="${u('console.css')}"></head><body>
<div id="app"></div>
<script nonce="${nonce}" src="${u('console.js')}"></script>
</body></html>`;
        view.webview.onDidReceiveMessage(m => {
            if (m.type === 'ready') {
                this.post({ type: 'all', entries: this.log.entries, max: this.log.max });
            } else if (m.type === 'clear') {
                this.clear();
            } else if (m.type === 'copy') {
                vscode.env.clipboard.writeText(m.text);
            }
        });
        view.onDidDispose(() => {
            this.view = null;
        });
    }

    clear() {
        this.log.clear();
        this.post({ type: 'all', entries: [], max: this.log.max });
    }

    post(msg) {
        if (this.view) {
            this.view.webview.postMessage(msg);
        }
    }
}

module.exports = { ConsoleView };
