import { blockDelta } from "../turtling/parse.js"

const posToOffset = (state, pos) =>
    state.doc.line(pos.line + 1).from + pos.ch;

const offsetToPos = (state, offset) => {
    const line = state.doc.lineAt(offset);
    return { line: line.number - 1, ch: offset - line.from };
};

const structuralIndent = (doc, lineNumber) => {
    let depth = 0;
    for (let ln = 1; ln <= lineNumber; ln++) {
        depth += blockDelta(doc.line(ln).text);
    }
    return Math.max(0, depth) * 2;
};

const transform = (view, range, text, _origin = null) => {
    const state = view.state;
    const from = posToOffset(state, range.from);
    const to   = range.to ? posToOffset(state, range.to) : from;
    view.dispatch({ changes: { from, to, insert: text } });

    const newOffset = from + text.length;
    return { from: range.from, to: offsetToPos(view.state, newOffset) };
};

const flash = (view, range, cm6) => {
    if (!view || !range || !cm6) return;
    const { EditorSelection, EditorView } = cm6;
    const endOffset = posToOffset(view.state, range.to);
    view.dispatch({
        selection: EditorSelection.cursor(endOffset),
        effects: EditorView.scrollIntoView(endOffset, { y: 'nearest' }),
    });

    requestAnimationFrame(() => {
        const state    = view.state;
        const fromLine = range.from.line;
        const toLine   = range.to.line;
        for (let ln = fromLine; ln <= toLine; ln++) {
            try {
                const lineDoc = state.doc.line(ln + 1);
                const at      = view.domAtPos(lineDoc.from);
                const node    = at.node.nodeType === 3 ? at.node.parentElement : at.node;
                const el      = node?.closest?.('.cm-line');
                if (el) el.animate(
                    [{ backgroundColor: 'rgba(255, 255, 255, 0.24)' }, { backgroundColor: '' }],
                    { duration: 700, easing: 'ease-out' }
                );
            } catch (_) {  }
        }
    });
};

const getContext = (view) => {
    const state = view.state;
    const cursorOffset = state.selection.main.head;
    const lineInfo     = state.doc.lineAt(cursorOffset);
    const line         = lineInfo.text;
    const lineNum      = lineInfo.number - 1;
    const ch           = cursorOffset - lineInfo.from;
    const indent       = line.match(/^(\s*)/)[1].length;
    const structIndent = structuralIndent(state.doc, lineInfo.number);

    const selFrom     = state.selection.main.from;
    const selTo       = state.selection.main.to;
    const selFromLine = state.doc.lineAt(selFrom);
    const selToLine   = state.doc.lineAt(selTo);

    return {
        view,
        cursor: { line: lineNum, ch },
        line,
        indent,
        structIndent,
        selection: {
            from: { line: selFromLine.number - 1, ch: selFrom - selFromLine.from },
            to:   { line: selToLine.number   - 1, ch: selTo   - selToLine.from   },
            text: state.sliceDoc(selFrom, selTo),
        }
    };
};

