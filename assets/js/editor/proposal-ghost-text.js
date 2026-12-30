export function createArgumentNote({ Decoration, WidgetType }) {
    if (!Decoration || !WidgetType) return null
    class Note extends WidgetType {
        constructor(caption) {
            super()
            this.caption = caption
        }

        eq(other) { return other instanceof Note && other.caption === this.caption }

        toDOM(view) {
            const note = view.dom.ownerDocument.createElement("span")
            note.className = "cm-argument-note"
            const label = view.dom.ownerDocument.createElement("span")
            label.textContent = this.caption
            note.append(label)
            return note
        }
    }

    return (at, caption) => Decoration.widget({ widget: new Note(caption), side: 100 }).range(at)
}
export function createProposalGhostText(
    { Decoration, EditorView, StateEffect, StateField, WidgetType, keymap } = {},
    { onTab = null, onEscape = null } = {},
) {
    if (![Decoration, EditorView, StateEffect, StateField, WidgetType]
        .every(api => typeof api === "function" || (typeof api === "object" && api != null))) {
        return { extension: [], paint() {}, read: () => null }
    }

    const setGhost = StateEffect.define()
    const note = createArgumentNote({ Decoration, WidgetType })

    class ProposalGhostWidget extends WidgetType {
        constructor(spec) {
            super()
            this.ghostText = spec.ghostText
            this.stale = spec.stale === true
            this.optional = spec.optional === true
            this.armed = spec.armed === true
            this.computedDigest = spec.computedDigest ?? null
            this.staleReason = spec.staleReason ?? null
            this.witnessLabel = !this.stale && typeof spec.witnessLabel === "string" && spec.witnessLabel.length > 0
                ? spec.witnessLabel
                : null
        }

        eq(other) {
            return other instanceof ProposalGhostWidget &&
                other.ghostText === this.ghostText &&
                other.stale === this.stale &&
                other.optional === this.optional &&
                other.armed === this.armed &&
                other.computedDigest === this.computedDigest &&
                other.staleReason === this.staleReason &&
                other.witnessLabel === this.witnessLabel
        }

        toDOM(view) {
            const doc = view?.dom?.ownerDocument ?? globalThis.document
            const span = doc.createElement("span")
            const base = this.stale
                ? "cm-proposal-ghost cm-proposal-ghost-stale"
                : (this.optional ? "cm-proposal-ghost cm-proposal-ghost-optional" : "cm-proposal-ghost")
            span.className = this.armed ? `${base} cm-proposal-ghost-armed` : base
            span.dataset.stale = this.stale ? "true" : "false"
            span.dataset.optional = this.optional ? "true" : "false"
            span.dataset.armed = this.armed ? "true" : "false"
            if (this.computedDigest) span.dataset.digest = this.computedDigest
            if (this.staleReason) span.dataset.staleReason = this.staleReason
            if (this.witnessLabel) span.dataset.witness = this.witnessLabel
            span.textContent = this.stale && this.computedDigest
                ? `${this.ghostText} (as of ${this.computedDigest.slice(0, 8)})`
                : (this.witnessLabel ? `${this.ghostText}  ⟨${this.witnessLabel}⟩` : this.ghostText)
            return span
        }

        ignoreEvent() { return true }
    }

    class WrapEdge extends WidgetType {
        constructor(text, caption) {
            super()
            this.caption = caption
            this.text = text
        }

        eq(other) { return other instanceof WrapEdge && other.text === this.text && other.caption === this.caption }

        toDOM(view) {
            const edge = view.dom.ownerDocument.createElement("div")
            edge.className = "cm-wrap-edge"
            if (this.caption) edge.dataset.caption = this.caption
            edge.textContent = this.text
            return edge
        }
    }

    function wrapGhost(doc, from, to, insert, caption) {
        const first = doc.lineAt(from).number
        const last = doc.lineAt(to).number
        const edges = insert.split("\n")
        const edge = (text, side) => Decoration.widget({ widget: new WrapEdge(text, side < 0 ? caption : null), block: true, side })
        const items = [edge(edges[0], -1).range(from)]
        const body = Decoration.line({ class: "cm-wrap-body" })
        for (let n = first; n <= last; n++) items.push(body.range(doc.line(n).from))
        items.push(edge(edges.slice(last - first + 2).join("\n"), 1).range(to))
        return Decoration.set(items, true)
    }
    const field = StateField.define({
        create: () => null,
        update(value, tr) {
            let next = value?.layout && (tr.docChanged || tr.selection) ? null : value
            for (const effect of tr.effects) {
                if (effect.is(setGhost)) next = effect.value ?? null
            }
            return next
        },
        provide: f => EditorView.decorations.compute([f], state => {
            const spec = state.field(f)
            if (!spec || typeof spec.ghostText !== "string" || !spec.anchor) return Decoration.none
            const from = Math.max(0, Math.min(state.doc.length, spec.anchor.from))
            const to = Math.max(from, Math.min(state.doc.length, spec.anchor.to ?? from))
            if (spec.layout === "wrap") return wrapGhost(state.doc, from, to, spec.ghostText, spec.caption)
            if (spec.layout === "suffix" && from < to) {
                const widget = new ProposalGhostWidget(spec)
                return Decoration.set([Decoration.replace({ widget }).range(from, to)])
            }
            const items = []
            if (to > from && typeof Decoration.mark === "function") {
                items.push(Decoration.mark({
                    class: spec.stale ? "cm-proposal-replace cm-proposal-replace-stale" : "cm-proposal-replace",
                }).range(from, to))
            }
            items.push(Decoration.widget({ widget: new ProposalGhostWidget(spec), side: 1 }).range(to))
            if (spec.caption && to === state.doc.lineAt(to).to) items.push(note(to, spec.caption))
            return Decoration.set(items)
        }),
    })

    const keys = typeof keymap?.of === "function"
        ? keymap.of([
            { key: "Tab", run: () => onTab?.() === true },
            { key: "Escape", run: (view) => onEscape?.(view) === true },
        ])
        : []

    function sameSpec(a, b) {
        if (a === b) return true
        if (!a || !b) return false
        return a.ghostText === b.ghostText &&
            a.layout === b.layout &&
            Boolean(a.stale) === Boolean(b.stale) &&
            Boolean(a.optional) === Boolean(b.optional) &&
            Boolean(a.armed) === Boolean(b.armed) &&
            (a.computedDigest ?? null) === (b.computedDigest ?? null) &&
            (a.staleReason ?? null) === (b.staleReason ?? null) &&
            a.caption === b.caption &&
            (a.witnessLabel ?? null) === (b.witnessLabel ?? null) &&
            (a.anchor?.from ?? null) === (b.anchor?.from ?? null) &&
            (a.anchor?.to ?? null) === (b.anchor?.to ?? null)
    }

    return {
        extension: [field, keys],
        paint(view, spec) {
            if (!view || view.destroyed) return
            const next = spec ?? null
            const cur = view.state.field(field, false) ?? null
            if (sameSpec(cur, next)) return
            view.dispatch({ effects: setGhost.of(next) })
        },
        read(view) {
            if (!view || view.destroyed) return null
            return view.state.field(field, false) ?? null
        },
    }
}
