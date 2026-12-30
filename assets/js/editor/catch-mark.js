export function createCatchMark({ Decoration, EditorView, StateEffect, StateField, GutterMarker, gutter }, choose) {
    if (![Decoration, EditorView, StateEffect, StateField, GutterMarker, gutter]
        .every(api => typeof api === 'function' || typeof api === 'object' && api != null)) {
        return { extension: [], paint() {} }
    }
    const set = StateEffect.define()
    const field = StateField.define({
        create: () => new Map(),
        update(marks, tr) {
            for (const effect of tr.effects) if (effect.is(set)) return effect.value
            return tr.docChanged && marks.size ? new Map() : marks
        },
        provide: field => EditorView.decorations.compute([field], state => {
            for (const [from, status] of state.field(field)) {
                if (status === 'hit') return Decoration.set([Decoration.line({ class: 'cm-catch-flash' }).range(from)])
            }
            return Decoration.none
        }),
    })
    class NumberMark extends GutterMarker {
        constructor(number, state) {
            super()
            this.number = number
            this.state = state
            this.elementClass = state ? `cm-catch-${state}` : ''
        }
        eq(other) { return this.number === other.number && this.state === other.state }
        toDOM() {
            if (this.state !== 'unavailable') return document.createTextNode(String(this.number))
            const el = document.createElement('span')
            el.textContent = String(this.number)
            el.title = 'No catchable command on this line'
            return el
        }
    }
    const spacer = view => new NumberMark(view.state.doc.lines, null)
    return {
        extension: [field, gutter({
            class: 'cm-lineNumbers cm-catchNumbers',
            initialSpacer: spacer,
            updateSpacer: (prev, update) => prev.number === update.state.doc.lines ? prev : spacer(update.view),
            lineMarker: (view, block) => {
                const status = view.state.field(field).get(block.from)
                return new NumberMark(view.state.doc.lineAt(block.from).number, status ?? null)
            },
            lineMarkerChange: u => u.docChanged || u.startState.field(field) !== u.state.field(field),
            domEventHandlers: {
                mousedown: (view, block, e) => {
                    if (e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false

                    e.preventDefault()
                    return choose(view, view.state.doc.lineAt(block.from).number)
                },
            },
        })],
        paint(view, marks) {
            if (!view || view.destroyed) return
            const old = view.state.field(field, false)
            if (!old) return
            const next = new Map()
            for (const { line, hit, available } of marks) {
                if (line > 0 && line <= view.state.doc.lines)
                    next.set(view.state.doc.line(line).from, hit ? 'hit' : available ? 'armed' : 'unavailable')
            }
            if (old.size === next.size && [...next].every(([from, status]) => old.get(from) === status)) return
            view.dispatch({ effects: set.of(next) })
        },
    }
}
