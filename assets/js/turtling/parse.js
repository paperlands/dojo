import { ASTNode } from "./ast.js"
import { parseProperty, parseSupport, propertyOf } from "./laws/authored.js"
import { linearForm } from "./laws/linear.js"
import { getOperator } from "./mafs/operators.js"
import { Lexer } from "./mafs/lexer.js"
import { Parser as ExprParser } from "./mafs/parse.js"
import { ReadingParser } from "./mafs/parse.js"

export class ParserState {
    constructor(lines, locateArguments = false) {
        this.lines = lines;
        this.locateArguments = locateArguments;
        this.argumentSites = null;
        this.pos = 0;
        this.len = lines.length;
        this.last = null;
    }

    hasMore() {
        return this.pos < this.len;
    }

    next() {
        this.last = this.lines[this.pos++];
        return this.last;
    }
}

export const END = 'end';
export const DO = 'do';
const COMMENT = '#';

export const MEADOW_MARK = '###';
export const CELL_MARK = '```';

export const HEADLINE = /^[ \t]*(\*+)\s+(\S.*)$/;
export const MEADOW_FENCE = /^[ \t]*###[ \t]*$/;
export const CELL_OPEN = /^[ \t]*```/;
export const CELL_CLOSE = /^[ \t]*```[ \t]*$/;
export const CELL_PROBE = /^[ \t]*```/m;

const lineText = (s) => {
    const t = s ?? '';
    return t.charCodeAt(t.length - 1) === 13 ? t.slice(0, -1) : t;
};

export const SYMBOL = {
    meadow:   0,
    tickBare: 1,
    tickInfo: 2,
    headline: 3,
    text:     4,
};

export function symbolOf(text) {
    let i = 0;
    const n = text.length;
    while (i < n && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) i++;
    switch (text.charCodeAt(i)) {
        case 35: return MEADOW_FENCE.test(text) ? SYMBOL.meadow : SYMBOL.text;
        case 96: return CELL_CLOSE.test(text) ? SYMBOL.tickBare
                      : CELL_OPEN.test(text) ? SYMBOL.tickInfo : SYMBOL.text;
        case 42: return HEADLINE.test(text) ? SYMBOL.headline : SYMBOL.text;
        default: return SYMBOL.text;
    }
}

const kindOf = (s) => (s == null ? SYMBOL.text : symbolOf(lineText(s)));
export const isMeadowFence = (s) => kindOf(s) === SYMBOL.meadow;
export const isCellOpen = (s) => {
    const k = kindOf(s);
    return k === SYMBOL.tickBare || k === SYMBOL.tickInfo;
};
export const isCellClose = (s) => kindOf(s) === SYMBOL.tickBare;

const splitComment = (raw) => {
    let quote = null
    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i]
        if (quote) {
            if (ch === '\\') { i++; continue }
            if (ch === quote) quote = null
            continue
        }
        if (ch === '"' || ch === "'") {
            quote = ch
            continue
        }
        if (ch === COMMENT) return [raw.slice(0, i).trimEnd(), raw.slice(i + 1)]
    }
    return [raw, undefined]
};

const CLOSERS = { '"': '"', "'": "'", '[': ']', '(': ')' };
const OPENS_BRACKET = { '[': 1, '(': 1 };

const BLOCK_KW = { for: 1, loop: 1, def: 1, draw: 1, when: 1, as: 1 };

const splitCodeStatements = (code) => (code.includes('end') ? code.replace(/\bend\b(?!$)/g, 'end\n') : code).split('\n');

const statementBlockDelta = (code) => {
    const t = code.trim();
    if (/^end\b/.test(t)) return -1;
    if (/\bdo\s*$/.test(t)) return 1;
    return 0;
};

export function blockDelta(lineText) {
    const [code] = splitComment(lineText ?? '');
    return statementBlockDelta(code);
}

export function blockMarker(text) {
    const [code] = splitComment(text)
    const delta = statementBlockDelta(code)
    if (!delta) return null
    const word = delta > 0 ? DO : END
    const from = delta > 0 ? code.trimEnd().length - word.length : code.search(/\S/)
    return { word, from, to: from + word.length }
}

export function isBalancedBlockRange(lines, fromLine, toLine) {
    let depth = 0;
    for (let i = fromLine; i <= toLine; i++) {
        const [code] = splitComment(lines[i]);
        for (const part of splitCodeStatements(code)) {
            depth += statementBlockDelta(part);
            if (depth < 0) return false;
        }
    }
    return depth === 0;
}

export const ROLE = {
    meadowOpen:  'meadowOpen',
    meadowClose: 'meadowClose',
    cellOpen:    'cellOpen',
    cellClose:   'cellClose',
    headline:    'headline',
    prose:       'prose',
    code:        'code',
};

export const splitLines = (text) => String(text ?? '').split(/\r\n|\r|\n/);

export const PLACE = { out: 0, pending: 1, meadow: 2, cell: 3 };

const R = (role, next) => Object.freeze({ role, next });
const MACHINE = [
     [R(ROLE.meadowOpen, PLACE.pending), R(ROLE.code, PLACE.out), R(ROLE.code, PLACE.out), R(ROLE.code, PLACE.out), R(ROLE.code, PLACE.out)],
     [R(ROLE.meadowClose, PLACE.out), R(ROLE.cellOpen, PLACE.cell), R(ROLE.cellOpen, PLACE.cell), R(ROLE.headline, PLACE.meadow), R(ROLE.prose, PLACE.meadow)],
     [R(ROLE.meadowClose, PLACE.out), R(ROLE.cellOpen, PLACE.cell), R(ROLE.cellOpen, PLACE.cell), R(ROLE.headline, PLACE.meadow), R(ROLE.prose, PLACE.meadow)],
     [R(ROLE.meadowClose, PLACE.out), R(ROLE.cellClose, PLACE.meadow), R(ROLE.code, PLACE.cell), R(ROLE.code, PLACE.cell), R(ROLE.code, PLACE.cell)],
];

export const classifyLine = (place, text) => MACHINE[place][symbolOf(text)];

export function classify(lines, upto = Infinity) {
    const rows = [];
    const n = Math.min(lines?.length ?? 0, upto);
    let place = PLACE.out;

    for (let i = 0; i < n; i++) {
        const text = lineText(lines[i]);
        const line = i + 1;
        const prev = place;
        const step = classifyLine(place, text);
        place = step.next;

        if (step.role === ROLE.cellOpen) {
            rows.push({ line, text, role: step.role,
                        info: text.replace(CELL_OPEN, '').trim() || null });
        } else if (step.role === ROLE.headline) {
            const m = HEADLINE.exec(text);
            rows.push({ line, text, role: step.role, depth: m[1].length, title: m[2].trim() });
        } else if (prev === PLACE.cell && step.role === ROLE.meadowClose) {
            rows.push({ line, text, role: step.role, closesCell: true });
        } else {
            rows.push({ line, text, role: step.role });
        }
    }
    return rows;
}

function meadowNode(line) {
    const node = stamp(new ASTNode('Empty', '')
        .assign_meta('lit', line.meadow)
        .assign_meta('meadow', true)
        .assign_meta('meadowOpen', line.meadowOpen !== false)
        .assign_meta('meadowClose', line.meadowClose !== false), line);
    if (line.meadowCloseImplicit) node.assign_meta('meadowCloseImplicit', true);
    return node;
}

function cellFenceNode(line) {
    const node = stamp(new ASTNode('Empty', '').assign_meta('cellFence', true), line);
    if (line.info) node.assign_meta('info', line.info);
    if (line.implicit) node.assign_meta('implicit', true);
    if (line.meadowOpen) node.assign_meta('meadowOpen', true);
    if (line.meadowClose) node.assign_meta('meadowClose', true);
    if (line.meadowCloseImplicit) node.assign_meta('meadowCloseImplicit', true);
    return node;
}

function stamp(node, rec, endLine = null) {
    node.span = { line: rec.line ?? 0, endLine: endLine ?? rec.endLine ?? rec.line ?? 0 };
    return node;
}

function errorNode(rec, expected, found, children = []) {
    return stamp(new ASTNode('Error', rec.text, children, {
        expected,
        found,
        kind: 'parse',
    }), rec);
}

const attachComment = (node, comment) =>
    comment != null ? node.assign_meta('comment', comment) : node;

export function parseUnit(state) {
    const line = state.next();

    if (line.meadow !== undefined) return meadowNode(line);
    if (line.cellFence) return cellFenceNode(line);

    const tokens = tokenizeLine(line.text);
    const comment = line.comment;

    if (tokens.length === 1 && tokens[0].text === END) {
        return attachComment(errorNode(line, 'an open block to close', `'${END}'`), comment);
    }

    if (tokens.length === 0) {
        const node = stamp(new ASTNode('Empty', ''), line);
        attachComment(node, comment);
        return node;
    }

    const node = parseStatement(tokens, state, line);
    attachComment(node, comment);
    return node;
}

const PROVENANCE = Symbol('parse.provenance');

const revisions = new WeakMap();
const callUnits = new WeakMap();
const codeColumns = new WeakMap();

const arm = (units, source, locations) => {
    units[PROVENANCE] = { source, consumed: false };
    revisions.set(units, { document: { source, starts: null }, locations });
    return units;
};

export const provenanceOf = (ast) => ast?.[PROVENANCE];

function lineStarts(source) {
    const starts = [0];
    const breaks = /\r\n|\r|\n/g;
    while (breaks.test(source)) starts.push(breaks.lastIndex);
    return starts;
}

export function expressionSites(ast, node) {
    return revisions.get(ast)?.locations.get(callUnits.get(node))?.sites.get(node)?.terms
}

export function argumentRange(ast, call, index) {
    const revision = revisions.get(ast);
    const unit = revision?.locations.get(callUnits.get(call));
    const site = unit?.sites.get(call);
    const arg = Number.isSafeInteger(index) ? site?.args?.[index] : null;
    if (!arg) return null;
    const line = site.line + unit.delta, codeCol = site.col;
    const col = codeCol + arg.start, endCol = codeCol + arg.end;
    const document = revision.document;
    const starts = document.starts ??= lineStarts(document.source);
    const from = starts[line - 1] + col, to = starts[line - 1] + endCol;
    const args = call.type === 'Define' ? call.meta.args : call.children;
    const expression = call.type === 'When' || call.type === 'Loop' ? call.value : args[index]?.value ?? call.meta?.expr;
    if (document.source.slice(from, to) !== expression) return null;
    return Object.freeze({ line, col, endCol, from, to });
}

function rememberUnit(locations, unit, sites) {
    if (!sites) return;
    locations.set(unit, { sites, delta: 0 });
    for (const call of sites.keys()) callUnits.set(call, unit);
}

function locatedUnit(state, locations) {
    const unit = parseUnit(state);
    rememberUnit(locations, unit, state.argumentSites);
    state.argumentSites = null;
    return unit;
}

export function parseProgram(program, options) {
    const { lines } = tokenize(program);
    const locations = new WeakMap();
    const state = new ParserState(lines, true);
    state.equations = options?.equations === true
    const ast = [];

    while (state.hasMore()) ast.push(locatedUnit(state, locations));

    return arm(ast, program, locations);
}

const keyCache = new WeakMap();
const isOverlay = (k) => k === 'span' || k === 'comment' || k === 'endComment' || k === 'lit';

function writeKey(v) {
    if (v === null) return 'null';
    const t = typeof v;
    if (t === 'string') return JSON.stringify(v);
    if (t === 'number') return Number.isFinite(v) ? String(v) : 'null';
    if (t === 'bigint') return `${v}n`;
    if (t === 'boolean') return v ? 'true' : 'false';
    if (Array.isArray(v)) {
        let out = '[';
        for (let i = 0; i < v.length; i++) {
            if (i > 0) out += ',';
            const el = v[i];
            out += (el === undefined || typeof el === 'function' || typeof el === 'symbol') ? 'null' : writeKey(el);
        }
        return out + ']';
    }
    if (t === 'object') {
        const cached = keyCache.get(v);
        if (cached !== undefined) return cached;
        let out = '{';
        let first = true;
        for (const k in v) {
            if (!Object.hasOwn(v, k) || isOverlay(k)) continue;
            const val = v[k];
            if (val === undefined || typeof val === 'function' || typeof val === 'symbol') continue;
            if (!first) out += ',';
            first = false;
            out += JSON.stringify(k) + ':' + writeKey(val);
        }
        out += '}';
        keyCache.set(v, out);
        return out;
    }
    return 'undefined';
}

const contentKey = (node) => writeKey(node);

function sameContent(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
        return typeof a === 'number' && typeof b === 'number' && !Number.isFinite(a) && !Number.isFinite(b);
    }
    const aArr = Array.isArray(a);
    if (aArr !== Array.isArray(b)) return false;
    if (aArr) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (!sameContent(a[i], b[i])) return false;
        return true;
    }
    let countA = 0;
    for (const k in a) {
        if (!Object.hasOwn(a, k) || isOverlay(k)) continue;
        const va = a[k];
        if (va === undefined) continue;
        countA++;
        if (!Object.hasOwn(b, k) || b[k] === undefined || !sameContent(va, b[k])) return false;
    }
    let countB = 0;
    for (const k in b) {
        if (!Object.hasOwn(b, k) || isOverlay(k)) continue;
        if (b[k] !== undefined) countB++;
    }
    return countA === countB;
}

function adoptOverlay(prev, next, freshSites, adoptedSites) {
    const site = freshSites?.get(next);
    if (site) adoptedSites.set(prev, site);
    if (next.span) {
        if (prev.span) { prev.span.line = next.span.line; prev.span.endLine = next.span.endLine; }
        else prev.span = { line: next.span.line, endLine: next.span.endLine };
    }
    const pm = prev.meta, nm = next.meta;
    if (pm && nm) {

        if ('lit' in nm) pm.lit = nm.lit;

        delete pm.endComment; delete pm.comment;
        if (nm.endComment !== undefined) pm.endComment = nm.endComment;
        if (nm.comment !== undefined) pm.comment = nm.comment;
    }
    const pc = prev.children ?? [], nc = next.children ?? [];
    for (let i = 0; i < pc.length; i++) adoptOverlay(pc[i], nc[i], freshSites, adoptedSites);
}

const countNewlines = (s, from, to) => {
    let n = 0;
    for (let i = from; i < to; i++) {
        const c = s.charCodeAt(i);
        if (c === 10) n++;
        else if (c === 13) { n++; if (i + 1 < to && s.charCodeAt(i + 1) === 10) i++; }
    }
    return n;
};

const commonPrefix = (a, b) => {
    const n = Math.min(a.length, b.length);
    let i = 0;
    while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
    return i;
};

const commonSuffix = (a, b, floor) => {
    const n = Math.min(a.length, b.length) - floor;
    let i = 0;
    while (i < n && a.charCodeAt(a.length - 1 - i) === b.charCodeAt(b.length - 1 - i)) i++;
    return i;
};

const FENCE_LINE = /(?:^|[\r\n])[ \t]*(?:```|###)/;

