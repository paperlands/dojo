import { inputLabel, procession, formatReading as number } from './series-reading.js'
import { createVisitReel, paintReel } from './visit-reel.js'
import { watchTarget } from './term-focus.js'
export function createWitnessLens(
    { Decoration, EditorView, StateEffect, StateField, WidgetType } = {},
    { watch = null, transfer = null, roll = null, previewVisit = null, focusVisit = null } = {},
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
                text: spec.filtered ? "no captured visits · filtered" :
                    spec.truncated === true ? "no captured visits · cap" : "no captured visits",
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
        if (spec.filtered) parts.push("filtered")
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

    const sameReading = (a, b) => a === b || (!!a && !!b && a.old === b.old &&
        a.number === b.number && a.join === b.join && a.preview === b.preview && a.holding === b.holding &&
        a.refusal === b.refusal)
    const reel = createVisitReel(roll, previewVisit, focusVisit)

    function align(dom, place, view) {
        const space = place ? place.column - view.state.doc.line(place.line).length : 0
        if (space > 0) dom.style.setProperty("--witness-space", String(Math.min(3, space)))
        else dom.style?.removeProperty?.("--witness-space")
    }
    class Waiting extends WidgetType {
        constructor(place) {
            super()
            this.place = place
        }
        toDOM(view) {
            const dot = view.dom.ownerDocument.createElement("span")
            dot.className = "cm-witness-waiting"
            dot.setAttribute("aria-hidden", "true")
            align(dot, this.place, view)
            return dot
        }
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
            this.effect = badge.effect
            this.reading = badge.reading
            this.place = badge.reading && spec.place
            this.continuing = spec.continuing
            this.focused = badge.focused === true
            this.offer = badge.offer
            this.term = watch && !spec.stale && (spec.watching || spec.phase !== "holding") ? spec.term : null
            this.watching = !!spec.watching
            this.canRoll = !!roll && this.visitCount > 1 && !spec.following && !this.reading?.preview && spec.phase !== "holding"
            this.following = !!spec.following
            this.samples = (this.canRoll || this.following) && this.visitCount > 1 &&
                spec.samples?.length === this.visitCount ? spec.samples : null
            this.loopPosition = spec.turn?.line !== this.line && spec.turnCount === this.visitCount &&
                spec.turn?.index === this.visitIndex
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
                other.focused === this.focused && other.offer === this.offer &&
                other.term === this.term && other.watching === this.watching && other.canRoll === this.canRoll &&
                other.following === this.following && other.samples === this.samples && other.loopPosition === this.loopPosition &&
                other.text === this.text && other.effect === this.effect &&
                other.continuing === this.continuing && other.place?.column === this.place?.column &&
                sameReading(other.reading, this.reading) &&
                sameSwatches(other.swatches, this.swatches)
        }

        toDOM(view) {
            const doc = view?.dom?.ownerDocument ?? globalThis.document
            const span = doc.createElement(this.term ? "button" : "span")
            this.render(span, view, doc)
            return span
        }

        render(span, view, doc) {
            if (this.term) {
                span.type = "button"
                span.title = (this.watching ? "Release " : "Watch ") + (this.term.label ?? this.term.text)
                if (this.visitIndex == null && this.visitCount > 1)
                    span.title += ` · ${this.visitCount}${this.truncated ? "+" : ""} visits`
                if (this.samples && this.visitIndex != null)
                    span.title += ` · visit ${this.visitIndex + 1}/${this.visitCount}`
                span.setAttribute("aria-label", this.reading ? span.title + ": " + this.reading.number : span.title)
                span.setAttribute("aria-pressed", String(this.watching))
                span.onmousedown = e => e.preventDefault()
                if (this.canRoll) {
                    span.dataset.roll = "true"
                    reel.bind(span, this)
                } else {
                    delete span.dataset.roll
                    reel.unbind(span)
                }
                span.onclick = e => {
                    if (view.destroyed || reel.activate(span, e)) return
                    if (this.offer) transfer(this.term, this.offer)
                    else watch(this.term)
                }
            }
            span.className = this.stale ? "cm-witness-lens cm-witness-lens-stale" : "cm-witness-lens"
            align(span, this.place, view)
            if (this.continuing) span.dataset.continuing = "true"
            else delete span.dataset.continuing
            if (this.focused) span.dataset.focused = "true"
            span.dataset.stale = this.stale ? "true" : "false"
            span.dataset.line = String(this.line)
            span.dataset.visitCount = String(this.visitCount)
            for (const [key, value] of [
                ["basisDigest", this.basisDigest],
                ["visitIndex", this.visitIndex],
                ["truncated", !this.stale && this.truncated ? true : null],
                ["omittedCount", !this.stale && this.omittedCount || null],
            ]) {
                if (value == null) delete span.dataset[key]
                else span.dataset[key] = String(value)
            }
            if (this.reading) {
                const { old, join, number, preview, holding } = this.reading
                span.dataset.reading = "true"
                if (preview) {
                    span.dataset.preview = "true"
                    if (this.term) span.title = "Preview"
                } else delete span.dataset.preview
                while (span.lastElementChild?.className === "cm-witness-swatch") span.lastElementChild.remove()
                const parts = [
                    ["before", old],
                    ["join", join],
                    [this.samples ? "reel" : holding ? "join" : "now", this.reading.refusal ?? number],
                    ["effect", this.effect && " " + this.effect],
                    ["input", this.text && " " + this.text],
                ]
                let i = 0
                for (const [part, text] of parts) {
                    if (!text) continue
                    const label = span.children[i++] ?? span.appendChild(doc.createElement("span"))
                    const style = "cm-witness-" + part
                    if (label.className !== style) label.className = style
                    if (part === "reel") {
                        if (!label.children.length) label.textContent = ""
                        paintReel(label, this, doc)
                    } else if (label.children.length || label.textContent !== text) label.textContent = text
                }
                while (span.children.length > i) span.lastElementChild.remove()
            } else {
                span.textContent = `  ${this.text}${this.swatches.length ? " " : ""}`
            }
            if (typeof span.appendChild !== "function") return
            for (const swatch of this.swatches) {
                const dot = doc.createElement("span")
                dot.className = "cm-witness-swatch"
                dot.dataset.swatchName = swatch.name
                dot.dataset.swatchColor = swatch.css
                dot.title = `${swatch.name} = ${swatch.css}`
                if (dot.style) {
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
        }

        updateDOM(dom, view) {
            if (!this.term || dom.tagName !== "BUTTON") return false
            this.render(dom, view, dom.ownerDocument)
            return true
        }
        destroy(dom) { if (this.term) reel.unbind(dom) }
        ignoreEvent() { return true }
    }


    function position(spec, previous, doc) {
        if (!spec?.term || !spec.reading || spec.stale || spec.watching || spec.following ||
            spec.spans || spec.caller || spec.reading.preview) return spec
        const { line, term, reading } = spec
        if (reading.holding) {
            if (previous?.line !== line || term.from < previous.from || term.to > previous.to ||
                !previous.enclosing) return spec
            return { ...spec, place: previous, waiting: true }
        }
        if (reading.old) return spec
        const { from, to } = spec.resultSpan ?? term
        const continuing = previous?.line === line && from === previous.from && to === previous.to
        const length = doc.line(line).length
        const column = continuing ? Math.max(length, previous.column) : length
        const enclosing = from !== term.from || to !== term.to
        return { ...spec, place: { line, from, to, column, enclosing }, continuing }
    }

    function editedPlace(place, tr) {
        if (!place || tr.newSelection.ranges.length !== 1 || !tr.newSelection.main.empty) return null
        const { from, to } = place
        let local = true
        tr.changes.iterChangedRanges((a, b) => { if (a < from || b > to) local = false })
        if (!local || tr.newDoc.lines !== tr.startState.doc.lines) return null
        return { carry: { ...place, to: tr.changes.mapPos(to, 1) } }
    }

    const field = StateField.define({
        create: () => null,
        update(value, tr) {
            let next = tr.docChanged ? editedPlace(value?.place, tr) : value
            if (!tr.docChanged && tr.selection && next?.carry) next = null
            for (const effect of tr.effects) {
                if (effect.is(setLens)) next = effect.value ?? null
            }
            return next
        },
        provide: f => EditorView.decorations.compute([f, "doc", "selection"], state => {
            const spec = state.field(f)
            if (spec?.afterglow) {
                const { from, to } = spec.afterglow
                return Decoration.set([Decoration.mark({ class: "cm-witness-afterglow" }).range(from, to)])
            }
            const widgets = []
            const add = (line, widget, side = 1) => {
                if (line >= 1 && line <= state.doc.lines)
                    widgets.push(Decoration.widget({ widget, side }).range(state.doc.line(line).to))
            }
            if (spec?.spans) {
                if (spec.argument)
                    widgets.push(Decoration.mark({ class: "cm-witness-term" }).range(spec.argument.from, spec.argument.to))
                for (const span of spec.spans)
                    widgets.push(Decoration.mark({ class: "cm-family-read" }).range(span.from, span.to))
            }
            const reading = spec?.reading
            if (watch && spec?.term && !spec.stale) {
                const { from, to } = spec.term
                if (from < to && to <= state.doc.length) {
                    const mark = reading?.holding ? "cm-witness-term-held" :
                        spec.spans ? "cm-witness-source" : "cm-witness-term"
                    const held = spec.watching && !reading?.holding ? " cm-witness-watching" : ""
                    widgets.push(Decoration.mark({ class: mark + held }).range(from, to))
                }
            }
            if (spec?.waiting) {
                add(spec.line, new Waiting(spec.place))
                return Decoration.set(widgets, true)
            }
            if (reading) {
                const shown = spec.probe ?? spec
                const input = reading.old ? spec.sharedInput : shown.compositeInput
                const text = spec.caller ? `trial · ${inputLabel(spec.caller, spec.visitIndex)}`
                    : input && !reading.preview ? `${input.name} = ${number(input.value)}` : ""
                const effects = new Map()
                for (const start of spec.starts ?? []) effects.set(start.line, procession(start.values))
                for (const { line, values, reads } of shown.effects ?? []) {
                    if (line === spec.line && spec.visitCount === 1 && values.length === 1 && values[0] === spec.value) continue
                    for (const { from, to } of reads ?? [])
                        widgets.push(Decoration.mark({ class: "cm-witness-use" }).range(from, to))
                    if (reads?.some(read => read.argument)) continue
                    const result = procession(values)
                    effects.set(line, effects.has(line) ? effects.get(line) + ", " + result : "→ " + result)
                }
                for (const [line, result] of effects)
                    if (line !== spec.line) add(line, new WitnessLensWidget({ line }, { text: result, focused: true }))
                const source = shown.supplier ?? input?.origin
                const name = source?.nameRange
                if (spec.watching && name && !spec.termsTruncated && !reading.preview && !reading.holding &&
                    source.line !== spec.line && name.to <= state.doc.length && state.doc.sliceString(name.from, name.to) === name.name) {
                    widgets.push(Decoration.mark({ class: "cm-witness-source" }).range(name.from, name.to))
                }
                add(spec.line, new WitnessLensWidget(spec, { text, reading, effect: effects.get(spec.line), focused: true }))
                if (shown.turn && shown.turn.line !== spec.line) {
                    const count = shown.turnCount ? "/" + shown.turnCount : ""
                    add(shown.turn.line, new WitnessLensWidget({ line: shown.turn.line }, { text: (shown.turn.index + 1) + count }))
                }
            } else if (spec && Number.isInteger(spec.line) && isValidDigest(spec.basisDigest)) {
                const compact = watch && !spec.stale && spec.visitCount && !spec.omittedCount && !spec.filtered &&
                    !spec.swatches?.length && spec.tieCount < 2 && (spec.turn || spec.readings?.length)
                if (compact) {
                    for (const s of spec.readings) {
                        const previous = s.previous != null ? number(s.previous) + " → " : ""
                        const badge = { text: "= " + previous + number(s.scalar), stale: false, focused: s.line === spec.line }
                        add(s.line, new WitnessLensWidget({ line: s.line, basisDigest: spec.basisDigest }, badge))
                    }
                } else {
                    add(spec.line, new WitnessLensWidget(spec, formatBadge(spec)))
                }
            }
            if (transfer && spec?.watchSource && !reading?.preview) {
                const term = watchTarget(spec.watchSource, spec.term, state.doc, state.selection.main)
                if (term) add(term.line, new WitnessLensWidget({ term, line: term.line }, {
                    text: "Watch " + term.text, offer: spec.watchSource,
                }), 2)
            }
            return Decoration.set(widgets, true)
        }),
    })

    const sameCompositeInput = (a, b) => a === b || (Boolean(a && b) &&
        a.name === b.name && a.value === b.value && a.origin === b.origin)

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
            Boolean(a.filtered) === Boolean(b.filtered) &&
            (a.omittedCount ?? 0) === (b.omittedCount ?? 0) &&
            a.probe === b.probe && a.write === b.write &&
            a.argument === b.argument && a.reached === b.reached && a.turn === b.turn &&
            a.phase === b.phase && a.caller === b.caller &&
            a.watchSource === b.watchSource && a.watching === b.watching && a.following === b.following &&
            sameReading(a.reading, b.reading) &&
            a.term === b.term && a.value === b.value &&
            a.samples === b.samples &&
            (a.previous ?? null) === (b.previous ?? null) &&
            a.supplier === b.supplier && a.termsTruncated === b.termsTruncated &&
            sameCompositeInput(a.compositeInput, b.compositeInput) &&
            sameCompositeInput(a.sharedInput, b.sharedInput) &&
            a.launchedBy === b.launchedBy &&
            sameSwatches(a.swatches, b.swatches)
    }

    return {
        extension: [field],
        place(view, selection) {
            if (!view || view.destroyed || !selection?.empty) return null
            const spec = view.state.field(field, false)
            const place = spec?.place ?? spec?.carry
            return place && selection.head >= place.from && selection.head <= place.to ? place : null
        },
        wait(view, place) {
            const pending = { waiting: true, place, line: place.line }
            view.dispatch({ effects: setLens.of(pending) })
            return () => {
                if (!view.destroyed && view.state.field(field, false) === pending)
                    view.dispatch({ effects: setLens.of(null) })
            }
        },
        paint(view, spec) {
            if (!view || view.destroyed) return
            const next = spec ?? null
            const cur = view.state.field(field, false) ?? null
            if (sameSpec(cur, next) || (!next && cur?.carry)) return
            const placed = position(next, cur?.place ?? cur?.carry, view.state.doc)
            view.dispatch({ effects: setLens.of(placed) })
        },
        exhale(view, term) {
            if (!view?.dom || view.destroyed || view.state.field(field, false) !== null ||
                !term.text || view.state.doc.sliceString(term.from, term.to) !== term.text ||
                !view.dom.ownerDocument?.defaultView?.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) return
            const pulse = { afterglow: term }
            view.dispatch({ effects: setLens.of(pulse) })
            const finish = () => {
                if (!view.destroyed && view.state.field(field, false) === pulse)
                    view.dispatch({ effects: setLens.of(null) })
            }
            const mark = view.dom.querySelector(".cm-witness-afterglow")
            const animation = mark?.getAnimations?.().find(a => a.animationName === "witness-warm")
            if (animation) animation.finished.then(finish, finish)
            else finish()
        },
        read(view) {
            if (!view || view.destroyed) return null
            const spec = view.state.field(field, false)
            return spec?.afterglow || spec?.waiting || spec?.carry ? null : spec ?? null
        },
    }
}
