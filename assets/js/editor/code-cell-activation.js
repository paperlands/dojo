import { findProse, cellAt, kindleCell } from "./plang-mode.js";

export const peerLineAt = (peerLine, lines) =>
    Number.isInteger(peerLine) && peerLine >= 1 && peerLine <= lines ? peerLine : null;

const keyOf = (cell) => (cell ? cell.open : null);

const MARKS = Object.freeze({
    active: 'active',
    inactive: 'inactive',
    peerCell: 'peerCell',
    peerLine: 'peerLine',
});

const heldAnchor = (prev, changes, doc) => {
    if (!prev) return null;
    if (prev.anchor != null && changes) {
        const at = changes.mapPos(prev.anchor, 1);
        return at <= doc.length ? doc.lineAt(at).number : null;
    }
    return prev.held ? prev.held.open : null;
};

const anchorOf = (doc, cell) => (cell ? doc.line(cell.open).from : null);

export function stepActivation(prev, facts) {
    const { docChanged, selectionChanged, doc, headLine, peerLine = null, changes = null } = facts;

    if (!prev || docChanged) {
        const { cells, meadows } = findProse(doc);
        const held = heldAnchor(prev, changes, doc);
        const active = kindleCell(cells, meadows, headLine, held, !prev);
        return {
            cells, meadows, anchor: anchorOf(doc, active), held: active, peerLine,
        };
    }

    if (selectionChanged || peerLine !== prev.peerLine) {
        const active = kindleCell(prev.cells, prev.meadows, headLine, keyOf(prev.held), false);
        const key = keyOf(active);

        if (key === keyOf(prev.held) && peerLine === prev.peerLine) return prev;
        return {
            cells: prev.cells, meadows: prev.meadows, anchor: anchorOf(doc, active), held: active, peerLine,
        };
    }

    return prev;
}

let peerCell = null;

export function setPeerCell(view, line) {
    if (!view || view.destroyed || !peerCell) return;
    view.dispatch({ effects: peerCell.of(line ?? null) });
}

export const paintStats = { ranges: 0, plan: 0 };

const sortedByFrom = (ranges) => {
    for (let i = 1; i < ranges.length; i++) if (ranges[i].from < ranges[i - 1].from) return false;
    return true;
};

export function paintPlan(doc, cells, active, peerLine, ranges) {

    const ordered = sortedByFrom(ranges) ? ranges : [...ranges].sort((a, b) => a.from - b.from);
    const marks = new Map();
    const peerAt = peerLineAt(peerLine, doc.lines);
    const peerIn = peerAt == null ? null : cellAt(cells, peerAt);
    const add = (line, mark) => {
        const found = marks.get(line);
        if (found) found.push(mark);
        else marks.set(line, [mark]);
    };

    let cell = 0;
    const spans = [];
    for (const range of ordered) {
        const from = doc.lineAt(range.from).number;
        const to = doc.lineAt(range.to).number;
        spans.push(from, to);
        for (let line = from; line <= to; line++) {
            while (cell < cells.length && cells[cell].end < line) cell++;
            if (cell >= cells.length) break;
            if (cells[cell].open > line) continue;
            add(line, cells[cell] === active ? MARKS.active : MARKS.inactive);
            if (cells[cell] === peerIn) add(line, MARKS.peerCell);
        }
        if (cell >= cells.length && peerAt == null) break;
    }

    let seen = false;
    for (let i = 0; i < spans.length; i += 2) if (peerAt != null && peerAt >= spans[i] && peerAt <= spans[i + 1]) seen = true;
    if (seen) add(peerAt, MARKS.peerLine);

    return Array.from(marks, ([line, mark]) => ({ line, marks: mark }))
        .sort((a, b) => a.line - b.line);
}

export const createCodeCellActivationExtension = (cm6) => {
    const { StateField, StateEffect, Decoration, ViewPlugin } = cm6;

    peerCell ??= StateEffect.define();

    const LINE = {
        [MARKS.inactive]: Decoration.line({ class: 'cm-cell-inactive' }),
        [MARKS.active]:   Decoration.line({ class: 'cm-cell-kindled' }),
        [MARKS.peerCell]: Decoration.line({ class: 'cm-peer-cell' }),
        [MARKS.peerLine]: Decoration.line({ class: 'cm-peer-line' }),
    };

    const facts = (state, docChanged, selectionChanged, peerLine, changes = null) => ({
        docChanged, selectionChanged, peerLine, changes,
        doc:      state.doc,
        headLine: state.doc.lineAt(state.selection.main.head).number,
    });

    const field = StateField.define({
        create:  (state)    => stepActivation(null, facts(state, true, false, null)),
        update:  (prev, tr) => {
            let peerLine = prev.peerLine ?? null;
            for (const e of tr.effects) if (e.is(peerCell)) peerLine = e.value ?? null;

            return stepActivation(prev,
                facts(tr.state, tr.docChanged, !!tr.selection, peerLine, tr.docChanged ? tr.changes : null));
        },
    });

    const paint = (view) => {
        const v = view.state.field(field, false);
        if (!v) return Decoration.none;
        const ranges = [];

        const drawn = view.visibleRanges.length ? view.visibleRanges : [view.viewport];
        const plan = paintPlan(view.state.doc, v.cells, v.held, v.peerLine, drawn);
        for (const { line, marks } of plan) {
            const at = view.state.doc.line(line).from;
            for (const mark of marks) ranges.push(LINE[mark].range(at));
        }
        paintStats.ranges = ranges.length;
        paintStats.plan = plan.length;

        return Decoration.set(ranges, true);
    };

    const painter = ViewPlugin.fromClass(class {
        constructor(view) { this.decorations = paint(view); }
        update(update) {
            const before = update.startState.field(field);
            const after = update.state.field(field);

            if (update.docChanged || update.selectionSet || update.viewportChanged || update.geometryChanged || before !== after) {
                this.decorations = paint(update.view);
            }
        }
    }, { decorations: (plugin) => plugin.decorations });

    return [field, painter];
};