const isBreak = (c) => c === 10 || c === 13;

const affectedLine = (s, from, to) => {
    let start = from;
    while (start > 0 && !isBreak(s.charCodeAt(start - 1))) start--;
    let end = to > from ? to - 1 : from;
    while (end < s.length && !isBreak(s.charCodeAt(end))) end++;
    return s.slice(start, end);
};

const affectsFence = (s, from, to) => {
    if (to > from) return FENCE_LINE.test(affectedLine(s, from, to));
    if (from > 0 && isBreak(s.charCodeAt(from - 1))) return false;
    return FENCE_LINE.test(affectedLine(s, from, from));
};

function shiftSpan(node, delta) {
    if (node.span) { node.span.line += delta; node.span.endLine += delta; }
    const kids = node.children;
    if (Array.isArray(kids)) for (let i = 0; i < kids.length; i++) shiftSpan(kids[i], delta);
}

function carryLocations(units, before, after, delta = 0) {
    for (const unit of units) {
        const loc = before.get(unit);
        if (loc) after.set(unit, delta ? { sites: loc.sites, delta: loc.delta + delta } : loc);
    }
}

function rangeView(ast, units) {
    const revision = revisions.get(ast);
    if (revision) {
        const locations = new WeakMap();
        carryLocations(units, revision.locations, locations);
        revisions.set(units, { document: revision.document, locations });
    }
    return units;
}

