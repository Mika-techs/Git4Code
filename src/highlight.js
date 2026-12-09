'use strict';
// Syntax highlighting for the diff preview with the grammars and the color theme the editor uses.
// VS Code ships its TextMate tokenizer (vscode-textmate, vscode-oniguruma) in its app folder. It is loaded from
// there, so the extension still has no dependencies of its own; when it cannot be found, the preview stays plain.
// Plain Node, no VS Code API: extension.js passes in the contributions of the installed extensions and the settings.

const fs = require('fs');
const path = require('path');
const { parseJsonc } = require('./file-icons');

// VS Code skips longer lines too (editor.maxTokenizationLineLength)
const MAX_LINE = 20000;
const LINE_TIME_LIMIT = 500;
const TOTAL_TIME_LIMIT = 5000;

// ---------- the tokenizer from VS Code's app folder ----------

let enginePromise = null;

/** {tm, onigLib} from the node_modules of the VS Code installation at appRoot, or null. */
function loadEngine(appRoot) {
    if (!enginePromise) {
        enginePromise = loadEngineFrom(appRoot).catch(() => null);
    }
    return enginePromise;
}

async function loadEngineFrom(appRoot) {
    for (const dir of ['node_modules.asar', 'node_modules']) {
        const base = path.join(appRoot, dir);
        let tm;
        let onig;
        try {
            tm = require(path.join(base, 'vscode-textmate'));
            onig = require(path.join(base, 'vscode-oniguruma'));
        } catch (e) {
            continue;
        }
        const wasm = await readFirst([
            path.join(base, 'vscode-oniguruma', 'release', 'onig.wasm'),
            path.join(appRoot, dir + '.unpacked', 'vscode-oniguruma', 'release', 'onig.wasm'),
        ]);
        const buf = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength);
        await onig.loadWASM(buf);
        const onigLib = Promise.resolve({
            createOnigScanner: patterns => new onig.OnigScanner(patterns),
            createOnigString: s => new onig.OnigString(s),
        });
        return { tm, onigLib };
    }
    return null;
}

async function readFirst(files) {
    let err;
    for (const f of files) {
        try {
            return await fs.promises.readFile(f);
        } catch (e) {
            err = e;
        }
    }
    throw err;
}

// ---------- language of a file ----------

/** Glob as in files.associations: `*`, `**`, `?`, `{a,b}`. */
function globRegex(glob) {
    let re = '';
    for (let i = 0; i < glob.length; i++) {
        const c = glob[i];
        if (c === '*' && glob[i + 1] === '*') {
            re += '.*';
            i++;
            if (glob[i + 1] === '/') {
                re = re.slice(0, -2) + '(?:.*/)?';
                i++;
            }
        } else if (c === '*') {
            re += '[^/]*';
        } else if (c === '?') {
            re += '[^/]';
        } else if (c === '{') {
            const end = glob.indexOf('}', i);
            if (end < 0) {
                re += '\\{';
            } else {
                re += '(?:' + glob.slice(i + 1, end).split(',').map(s => s.replace(/[.+^${}()|[\]\\*?]/g, '\\$&')).join('|') + ')';
                i = end;
            }
        } else {
            re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
        }
    }
    return new RegExp('^' + re + '$', 'i');
}

function globMatches(glob, filePath) {
    try {
        // patterns with a slash are matched against the path, others against the file name
        const subject = glob.includes('/') ? filePath : filePath.slice(filePath.lastIndexOf('/') + 1);
        return globRegex(glob).test(subject) || (glob.includes('/') && globRegex('**/' + glob).test(filePath));
    } catch (e) {
        return false;
    }
}

/**
 * The language id VS Code would give the file.
 * @param filePath repository relative path with forward slashes
 * @param languages `contributes.languages` entries of all installed extensions
 * @param associations the `files.associations` setting
 * @param firstLine first line of the contents, for languages recognized by it (shebangs)
 */
