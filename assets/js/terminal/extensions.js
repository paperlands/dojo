import { createPlangExtensions } from "../editor/plang-mode.js"
import { createIndentGuidesExtension } from "../editor/indent-guides.js"
import { createDoEndMatchingExtension } from "../editor/do-end-matching.js"
import { createCodeCellActivationExtension } from "../editor/code-cell-activation.js"
import { createDiagnosticsExtension } from "../editor/diagnostics.js"
import { temporal } from "../utils/temporal.js"

function blockCaret({ EditorView, Decoration, WidgetType, ViewPlugin }) {
    if (!Intl.Segmenter || globalThis.matchMedia?.('(forced-colors: active)').matches) return []
    const graphemes = new Intl.Segmenter()
    const ink = Decoration.mark({ class: 'cm-block-caret' })
    class EndCell extends WidgetType {
        toDOM(view) {
            const cell = view.dom.ownerDocument.createElement('span')
            cell.className = 'cm-block-caret cm-block-end'
            cell.setAttribute('aria-hidden', 'true')
            return cell
        }
    }
    const end = Decoration.widget({ widget: new EndCell(), side: 1 })

    const cells = EditorView.decorations.compute(['doc', 'selection'], ({ doc, selection }) => {
        const { empty, head } = selection.main
        if (!empty) return Decoration.none
        const line = doc.lineAt(head)
        if (head === line.to) return Decoration.set([end.range(head)])
        const { index, segment } = graphemes.segment(line.text).containing(head - line.from)
        const from = line.from + index
        return Decoration.set([ink.range(from, from + segment.length)])
    })

    const blink = ViewPlugin.fromClass(class {
        constructor(view) {
            this.host = view.scrollDOM
            this.wait = temporal.quiet(() => this.host.classList.add('cm-caret-idle'), 600)
            if (view.hasFocus && view.state.selection.main.empty) this.wait()
        }
        update({ view, docChanged, selectionSet, focusChanged }) {
            if (!docChanged && !selectionSet && !focusChanged) return
            this.host.classList.remove('cm-caret-idle')
            if (view.hasFocus && view.state.selection.main.empty) this.wait()
            else this.wait.cancel()
        }
        destroy() {
            this.wait.cancel()
            this.host.classList.remove('cm-caret-idle')
        }
    })
    return [cells, blink]
}

export const buildExtensions = (cm6, {
    onDocChange,
    onSelectionChange,
    onLineNumber,
    gutterMark,
    leadingExtensions,
    onSwitchNext,
    onSwitchPrev,
    onToggleComment,
    onLitLink,
} = {}) => {
    const {
        EditorView,
        EditorSelection,
        keymap,
        lineNumbers,
        highlightActiveLine,
        foldGutter,
        bracketMatching,
        history,
        defaultKeymap,
        historyKeymap,
        indentWithTab,
        indentOnInput,
        Compartment,
        syntaxHighlighting,
        defaultHighlightStyle,
        gutter,
    } = cm6;

    const themeCompartment = new Compartment();
    const langCompartment = new Compartment();
    const mergeCompartment = new Compartment();

    const selectLineEdge = forward => ({ state: { doc, selection }, dispatch }) => {
        const edge = line => forward ? line.to : line.from;
        const ranges = selection.ranges.map(({ anchor, head }) => {
            const line = doc.lineAt(head);
            const adjacent = line.number + (forward ? 1 : -1);
            const target = head === edge(line) && adjacent >= 1 && adjacent <= doc.lines
                ? edge(doc.line(adjacent))
                : edge(line);
            return EditorSelection.range(anchor, target);
        });
        dispatch({ selection: EditorSelection.create(ranges, selection.mainIndex), userEvent: 'select', scrollIntoView: true });
        return true;
    };

    const extensions = [

        EditorView.theme({
            '&': { height: '100%' },
            '.cm-scroller': { overflow: 'auto' },
        }),

        blockCaret(cm6),
        ...(gutterMark ?? [lineNumbers()]),
        highlightActiveLine(),
        foldGutter({ openText: '▾', closedText: '▸' }),
        bracketMatching(),
        indentOnInput(),
        history(),
        EditorView.lineWrapping,

        EditorView.scrollMargins.of(() => ({ bottom: 32 })),

        EditorView.domEventHandlers({
            mousedown: (event, view) => {
                if (!onLitLink || event.button !== 0) return false;
                const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
                if (pos == null) return false;
                const line = view.state.doc.lineAt(pos);
                const col = pos - line.from;
                const re = /\[\[([^\]\[]+)\]\]/g;
                let m;
                while ((m = re.exec(line.text))) {
                    if (col >= m.index && col <= m.index + m[0].length) {
                        event.preventDefault();
                        onLitLink(m[1].trim());
                        return true;
                    }
                }
                return false;
            },
        }),

        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),

        ...createDiagnosticsExtension(cm6),

        gutter({
            domEventHandlers: {
                mousedown: (view, line) => {
                    view.focus();
                    view.dispatch({ selection: EditorSelection.range(line.from, line.to), userEvent: "select.gutter" });
                    return true;
                }
            }
        }),

        ...(leadingExtensions ?? []),

        keymap.of([
            ...(onLineNumber ? [{ key: 'Alt-Enter', run: view =>
                onLineNumber(view, view.state.doc.lineAt(view.state.selection.main.head).number),
            }] : []),
            { key: 'Ctrl-Shift-ArrowUp', run: selectLineEdge(false) },
            { key: 'Ctrl-Shift-ArrowDown', run: selectLineEdge(true) },
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
            { key: 'Ctrl-/', run: (view) => { onToggleComment?.(view); return true; } },
            { key: 'Ctrl-.', run: () => { onSwitchNext?.(); return true; } },
            { key: 'Ctrl-,', run: () => { onSwitchPrev?.(); return true; } },
        ]),

        EditorView.updateListener.of((update) => {
            if (update.docChanged) onDocChange?.(update.state.doc.toString(), update.changes, update.startState?.doc)
            if (!update.selectionSet || !onSelectionChange) return
            const selected = update.transactions.findLast(tr => tr.selection != null)
            if (selected) {
                const { selection, doc } = update.state
                const reader = selected.newDoc === doc && selected.isUserEvent("select")
                const lineChanged = reader && !update.docChanged &&
                    doc.lineAt(update.startState.selection.main.head).number !== doc.lineAt(selection.main.head).number
                const intent = selected.isUserEvent("inspect.step") ? "inspect" : "passive"
                onSelectionChange({ selection, doc, docChanged: update.docChanged, reader, lineChanged, intent })
            }
        }),

        EditorView.contentAttributes.of({
            autocorrect: 'off',
            autocapitalize: 'none',
            spellcheck: 'false',
        }),

        createIndentGuidesExtension(cm6),
        createDoEndMatchingExtension(cm6),
        createCodeCellActivationExtension(cm6),

        themeCompartment.of([]),
        langCompartment.of([]),
        mergeCompartment.of([]),
    ];

    const compartments = { theme: themeCompartment, lang: langCompartment, merge: mergeCompartment };

    return { extensions, compartments };
};

export const reapplyCompartments = (view, compartments, cm6, themeKey, themes) => {
    const effects = [
        compartments.lang.reconfigure(createPlangExtensions(cm6)),
    ];
    if (themeKey && themes[themeKey]) {
        effects.push(compartments.theme.reconfigure(themes[themeKey](cm6)));
    }
    view.dispatch({ effects });
};