function reconcile(prevSlice, fresh, locations) {
    const pool = new Map();
    for (let i = 0; i < prevSlice.length; i++) {
        const key = contentKey(prevSlice[i]);
        const bucket = pool.get(key);
        if (bucket) bucket.push(i);
        else pool.set(key, [i]);
    }
    const next = new Map();
    let floor = 0;

    return fresh.map((node) => {
        const key = contentKey(node);
        const bucket = pool.get(key);
        if (!bucket) return node;
        let at = next.get(key) ?? 0;
        while (at < bucket.length && bucket[at] < floor) at++;
        if (at >= bucket.length) { next.set(key, at); return node; }
        const prev = prevSlice[bucket[at]];
        next.set(key, at + 1);
        floor = bucket[at] + 1;
        const freshSites = locations.get(node)?.sites;
        const adoptedSites = freshSites ? new Map() : null;
        adoptOverlay(prev, node, freshSites, adoptedSites);
        locations.delete(node);
        rememberUnit(locations, prev, adoptedSites);
        return prev;
    });
}

function meadowStart(prevAst, k) {
    for (let i = k; i >= 0; i--) {
        const meta = prevAst[i] && prevAst[i].meta;
        if (!meta) continue;
        if (meta.meadowOpen) return i;
        if (meta.meadowClose) {

            if (i < k) return k;

            for (let j = i; j >= 0; j--) {
                const m = prevAst[j] && prevAst[j].meta;
                if (m && m.meadowOpen) return j;
            }
            return k;
        }
    }
    return k;
}

function reparseConverged(text, prevText, prevAst) {
    const seen = provenanceOf(prevAst);
    if (!seen) return decline('unarmed');
    if (!prevAst.length) return decline('empty');

    if (seen.source !== prevText) return decline('foreign-source');

    for (const unit of prevAst) if (!unit.span) return decline('unstamped');

    const prefix = commonPrefix(prevText, text);
    const suffix = commonSuffix(prevText, text, prefix);
    if (!suffix) return decline('no-tail');

    if (affectsFence(prevText, prefix, prevText.length - suffix) ||
        affectsFence(text, prefix, text.length - suffix)) {
        return decline('fence');
    }

    const prevLines = countNewlines(prevText, 0, prevText.length) + 1;
    const nextLines = countNewlines(text, 0, text.length) + 1;
    const tailLines = countNewlines(text, text.length - suffix, text.length);
    const delta = nextLines - prevLines;

    const prevEdge = prevLines - tailLines;
    const fromLine = countNewlines(text, 0, prefix) + 1;

    let q = prevAst.length;
    for (let i = 0; i < prevAst.length; i++) if (prevAst[i].span.line > prevEdge) { q = i; break; }

    let k = prevAst.length;
    for (let i = 0; i < prevAst.length; i++) if (prevAst[i].span.endLine >= fromLine) { k = i; break; }
    k = meadowStart(prevAst, k);
    if (k >= prevAst.length) return decline('past-last-unit');

    while (k > 0 && prevAst[k - 1].span.line === prevAst[k].span.line) k--;
    if (k >= q) return decline('head-past-tail');

    const stopLine = q < prevAst.length ? prevAst[q].span.line + delta : nextLines + 1;

    const kept = prevAst.slice(q);
    const rawLines = text.split(/\r\n|\r|\n/);
    const restartLine = prevAst[k].span.line;
    const tokenizeEnd = kept.length > 1
        ? Math.min(rawLines.length, Math.max(kept[0].span.endLine, kept[1].span.line) + delta + 1)
        : rawLines.length;
    const lines = tokenizeRange(rawLines, restartLine - 1, tokenizeEnd,
                                stateAt(rawLines, restartLine)).lines;
    const locations = new WeakMap();
    const truncated = tokenizeEnd < rawLines.length;
    const state = new ParserState(lines, true);
    state.truncated = truncated;

    const middle = [];
    while (state.hasMore() && lines[state.pos].line < stopLine) middle.push(locatedUnit(state, locations));
    if (state.uncertain) return decline('peek');

    if (kept.length) {
        const at = lines[state.pos];
        if (!at || at.line !== stopLine) return decline('landing');
        const peek = new ParserState(lines);
        peek.pos = state.pos;
        peek.last = null;
        peek.truncated = truncated;
        const peeked = parseUnit(peek);
        if (peek.uncertain || !sameContent(peeked, kept[0])) return decline('peek');
    }
    if (delta) for (const unit of kept) shiftSpan(unit, delta);
    const head = reconcile(prevAst.slice(k, q), middle, locations);
    const prefixUnits = prevAst.slice(0, k);
    const before = revisions.get(prevAst).locations;
    carryLocations(prefixUnits, before, locations);
    carryLocations(kept, before, locations, delta);
    return arm(prefixUnits.concat(head, kept), text, locations);
}

const reparseCounts = { converged: 0, fallback: 0 };
const declines = Object.create(null);
const decline = (why) => { declines[why] = (declines[why] ?? 0) + 1; return null; };
export const reparseStats = () => ({ ...reparseCounts, declines: { ...declines } });
export const resetReparseStats = () => {
    reparseCounts.converged = 0; reparseCounts.fallback = 0;
    for (const k of Object.keys(declines)) delete declines[k];
};

export function reparseProgram(text, prevText, prevAst) {
    if (prevText == null || prevAst == null) return parseProgram(text);

    const cert = provenanceOf(prevAst);
    if (!cert) return decline('unarmed') ?? parseProgram(text);
    if (cert.consumed) return decline('spent') ?? parseProgram(text);
    if (cert.source !== prevText) return decline('foreign-source') ?? parseProgram(text);
    if (prevText === text) return prevAst;

    const converged = reparseConverged(text, prevText, prevAst);
    cert.consumed = true;
    if (converged) { reparseCounts.converged++; return converged; }

    reparseCounts.fallback++;

    const parsed = parseProgram(text);
    const { locations } = revisions.get(parsed);
    return arm(reconcile(prevAst, parsed, locations), text, locations);
}

const tokenize = (program) => tokenizeRange(program.split(/\r\n|\r|\n/), 0, Infinity, PLACE.out);

function codeRecords(raw, line) {
    const [code, comment] = splitComment(raw)
    const split = splitCodeStatements(code)
    const parts = split.map(p => p.trim()).filter(Boolean)
    const recs = (parts.length ? parts : ['']).map(text => ({ text, line }))
    if (split.length === 1) codeColumns.set(recs[0], code.length - code.trimStart().length)
    if (comment !== undefined) recs[recs.length - 1].comment = comment
    return recs
}