function languageForPath(filePath, languages, associations, firstLine) {
    for (const [glob, id] of Object.entries(associations || {})) {
        if (typeof id === 'string' && globMatches(glob, filePath)) {
            return id;
        }
    }
    const name = filePath.slice(filePath.lastIndexOf('/') + 1).toLowerCase();
    let best = null;
    let bestLen = 0;
    for (const l of languages || []) {
        if (!l || !l.id) {
            continue;
        }
        if ((l.filenames || []).some(f => String(f).toLowerCase() === name)) {
            return l.id;
        }
        if ((l.filenamePatterns || []).some(p => globMatches(String(p), filePath))) {
            return l.id;
        }
        for (const e of l.extensions || []) {
            const ext = String(e).toLowerCase();
            if (ext.length > bestLen && name.endsWith(ext)) {
                best = l.id;
                bestLen = ext.length;
            }
        }
    }
    if (best) {
        return best;
    }
    if (firstLine) {
        for (const l of languages || []) {
            if (l && l.id && l.firstLine) {
                try {
                    if (new RegExp(l.firstLine).test(firstLine)) {
                        return l.id;
                    }
                } catch (e) {
                    // not a JavaScript regular expression
                }
            }
        }
    }
    return null;
}

// ---------- color theme ----------

/**
 * Loads a color theme file with its includes.
 * @returns {{colors, tokenColors}} with the token colors as TextMate theme rules
 */
async function loadTheme(file, readText, parsePlist, depth) {
    const json = parseJsonc(await readText(file));
    let colors = {};
    let rules = [];
    if (json.include && (depth || 0) < 10) {
        const inc = await loadTheme(path.join(path.dirname(file), json.include), readText, parsePlist, (depth || 0) + 1);
        colors = inc.colors;
        rules = inc.tokenColors;
    }
    colors = Object.assign({}, colors, json.colors || {});
    if (Array.isArray(json.tokenColors)) {
        rules = rules.concat(json.tokenColors);
    } else if (typeof json.tokenColors === 'string') {
        const f = path.join(path.dirname(file), json.tokenColors);
        const text = await readText(f);
        const data = /\.json$/i.test(f) ? parseJsonc(text) : parsePlist(text);
        rules = rules.concat((data && (Array.isArray(data) ? data : data.settings)) || []);
    }
    return { colors, tokenColors: rules };
}

// the shorthands of editor.tokenColorCustomizations, with the scopes VS Code gives them
const SHORTHANDS = {
    comments: ['comment', 'punctuation.definition.comment'],
    strings: ['string', 'meta.embedded.assembly'],
    keywords: ['keyword - keyword.operator', 'keyword.control', 'storage', 'storage.type'],
    numbers: ['constant.numeric'],
    types: ['entity.name.type', 'entity.name.class', 'support.type', 'support.class'],
    functions: ['entity.name.function', 'support.function'],
    variables: ['variable', 'entity.name.variable'],
};

function customRules(c) {
    const out = [];
    if (!c || typeof c !== 'object') {
        return out;
    }
    for (const [key, scope] of Object.entries(SHORTHANDS)) {
        const v = c[key];
        if (typeof v === 'string') {
            out.push({ scope, settings: { foreground: v } });
        } else if (v && typeof v === 'object') {
            out.push({ scope, settings: v });
        }
    }
    if (Array.isArray(c.textMateRules)) {
        out.push(...c.textMateRules);
    }
    return out;
}

