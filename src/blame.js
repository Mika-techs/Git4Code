'use strict';
// Annotate (git blame): a "date author" column before each line, the background colored by the commit's age
// (theme colors git4code.annotate.age1 .. age5, newest .. oldest) or by author (git4code.annotate.author1 .. 8).

const { execFile } = require('child_process');

// theme color ids (contributed in package.json, so themes and workbench.colorCustomizations can change them)
const AGE_COLORS = [1, 2, 3, 4, 5].map(i => `git4code.annotate.age${i}`);
const AUTHOR_COLORS = [1, 2, 3, 4, 5, 6, 7, 8].map(i => `git4code.annotate.author${i}`);
const TEXT = 'git4code.annotate.foreground';
const HIGHLIGHT = 'git4code.annotate.highlightBackground';
const UNCOMMITTED = '0000000000000000000000000000000000000000';


const DEFAULTS = {
    colorBy: 'age', // 'age' | 'author' | 'none'
    showDate: true,
    showAuthor: true,
    showRevision: false,
    showCommitNumber: false,
    dateFormat: 'short', // 'short' (dd.MM.yy) | 'relative'
    ignoreWhitespace: false,
    detectMovedWithinFile: false,
    detectMovedAcrossFiles: false,
};

/** Extra `git blame` flags for the options: -w, -M, -C. */
function blameFlags(opts) {
    const o = opts || {};
    const flags = [];
    if (o.ignoreWhitespace) {
        flags.push('-w');
    }
    if (o.detectMovedWithinFile) {
        flags.push('-M');
    }
    if (o.detectMovedAcrossFiles) {
        flags.push('-C');
    }
    return flags;
}

/** The `git blame` arguments: the working copy contents via stdin, or the file as of `opts.rev`. */
function blameArgs(file, opts) {
    const o = opts || {};
    const args = ['blame', '--porcelain', ...blameFlags(o)];
    if (o.rev) {
        args.push(o.rev, '--', file);
    } else {
        args.push('--contents', '-', '--', file);
    }
    return args;
}

function runGit(cwd, args, input) {
    return new Promise((resolve, reject) => {
        const child = execFile('git', args, {
            cwd, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' },
        }, (err, stdout, stderr) => {
            if (err) {
                reject(new Error((stderr || err.message).trim()));
            } else {
                resolve(stdout);
            }
        });
        // git may exit before reading stdin (errors, or a revision blame that never reads it): ignore EPIPE
        child.stdin.on('error', () => {});
        if (input === undefined) {
            child.stdin.end();
        } else {
            child.stdin.end(input);
        }
    });
}

/** Blames the unsaved `contents` of `file`, or (with `opts.rev`) the file as of that revision. */
async function blame(cwd, file, contents, opts) {
    const o = opts || {};
    return parsePorcelain(await runGit(cwd, blameArgs(file, o), o.rev ? undefined : contents));
}

/** The commits that touched the file up to `rev` (default HEAD), newest first; empty when there are none. */
async function fileHistory(cwd, file, rev) {
    try {
        const out = await runGit(cwd, ['log', '--follow', '--format=%H', rev || 'HEAD', '--', file]);
        return out.split('\n').filter(Boolean);
    } catch (e) {
        return [];
    }
}

/** "Commit Number": the position in the file history, the oldest commit is #1. */
function commitNumbers(historyNewestFirst) {
    const n = historyNewestFirst.length;
    return new Map(historyNewestFirst.map((h, i) => [h, n - i]));
}

/**
 * Where "Annotate Previous Revision" goes for a line of `hash` (`line` 0-based, optional: that line's source file,
 * which differs with -C): {rev, path} or null for the file's first commit.
 */
function previousRevision(result, hash, line) {
    const src = line !== undefined && result.sources && result.lines[line] === hash ? result.sources[line] : null;
    const c = src || result.commits.get(hash);
    if (!c || !c.previous) {
        return null;
    }
    return { rev: c.previous, path: c.previousPath };
}

/** Returns {lines: [hash per line, 0-based], origLines, sources, commits: Map hash -> info}. */
function parsePorcelain(out) {
    const commits = new Map();
    const lines = [];
    const origLines = []; // line number (1-based) of each line in the blamed commit's version of the file
    const sources = []; // per line {filename, previous, previousPath}: with -C one commit can come from several files
    let src = {};
    const rows = out.split('\n');
    let i = 0;
    while (i < rows.length) {
        const header = rows[i];
        const m = header.match(/^([0-9a-f]{40}) (\d+) (\d+)(?: (\d+))?$/);
        if (!m) {
            i++;
            continue;
        }
        const hash = m[1];
        const origLine = Number(m[2]);
        const finalLine = Number(m[3]);
        let info = commits.get(hash);
        if (!info) {
            info = { hash };
            commits.set(hash, info);
        }
        if (m[4] !== undefined) {
            src = {}; // a new group: filename/previous follow
        }
        i++;
        while (i < rows.length && !rows[i].startsWith('\t')) {
            const r = rows[i];
            const sp = r.indexOf(' ');
            const key = sp === -1 ? r : r.slice(0, sp);
            const val = sp === -1 ? '' : r.slice(sp + 1);
            switch (key) {
                case 'author': info.author = val; break;
                case 'author-mail': info.authorEmail = val.replace(/^<|>$/g, ''); break;
                case 'author-time': info.authorTime = Number(val); break;
                case 'committer': info.committer = val; break;
                case 'committer-time': info.committerTime = Number(val); break;
                case 'summary': info.summary = val; break;
                case 'previous': {
                    const p = val.indexOf(' ');
                    info.previous = val.slice(0, p);
                    info.previousPath = val.slice(p + 1);
                    src.previous = info.previous;
                    src.previousPath = info.previousPath;
                    break;
                }
                case 'filename': info.filename = val; src.filename = val; break;
            }
            i++;
        }
        i++; // the content line
        lines[finalLine - 1] = hash;
        origLines[finalLine - 1] = origLine;
        sources[finalLine - 1] = src;
    }
    return { lines, origLines, sources, commits };
}