export function tokenizeRange(rawLines, from, to, state) {
    const n = Math.min(to, rawLines.length);
    const lines = [];
    const marks = [];
    let place = state;
    let i = from;
    let chunk = null;
    let cellOpen = false;

    const emit = (rec, at) => { marks.push(at); lines.push(rec); };

    const flush = (endIndex) => {
        if (!chunk) return;
        emit({ meadow: chunk.text.join('\n'), meadowOpen: chunk.mark === PLACE.pending,
               meadowClose: false, line: chunk.at + 1, endLine: endIndex }, chunk.mark);
        chunk = null;
    };

    const pushCode = (raw, line, at) => {
        for (const rec of codeRecords(raw, line)) emit(rec, at);
    };

    while (i < n) {
        const raw = rawLines[i];
        const step = MACHINE[place][symbolOf(lineText(raw))];
        const prev = place;
        place = step.next;

        if (step.role === ROLE.cellOpen) cellOpen = false;
        else if (prev === PLACE.cell) cellOpen = true;

        switch (step.role) {
            case ROLE.meadowOpen:
                break;

            case ROLE.meadowClose:
                flush(i);
                if (prev === PLACE.cell) {

                    emit({ cellFence: true, meadowOpen: false, meadowClose: false,
                           line: i, implicit: true }, prev);
                } else if (prev === PLACE.pending) {

                    emit({ meadow: '', meadowOpen: true, meadowClose: false, line: i }, PLACE.out);
                }
                if (lines.length) lines[lines.length - 1].meadowClose = true;
                break;

            case ROLE.cellOpen: {

                flush(i);
                const info = lineText(raw).replace(CELL_OPEN, '').trim();
                emit({ cellFence: true, meadowOpen: prev === PLACE.pending, meadowClose: false,
                       line: i + 1, info: info || undefined }, prev);
                break;
            }

            case ROLE.cellClose:
                flush(i);
                emit({ cellFence: true, meadowOpen: false, meadowClose: false, line: i + 1 }, prev);
                break;

            case ROLE.prose:
            case ROLE.headline:
                if (!chunk) chunk = { at: i, mark: prev, text: [] };
                chunk.text.push(raw);
                break;

            case ROLE.code:
                if (prev === PLACE.cell) {

                    pushCode(raw, i + 1, prev);
                } else {

                    const trimmed = raw.trim();
                    if (trimmed) pushCode(raw.trimEnd(), i + 1, prev);
                    else emit({ text: '', line: i + 1, blank: true }, prev);
                }
                break;
        }
        i++;
    }

    flush(n);
    if (n < rawLines.length) return { lines, marks, end: place };

    if (place === PLACE.cell && cellOpen) {
        emit({ cellFence: true, meadowOpen: false, meadowClose: false, line: n, implicit: true },
             PLACE.cell);
        place = PLACE.meadow;
    }
    if (place === PLACE.pending) {
        emit({ meadow: '', meadowOpen: true, meadowClose: false, line: n }, PLACE.out);
        place = PLACE.meadow;
    }
    if (place !== PLACE.out && lines.length) {
        lines[lines.length - 1].meadowClose = true;
        lines[lines.length - 1].meadowCloseImplicit = true;
    }
    return { lines, marks, end: place };
}

export function stateAt(rawLines, line) {
    let place = PLACE.out;
    const n = Math.min(rawLines.length, Math.max(0, line - 1));
    for (let i = 0; i < n; i++) place = MACHINE[place][symbolOf(lineText(rawLines[i]))].next;
    return place;
}

function tokenizeLine(code) {

    if (!code) return [];

    const tokens = [];
    const len = code.length;
    let start = 0;
    let i = 0;

    const stack = [];
    while (i < len) {
        const ch = code[i];
        if (stack.length === 0) {
            if (ch === ' ' || ch === '\t') {
                if (i > start) tokens.push({ text: code.slice(start, i), start, end: i });
                start = i + 1;
                i++;
                continue;
            }
            const closer = CLOSERS[ch];
            if (closer) stack.push(closer);
            i++;
        } else {
            const closer = stack[stack.length - 1];
            if (ch === closer) {
                stack.pop();
            } else if (CLOSERS[ch] && closer !== '"' && closer !== "'") {

                stack.push(CLOSERS[ch]);
            }
            i++;
        }
    }
    if (i > start) tokens.push({ text: code.slice(start, i), start, end: i });
    return tokens;
}

const chunkLexer = new Lexer()
function chunkTokens(chunk) {
    try { return chunkLexer.tokenize(chunk) } catch { return null }
}

function startsWithOperator(chunk) {
    const toks = chunkTokens(chunk)
    if (!toks || toks.length === 0 || toks[0].type !== 'OPERATOR') return false
    if (toks.length > 1 && getOperator(toks[0].value, 'prefix')) return false
    return true
}

function endsWithOperator(chunk) {
    const toks = chunkTokens(chunk)
    if (!toks || toks.length === 0) return false
    return toks[toks.length - 1].type === 'OPERATOR'
}

function bridgesAcross(left, right) {
    return endsWithOperator(left) || startsWithOperator(right)
}

function splitTopLevel(text) {
    const segments = []
    const stack = []
    let start = 0
    for (let i = 0; i < text.length; i++) {
        const ch = text[i], closer = stack.at(-1)
        if (ch === closer) stack.pop()
        else if (CLOSERS[ch] && closer !== '"' && closer !== "'") stack.push(CLOSERS[ch])
        else if (ch === ',' && stack.length === 0) {
            segments.push({ text: text.slice(start, i), start })
            start = i + 1
        }
    }
    segments.push({ text: text.slice(start), start })
    return segments
}

function argumentRuns(rawChunks, source) {
    const chunks = []
    for (const chunk of rawChunks) {
        const leading = /^,+/.exec(chunk.text)?.[0].length ?? 0
        const text = chunk.text.slice(leading).replace(/,+$/, '')
        if (!text) continue
        const start = chunk.start + leading
        chunks.push({ text, start, end: start + text.length })
    }
    const args = []
    for (let i = 0; i < chunks.length; i++) {
        const { start } = chunks[i]
        while (i + 1 < chunks.length && bridgesAcross(chunks[i].text, chunks[i + 1].text)) i++
        const { end } = chunks[i]
        args.push({ text: source.slice(start, end), start, end })
    }
    return args
}

const shiftToken = ({ text, start, end }, by) => ({ text, start: start + by, end: end + by })
const argumentChunks = (text, base = 0) => splitTopLevel(text).flatMap((part) =>
    argumentRuns(tokenizeLine(part.text), part.text).map((arg) => shiftToken(arg, base + part.start)))

export function readArguments(source) {
    return argumentRuns(tokenizeLine(source), source).map((arg) => arg.text)
}

export function figureArguments(expr, offset) {
    const tail = expr.slice(offset).trimStart()
    const base = expr.length - tail.length
    if (!tail.startsWith('[') || !tail.endsWith(']'))
        return argumentRuns(tokenizeLine(tail), tail).map(arg => shiftToken(arg, base))
    const inner = tail.slice(1, -1)
    if (!inner.trim()) return []
    return splitTopLevel(inner).map(part => {
        const text = part.text.trim()
        const start = base + 1 + part.start + part.text.length - part.text.trimStart().length
        return { text, start, end: start + text.length }
    })
}

const opensBlock = chunks => chunks.at(-1)?.text === DO && (
    BLOCK_KW[chunks[0].text] || (chunks[0].text === 'let' && /=\s*when\b/.test(chunks.map(c => c.text).join(' ')))
)
const opensBlockLine = (text) => {
    const raw = tokenizeLine(text ?? '');
    if (raw.length === 0) return false;
    const chunks = openHead(raw);
    return opensBlock(chunks);
};

export const isBrokenOpen = (node) =>
    node?.type === 'Error' && node.meta?.found !== 'end of program' && opensBlockLine(node.value);

export const isStrayEnd = (node) =>
    node?.type === 'Error' && node.meta?.expected === 'an open block to close' && node.meta?.found === `'${END}'`;

function hasOuterEnd(state, depth) {
    let rem = depth;
    let hitFence = false;
    for (let i = state.pos; i < state.len; i++) {
        const line = state.lines[i];
        if (line.meadow !== undefined) continue;
        if (line.cellFence) { hitFence = true; break; }
        const raw = tokenizeLine(line.text);
        if (raw.length === 0) continue;
        if (raw.length === 1 && raw[0].text === END) {
            rem--;
            if (rem === 0) return true;
            continue;
        }
        const chunks = openHead(raw);
        if (opensBlock(chunks)) rem++;
    }
    if (!hitFence && state.truncated) state.uncertain = true;
    return false;
}