const commands = {

    undo: (view, _instruction, cm6) => cm6.undo(view),

    cmd: (view, { command: cmd, args = [], batch = true }, cm6) => {
        const { view: v, cursor, line, indent, structIndent } = getContext(view);
        const argText    = formatArgs(args || [], cmd);
        const currentCmd = line.trim().split(" ")[0];

        if (cmd === "let" && argText) {
            const n = (currentCmd === cmd && batch) ? indent : structIndent;
            if (currentCmd === cmd && batch) {
                const range = transform(v,
                    { from: { line: cursor.line, ch: 0 }, to: { line: cursor.line, ch: line.length } },
                    padBlock(argText, n));
                flash(v, range, cm6);
            } else {
                const range = transform(v, { from: { line: cursor.line, ch: line.length } },
                    `\n${padBlock(argText, n)}`);
                flash(v, { from: { line: cursor.line + 1, ch: 0 }, to: range.to }, cm6);
            }
            return;
        }

        if (currentCmd === cmd && batch) {
            const newText = "".padEnd(indent) + cmd + argText;
            const range = transform(v,
                { from: { line: cursor.line, ch: 0 }, to: { line: cursor.line, ch: line.length } },
                newText);
            flash(v, range, cm6);
        } else if ((currentCmd === "lt" || currentCmd === "rt") && (cmd === "lt" || cmd === "rt") && batch) {
            const newText = "".padEnd(indent) + cmd + argText;
            const range = transform(v,
                { from: { line: cursor.line, ch: 0 }, to: { line: cursor.line, ch: line.length } },
                newText);
            flash(v, range, cm6);
        } else {
            const newText = `\n${"".padEnd(structIndent)}${cmd}${argText}`;
            const range = transform(v, { from: { line: cursor.line, ch: line.length } }, newText);
            flash(v, { from: { line: cursor.line + 1, ch: 0 }, to: range.to }, cm6);
        }
    },

    ctrl: (view, { control: ctrl, args = [] }, cm6) => {
        const { view: v, selection, structIndent } = getContext(view);
        const { EditorSelection } = cm6;
        const state = v.state;

        const argText = formatArgs(args, ctrl) || " 1";

        const hasSelection = selection.text.trim().length > 0;
        let lines = [];
        let fullSel = selection;

        if (hasSelection) {
            const fromLine = selection.from.line;
            let toLine = selection.to.line;

            if (selection.to.ch === 0 && toLine > fromLine) toLine--;

            for (let ln = fromLine; ln <= toLine; ln++) {
                const text = state.doc.line(ln + 1).text;
                if (text.trim()) lines.push(text);
            }

            const lastLineInfo = state.doc.line(toLine + 1);
            fullSel = {
                from: { line: fromLine, ch: 0 },
                to:   { line: toLine, ch: lastLineInfo.text.length },
                text: state.sliceDoc(state.doc.line(fromLine + 1).from, lastLineInfo.to),
            };
        }

        const hasBody = lines.length > 0;
        const baseIndent = hasBody
            ? " ".repeat(Math.min(...lines.map(l => l.match(/^(\s*)/)[1].length)))
            : " ".repeat(structIndent);

        const structure = hasBody
            ? [`${baseIndent}${ctrl}${argText} do`,
               lines.map(l => "  " + l).join('\n'),
               `${baseIndent}end`]
            : [`${baseIndent}${ctrl}${argText} do`,
               `${baseIndent}end`];

        if (ctrl === "def") {
            structure.push(`${argText}`.trim());
        }

        let wrapped = structure.join('\n');
        if (!hasSelection) wrapped = "\n" + wrapped;

        const range = transform(v, fullSel, wrapped);

        if (hasBody) {
            flash(v, range, cm6);

            const targetLine = range.to.line - (ctrl === "def" ? 2 : 1);
            if (targetLine >= 0) {
                const lineInfo = view.state.doc.line(targetLine + 1);
                const pos = Math.min(lineInfo.from + 100, lineInfo.to);
                view.dispatch({ selection: EditorSelection.cursor(pos) });
            }
        } else {

            const doLine = range.from.line + 1;
            const lineInfo = view.state.doc.line(doLine + 1);
            view.dispatch({ selection: EditorSelection.cursor(lineInfo.to) });
            flash(v, range, cm6);
        }
        view.focus();
    },
};

const formatArgs = (args = [], cmd) => {
    if (cmd === "let") {
        const [name, attr, eq, num] = args;
        if (name && attr && eq) {
            const rest = num === 0 || (num !== undefined && num !== "") ? String(num) : "";
            return `let ${name}\nlet ${name}.${attr}${eq}${rest}`;
        }
        return "";
    }
    return args.reduce((acc, arg) => arg ? `${acc} ${arg}` : acc, "");
};

const padBlock = (text, n) =>
    text.split("\n").map((line) => "".padEnd(n) + line).join("\n");

const execute = (view, instruction, cm6) => {
    try {
        if (instruction.command === "undo") return commands.undo(view, instruction, cm6);
        if (instruction.command)            return commands.cmd(view, instruction, cm6);
        if (instruction.control)            return commands.ctrl(view, instruction, cm6);
    } catch (error) {
        console.error("Operation failed:", error);
    }
};

export { execute, commands, transform, flash, getContext, structuralIndent, formatArgs };
