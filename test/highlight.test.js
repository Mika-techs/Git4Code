'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadEngine, languageForPath, globMatches, loadTheme, themeRules, encodeLine, Highlighter } = require('../src/highlight');

const languages = [
    { id: 'java', extensions: ['.java', '.jav'] },
    { id: 'typescript', extensions: ['.ts'] },
    { id: 'typescriptreact', extensions: ['.d.ts.x'] },
    { id: 'makefile', filenames: ['Makefile'], extensions: ['.mk'] },
    { id: 'dockerfile', filenamePatterns: ['Dockerfile.*'] },
    { id: 'shellscript', extensions: ['.sh'], firstLine: '^#!.*\\b(bash|sh)\\b' },
];

test('languageForPath uses extensions, file names, patterns and the first line', () => {
    assert.strictEqual(languageForPath('src/main/Foo.java', languages, {}), 'java');
    assert.strictEqual(languageForPath('FOO.JAVA', languages, {}), 'java');
    assert.strictEqual(languageForPath('a/Makefile', languages, {}), 'makefile');
    assert.strictEqual(languageForPath('a/Dockerfile.dev', languages, {}), 'dockerfile');
    assert.strictEqual(languageForPath('bin/run', languages, {}, '#!/bin/bash'), 'shellscript');
    assert.strictEqual(languageForPath('bin/run', languages, {}, 'hello'), null);
    assert.strictEqual(languageForPath('README', languages, {}), null);
});

test('languageForPath prefers the longest extension and files.associations', () => {
    assert.strictEqual(languageForPath('x.d.ts.x', languages, {}), 'typescriptreact');
    assert.strictEqual(languageForPath('a/b.txt', languages, { '*.txt': 'java' }), 'java');
    assert.strictEqual(languageForPath('conf/app.inc', languages, { '**/conf/*.inc': 'makefile' }), 'makefile');
    assert.strictEqual(languageForPath('other/app.inc', languages, { '**/conf/*.inc': 'makefile' }), null);
});

test('globMatches', () => {
    assert.ok(globMatches('*.{js,ts}', 'src/a.ts'));
    assert.ok(!globMatches('*.{js,ts}', 'src/a.tsx'));
    assert.ok(globMatches('src/**/*.js', 'src/a/b/c.js'));
    assert.ok(globMatches('src/**/*.js', 'src/c.js'));
    assert.ok(globMatches('?.md', 'docs/a.md'));
});

test('loadTheme follows includes and tokenColors files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-theme-'));
    fs.writeFileSync(path.join(dir, 'base.json'), JSON.stringify({
        colors: { 'editor.foreground': '#111111', 'editor.background': '#000000' },
        tokenColors: [{ scope: 'comment', settings: { foreground: '#222222' } }],
    }));
    fs.writeFileSync(path.join(dir, 'tokens.json'), '// comment\n[{ "scope": "string", "settings": { "foreground": "#333333" } },]');
    fs.writeFileSync(path.join(dir, 'theme.json'), JSON.stringify({
        include: './base.json',
        colors: { 'editor.foreground': '#444444' },
        tokenColors: './tokens.json',
    }));
    const t = await loadTheme(path.join(dir, 'theme.json'), f => fs.promises.readFile(f, 'utf8'), () => null);
    assert.deepStrictEqual(t.colors, { 'editor.foreground': '#444444', 'editor.background': '#000000' });
    assert.deepStrictEqual(t.tokenColors.map(r => r.scope), ['comment', 'string']);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('themeRules adds the editor colors and the user customizations', () => {
    const theme = { colors: { 'editor.foreground': '#ffffff', 'editor.background': '#000000' }, tokenColors: [{ scope: 'comment', settings: { foreground: '#00ff00' } }, { scope: 'broken' }] };
    const rules = themeRules(theme, 'My Theme', {
        comments: '#aaaaaa',
        keywords: { foreground: '#bbbbbb', fontStyle: 'bold' },
        textMateRules: [{ scope: 'string', settings: { foreground: '#cccccc' } }],
        '[My Theme]': { numbers: '#dddddd' },
        '[Other]': { numbers: '#eeeeee' },
        '[My *]': { types: '#123456' },
    });
    assert.deepStrictEqual(rules, [
        { settings: { foreground: '#ffffff', background: '#000000' } },
        { scope: 'comment', settings: { foreground: '#00ff00' } },
        { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: '#aaaaaa' } },
        { scope: ['keyword - keyword.operator', 'keyword.control', 'storage', 'storage.type'], settings: { foreground: '#bbbbbb', fontStyle: 'bold' } },
        { scope: 'string', settings: { foreground: '#cccccc' } },
        { scope: ['constant.numeric'], settings: { foreground: '#dddddd' } },
        { scope: ['entity.name.type', 'entity.name.class', 'support.type', 'support.class'], settings: { foreground: '#123456' } },
    ]);
});

