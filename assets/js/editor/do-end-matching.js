import { blockDelta, DO, END } from "../turtling/parse.js"

export const createDoEndMatchingExtension = (cm6) => {
    const { StateField, Decoration, EditorView, RangeSetBuilder } = cm6;

    const matchMark    = Decoration.mark({ class: 'cm-matchingBracket' });
    const nonmatchMark = Decoration.mark({ class: 'cm-nonmatchingBracket' });
    const blockLine    = Decoration.line({ class: 'cm-matched-block' });

    const keywordAt = (state, pos) => {
        const line   = state.doc.lineAt(pos);
        const text   = line.text;
        const ch     = pos - line.from;
        const isWord = (c) => /[a-zA-Z_]/.test(c ?? '');

        let at = (!isWord(text[ch]) && isWord(text[ch - 1])) ? ch - 1 : ch;

        if (!isWord(text[at])) return null;
        let start = at, end = at;
        while (start > 0 && isWord(text[start - 1])) start--;
        while (end < text.length && isWord(text[end])) end++;

        const word = text.slice(start, end);
        if (word !== DO && word !== END) return null;
        return { word, from: line.from + start, to: line.from + end, lineNum: line.number };
    };

    const lastDoOffset = (lineText) => {
        const re = /\bdo\b/g;
        let pos = -1, m;
        while ((m = re.exec(lineText)) !== null) pos = m.index;
        return pos;
    };

    const compute = (state) => {
        const at = keywordAt(state, state.selection.main.head);
        if (!at) return Decoration.none;
        const { word, from, to, lineNum } = at;
        const lines = state.doc.lines;

        const buildMatch = (doFrom, doTo, endFrom, endTo, doLineNum, endLineNum) => {
            const b = new RangeSetBuilder();

            for (let ln = doLineNum; ln <= endLineNum; ln++) {
                const l = state.doc.line(ln);
                b.add(l.from, l.from, blockLine);
                if (ln === doLineNum)  b.add(doFrom, doTo, matchMark);
                if (ln === endLineNum) b.add(endFrom, endTo, matchMark);
            }
            return b.finish();
        };

        if (word === DO) {
            let depth = 1;
            for (let ln = lineNum + 1; ln <= lines; ln++) {
                const next = state.doc.line(ln);
                const d = blockDelta(next.text);
                if (d === 0) continue;
                depth += d;
                if (depth === 0) {
                    const endIndent = next.text.search(/\S/);
                    return buildMatch(from, to, next.from + endIndent, next.from + endIndent + END.length, lineNum, ln);
                }
            }
        } else {
            let depth = 1;
            for (let ln = lineNum - 1; ln >= 1; ln--) {
                const prev = state.doc.line(ln);
                const d = blockDelta(prev.text);
                if (d === 0) continue;

                depth -= d;
                if (depth === 0) {
                    const doPos = lastDoOffset(prev.text);
                    if (doPos < 0) continue;
                    return buildMatch(prev.from + doPos, prev.from + doPos + DO.length, from, to, ln, lineNum);
                }
            }
        }

        const b = new RangeSetBuilder();
        b.add(from, to, nonmatchMark);
        return b.finish();
    };

    return StateField.define({
        create: (state) => compute(state),
        update: (deco, tr) => (tr.docChanged || tr.selection) ? compute(tr.state) : deco,
        provide: (f) => EditorView.decorations.from(f),
    });
};
