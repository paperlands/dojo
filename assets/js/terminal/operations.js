import { blockDelta } from "../turtling/parse.js"
import { applyControlWrap } from "../turtling/forms.js"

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
        const { EditorSelection, EditorView } = cm6;
        const state = view.state;
        const main = state.selection.main;
        const wrapped = applyControlWrap(
            state.doc.toString(),
            { from: main.from, to: main.to },
            ctrl,
            args
        );
        if (!wrapped) return;

        view.dispatch({
            changes: { from: wrapped.from, to: wrapped.to, insert: wrapped.insert },
            selection: EditorSelection.cursor(wrapped.cursorOffset),
        });
        flash(view, {
            from: { line: wrapped.flashFromLine, ch: 0 },
            to: { line: wrapped.flashToLine, ch: 0 },
        }, cm6);
        view.dispatch({
            selection: EditorSelection.cursor(wrapped.cursorOffset),
            effects: EditorView.scrollIntoView(wrapped.cursorOffset, { y: 'nearest' }),
        });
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

export { execute, commands, transform, flash, getContext, formatArgs };
