'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseJsonc, buildFileIcons } = require('../src/file-icons');
const { iconClass, iconHtml, setTheme } = require('../media/file-icons');

const svgTheme = {
    iconDefinitions: {
        file: { iconPath: './icons/file.svg' },
        folder: { iconPath: './icons/folder.svg' },
        folderOpen: { iconPath: './icons/folder-open.svg' },
        src: { iconPath: './icons/src.svg' },
        srcOpen: { iconPath: './icons/src-open.svg' },
        test: { iconPath: './icons/test.svg' },
        ts: { iconPath: './icons/ts.svg' },
        dts: { iconPath: './icons/dts.svg' },
        java: { iconPath: './icons/java.svg' },
        make: { iconPath: './icons/make.svg' },
        pkg: { iconPath: './icons/pkg.svg' },
        tsLight: { iconPath: './icons/ts-light.svg' },
    },
    file: 'file',
    folder: 'folder',
    folderExpanded: 'folderOpen',
    folderNames: { src: 'src', Test: 'test' },
    folderNamesExpanded: { src: 'srcOpen' },
    fileExtensions: { ts: 'ts', 'd.ts': 'dts', missing: 'nope' },
    fileNames: { 'package.json': 'pkg' },
    languageIds: { java: 'java', makefile: 'make' },
    light: { fileExtensions: { ts: 'tsLight' } },
};

const build = (theme, extra) => buildFileIcons(theme, Object.assign({
    kind: 'dark',
    resolve: p => 'https://res/' + p.replace(/^\.\//, ''),
    languages: [
        { id: 'java', extensions: ['.java', '.JAV'] },
        { id: 'makefile', filenames: ['Makefile', 'GNUmakefile'] },
        { id: 'xml', extensions: ['.xml'] },
    ],
}, extra));

test('parseJsonc accepts comments and trailing commas but keeps them inside strings', () => {
    const j = parseJsonc('{\n // c\n "a": "x // y", /* b */ "b": [1, 2,],\n "c": "\\"/*\\"",\n}');
    assert.deepStrictEqual(j, { a: 'x // y', b: [1, 2], c: '"/*"' });
});

test('file names resolve like the explorer: name, longest extension, language, default', () => {
    const { map } = build(svgTheme);
    const name = n => iconClass(map, n, 'file');
    const def = id => map.fileExtensions[id] || map.fileNames[id];
    assert.strictEqual(name('Package.JSON'), def('package.json'));
    assert.strictEqual(name('index.d.ts'), def('d.ts'));
    assert.strictEqual(name('app.ts'), def('ts'));
    assert.strictEqual(name('Main.java'), map.langExt.java);
    assert.strictEqual(name('Old.jav'), map.langExt.java);
    assert.strictEqual(name('Makefile'), map.langNames.makefile);
    assert.strictEqual(name('pom.xml'), map.file, 'language without an icon falls back to the default');
    assert.strictEqual(name('README'), map.file);
    assert.strictEqual(map.fileExtensions.missing, undefined, 'unknown definitions are dropped');
    assert.notStrictEqual(map.langExt.java, map.file);
});

test('folders use the expanded variants and fall back to the plain folder name', () => {
    const { map } = build(svgTheme);
    assert.strictEqual(iconClass(map, 'src', 'folderExpanded'), map.folderNamesExpanded.src);
    assert.strictEqual(iconClass(map, 'SRC', 'folder'), map.folderNames.src);
    assert.strictEqual(iconClass(map, 'test', 'folderExpanded'), map.folderNames.test);
    assert.strictEqual(iconClass(map, 'lib', 'folderExpanded'), map.folderExpanded);
    assert.strictEqual(iconClass(map, 'lib', 'folder'), map.folder);
});

test('the CSS holds one rule per used definition with the resolved URL', () => {
    const { map, css } = build(svgTheme);
    assert.match(css, new RegExp(`\\.${map.fileExtensions.ts}\\{background-image:url\\("https://res/icons/ts.svg"\\)\\}`));
    assert.doesNotMatch(css, /ts-light/);
    const light = build(svgTheme, { kind: 'light' });
    assert.match(light.css, /ts-light\.svg/);
});

test('font themes get a font face and glyph rules', () => {
    const { map, css } = build({
        fonts: [{ id: 'seti', src: [{ path: './seti.woff', format: 'woff' }], weight: 'normal', style: 'normal', size: '150%' }],
        iconDefinitions: {
            _default: { fontCharacter: '\\E023', fontColor: '#d4d7d6' },
            _ts: { fontCharacter: '\\E0A9', fontColor: '#519aba"><x', fontSize: '120%' },
        },
        file: '_default',
        fileExtensions: { ts: '_ts' },
    });
    assert.match(css, /@font-face\{font-family:"git4code-fi-0";src:url\("https:\/\/res\/seti.woff"\) format\("woff"\)/);
    assert.match(css, new RegExp(`\\.${map.file}::before\\{content:"\\\\E023";font-family:"git4code-fi-0";color:#d4d7d6;font-size:150%\\}`));
    assert.match(css, new RegExp(`\\.${map.fileExtensions.ts}::before\\{content:"\\\\E0A9";font-family:"git4code-fi-0";font-size:120%\\}`),
        'a color that is not a plain CSS value is dropped');
    assert.strictEqual(map.folder, undefined);
});

test('iconHtml uses the last path segment and falls back without a theme or icon', () => {
    setTheme(null);
    assert.strictEqual(iconHtml('a/b.ts', 'file', 'FB'), 'FB');
    const theme = build(svgTheme);
    setTheme(theme);
    assert.strictEqual(iconHtml('src/app/b.ts', 'file', 'FB'), `<span class="fi ${theme.map.fileExtensions.ts}"></span>`);
    assert.strictEqual(iconHtml('common/src', 'folder', 'FB'), `<span class="fi ${theme.map.folderNames.src}"></span>`);
    setTheme(build({ iconDefinitions: { f: { iconPath: 'f.svg' } }, file: 'f' }));
    assert.strictEqual(iconHtml('src', 'folder', 'FB'), 'FB', 'a theme without folder icons keeps the built-in one');
    setTheme(null);
});