/** Theme color id for a commit at rank 0 (newest) .. count-1 (oldest): one of five age steps. */
function ageColor(rank, count) {
    const step = count <= 1 ? 0 : Math.round((rank / (count - 1)) * (AGE_COLORS.length - 1));
    return AGE_COLORS[step];
}

/** The last name ("Ada Lovelace" -> "Lovelace"), a single name as it is. */
function shortAuthor(name) {
    const parts = (name || '').trim().split(/\s+/);
    return parts[parts.length - 1] || '';
}

function pad(n) {
    return n < 10 ? '0' + n : '' + n;
}

function shortDate(sec) {
    const d = new Date(sec * 1000);
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}`;
}

/** "3 months ago" for `sec` relative to `now` (both epoch seconds). */
function relativeDate(sec, now) {
    const d = Math.max(0, now - sec);
    const unit = (n, what) => `${n} ${what}${n === 1 ? '' : 's'} ago`;
    if (d < 60) {
        return 'just now';
    }
    if (d < 3600) {
        return unit(Math.floor(d / 60), 'minute');
    }
    if (d < 86400) {
        return unit(Math.floor(d / 3600), 'hour');
    }
    if (d < 7 * 86400) {
        return unit(Math.floor(d / 86400), 'day');
    }
    if (d < 30 * 86400) {
        return unit(Math.floor(d / (7 * 86400)), 'week');
    }
    if (d < 365 * 86400) {
        return unit(Math.floor(d / (30 * 86400)), 'month');
    }
    return unit(Math.floor(d / (365 * 86400)), 'year');
}

/** A stable color per author (by e-mail, else name), independent of the other commits in the file. */
function authorColor(key) {
    let h = 0x811c9dc5;
    const s = String(key || '').toLowerCase();
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return AUTHOR_COLORS[h % AUTHOR_COLORS.length];
}


/**
 * Per-line labels and colors for a blame result. `opts`: the DEFAULTS keys plus `numbers` (Map hash -> commit
 * number, see commitNumbers) and `now` (epoch seconds, for relative dates). Labels are at most `width` long (padded
 * with spaces when painted) and their columns line up; columns in this order: commit number, revision, date, author.
 */
function annotations(result, opts) {
    const o = { ...DEFAULTS, ...(opts || {}) };
    const now = o.now || Math.floor(Date.now() / 1000);
    const numbers = o.numbers || new Map();
    const committed = [...result.commits.values()].filter(c => c.hash !== UNCOMMITTED);
    const byAge = committed.slice().sort((a, b) => b.authorTime - a.authorTime);
    const rank = new Map(byAge.map((c, i) => [c.hash, i]));
    const authorWidth = Math.min(12, Math.max(4, ...committed.map(c => shortAuthor(c.author).length)));
    const cells = new Map(committed.map(c => {
        let author = shortAuthor(c.author);
        if (author.length > authorWidth) {
            author = author.slice(0, authorWidth - 1) + '…';
        }
        return [c.hash, {
            number: numbers.has(c.hash) ? '#' + numbers.get(c.hash) : '',
            revision: c.hash.slice(0, 8),
            date: o.dateFormat === 'relative' ? relativeDate(c.authorTime, now) : shortDate(c.authorTime),
            author,
        }];
    }));
    const columns = [];
    const add = (key, on) => {
        if (on) {
            columns.push({ key, width: Math.max(0, ...[...cells.values()].map(x => x[key].length)) });
        }
    };
    add('number', o.showCommitNumber);
    add('revision', o.showRevision);
    add('date', o.showDate);
    if (o.showAuthor) {
        columns.push({ key: 'author', width: authorWidth });
    }
    const width = columns.reduce((sum, col) => sum + col.width, 0) + Math.max(0, columns.length - 1);
    const lines = result.lines.map(hash => {
        if (!hash || hash === UNCOMMITTED || !cells.has(hash)) {
            return { hash: null, label: '', color: null };
        }
        const cell = cells.get(hash);
        const label = columns.map(col => cell[col.key].padEnd(col.width, ' ')).join(' ').trimEnd();
        let color = null;
        if (o.colorBy === 'age') {
            color = ageColor(rank.get(hash), byAge.length);
        } else if (o.colorBy === 'author') {
            const c = result.commits.get(hash);
            color = authorColor(c.authorEmail || c.author);
        }
        return { hash, label, color };
    });
    return { lines, width };
}

module.exports = {
    blame, blameArgs, blameFlags, parsePorcelain, fileHistory, commitNumbers, previousRevision, ageColor, authorColor,
    relativeDate, shortAuthor, annotations, AGE_COLORS, AUTHOR_COLORS, DEFAULTS, TEXT, HIGHLIGHT, UNCOMMITTED,
};
