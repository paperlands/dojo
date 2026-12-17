export function createProposalGhostText(
    { Decoration, EditorView, StateEffect, StateField, WidgetType, keymap } = {},
    { onTab = null, onEscape = null } = {},
) {
    if (![Decoration, EditorView, StateEffect, StateField, WidgetType]
        .every(api => typeof api === "function" || (typeof api === "object" && api != null))) {
        return { extension: [], paint() {}, read: () => null }
    }

    const setGhost = StateEffect.define()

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

    const field = StateField.define({
        create: () => null,
        update(value, tr) {
            let next = value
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
            const items = []
            if (to > from && typeof Decoration.mark === "function") {
                items.push(Decoration.mark({
                    class: spec.stale ? "cm-proposal-replace cm-proposal-replace-stale" : "cm-proposal-replace",
                }).range(from, to))
            }
            items.push(Decoration.widget({ widget: new ProposalGhostWidget(spec), side: 1 }).range(to))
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
            Boolean(a.stale) === Boolean(b.stale) &&
            Boolean(a.optional) === Boolean(b.optional) &&
            Boolean(a.armed) === Boolean(b.armed) &&
            (a.computedDigest ?? null) === (b.computedDigest ?? null) &&
            (a.staleReason ?? null) === (b.staleReason ?? null) &&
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
