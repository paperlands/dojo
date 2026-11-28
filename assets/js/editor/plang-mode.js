import { outline, HEADLINE, MEADOW_FENCE, CELL_OPEN, CELL_CLOSE, DO, END } from "../turtling/parse.js";

const INDENT_UNIT = 2;

function wordSet(words) {
    const o = {};
    for (let i = 0; i < words.length; i++) o[words[i]] = true;
    return o;
}

const keywordList = [
    "draw",  "as", "def", "label", "erase", "goto", "do", "fw", "forward", "fd", "rt", "right", "dive", "roll",
    "hd", "hide", "grid", "shout",  "lt", "left", "show", "wait", "speed", "beColour", "color", "colour", "jmp", "jump", "fill",
    "jmpto", "jumpto", "faceto", "end", "ensure", "for", "when", "loop", "stop", "until", "forever", "bold", "fn", "let"
];

const keywords    = wordSet(keywordList);

const indentWords = wordSet([DO]);
const dedentWords = wordSet([END]);
const closing     = wordSet([")", "]", "}"]);

let curPunc = null;

function chain(newtok, stream, state) {
    state.tokenize.push(newtok);
    return newtok(stream, state);
}

function readQuoted(quote, style) {
    return function(stream, state) {
        let escaped = false, ch;
        while ((ch = stream.next()) != null) {
            if (ch === quote && !escaped) {
                state.tokenize.pop();
                break;
            }
            escaped = !escaped && ch === "\\";
        }
        return style;
    };
}

