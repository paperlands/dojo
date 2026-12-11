export function createWitnessLens(
    { Decoration, EditorView, StateEffect, StateField, WidgetType } = {},
) {
    if (![Decoration, EditorView, StateEffect, StateField, WidgetType]
        .every(api => typeof api === "function" || (typeof api === "object" && api != null))) {
        return { extension: [], paint() {}, read: () => null }
    }

    const setLens = StateEffect.define()
    const isValidDigest = value => typeof value === "string" && value.length > 0

    function formatBadge(spec) {
        const digest = isValidDigest(spec.basisDigest) ? spec.basisDigest : null
        const liveDigest = isValidDigest(spec.liveBasisDigest) ? spec.liveBasisDigest : null
        const basisMismatch = liveDigest !== null && liveDigest !== digest
        const stale = spec.stale === true || basisMismatch
        if (stale) {
            return {
                stale: true,
                text: digest ? `stale · as of ${digest.slice(0, 8)}` : "stale",
            }
        }
        if (!(spec.visitCount > 0)) {
            return {
                stale: false,
                text: spec.truncated === true ? "no captured visits · cap" : "no captured visits",
            }
        }
        const parts = [`[${(spec.visitIndex ?? 0) + 1}/${spec.visitCount}]`]
        if (typeof spec.label === "string" && spec.label.length > 0) parts.push(spec.label)
        if (Number.isInteger(spec.minDepth) && Number.isInteger(spec.maxDepth) && spec.maxDepth > spec.minDepth) {
            parts.push(`depth ${spec.minDepth}..${spec.maxDepth}`)
        }
        if (Number.isInteger(spec.tieCount) && spec.tieCount > 1) {
            parts.push(`${spec.tieCount} ties`)
        }
        if (Number.isInteger(spec.omittedCount) && spec.omittedCount > 0) {
            parts.push(`+${spec.omittedCount} omitted`)
        }
        if (spec.truncated === true) {
            parts.push("cap")
        }
        return { stale: false, text: parts.join(" · ") }
    }

    const sameSwatches = (a, b) => {
        const la = Array.isArray(a) ? a : []
        const lb = Array.isArray(b) ? b : []
        if (la.length !== lb.length) return false
        for (let i = 0; i < la.length; i++) {
            if (la[i].name !== lb[i].name || la[i].css !== lb[i].css || la[i].special !== lb[i].special) return false
        }
        return true
    }

    class WitnessLensWidget extends WidgetType {
        constructor(spec, badge) {
            super()
            this.line = spec.line
            this.visitIndex = spec.visitIndex ?? null
            this.visitCount = spec.visitCount ?? 0
            this.basisDigest = isValidDigest(spec.basisDigest) ? spec.basisDigest : null
            this.stale = badge.stale
            this.truncated = spec.truncated === true
            this.omittedCount = Number.isInteger(spec.omittedCount) && spec.omittedCount > 0 ? spec.omittedCount : 0
            this.swatches = !badge.stale && Array.isArray(spec.swatches) ? spec.swatches : []
            this.text = badge.text
        }

        eq(other) {
            return other instanceof WitnessLensWidget &&
                other.line === this.line &&
                other.visitIndex === this.visitIndex &&
                other.visitCount === this.visitCount &&
                other.basisDigest === this.basisDigest &&
                other.stale === this.stale &&
                other.truncated === this.truncated &&
                other.omittedCount === this.omittedCount &&
                other.text === this.text &&
                sameSwatches(other.swatches, this.swatches)
        }

        toDOM(view) {
            const doc = view?.dom?.ownerDocument ?? globalThis.document
            const span = doc.createElement("span")
            span.className = this.stale ? "cm-witness-lens cm-witness-lens-stale" : "cm-witness-lens"
            span.dataset.stale = this.stale ? "true" : "false"
            span.dataset.line = String(this.line)
            if (this.basisDigest) span.dataset.basisDigest = this.basisDigest
            if (this.visitIndex !== null) span.dataset.visitIndex = String(this.visitIndex)
            span.dataset.visitCount = String(this.visitCount)
            if (!this.stale && this.truncated) span.dataset.truncated = "true"
            if (!this.stale && this.omittedCount > 0) span.dataset.omittedCount = String(this.omittedCount)
            if (this.swatches.length === 0 || typeof span.appendChild !== "function") {
                span.textContent = `  ${this.text}`
                return span
            }
            const labelNode = typeof doc.createTextNode === "function"
                ? doc.createTextNode(`  ${this.text} `)
                : null
            if (labelNode) span.appendChild(labelNode)
            else span.textContent = `  ${this.text} `
            for (const swatch of this.swatches) {
                const dot = doc.createElement("span")
                dot.className = "cm-witness-swatch"
                dot.dataset.swatchName = swatch.name
                dot.dataset.swatchColor = swatch.css
                dot.title = `${swatch.name} = ${swatch.css}`
                if (dot.style) {
                    dot.style.display = "inline-block"
                    dot.style.width = "9px"
                    dot.style.height = "9px"
                    dot.style.borderRadius = "9999px"
                    dot.style.verticalAlign = "middle"
                    dot.style.marginLeft = "4px"
                    dot.style.border = "1px solid rgba(255,255,255,0.35)"
                    if (swatch.special === "random") {
                        dot.style.background = "conic-gradient(#f97066,#facc15,#4ade80,#22d3ee,#8b5cf6,#fb7185,#f97066)"
                    } else if (swatch.special === "invisible") {
                        dot.style.background = "repeating-linear-gradient(45deg, rgba(255,255,255,0.22) 0 2px, transparent 2px 4px)"
                    } else {
                        dot.style.background = swatch.css
                    }
                }
                span.appendChild(dot)
            }
            return span
        }

        ignoreEvent() { return true }
    }

    const field = StateField.define({
        create: () => null,
        update(value, tr) {
            let next = value
            for (const effect of tr.effects) {
                if (effect.is(setLens)) next = effect.value ?? null
            }
            return next
        },
        provide: f => EditorView.decorations.compute([f], state => {
            const spec = state.field(f)
            if (!spec || !Number.isInteger(spec.line) || !isValidDigest(spec.basisDigest)) {
                return Decoration.none
            }
            const lines = state.doc.lines ?? 1
            if (spec.line < 1 || spec.line > lines) return Decoration.none
            const lineInfo = typeof state.doc.line === "function" ? state.doc.line(spec.line) : null
            const pos = lineInfo ? lineInfo.to : state.doc.length
            const badge = formatBadge(spec)
            return Decoration.set([
                Decoration.widget({ widget: new WitnessLensWidget(spec, badge), side: 1 }).range(pos),
            ])
        }),
    })


    function sameSpec(a, b) {
        if (a === b) return true
        if (!a || !b) return false
        return a.line === b.line &&
            (a.visitIndex ?? null) === (b.visitIndex ?? null) &&
            (a.visitCount ?? 0) === (b.visitCount ?? 0) &&
            (a.label ?? "") === (b.label ?? "") &&
            (isValidDigest(a.basisDigest) ? a.basisDigest : null) === (isValidDigest(b.basisDigest) ? b.basisDigest : null) &&
            (isValidDigest(a.liveBasisDigest) ? a.liveBasisDigest : null) === (isValidDigest(b.liveBasisDigest) ? b.liveBasisDigest : null) &&
            Boolean(a.stale) === Boolean(b.stale) &&
            (a.minDepth ?? null) === (b.minDepth ?? null) &&
            (a.maxDepth ?? null) === (b.maxDepth ?? null) &&
            (a.tieCount ?? 0) === (b.tieCount ?? 0) &&
            Boolean(a.truncated) === Boolean(b.truncated) &&
            (a.omittedCount ?? 0) === (b.omittedCount ?? 0) &&
            sameSwatches(a.swatches, b.swatches)
    }

    return {
        extension: [field],
        paint(view, spec) {
            if (!view || view.destroyed) return
            const next = spec ?? null
            const cur = view.state.field(field, false) ?? null
            if (sameSpec(cur, next)) return
            view.dispatch({ effects: setLens.of(next) })
        },
        read(view) {
            if (!view || view.destroyed) return null
            return view.state.field(field, false) ?? null
        },
    }
}