function parseBlock(state, kind = null) {

    const prevKind = state.blockKind ?? null
    const prevDepth = state.blockDepth ?? 0
    state.blockKind = kind
    state.blockDepth = prevDepth + 1
    try { return parseBlockLines(state) } finally {
        state.blockKind = prevKind
        state.blockDepth = prevDepth
    }
}

function parseBlockLines(state) {
    const block = [];
    let brokenOpens = 0;

    while (state.hasMore()) {
        const line = state.next();

        if (line.meadow !== undefined) { block.push(meadowNode(line)); continue; }

        if (line.cellFence) { state.pos--; break; }

        const tokens = tokenizeLine(line.text);
        const comment = line.comment;

        if (tokens.length === 1 && tokens[0].text === END) {
            if (brokenOpens > 0 && hasOuterEnd(state, state.blockDepth)) {
                brokenOpens--;
                block.push(attachComment(errorNode(line, 'an open block to close', `'${END}'`), comment));
                continue;
            }
            return { block, terminated: true, endComment: comment };
        }

        if (tokens.length === 0) {
            const node = stamp(new ASTNode('Empty', ''), line);
            attachComment(node, comment);
            block.push(node);
            continue;
        }

        const node = parseStatement(tokens, state, line);
        attachComment(node, comment);
        if (isBrokenOpen(node)) brokenOpens++;
        block.push(node);
    }

    return { block, terminated: false };
}

const syntaxReader = new ExprParser()
function linearSyntax(sides, sites) {
    try {
        const reader = sites ? new ReadingParser() : syntaxReader
        const form = sides.map(side => reader.parse(side, { skipValidation: true }))
        if (!sites) return linearForm(form)
        const right = reader.tokens
        return linearForm(form, null, (node, index) => {
            const { tokens, spans } = reader.positions.get(node)
            const base = tokens === right ? sites.right : sites.left
            for (const { from, to } of spans) sites.terms.push({ index, from: base + from, to: base + to })
        })
    } catch { return null }
}
function measurementSyntax(left, right) {
    const measured = node => node.type === 'function' ||
        node.type === 'operand' && /\.[xyz]$/.test(node.value) || node.children.some(measured)
    try {
        return [left, right].map(side => syntaxReader.parse(side, { skipValidation: true })).some(measured)
    } catch { return false }
}
const parses = (expr) => {
    try { return syntaxReader.parse(expr, { skipValidation: true }) !== null } catch { return false }
}

const listed = (expr) => expr[0] === '[' || expr[0] === '('

// A touch head names one screen, read in either direction (`until` meets it, `when` stays on it).
const touchHead = (rest) => {
    const [first, group, ...tail] = rest
    if (!(first?.startsWith('touch(') || (first === 'touch' && group?.startsWith('(')))) return null
    const call = first === 'touch' && !tail.length ? `touch${group}` : rest.join(' ')
    const inner = /^touch\((.*)\)$/.exec(call)?.[1].trim()
    return !inner || !parses(inner) || tokenizeLine(call).length !== 1 ? { refused: true } : { inner }
}

function declarationOperator(source) {
    const stack = []
    for (let i = 0; i < source.length; i++) {
        const ch = source[i], closer = stack.at(-1)
        if (stack.length === 0 && '=<>≤≥'.includes(ch)) return i
        if (ch === closer) stack.pop()
        else if (CLOSERS[ch] && closer !== '"' && closer !== "'") stack.push(CLOSERS[ch])
    }
    return -1
}


const QUOTED_WORD = /^(?:'[^']*'|"[^"]*")$/
const names = (lhs) => /^[A-Za-z_][\w-]*$/.test(lhs) || QUOTED_WORD.test(lhs)
const PARAM_NAME = /^[A-Za-z_][\w-]*$/

