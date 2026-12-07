'use strict';
// Command history for the Console view. Plain Node, no VS Code API, so it can be tested on its own.
const path = require('path');

const MAX_ENTRIES = 500;
const MAX_OUTPUT = 20000; // characters kept per stream

function clip(s) {
    if (s == null) {
        return '';
    }
    const str = Buffer.isBuffer(s) ? s.toString('utf8') : String(s);
    return str.length > MAX_OUTPUT ? str.slice(0, MAX_OUTPUT) + `\n… (${str.length - MAX_OUTPUT} more characters)` : str;
}

function quoteArg(a) {
    const s = String(a);
    if (s === '') {
        return "''";
    }
    // control characters (format separators) shown escaped, so the line stays readable
    const vis = s.replace(/[\x00-\x1f]/g, c => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));
    return /^[\w@%+=:,./{}^~-]+$/.test(vis) ? vis : `'${vis.replace(/'/g, "'\\''")}'`;
}

function commandLine(args) {
    return ['git', ...args].map(quoteArg).join(' ');
}

/** Ring buffer of commands, fed by git.events; works whether or not the view is open. */
class CommandLog {
    constructor(max) {
        this.max = max || MAX_ENTRIES;
        this.entries = [];
        this.byId = new Map();
    }

    /** Returns the entry that was added or updated. */
    add(e) {
        if (e.phase === 'start') {
            const entry = {
                id: e.id,
                time: e.start,
                cwd: e.cwd,
                repo: e.cwd ? path.basename(e.cwd) : '',
                command: commandLine(e.args),
                running: true,
            };
            this.entries.push(entry);
            this.byId.set(e.id, entry);
            while (this.entries.length > this.max) {
                this.byId.delete(this.entries.shift().id);
            }
            return entry;
        }
        const entry = this.byId.get(e.id);
        if (!entry) {
            return null;
        }
        entry.running = false;
        entry.duration = e.end - e.start;
        entry.code = e.code;
        entry.ok = e.ok !== undefined ? e.ok : e.code === 0;
        entry.stdout = clip(e.stdout);
        entry.stderr = clip(e.stderr);
        return entry;
    }

    clear() {
        this.entries = [];
        this.byId.clear();
    }
}

module.exports = { CommandLog, commandLine, quoteArg, MAX_ENTRIES };