function tokenBase(stream, state) {

    if (stream.sol() && stream.match(MEADOW_FENCE)) {
        state.tokenize.push(readMeadow);
        return "lineComment";
    }
    if (stream.eatSpace()) return null;

    const ch = stream.next();
    if (ch === "`" || ch === "'" || ch === '"') {
        return chain(readQuoted(ch, "string"), stream, state);
    } else if (ch === "#") {

        if (stream.eol()) return "lineComment";
        state.marginFresh = true;
        state.tokenize.push(readMargin);
        return "lineComment";
    } else if (ch === "0") {
        if (stream.eat("x"))      stream.eatWhile(/[\da-fA-F]/);
        else if (stream.eat("b")) stream.eatWhile(/[01]/);
        else                      stream.eatWhile(/[0-7]/);
        return "number";
    } else if (/\d/.test(ch)) {
        stream.match(/^[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?[\d_]+)?/);
        return "number";
    } else if (/[a-zA-Z_\xa1-\uffff]/.test(ch)) {
        stream.eatWhile(/[\w\xa1-\uffff]/);
        stream.eat(/[?!]/);
        return "ident";
    } else if (/[()[\]{}\\;]/.test(ch)) {
        curPunc = ch;
        return null;
    } else if (ch === "-" && stream.eat(">")) {
        return "arrow";
    } else if (/[=+\-/*:.^%<>~|]/.test(ch)) {
        const more = stream.eatWhile(/[=+\-/*:.^%<>~|]/);
        if (ch === "." && !more) curPunc = ".";
        return "operator";
    }
    return null;
}

const PORTAL_RE = /\[\[([^\][]+)\](?:\[([^\]]*)\])?\]/g

const PORTAL_INLINE_RE = new RegExp(`^(?:${PORTAL_RE.source})`)

function litInline(stream, state, base = "comment") {
    if (stream.match(PORTAL_INLINE_RE)) return "link";
    if (stream.match(/^=[^=\s][^=]*=/, false)) {
        stream.next();
        state.inProseCode = true;
        state.tokenize.push(readProseCode);
        return "lineComment";
    }
    if (stream.match(/^\*[^*\s][^*]*\*/)) return "strong";
    if (stream.match(/^\/[^/\s][^/]*\//)) return "emphasis";
    stream.next();
    stream.eatWhile(/[^\[\]*/=]/);
    return base;
}

function readProseCode(stream, state) {
    if (stream.peek() === "=") {
        stream.next();
        state.tokenize.pop();
        state.inProseCode = false;
        return "lineComment";
    }
    if (stream.eol()) {
        state.tokenize.pop();
        state.inProseCode = false;
        return null;
    }
    return tokenBase(stream, state);
}

const PROSE_BLOCKS = [

    { spansLines: false, re: /^[ \t]*(\*+)[ \t]/,
      enter(stream)        { const m = stream.match(this.re); stream.skipToEnd();
                             return "heading" + Math.min(m[1].length, 6); } },

    { spansLines: false, re: /^[ \t]*\|[ \t]?/,
      enter(stream, state) { stream.match(this.re);
                             if (!stream.eol()) state.tokenize.push(readQuoteLine);
                             return "lineComment"; } },

    { spansLines: false, re: /^[ \t]*>[ \t]?/,
      enter(stream, state) { stream.match(this.re);
                             if (!stream.eol()) { state.inProseCode = true; state.tokenize.push(readSnippet); }
                             return "lineComment"; } },

    { spansLines: true,  re: CELL_OPEN,
      enter(stream, state) { stream.match(CELL_OPEN); state.tokenize.push(readCodeBlock);

                             if (!stream.eol()) state.tokenize.push(readCellName);
                             return "lineComment"; } },
];

function proseBlockAt(stream, allowSpanning) {
    for (const b of PROSE_BLOCKS) {
        if (b.spansLines && !allowSpanning) continue;
        if (stream.match(b.re, false)) return b;
    }
    return null;
}

function readMargin(stream, state) {
    if (stream.eol())      { state.tokenize.pop(); return null; }
    if (stream.eatSpace()) { if (stream.eol()) state.tokenize.pop(); return null; }
    if (state.marginFresh) {
        state.marginFresh = false;
        const b = proseBlockAt(stream, false);
        if (b) {
            state.tokenize.pop();
            return b.enter(stream, state);
        }
    }
    const style = litInline(stream, state);
    if (stream.eol()) state.tokenize.pop();
    return style;
}

function readQuoteLine(stream, state) {
    if (stream.eol())      { state.tokenize.pop(); return null; }
    if (stream.eatSpace()) { if (stream.eol()) state.tokenize.pop(); return null; }
    const style = litInline(stream, state, "quote");
    if (stream.eol()) state.tokenize.pop();
    return style;
}

function readSnippet(stream, state) {
    if (stream.eol()) { state.tokenize.pop(); state.inProseCode = false; return null; }
    const style = tokenBase(stream, state);
    if (stream.eol()) state.tokenize.pop();
    return style;
}

function readCodeBlock(stream, state) {
    if (stream.sol() && stream.match(CELL_CLOSE)) {
        state.tokenize.pop();
        return "lineComment";
    }

    if (stream.sol() && stream.match(MEADOW_FENCE, false)) {
        state.tokenize.pop();
        return tokenBase(stream, state);
    }
    return tokenBase(stream, state);
}

function readCellName(stream, state) {
    state.tokenize.pop();
    stream.eatSpace();
    if (stream.eol()) return null;
    stream.skipToEnd();
    return "labelName";
}

function readMeadow(stream, state) {
    state.inProseCode = false;
    if (stream.sol() && stream.match(MEADOW_FENCE)) {
        state.tokenize.pop();
        return "lineComment";
    }
    if (stream.sol()) {
        const b = proseBlockAt(stream, true);
        if (b) return b.enter(stream, state);
    }
    if (stream.eol())      return null;
    if (stream.eatSpace()) return null;
    return litInline(stream, state);
}

export const plangModeSpec = {
    name: "plang",

    startState() {
        return {
            tokenize:        [tokenBase],
            indented:        0,
            context:         { type: "top", indented: 0, blockIndent: false },
            continuedLine:   false,
            lastTok:         null,
            indentStack:     [],
            dedentPending:   false,
            lastIndent:      0,
            nestedBlockLevel: 0,
            inProseCode:     false,
            marginFresh:     false,
        };
    },

    token(stream, state) {
        curPunc = null;
        if (stream.sol()) {
            state.indented = stream.indentation();
            state.inProseCode = false;
        }

        const style   = state.tokenize[state.tokenize.length - 1](stream, state);
        let thisTok   = curPunc;
        let kwtype    = style;

        if (style === "ident") {
            const word = stream.current();

            kwtype = state.lastTok === "." ? "property"
                : keywords.propertyIsEnumerable(word) ? "keyword"
                : /^[A-Z]/.test(word)                 ? "tag"
                : state.lastTok === "def"             ? "def"
                : "variable";

            if (kwtype === "keyword") {
                thisTok = word;
                if (indentWords.propertyIsEnumerable(word)) {
                    state.nestedBlockLevel++;
                    state.indentStack.push(state.indented);
                    state.context = {
                        prev:        state.context,
                        type:        word,
                        indented:    state.indented,
                        blockIndent: true,
                    };
                    state.dedentPending = false;
                } else if (dedentWords.propertyIsEnumerable(word)) {
                    if (state.nestedBlockLevel > 0) state.nestedBlockLevel--;
                    state.lastIndent = state.indentStack.length > 0 ? state.indentStack.pop() : 0;
                    if (state.context && state.context.prev) state.context = state.context.prev;
                    state.dedentPending = true;
                    if (state.nestedBlockLevel === 0) state.dedentPending = false;
                }
            }
        }

        if (curPunc || (style && style !== "comment")) state.lastTok = thisTok;

        if (/[([{]/.test(curPunc)) {
            state.context = {
                prev:        state.context,
                type:        curPunc,
                indented:    state.indented,
                blockIndent: false,
            };
        } else if (/[)\]}]/.test(curPunc) && state.context.prev) {
            state.context = state.context.prev;
        }

        if (stream.eol()) state.continuedLine = (curPunc === "\\" || style === "operator");

        if (state.inProseCode) kwtype = kwtype ? kwtype + " monospace" : "monospace";

        return kwtype;
    },

    indent(state, textAfter) {
        const firstChar = textAfter && textAfter.charAt(0);
        const firstWord = textAfter && textAfter.match(/^\s*(\w+)/);

        const isDedent = (firstWord && dedentWords.propertyIsEnumerable(firstWord[1])) ||
                         (firstChar && closing.propertyIsEnumerable(firstChar));

        if (isDedent) {
            return state.indentStack.length > 0
                ? state.indentStack[state.indentStack.length - 1]
                : state.context.indented;
        }

        if (state.dedentPending) {
            state.dedentPending = false;
            return state.lastIndent;
        }

        if (state.continuedLine) return state.indented + INDENT_UNIT;
        if (state.context.blockIndent) return state.context.indented + INDENT_UNIT;

        return state.indented;
    },

    languageData: {

        indentOnInput: /^\s*(?:end|\})$/,
        commentTokens: { line: "#" },
    },
    lineComment: "#",
};

function indentFoldService(state, lineStart, lineEnd) {
    const line   = state.doc.lineAt(lineStart);
    const indent = line.text.search(/\S/);
    if (indent < 0) return null;

    let foldTo = -1;

    for (let i = lineEnd + 1; i < state.doc.length; ) {
        const next       = state.doc.lineAt(i);
        const nextIndent = next.text.search(/\S/);

        if (nextIndent < 0) {

            i = next.to + 1;
            continue;
        }

        if (nextIndent <= indent) {

                if (foldTo > lineEnd && nextIndent === indent && /^\s*end\b/.test(next.text)) {
                    foldTo = next.to;
                }
                break;
            }

        foldTo = next.to;
        i = next.to + 1;
    }

    return foldTo > lineEnd ? { from: lineEnd, to: foldTo } : null;
}

function litFoldService(state, lineStart, lineEnd) {
    const doc  = state.doc;
    const line = doc.lineAt(lineStart);
    if (!HEADLINE.test(line.text)) return null;

    const { phases, meadows } = findProse(doc);
    const i = phases.findIndex((s) => s.line === line.number);
    if (i === -1) return null;
    const self = phases[i];

    let end = null;
    for (let j = i + 1; j < phases.length; j++) {
        if (phases[j].depth <= self.depth) { end = phases[j].line - 1; break; }
    }
    if (end == null) {
        const m = meadows.find((mm) => self.line >= mm.open && self.line <= mm.end);
        end = m ? m.end - 1 : doc.lines;
    }

    const foldTo = end > line.number ? doc.line(end).to : -1;
    return foldTo > lineEnd ? { from: lineEnd, to: foldTo } : null;
}

const MARGIN_HEAD_RE = /#[ \t]*(\*+)[ \t]/;

const marginHeadDepth = (text) => { const m = MARGIN_HEAD_RE.exec(text); return m ? m[1].length : 0; };

export function marginOutlineFoldService(state, lineStart, lineEnd) {
    const doc   = state.doc;
    const line  = doc.lineAt(lineStart);
    const depth = marginHeadDepth(line.text);
    if (!depth) return null;

    const meadows = findMeadows(doc);
    if (inMeadowRange(meadows, line.number)) return null;

    const nextMeadow = meadows.find((m) => m.open > line.number)?.open ?? Infinity;
    let foldTo = -1;
    for (let n = line.number + 1; n <= doc.lines; n++) {
        if (n >= nextMeadow) break;
        const t = doc.line(n);
        const d = marginHeadDepth(t.text);
        if (d && d <= depth) break;
        foldTo = t.to;
    }
    return foldTo > lineEnd ? { from: lineEnd, to: foldTo } : null;
}

const proseMemo = new WeakMap();

export function findProse(doc) {
    let hit = proseMemo.get(doc);
    if (hit) return hit;
    const lines = [];
    for (let n = 1; n <= doc.lines; n++) lines.push(doc.line(n).text);
    hit = outline(lines);
    proseMemo.set(doc, hit);
    return hit;
}

export const findCells = (doc) => findProse(doc).cells;

export const cellAt = (cells, lineNo) => cells.find(c => lineNo >= c.open && lineNo <= c.end) || null;

const cellAtOpen = (cells, openLine) =>
    openLine == null ? null : (cells.find((c) => c.open === openLine) ?? null);

export const eyelineCell = (cells, topLine, bottomLine) => {
    const viewLines = bottomLine - topLine + 1;
    let above = null;
    for (const c of cells) {
        if (c.open < topLine) above = c;
        if (c.open > bottomLine) break;
        const seen = Math.min(c.end, bottomLine) - Math.max(c.open, topLine) + 1;
        if (seen * 2 >= c.end - c.open + 1) return c;
        if (seen * 2 >= viewLines) return c;
    }
    return above ?? cells[0] ?? null;
};

export const cellBodyEnd = (cell) => (cell.terminated ? cell.end - 1 : cell.end);

export function defaultAttend(doc) {
    const { cells, meadows } = findProse(doc)
    if (!cells.length || !isPageDoc(doc, meadows)) return null
    return doc.line(cells[0].open).to
}

const findMeadows = (doc) => findProse(doc).meadows;

export const inMeadowRange = (meadows, lineNo) =>
    meadows.some((m) => lineNo >= m.open && lineNo <= m.end);

export function kindleCell(cells, meadows, headLine, heldLine = null, first = false) {
    const here = cellAt(cells, headLine);
    if (here) return here;
    if (!inMeadowRange(meadows, headLine)) return null;
    if (heldLine != null) return cellAtOpen(cells, heldLine);
    return first ? (cells[0] ?? null) : null;
}

export function isPageDoc(doc, meadows) {
    let m = 0
    for (let n = 1; n <= doc.lines; n++) {
        while (m < meadows.length && meadows[m].end < n) m++
        const inMeadow = m < meadows.length && n >= meadows[m].open && n <= meadows[m].end
        if (!inMeadow && /\S/.test(doc.line(n).text)) return false
    }
    return true
}

export const isCellOpener = (doc, lineNo) => findCells(doc).some(c => c.open === lineNo);

export function codeCellFoldService(state, lineStart, lineEnd) {
    const doc  = state.doc;
    const cell = findCells(doc).find(c => c.open === doc.lineAt(lineStart).number);
    if (!cell) return null;
    const to = doc.line(cell.end).to;
    return to > lineEnd ? { from: lineEnd, to } : null;
}

export const createPlangExtensions = ({ StreamLanguage, foldService }) => [
    StreamLanguage.define(plangModeSpec),
    foldService.of(litFoldService),
    foldService.of(codeCellFoldService),
    foldService.of(marginOutlineFoldService),
    foldService.of(indentFoldService),
];