const HEAD_OPEN = /^([A-Za-z_][\w-]*)([(\[][\s\S]*)$/

const groupInner = (text) => {
    const closer = text[0] === '(' ? ')' : ']'
    return text.at(-1) === closer ? text.slice(1, -1) : null
}

const openHead = (tokens) => {
    const head = HEAD_OPEN.exec(tokens[0]?.text)
    if (!head) return tokens
    const { start, end } = tokens[0]
    const edge = start + head[1].length
    const inner = groupInner(head[2])
    const args = inner === null ? [{ text: head[2], start: edge, end }] : argumentChunks(inner, edge + 1)
    return [{ text: head[1], start, end: edge }, ...args, ...tokens.slice(1)]
}

const spreadParams = (chunks) => {
    const inner = chunks.length === 1 ? groupInner(chunks[0].text) : null
    return inner === null ? chunks : argumentChunks(inner, chunks[0].start + 1)
}

export function statementHeads(text, calls) {
    const heads = []
    const records = codeRecords(text, 1)
    for (const rec of records) {
        if (!rec.text) continue
        if (rec.text === END) {
            heads.push(END)
            continue
        }
        const word = /^[A-Za-z_][\w-]*/.exec(rec.text)?.[0]
        if (word !== 'let' && !BLOCK_KW[word] && !calls.has(word)) continue
        const node = parseStatement(tokenizeLine(rec.text), { headOnly: true }, rec)
        if (node.type === 'Call' && !calls.has(node.value)) continue
        if (node.type !== 'Error') heads.push(node)
    }
    return { hasCode: Boolean(records[0].text), heads }
}

function parseStatement(rawTokens, state, rec) {
    const chunks = openHead(rawTokens)
    const tokens = chunks.map((chunk) => chunk.text)
    const kw = tokens[0];
    const len = tokens.length;

    function declaration() {
        if (len < 2) return errorNode(rec, "a name after 'let'", 'end of statement')

        const source = rawTokens[0].text === kw ? rec.text.slice(chunks[1].start) : tokens.slice(1).join(' ')
        const opAt = declarationOperator(source)
        const lhs = (opAt < 0 ? source : source.slice(0, opAt)).trim()
        let expr = opAt < 0 ? null : source.slice(opAt + 1).trim()
        if (opAt >= 0 && source[opAt] !== '=') {
            const token = source[opAt]
            const op = token === '≤' ? '<=' : token === '≥' ? '>=' : source.slice(opAt, opAt + 2)
            const dot = lhs.lastIndexOf('.')
            const target = lhs.slice(0, dot)
            const parsed = parseProperty(lhs.slice(dot + 1), op)
            if (dot < 1 || !names(target) || !parsed || !['<=', '>='].includes(op))
                return errorNode(rec, 'a coordinate or distance bound like A.x <= 10 or A.distance >= 0', source)
            if (token === '<' || token === '>') expr = source.slice(opAt + 2).trim()
            if (!expr || declarationOperator(expr) >= 0 || !parses(expr))
                return errorNode(rec, 'one expression after ' + op, expr || 'end of statement')
            return stamp(new ASTNode('Law', parsed.feature, [], { target, expr, ...parsed, op }), rec)
        }
        const named = /^(distance|length|tilt)\s*\(/.exec(lhs)?.[1]
        if (named || /\bdistance\s*\(/.test(lhs) && lhs.startsWith('(')) {
            let head
            try { head = syntaxReader.parse(lhs, { skipValidation: true }) } catch {}

            const coordOf = (c) => {

                if (c.type === 'literal' && Number.isFinite(c.value)) return c.value
                if (c.type === 'unary_operator' && (c.value === '-' || c.value === '+') &&
                    c.children.length === 1 && c.children[0].type === 'literal' &&
                    Number.isFinite(c.children[0].value)) {
                    const v = c.value === '-' ? -c.children[0].value : c.children[0].value
                    return v === 0 ? 0 : v
                }
                return null
            }
            const tupleOf = (n) => {
                const coords = n.children.map(coordOf)
                if (coords.some((c) => c === null)) return null
                if (coords.length === 2) return [coords[0], coords[1], 0]
                return coords.length === 3 ? coords : null
            }
            const subjectOf = (n) => {
                if (n.type === 'string') return JSON.stringify(n.value)
                if (n.type === 'operand') {
                    if (n.value === 'origin' && named !== 'tilt') return { framed: [0, 0, 0] }
                    return /^[A-Za-z_][\w-]*$/.test(n.value) ? n.value : null
                }
                if (n.type === 'point') { const t = tupleOf(n); return t ? { framed: t } : null }
                if (n.type === 'vector') { const t = tupleOf(n); return t ? { relative: t } : null }
                return null
            }
            if (named === 'tilt') {
                const subjects = head?.type === 'function' && head.value === 'tilt' && head.children.map(subjectOf)
                if (subjects?.length !== 2 || subjects.some(s => typeof s !== 'string'))
                    return errorNode(rec, 'tilt(point, reference)', lhs)
                if (!expr || !parses(expr)) return errorNode(rec, 'an angle after =', expr ?? 'end of statement')
                return stamp(new ASTNode('Law', 'tilt', [], { subjects, expr }), rec)
            }
            const spanSum = head?.type === 'operator' && head.value === '+'
            const terms = (n) => n.type === 'operator' && n.value === '+' ? n.children.flatMap(terms) : [n]
            const distancePair = (n) => n.type === 'function' && n.value === 'distance' && n.children.length === 2
            const spans = spanSum ? terms(head) : null
            const route = head?.type === 'function' && head.value === 'length'
            const subjects = spanSum
                ? (spans.every(distancePair) ? spans.flatMap((span) => span.children.map(subjectOf)) : null)
                : (head && (route ? head.children.length >= 2 : distancePair(head)) ? head.children.map(subjectOf) : null)
            if (!subjects || subjects.some((s) => s == null)) {
                return errorNode(rec, 'distance(point, point), a sum of distances, or length(point, point, …)', lhs)
            }
            if (!expr || !parses(expr)) return errorNode(rec, route || spanSum ? 'a length expression after =' : 'a radius expression after =', expr ?? 'end of statement')
            const oneSpan = route && subjects.length === 2
            return stamp(new ASTNode('Law', spanSum || (route && !oneSpan) ? 'length' : 'distance', [], {
                subjects, expr, ...(spanSum ? { spanSum: true } : {}), ...(oneSpan ? { spelling: 'length' } : {}),
            }), rec)
        }
        if (opAt < 0 && tokens.length > 2) return errorNode(rec, "'=' after a name", tokens[2])
        if (expr === null) return stamp(new ASTNode('Existence', lhs), rec)
        if (!expr) return errorNode(rec, 'a value after =', 'end of statement')

        if (state.equations && !names(lhs) && parses(lhs)) {
            return stamp(new ASTNode('Equation', lhs, [], { expr }), rec)
        }
        if (expr === 'origin' && !lhs.endsWith('.facing')) expr = '(0, 0, 0)'
        const affineLhs = lhs.includes('.position') && !/^[A-Za-z_][\w-]*\.position$/.test(lhs)
            || lhs.startsWith('[') && expr.includes('.position')
        if (!names(lhs) && affineLhs) {
            const col = codeColumns.get(rec), start = chunks[1].start, eq = rec.text.indexOf('=')
            const sites = state.locateArguments && col != null
                ? { left: col + start, right: col + eq + 1, terms: [] } : null
            const affine = linearSyntax([rec.text.slice(start, eq), rec.text.slice(eq + 1)], sites)
            if (!affine) return errorNode(rec, 'an affine equality; scale a displacement like (B.position - A.position)/2, not a point', source)
            const law = stamp(new ASTNode('Law', 'affine', [], { ...affine, lhs, expr }), rec)
            if (sites) (state.argumentSites ??= new Map()).set(law, sites)
            return law
        }
        const dot = lhs.startsWith('"') ? lhs.lastIndexOf('.') : lhs.indexOf('.')
        const propertySlot = dot > 0 && names(lhs.slice(0, dot)) && /^\w+$/.test(lhs.slice(dot + 1))
        if (!names(lhs) && !propertySlot && declarationOperator(expr) < 0 && measurementSyntax(lhs, expr)) {
            return stamp(new ASTNode('Law', 'equation', [], { lhs, expr }), rec)
        }
        if (dot > 0) {
            const target = lhs.slice(0, dot)
            const property = lhs.slice(dot + 1)
            if (property === 'facing' && names(target)) {
                if (!parses(expr) && !names(expr)) return errorNode(rec, 'a point to face', expr)
                return stamp(new ASTNode('Law', 'facing', [], { target, lhs, expr }), rec)
            }
            if (property === 'turn' && PARAM_NAME.test(target)) {
                const terms = linearSyntax([expr])
                if (!terms) return errorNode(rec, 'a linear combination of turns, like (a.turn + b.turn)/2', expr)
                return stamp(new ASTNode('Law', 'turn', [], { ...terms, target, lhs, expr,
                    subjects: [target, ...terms.subjects] }), rec)
            }
            const parsed = parseProperty(property)
            if (parsed) {
                return stamp(new ASTNode('Law', parsed.feature, [], { target, expr, ...parsed }), rec)
            }
            return errorNode(rec, parseSupport(), lhs)
        }

        if (!names(lhs)) {
            return errorNode(rec, "a name after 'let'", lhs)
        }
        if (/^when\s/.test(expr)) {
            const head = tokenizeLine(expr)
            if (!QUOTED_WORD.test(head[1]?.text) || head.length > 4 ||
                (head.length === 4 && !PARAM_NAME.test(head[2].text)))
                return errorNode(rec, 'when "message" do or when "message" payload do', expr)
            const event = parseStatement(head, state, rec)
            if (event.type !== 'When') return event
            event.assign_meta('standing', true)
            const meta = event.meta.endComment == null ? {} : { endComment: event.meta.endComment }
            return stamp(new ASTNode('Ambient', lhs, [event], meta), rec, event.span.endLine)
        }
        if (listed(expr) && !parses(expr)) {
            return errorNode(rec, 'a quantity — (…) a coordinate or […] a vector', expr)
        }
        return stamp(new ASTNode('Declaration', lhs, [], { expr }), rec)
    }

    const located = (node, args) => {
        const col = codeColumns.get(rec);
        if (state.locateArguments && col != null && args.length)
            (state.argumentSites ??= new Map()).set(node, { line: rec.line, col, args });
        return node;
    }

    if (kw === 'let') {
        const node = declaration()
        const expr = node.meta?.expr
        if (!expr || (node.type !== 'Declaration' && (node.type !== 'Law' || node.value === 'affine')) ||
            !rec.text.endsWith(expr)) return node
        const end = rec.text.length
        return located(node, [{ start: end - expr.length, end }])
    }
    if (!BLOCK_KW[kw]) {
        const args = argumentRuns(chunks.slice(1), rec.text);
        const call = stamp(new ASTNode('Call', kw, args.map((arg) => new ASTNode('Argument', arg.text))), rec);
        return located(call, args);
    }

    const last = tokens[len - 1];
    if (last !== DO) {
        return errorNode(rec, `'do' to open '${kw}'`, last);
    }

    const blockNode = (make) => {
        if (state.headOnly) return stamp(make([]), rec)
        const { block, terminated, endComment } = parseBlock(state, kw);

        const endLine = state.last?.endLine ?? state.last?.line ?? rec.line;
        if (!terminated) {
            const err = errorNode(rec, `'end' to close '${kw}'`, 'end of program', block);
            err.span.endLine = endLine;
            return err;
        }
        const node = stamp(make(block), rec, endLine);

        if (endComment != null) node.assign_meta('endComment', endComment);
        return node;
    };

    if (kw === 'for' || kw === 'loop') {
        const head = tokens.slice(1, len - 1)
        if (kw === 'loop' && head[1] === 'in' && head[0] !== 'when' && head[0] !== 'until') {
            const path = head.slice(2).join(' ')
            if (!/^[A-Za-z_]\w*$/.test(head[0]) || head[0].startsWith('__') || !parses(path)) {
                return errorNode(rec, 'a name and a path in loop p in ink do', head.join(' '))
            }
            const loop = blockNode(block => new ASTNode('Loop', path, block, { visit: head[0] }))
            return loop.type === 'Loop' ? located(loop, [{ start: chunks[3].start, end: chunks.at(-2).end }]) : loop
        }
        if (kw === 'loop' && head[0] === 'until') {
            const expr = head.slice(1).join(' ')
            const touch = touchHead(head.slice(1))
            if (touch?.refused) return errorNode(rec, "one balanced touch(<a path>) after 'until'", expr || DO)
            if (touch) return blockNode((block) => new ASTNode('Loop', '', block, { touch: touch.inner, touchMode: 'until' }))
            if (!parses(expr)) return errorNode(rec, "a condition after 'until'", expr || DO)
            return blockNode((block) => new ASTNode('Loop', '', block, { until: expr }))
        }

        if (kw === 'loop' && head[0] === 'when') {
            const expr = head.slice(1).join(' ')
            if (/^['"]/.test(head[1] ?? '')) return errorNode(rec, "a fact after 'when' — an event belongs in the body", head[1])
            const touch = touchHead(head.slice(1))
            if (touch?.refused) return errorNode(rec, "one balanced touch(<a path>) after 'when'", expr || DO)
            if (touch) return blockNode((block) => new ASTNode('Loop', '', block, { touch: touch.inner, touchMode: 'while' }))
            if (!parses(expr)) return errorNode(rec, "a condition after 'when'", expr || DO)
            return blockNode((block) => new ASTNode('Loop', '', block, { while: expr }))
        }

        if (kw === 'loop' && head.length === 1 && head[0] === 'forever') {
            return blockNode((block) => new ASTNode('Loop', '', block))
        }

        if (head.length !== 1) {
            const wanted = kw === 'loop'
                ? `one count, 'p in <path>', 'forever', or 'until'/'when <fact>' after '${kw}'`
                : `one count after '${kw}'`
            return errorNode(rec, wanted, head.join(' ') || DO)
        }
        const loop = blockNode(block => new ASTNode('Loop', head[0], block))
        return loop.type === 'Loop' ? located(loop, [chunks[1]]) : loop
    }

    if (kw === 'def' || kw === 'draw') {
        const signature = openHead(chunks.slice(1));
        if (signature.length < 2) return errorNode(rec, `a name after '${kw}'`, DO);

        const name = signature[0].text;
        const params = spreadParams(signature.slice(1, -1));
        const stray = params.find(param => !PARAM_NAME.test(param.text))?.text;
        if (stray !== undefined) return errorNode(rec, 'a parameter name', stray);
        const args = params.map(param => new ASTNode('Argument', param.text));
        const definition = blockNode(block => new ASTNode('Define', name, block, { args }));
        return definition.type === 'Define' ? located(definition, params) : definition;
    }

    if (kw === 'when') {
        if (len < 3) return errorNode(rec, "a condition or event after 'when'", DO);
        const firstToken = tokens[1]
        const isEvent = /^['"]/.test(firstToken)

        if (isEvent) {

            const meta = { event: true }
            if (len > 3) meta.binding = tokens[2]
            return blockNode((block) => new ASTNode('When', firstToken, block, meta))
        } else {

            const start = chunks[1].start, end = chunks[len - 2].end
            const expr = rec.text.slice(start, end)
            const condition = blockNode(block => new ASTNode('When', expr, block))
            return condition.type === 'When' ? located(condition, [{ start, end }]) : condition
        }
    }

    if (kw === 'as') {
        if (len < 3) return errorNode(rec, "an assistant name after 'as'", DO);
        if (len > 4 || (len === 4 && (tokens[2] === 'with' || tokens[2] === 'in'))) {
            return errorNode(rec, "'as name do' or 'as name sheet do'", tokens.slice(2, -1).join(' '))
        }
        const meta = len === 4 ? { frame: tokens[2] } : {}
        return blockNode((block) => new ASTNode('Ambient', tokens[1], block, meta));
    }

    return errorNode(rec, 'a known block keyword', kw);
}

const spellSubject = (s) => typeof s === 'string' ? s
    : Array.isArray(s?.framed) ? `(${s.framed.join(', ')})`
        : Array.isArray(s?.relative) ? `[${s.relative.join(', ')}]`
            : String(s)
export function printAST(ast) {
    const out = [];

    function visit(node, depth) {
        const indent = depth ? '  '.repeat(depth) : '';

        const trail = (c) => (c != null ? ` #${c}` : '');
        const margin = trail(node.meta.comment);
        const endMargin = trail(node.meta.endComment);

        switch (node.type) {
            case 'Call': {
                const children = node.children;
                const len = children.length;

                if (len === 0) {
                    out.push(indent + node.value + margin);
                } else {
                    let args = children[0].value;
                    for (let i = 1; i < len; i++) {
                        args += ' ' + children[i].value;
                    }
                    out.push(indent + node.value + ' ' + args + margin);
                }
                break;
            }

            case 'Argument':
                return node.value;

            case 'Empty':
                if (node.meta.cellFence) {

                    if (node.meta.meadowOpen) out.push(indent + MEADOW_MARK);
                    if (!node.meta.implicit) out.push(indent + CELL_MARK + (node.meta.info ?? ''));
                    if (node.meta.meadowClose && !node.meta.meadowCloseImplicit) out.push(indent + MEADOW_MARK);
                } else if (node.meta.meadow) {

                    const interior = node.meta.meadowOpen === false && node.meta.meadowClose === false;
                    if (node.meta.meadowOpen !== false) out.push(indent + MEADOW_MARK);
                    if (node.meta.lit || (interior && node.meta.lit != null)) out.push(node.meta.lit);
                    if (node.meta.meadowClose !== false && !node.meta.meadowCloseImplicit) out.push(indent + MEADOW_MARK);
                } else if (node.meta.comment != null) {

                    out.push(indent + '#' + node.meta.comment);
                } else {
                    out.push(indent);
                }
                break;

            case 'Loop': {

                const head = node.meta?.visit != null ? ` ${node.meta.visit} in ${node.value}`
                    : node.meta?.touch != null
                    ? ` ${node.meta.touchMode === 'while' ? 'when' : 'until'} touch(${node.meta.touch})`
                    : node.meta?.until != null ? ` until ${node.meta.until}`
                    : node.meta?.while != null ? ` when ${node.meta.while}`
                    : node.value ? ` ${node.value}` : ' forever'
                out.push(`${indent}loop${head} do${margin}`);
                node.children.forEach(c => visit(c, depth + 1));
                out.push(indent + END + endMargin);
                break;
            }

            case 'When': {
                const binding = node.meta?.binding ? ` ${node.meta.binding}` : ''
                out.push(`${indent}when ${node.value}${binding} do${margin}`);
                node.children.forEach(c => visit(c, depth + 1));
                out.push(indent + END + endMargin);
                break;
            }

            case 'Define': {
                const args = node.meta.args || [];
                const len = args.length;
                let argStr = '';

                if (len > 0) {
                    argStr = args[0].value;
                    for (let i = 1; i < len; i++) {
                        argStr += ' ' + args[i].value;
                    }
                    argStr = ' ' + argStr;
                }

                out.push(`${indent}def ${node.value}${argStr} do${margin}`);
                node.children.forEach(c => visit(c, depth + 1));
                out.push(indent + END + endMargin);
                break;
            }

            case 'Ambient': {
                const mod = node.meta?.frame ? ` ${node.meta.frame}` : ''
                const event = node.children[0]
                if (event?.meta?.standing) {
                    const binding = event.meta.binding ? ` ${event.meta.binding}` : ''
                    out.push(`${indent}let ${node.value} = when ${event.value}${binding} do${margin}`)
                    event.children.forEach(c => visit(c, depth + 1))
                } else {
                    out.push(`${indent}as ${node.value}${mod} do${margin}`)
                    node.children.forEach(c => visit(c, depth + 1))
                }
                out.push(indent + END + endMargin)
                break
            }

            case 'Existence':

                out.push(`${indent}let ${node.value}${margin}`)
                break

            case 'Declaration':
                out.push(`${indent}let ${node.value}=${node.meta.expr}${margin}`)
                break

            case 'Law': {

                const subjects = node.meta.subjects
                if (node.meta.lhs) {
                    out.push(`${indent}let ${node.meta.lhs} = ${node.meta.expr}${margin}`)
                } else if (subjects) {
                    const args = subjects.map(spellSubject)
                    const lhs = node.meta.spanSum ? args.flatMap((a, i) => i % 2 ? [] : [`distance(${a}, ${args[i + 1]})`]).join(' + ')
                        : `${node.meta.spelling ?? node.value}(${args.join(', ')})`
                    out.push(`${indent}let ${lhs}=${node.meta.expr}${margin}`)
                } else {
                    out.push(`${indent}let ${node.meta.target}.${propertyOf(node.value, node.meta.axis)}${node.meta.op ?? '='}${node.meta.expr}${margin}`)
                }
                break
            }

            case 'Error': {

                out.push(indent + node.value + margin)
                node.children.forEach(c => visit(c, depth + 1))
                break
            }
        }
    }

    ast.forEach(node => visit(node, 0));
    return out.join('\n');
}

function openPhase(stack, depth, title, root) {
    while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
    const parent = stack[stack.length - 1] ?? root;
    parent.kids += 1;

    stack.push({ depth, title, idx: parent.kids, kids: 0, cells: 0 });
    return stack.map((s) => s.title);
}

export function outline(lines) {
    const meadows = [], cells = [], phases = [];
    const stack = [];

    const root = { kids: 0, cells: 0 };
    let inMeadow = false, mOpen = 0, open = 0, path = [], name = null, coord = [];
    const shut = (end, terminated) => cells.push({ open, end, terminated, path, name, coord });

    const rows = classify(lines);
    for (const row of rows) {
        switch (row.role) {
            case ROLE.meadowOpen:
                mOpen = row.line; inMeadow = true;
                break;
            case ROLE.meadowClose:

                if (row.closesCell) { shut(row.line - 1, false); open = 0; }
                meadows.push({ open: mOpen, end: row.line }); inMeadow = false;
                break;
            case ROLE.cellOpen: {
                open = row.line;
                path = stack.map((s) => s.title);

                name = row.info;
                const section = stack[stack.length - 1] ?? root;
                section.cells += 1;
                coord = [...stack.map((s) => s.idx), section.cells];
                break;
            }
            case ROLE.cellClose:
                shut(row.line, true); open = 0;
                break;
            case ROLE.headline:
                phases.push({ line: row.line, depth: row.depth, title: row.title,
                              path: openPhase(stack, row.depth, row.title, root) });
                break;

        }
    }

    const n = rows.length;
    if (open) shut(n, false);
    if (open || inMeadow) meadows.push({ open: mOpen, end: n });
    return { meadows, cells, phases };
}

export const feedsVocabulary = (sourcePath, targetPath) =>
    sourcePath.length < targetPath.length && sourcePath.every((t, i) => t === targetPath[i]);

export const dependentsOf = (cells, i) => {
    const out = [];
    for (let k = i + 1; k < (cells?.length ?? 0); k++) {
        if (feedsVocabulary(cells[i].path, cells[k].path)) out.push(k);
    }
    return out;
};

export { cellKey } from "./address.js";

export function outlineFromAst(ast) {
    return outline(splitLines(printAST(ast ?? [])));
}

export function phaseCells(ast, marks) {
    const nodes = ast ?? [];

    const cellMarks = (marks ?? outlineFromAst(nodes)).cells;
    const cells = [];
    let cur = null;
    const closeCell = (body) => {
        const mark = cellMarks[cells.length] ?? {};
        const path = mark.path ?? [];

        const vocabNodes = cells.filter((c) => feedsVocabulary(c.path, path))
                                .flatMap((c) => c.nodes);
        cells.push({
            code: printAST(body),
            vocab: vocabNodes.length ? printAST(vocabNodes) : null,
            nodes: rangeView(nodes, body),
            vocabNodes: vocabNodes.length ? rangeView(nodes, vocabNodes) : null,

            open: mark.open ?? null,
            end: mark.end ?? null,

            path,

            name: mark.name ?? null,
            coord: mark.coord ?? [],
        });
    };
    for (const node of nodes) {
        if (node?.meta?.cellFence) {
            if (cur) { closeCell(cur); cur = null; }
            else cur = [];
            continue;
        }
        if (cur) cur.push(node);
    }
    if (cur) closeCell(cur);
    return cells;
}

const PLACE_LIKE = /^\d+(\.\d+)*$/;

export function cellIdentities(cells) {
    const taken = new Set();
    return (cells ?? []).map(({ name, coord }) => {
        const chain = (coord ?? []).slice(0, -1);
        const place = (coord ?? []).join('.');
        const refuse = (why) => ({ id: place, name: null, named: false, collides: true, why });
        if (!name) return { id: place, name: null, named: false, collides: false, why: null };
        if (PLACE_LIKE.test(name)) return refuse('place');
        const id = [...chain, name].join('.');
        if (taken.has(id)) return refuse('duplicate');
        taken.add(id);
        return { id, name, named: true, collides: false, why: null };
    });
}

export function phaseAt(ast, line, marks) {
    const { phases } = marks ?? outlineFromAst(ast);
    let here = [];
    for (const s of phases) {
        if (s.line > (line ?? 0)) break;
        here = s.path;
    }
    return here;
}

export function cellAtLine(cells, line) {
    for (let i = 0; i < (cells?.length ?? 0); i++) {
        const c = cells[i];
        if (c.open == null) continue;
        if (line >= c.open && line <= (c.end ?? Infinity)) return i;
    }
    return null;
}

const printedHeight = (node) => printAST([node]).split('\n').length;

export function reflectPhase(ast, attend) {
    if (!ast || !attend || attend.line == null) return { commands: ast, attend: null };

    const here = phaseAt(ast, attend.line);
    const samePath = (p) => p.length === here.length && p.every((t, i) => t === here[i]);

    const shed = new Set();
    for (const cell of phaseCells(ast)) {
        if (samePath(cell.path)) continue;
        for (const node of cell.nodes) shed.add(node);
    }
    if (!shed.size) return { commands: ast, attend: { ...attend } };

    const commands = [];
    let cursor = 1;
    let dropped = 0;
    for (const node of ast) {
        const height = printedHeight(node);
        if (shed.has(node)) {
            if (cursor + height - 1 < attend.line) dropped += height;
        } else {
            commands.push(node);
        }
        cursor += height;
    }
    const shift = (n) => (n == null ? n : n - dropped);
    return {
        commands,
        attend: { ...attend, line: shift(attend.line), endLine: shift(attend.endLine) },
    };
}

export function stripCells(ast) {
    const out = [];
    let inCell = false;
    for (const node of ast ?? []) {
        if (node?.meta?.cellFence) { inCell = !inCell; out.push(node); continue; }
        if (!inCell) out.push(node);
    }
    return rangeView(ast, out);
}

export function collectErrors(ast) {
    const out = [];
    const walk = (list) => {
        let brokenOpens = 0;
        for (const node of list ?? []) {
            if (!node) continue;
            if (node.meta?.cellFence) { brokenOpens = 0; continue; }
            if (node.type === 'Error') {
                if (isStrayEnd(node) && brokenOpens > 0) {
                    brokenOpens--;
                    continue;
                }
                if (isBrokenOpen(node)) brokenOpens++;
                out.push({
                    message: `looking for ${node.meta?.expected ?? 'something'}, found ${node.meta?.found ?? 'something else'}`,
                    span: node.span ?? null,
                    expected: node.meta?.expected ?? null,
                    found: node.meta?.found ?? null,
                    kind: node.meta?.kind ?? 'parse',
                });
            }
            if (node.children?.length) walk(node.children);
        }
    };
    walk(ast);
    return out;
}
