'use strict';
// Turns a VS Code file icon theme (the JSON an `iconThemes` contribution points to) into CSS classes and a lookup
// table the webviews resolve file and folder names against (media/file-icons.js). Plain Node, no VS Code API.

const MAP_KEYS = ['file', 'folder', 'folderExpanded', 'fileNames', 'fileExtensions', 'folderNames',
    'folderNamesExpanded', 'languageIds'];

/** JSON with comments and trailing commas, as VS Code reads theme files. */
function parseJsonc(text) {
    let out = '';
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === '"') {
            let j = i + 1;
            while (j < text.length && text[j] !== '"') {
                j += text[j] === '\\' ? 2 : 1;
            }
            out += text.slice(i, j + 1);
            i = j + 1;
        } else if (c === '/' && text[i + 1] === '/') {
            while (i < text.length && text[i] !== '\n') {
                i++;
            }
        } else if (c === '/' && text[i + 1] === '*') {
            const end = text.indexOf('*/', i + 2);
            i = end < 0 ? text.length : end + 2;
        } else {
            out += c;
            i++;
        }
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** The theme's associations, with the `light` or `highContrast` section laid over them. */
function associations(theme, kind) {
    const base = {};
    MAP_KEYS.forEach(k => {
        base[k] = theme[k];
    });
    const over = kind === 'light' ? theme.light : kind === 'hc' || kind === 'hcLight' ? theme.highContrast : null;
    if (over) {
        MAP_KEYS.forEach(k => {
            if (over[k] && typeof over[k] === 'object') {
                base[k] = Object.assign({}, base[k], over[k]);
            } else if (over[k]) {
                base[k] = over[k];
            }
        });
    }
    return base;
}

// values from a theme file end up in a stylesheet; keep them to what a CSS string or value can safely hold
const cssString = s => String(s).replace(/["\n\r<]/g, '');
const cssValue = s => (/^[#\w(),.%\s-]+$/.test(String(s)) ? String(s) : '');

/**
 * @param theme parsed icon theme JSON
 * @param opts.kind 'dark' | 'light' | 'hc' | 'hcLight'
 * @param opts.resolve path relative to the theme file -> URL the webview can load
 * @param opts.languages [{id, extensions: ['.ts'], filenames: ['Makefile']}] from the installed extensions
 * @param opts.fileAssociations the `files.associations` setting (only `*.ext` and plain file names are used)
 * @returns {{map, css}} or null when the theme defines no icons
 */
function buildFileIcons(theme, opts) {
    const defs = theme && theme.iconDefinitions;
    if (!defs || typeof defs !== 'object') {
        return null;
    }
    const assoc = associations(theme, opts.kind);
    const classes = new Map(); // definition id -> class name
    const cls = id => {
        if (typeof id !== 'string' || !defs[id]) {
            return undefined;
        }
        if (!classes.has(id)) {
            classes.set(id, 'fi-' + classes.size);
        }
        return classes.get(id);
    };
    const table = obj => {
        const out = {};
        for (const [k, id] of Object.entries(obj || {})) {
            const c = cls(id);
            if (c) {
                out[k.toLowerCase()] = c;
            }
        }
        return out;
    };
    const langIcon = table(assoc.languageIds);
    const langExt = {};
    const langNames = {};
    const addLang = (id, exts, names) => {
        const c = langIcon[String(id).toLowerCase()];
        if (!c) {
            return;
        }
        (exts || []).forEach(e => {
            langExt[String(e).replace(/^\./, '').toLowerCase()] = c;
        });
        (names || []).forEach(n => {
            langNames[String(n).toLowerCase()] = c;
        });
    };
    (opts.languages || []).forEach(l => addLang(l.id, l.extensions, l.filenames));
    for (const [pattern, id] of Object.entries(opts.fileAssociations || {})) {
        if (/^\*\.[^*?/{}[\]]+$/.test(pattern)) {
            addLang(id, [pattern.slice(1)], []);
        } else if (/^[^*?/{}[\]]+$/.test(pattern)) {
            addLang(id, [], [pattern]);
        }
    }
    const map = {
        file: cls(assoc.file),
        folder: cls(assoc.folder),
        folderExpanded: cls(assoc.folderExpanded),
        fileNames: table(assoc.fileNames),
        fileExtensions: table(assoc.fileExtensions),
        folderNames: table(assoc.folderNames),
        folderNamesExpanded: table(assoc.folderNamesExpanded),
        langNames,
        langExt,
    };

    const fonts = new Map();
    (theme.fonts || []).forEach((f, i) => {
        const src = (f.src || []).map(s => `url("${cssString(opts.resolve(s.path))}") format("${cssString(s.format || 'woff')}")`);
        if (f.id && src.length) {
            fonts.set(f.id, { family: 'git4code-fi-' + i, size: cssValue(f.size || ''), face: `@font-face{font-family:"git4code-fi-${i}";src:${src.join(',')};font-weight:${cssValue(f.weight || 'normal')};font-style:${cssValue(f.style || 'normal')}}` });
        }
    });
    const firstFont = theme.fonts && theme.fonts[0] && fonts.get(theme.fonts[0].id);
    const rules = [...fonts.values()].map(f => f.face);
    for (const [id, c] of classes) {
        const d = defs[id];
        if (d.iconPath) {
            rules.push(`.${c}{background-image:url("${cssString(opts.resolve(d.iconPath))}")}`);
        } else if (d.fontCharacter) {
            const font = (d.fontId && fonts.get(d.fontId)) || firstFont;
            const size = cssValue(d.fontSize || (font && font.size) || '');
            const color = cssValue(d.fontColor || '');
            rules.push(`.${c}::before{content:"${cssString(d.fontCharacter)}"` +
                (font ? `;font-family:"${font.family}"` : '') +
                (color ? `;color:${color}` : '') +
                (size ? `;font-size:${size}` : '') + '}');
        }
    }
    return { map, css: rules.join('\n') };
}

module.exports = { parseJsonc, buildFileIcons };