function themeKeyMatches(key, themeId) {
    const names = key.match(/\[[^\]]*\]/g);
    return !!names && names.join('') === key && names.some(n => globRegex(n.slice(1, -1).replace(/\//g, '')).test(themeId));
}

/**
 * The TextMate theme for vscode-textmate: the editor colors, the theme's token colors and the user's
 * editor.tokenColorCustomizations (general, then the section for this theme).
 */
function themeRules(theme, themeId, customizations) {
    const rules = [{ settings: { foreground: theme.colors['editor.foreground'], background: theme.colors['editor.background'] } }];
    for (const r of theme.tokenColors) {
        if (r && r.settings) {
            rules.push(r);
        }
    }
    const c = customizations || {};
    rules.push(...customRules(c));
    for (const [key, v] of Object.entries(c)) {
        if (key.startsWith('[') && themeKeyMatches(key, themeId)) {
            rules.push(...customRules(v));
        }
    }
    return rules.filter(r => r && r.settings && typeof r.settings === 'object');
}

// ---------- tokenizing ----------

/**
 * Tokens of one line from tokenizeLine2 as a flat array [start, color, fontStyle, ...]; neighbors with the same
 * style are merged. Color 0 or 1 is the default foreground.
 */
function encodeLine(binary) {
    const out = [];
    for (let i = 0; i < binary.length; i += 2) {
        const meta = binary[i + 1];
        const color = (meta & 0x00ff8000) >>> 15;
        const style = (meta & 0x00007800) >>> 11;
        const n = out.length;
        if (n && out[n - 2] === color && out[n - 1] === style) {
            continue;
        }
        out.push(binary[i], color, style);
    }
    return out.length === 3 && out[1] <= 1 && !out[2] ? [] : out;
}

function splitLines(text) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].endsWith('\r')) {
            lines[i] = lines[i].slice(0, -1);
        }
    }
    return lines;
}

const tick = () => new Promise(resolve => setImmediate(resolve));

class Highlighter {
    /**
     * @param engine result of loadEngine
     * @param grammars `contributes.grammars` entries with absolute `path`
     */
    constructor(engine, grammars) {
        this.engine = engine;
        this.grammars = grammars || [];
        this.registries = new Map(); // theme key -> Registry
    }

    scopeFor(languageId) {
        let found = null;
        for (const g of this.grammars) {
            if (g.language === languageId && g.scopeName && g.path) {
                found = g.scopeName;
            }
        }
        return found;
    }

    registry(themeKey, rules) {
        let reg = this.registries.get(themeKey);
        if (!reg) {
            const { tm, onigLib } = this.engine;
            const byScope = new Map();
            const injections = new Map();
            for (const g of this.grammars) {
                if (g.scopeName && g.path) {
                    byScope.set(g.scopeName, g.path);
                }
                for (const target of g.injectTo || []) {
                    if (!injections.has(target)) {
                        injections.set(target, []);
                    }
                    injections.get(target).push(g.scopeName);
                }
            }
            reg = new tm.Registry({
                onigLib,
                loadGrammar: async scope => {
                    const file = byScope.get(scope);
                    if (!file) {
                        return null;
                    }
                    return tm.parseRawGrammar(await fs.promises.readFile(file, 'utf8'), file);
                },
                getInjections: scope => injections.get(scope),
            });
            reg.setTheme({ name: themeKey, settings: rules });
            this.registries.clear();
            this.registries.set(themeKey, reg);
        }
        return reg;
    }

    /**
     * Tokens of the texts, one encodeLine array per line ([] for lines without colors), and the color map.
     * Stops early (the rest stays plain) after a time budget or when opts.cancelled() returns true.
     * @returns {{colors: string[], sides: (Array|null)[]}} or null when the language has no grammar
     */
    async tokenize(texts, scopeName, theme, opts) {
        const reg = this.registry(theme.key, theme.rules);
        const grammar = await reg.loadGrammar(scopeName);
        if (!grammar) {
            return null;
        }
        const cancelled = (opts && opts.cancelled) || (() => false);
        const start = Date.now();
        let yielded = Date.now();
        const sides = [];
        for (const text of texts) {
            if (text === null || text === undefined) {
                sides.push(null);
                continue;
            }
            const out = [];
            let state = this.engine.tm.INITIAL;
            for (const line of splitLines(text)) {
                if (Date.now() - start > TOTAL_TIME_LIMIT) {
                    break;
                }
                if (Date.now() - yielded > 15) {
                    await tick();
                    yielded = Date.now();
                    if (cancelled()) {
                        return null;
                    }
                }
                if (line.length > MAX_LINE) {
                    out.push([]);
                    continue;
                }
                const r = grammar.tokenizeLine2(line, state, LINE_TIME_LIMIT);
                out.push(encodeLine(r.tokens));
                state = r.ruleStack;
            }
            sides.push(out);
        }
        return { colors: reg.getColorMap(), sides };
    }
}

module.exports = { loadEngine, languageForPath, globMatches, loadTheme, themeRules, encodeLine, Highlighter };