test('encodeLine extracts colors and font styles and merges equal neighbors', () => {
    const meta = (color, style) => (color << 15) | (style << 11) | 1;
    assert.deepStrictEqual(encodeLine(Uint32Array.from([0, meta(5, 2), 3, meta(5, 2), 6, meta(1, 0)])), [0, 5, 2, 6, 1, 0]);
    // a line in the default color needs no tokens
    assert.deepStrictEqual(encodeLine(Uint32Array.from([0, meta(1, 0)])), []);
});

// VS Code's own copy of the tokenizer; set VSCODE_APP_ROOT to a VS Code app folder whose node_modules is a plain
// folder (a VS Code server, or an extracted node_modules.asar) to run this test
function appRoot() {
    if (process.env.VSCODE_APP_ROOT) {
        return process.env.VSCODE_APP_ROOT;
    }
    const server = path.join(os.homedir(), '.vscode-server', 'bin');
    try {
        const found = fs.readdirSync(server).map(d => path.join(server, d)).find(d => fs.existsSync(path.join(d, 'node_modules', 'vscode-textmate')));
        return found || null;
    } catch (e) {
        return null;
    }
}

test('Highlighter tokenizes with a grammar and a theme', { skip: !appRoot() && 'no VS Code app folder found' }, async () => {
    const engine = await loadEngine(appRoot());
    assert.ok(engine, 'tokenizer loaded');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git4code-grammar-'));
    const file = path.join(dir, 'toy.tmLanguage.json');
    fs.writeFileSync(file, JSON.stringify({
        scopeName: 'source.toy',
        patterns: [
            { match: '\\b(if|else)\\b', name: 'keyword.control.toy' },
            { begin: '/\\*', end: '\\*/', name: 'comment.block.toy' },
        ],
    }));
    const hl = new Highlighter(engine, [{ language: 'toy', scopeName: 'source.toy', path: file }]);
    assert.strictEqual(hl.scopeFor('toy'), 'source.toy');
    const rules = themeRules({ colors: { 'editor.foreground': '#ffffff' }, tokenColors: [
        { scope: 'keyword', settings: { foreground: '#ff0000', fontStyle: 'bold' } },
        { scope: 'comment', settings: { foreground: '#00ff00', fontStyle: 'italic' } },
    ] }, 'Toy', {});
    const r = await hl.tokenize(['if x /* a\nb */ else\r\n', null], 'source.toy', { key: 'toy', rules });
    const color = hex => r.colors.findIndex(c => c && c.toLowerCase() === hex);
    const red = color('#ff0000');
    const green = color('#00ff00');
    assert.strictEqual(r.sides[1], null);
    // a comment that spans lines keeps its color on the next line, the \r is not part of the line
    assert.deepStrictEqual(r.sides[0], [
        [0, red, 2, 2, 1, 0, 5, green, 1],
        [0, green, 1, 4, 1, 0, 5, red, 2],
        [],
    ]);
    fs.rmSync(dir, { recursive: true, force: true });
});
