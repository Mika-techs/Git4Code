'use strict';
// GIT_SEQUENCE_EDITOR for the log's history rewriting actions.
// Usage: node rebase-editor.js <git-rebase-todo>; the plan comes from the env variable GIT4CODE_PLAN, one of:
// - { order: [{ sha, action, msgFile? }] }   explicit todo, oldest first, written verbatim
//   (action: pick | edit | reword | squash | fixup | drop; msgFile sets the resulting commit message)
// - { drop: [sha], reword: {sha: msgFile}, squash: {target: sha, items: [sha], msgFile} }
// - { groupMessage: {sha: msgFile} }   keep git's todo (e.g. --autosquash order); the message of the commit
//   that results from <sha> and its following fixup/squash lines is set from msgFile
const fs = require('fs');

const ACTIONS = ['pick', 'edit', 'reword', 'squash', 'fixup', 'drop'];
const SHORT = { p: 'pick', e: 'edit', r: 'reword', s: 'squash', f: 'fixup', d: 'drop' };

function fullSha(abbrev, list) {
    return (list || []).find(s => s.startsWith(abbrev) || abbrev.startsWith(s));
}

function quote(file) {
    return `"${file.replace(/(["\\$`])/g, '\\$1')}"`;
}

function amend(msgFile) {
    return `exec git commit --amend --only --no-verify --allow-empty -F ${quote(msgFile)}`;
}

function parseLine(line) {
    const m = line.match(/^(pick|p|edit|e|reword|r|squash|s|fixup|f|drop|d)\s+(?:-[cC]\s+)?([0-9a-f]{4,})(\s.*)?$/);
    if (!m) {
        return { line };
    }
    return { line, action: SHORT[m[1]] || m[1], abbrev: m[2], rest: m[3] || '' };
}

/** Problems of an explicit order (oldest first), or null. */
function checkOrder(order) {
    if (!Array.isArray(order) || !order.length) {
        return 'Empty rebase plan.';
    }
    for (const o of order) {
        if (!ACTIONS.includes(o.action)) {
            return `Unknown action "${o.action}".`;
        }
    }
    const first = order.find(o => o.action !== 'drop');
    if (first && (first.action === 'squash' || first.action === 'fixup')) {
        return 'The first commit cannot be squashed or fixed up: there is no previous commit.';
    }
    return null;
}

function orderTodo(parsed, order) {
    const problem = checkOrder(order);
    if (problem) {
        throw new Error(problem);
    }
    const shas = order.map(o => o.sha);
    const inTodo = parsed.filter(p => p.abbrev);
    for (const p of inTodo) {
        if (!fullSha(p.abbrev, shas)) {
            throw new Error(`Commit ${p.abbrev} is missing in the rebase plan.`);
        }
    }
    for (const sha of shas) {
        if (!inTodo.some(p => sha.startsWith(p.abbrev) || p.abbrev.startsWith(sha))) {
            throw new Error(`Commit ${sha} is not part of the rebase.`);
        }
    }
    const out = [];
    for (const o of order) {
        const msg = o.msgFile;
        switch (o.action) {
            case 'pick':
                out.push(`pick ${o.sha}`);
                break;
            case 'reword':
                out.push(msg ? `pick ${o.sha}` : `reword ${o.sha}`);
                break;
            case 'edit':
                out.push(msg ? `pick ${o.sha}` : `edit ${o.sha}`);
                break;
            case 'squash':
                out.push(msg ? `fixup ${o.sha}` : `squash ${o.sha}`);
                break;
            case 'fixup':
                out.push(`fixup ${o.sha}`);
                break;
            case 'drop':
                out.push(`drop ${o.sha}`);
                break;
        }
        if (msg && o.action !== 'drop') {
            out.push(amend(msg));
        }
        if (msg && o.action === 'edit') {
            out.push('break');
        }
    }
    return out;
}

function groupMessageTodo(parsed, groupMessage) {
    const targets = Object.keys(groupMessage);
    const out = [];
    let pending = null;
    const flush = () => {
        if (pending) {
            out.push(amend(pending));
            pending = null;
        }
    };
    for (const p of parsed) {
        if (pending && p.abbrev && (p.action === 'fixup' || p.action === 'squash')) {
            out.push(`fixup ${p.abbrev}${p.rest}`); // the message comes from msgFile
            continue;
        }
        if (p.abbrev || (p.line.trim() && !p.line.startsWith('#'))) {
            flush();
        }
        out.push(p.line);
        const t = p.abbrev && fullSha(p.abbrev, targets);
        if (t) {
            pending = groupMessage[t];
        }
    }
    flush();
    return out;
}

function legacyTodo(parsed, plan) {
    const drop = plan.drop || [];
    const reword = plan.reword || {};
    const squash = plan.squash || null;
    const squashItems = squash ? squash.items : [];
    const all = [...drop, ...Object.keys(reword), ...(squash ? [squash.target, ...squashItems] : [])];
    const items = parsed.map(p => (p.abbrev && p.action === 'pick' ? Object.assign(p, { sha: fullSha(p.abbrev, all) }) : p));
    const moved = [];
    const result = [];
    for (const p of items) {
        if (p.sha && squashItems.includes(p.sha)) {
            moved.push(p);
            continue;
        }
        result.push(p);
    }
    const out = [];
    for (const p of result) {
        if (!p.sha) {
            out.push(p.line);
            continue;
        }
        if (drop.includes(p.sha)) {
            out.push(`drop ${p.abbrev}${p.rest}`);
            continue;
        }
        out.push(`pick ${p.abbrev}${p.rest}`);
        if (squash && p.sha === squash.target) {
            // items in their original (oldest first) order
            for (const m of moved) {
                out.push(`fixup ${m.abbrev}${m.rest}`);
            }
            out.push(amend(squash.msgFile));
        }
        if (reword[p.sha]) {
            out.push(amend(reword[p.sha]));
        }
    }
    return out;
}

/** The new todo text for the original todo text and a plan. Throws on an invalid plan. */
function buildTodo(text, plan) {
    const parsed = text.split('\n').map(parseLine);
    if (plan.order) {
        return orderTodo(parsed, plan.order).join('\n') + '\n';
    }
    if (plan.groupMessage) {
        return groupMessageTodo(parsed, plan.groupMessage).join('\n');
    }
    return legacyTodo(parsed, plan).join('\n');
}

if (require.main === module) {
    const todoFile = process.argv[2];
    const plan = JSON.parse(process.env.GIT4CODE_PLAN || '{}');
    try {
        fs.writeFileSync(todoFile, buildTodo(fs.readFileSync(todoFile, 'utf8'), plan));
    } catch (e) {
        process.stderr.write(`git4code: ${e.message}\n`);
        process.exit(1);
    }
}

module.exports = { buildTodo, checkOrder, ACTIONS };
