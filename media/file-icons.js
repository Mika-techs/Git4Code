'use strict';
// File and folder icons from the user's file icon theme (built by src/file-icons.js). Shared: the webviews load it
// as a script, the tests `require` it.
(function (root) {
    /** Icon class for a file or folder name, resolved the way VS Code's explorer does, or undefined. */
    function iconClass(map, name, kind) {
        if (!map) {
            return undefined;
        }
        const n = String(name).toLowerCase();
        if (kind === 'folder' || kind === 'folderExpanded') {
            const named = (kind === 'folderExpanded' && map.folderNamesExpanded[n]) || map.folderNames[n];
            return named || (kind === 'folderExpanded' && map.folderExpanded) || map.folder;
        }
        if (map.fileNames[n]) {
            return map.fileNames[n];
        }
        // longest extension first: "a.d.ts" tries "d.ts", then "ts"
        const exts = [];
        for (let i = n.indexOf('.'); i >= 0; i = n.indexOf('.', i + 1)) {
            exts.push(n.slice(i + 1));
        }
        const ext = exts.find(e => map.fileExtensions[e]);
        if (ext) {
            return map.fileExtensions[ext];
        }
        if (map.langNames[n]) {
            return map.langNames[n];
        }
        const lang = exts.find(e => map.langExt[e]);
        return lang ? map.langExt[lang] : map.file;
    }

    let current = null;

    /** Installs a theme ({map, css} or null for none) in this webview. */
    function setTheme(theme) {
        current = theme && theme.map ? theme : null;
        if (typeof document === 'undefined') {
            return;
        }
        let style = document.getElementById('git4code-file-icons');
        if (!style) {
            style = document.createElement('style');
            style.id = 'git4code-file-icons';
            document.head.appendChild(style);
        }
        style.textContent = current ? current.css : '';
    }

    /** Markup for the icon of a path's last segment, or `fallback` when the theme has none for it. */
    function iconHtml(path, kind, fallback) {
        const name = String(path).replace(/\/+$/, '').split('/').pop();
        const c = current && iconClass(current.map, name, kind);
        return c ? `<span class="fi ${c}"></span>` : fallback;
    }

    const api = { iconClass, setTheme, iconHtml };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.FileIcons = api;
    }
})(typeof window !== 'undefined' ? window : this);
