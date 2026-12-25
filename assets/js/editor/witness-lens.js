import { paintText } from '../kernel/motion.js'
import { inputLabel, formatReading as number } from './series-reading.js'
import { skippedBlocks, stepLine, visibleVisit, witnessLines } from './witness-lines.js'
import { createVisitReel, paintReel } from './visit-reel.js'
import { watchTarget } from './term-focus.js'
import { enclosingTermStep, sameTermStep } from './term-passage.js'

const sliceDoc = (doc, from, to) =>
    typeof doc.sliceString === 'function' ? doc.sliceString(from, to) : doc.toString().slice(from, to)

export function createWitnessLens(
    { Decoration, EditorView, StateEffect, StateField, WidgetType, GutterMarker, gutterLineClass, RangeSetBuilder } = {},
    { watch = null, transfer = null, roll = null, previewVisit = null, focusVisit = null, jumpVisit = null } = {},
) {
    if (![Decoration, EditorView, StateEffect, StateField, WidgetType]
        .every(api => typeof api === "function" || (typeof api === "object" && api != null))) {
        return { extension: [], paint() {}, read: () => null }
    }

    const setLens = StateEffect.define()
    const setStepPreview = StateEffect.define()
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

    class PassageLink extends WidgetType {
        constructor(spec, links) {
            super()
            const [first] = links
            this.line = first.line
            this.question = spec.term
            this.links = links
            const visit = "visit " + (first.index + 1) + "/" + spec.visitCount
            const value = links.length > 1 ? links.length + " visits" : number(first.value)
            if (spec.walk && links.length === 1) {
                this.direction = first.prior ? "up" : "down"
                this.arrow = first.prior ? "↑" : "↓"
                this.value = value
                this.text = this.arrow + " " + value
                const action = first.prior ? "Back to parent" : "Step into branch"
                this.title = action + ": " + spec.term.label + " = " + value + " · " + visit
                return
            }
            const arrow = first.prior ? "↰ " : this.line === spec.line ? "↻ " : "→ "
            const adjacent = spec.samples && this.line === spec.line && !first.prior &&
                links.length === 1 && first.index === spec.visitIndex + 1
            this.text = adjacent ? "↻" : arrow + value
            this.title = (first.prior ? "From " : "Follow to ") + visit + ": " + value
        }
        toDOM(view) {
            const doc = view.dom.ownerDocument
            const follow = index => {
                if (view.destroyed || !control.isConnected) return
                const current = view.state.field(field, false)
                if (current?.term === this.question &&
                    (current.links?.some(link => link.index === index) || current.priorLinks?.some(link => link.index === index)))
                    focusVisit(this.question, index)
            }
            const many = this.links.length > 1
            const control = doc.createElement(many ? "select" : "button")
            control.className = "cm-passage-link"
            if (many) {
                const option = text => {
                    const item = doc.createElement("option")
                    item.textContent = text
                    control.appendChild(item)
                }
                option(this.text)
                for (const { index, value } of this.links) option(`Visit ${index + 1} · ${number(value)}`)
                control.setAttribute("aria-label", this.links[0].prior ? "From visit" : "Follow to visit")
                control.onchange = () => {
                    const link = this.links[control.selectedIndex - 1]
                    if (link) follow(link.index)
                }
            } else {
                control.type = "button"
                if (this.direction) {
                    control.dataset.direction = this.direction
                    const arrow = control.appendChild(doc.createElement("span"))
                    arrow.textContent = this.arrow
                    control.append(" " + this.value)
                } else control.textContent = this.text
                control.title = this.title
                control.setAttribute("aria-label", this.title)
                control.onmousedown = event => event.preventDefault()
                control.onclick = () => follow(this.links[0].index)
                if (this.direction && previewVisit) {
                    const show = () => previewVisit(this.question, this.links[0].index, "link")
                    const clear = () => previewVisit(this.question, null, "link")
                    control.onpointermove = event => { if (event.pointerType !== "touch") show() }
                    control.onpointerleave = clear
                    control.onfocus = show
                    control.onblur = clear
                }
            }
            return control
        }
        ignoreEvent() { return true }
    }

    class LensAction extends WidgetType {
        constructor(className, text, title, activate) {
            super()
            Object.assign(this, { className, text, title, activate })
        }
        toDOM(view) {
            const button = view.dom.ownerDocument.createElement("button")
            button.type = "button"
            button.className = this.className
            button.textContent = this.text
            button.title = this.title
            button.setAttribute("aria-label", this.title)
            button.onmousedown = event => event.preventDefault()
            button.onclick = () => {
                if (button.isConnected && !view.destroyed) this.activate()
            }
            return button
        }
        ignoreEvent() { return true }
    }

    function renderStepButton(button, widget, view) {
        const { step, specTerm, basisDigest } = widget
        button.type = "button"
        button.className = "cm-term-step"
        button.textContent = step.label
        button.title = step.title
        button.setAttribute("aria-label", step.title)
        const valid = () => {
            if (view.destroyed || !button.isConnected) return false
            const current = view.state.field(field, false)
            if (!current || current.stale || current.watching || current.term !== specTerm) return false
            const digest = isValidDigest(current.basisDigest) ? current.basisDigest : null
            if (digest !== basisDigest) return false
            return step.from >= 0 && step.to <= view.state.doc.length &&
                sliceDoc(view.state.doc, step.from, step.to) === step.text
        }
        const show = () => {
            if (!valid()) return
            view.dispatch({ effects: setStepPreview.of({ from: step.from, to: step.to, text: step.text, basisDigest }) })
        }
        const clear = () => {
            if (!view.destroyed && view.state.field(field, false)?.stepPreview)
                view.dispatch({ effects: setStepPreview.of(null) })
        }
        button.onmousedown = event => event.preventDefault()
        button.onpointerenter = event => { if (event.pointerType !== "touch") show() }
        button.onpointerleave = clear
        button.onfocus = show
        button.onblur = clear
        button.onclick = event => {
            if (!valid()) return
            view.dispatch({
                selection: { anchor: step.from, head: step.to },
                effects: setStepPreview.of(null),
                scrollIntoView: true,
            })
            if (event?.detail === 0) view.focus?.()
        }
    }

    function quietBody(doc, widgets, spec) {
        const first = spec.site.line + 1, last = Math.min(spec.endLine, doc.lines)
        const current = spec.action.line
        const quiet = Decoration.mark({ class: "cm-sleeping-code" })
        function shade(a, b) {
            if (a > b) return
            const from = doc.line(a).from, to = doc.line(b).to
            if (from < to) widgets.push(quiet.range(from, to))
        }
        shade(first, Math.min(current - 1, last))
        shade(Math.max(current + 1, first), last)
    }
    function lightCall(doc, widgets, flow) {
        if (!flow || flow.line > doc.lines) return
        const { from, text } = doc.line(flow.line)
        const indent = text.search(/\S/)
        if (indent < 0) return
        const attributes = { "data-call-flow": flow.phase, style: "--call-indent:" + indent + "ch" }
        widgets.push(Decoration.line({ attributes }).range(from))
    }
    class ReturnHook extends WidgetType {
        constructor(spec) {
            super()
            this.hook = spec.callerHook
            this.line = this.hook.line
            this.ready = this.hook.target === spec.walkIndex + 1
            this.text = number(this.hook.value)
            this.label = spec.term.label
            this.child = number(this.hook.child)
        }
        eq(other) {
            return this.hook === other.hook && this.ready === other.ready
        }
        toDOM(view) {
            const { target, nextLine } = this.hook
            const el = view.dom.ownerDocument.createElement(nextLine ? "button" : "span")
            el.className = "cm-return-hook"
            el.dataset.ready = String(this.ready)
            el.textContent = this.text
            const saved = this.label + " = " + this.text
            el.title = this.ready ? this.label + " = " + this.child + " returns to " + saved
                : saved + " waits for " + this.label + " = " + this.child
            if (nextLine) {
                el.type = "button"
                el.title += this.ready ? ". Resume at line " + nextLine + ": " + view.state.doc.line(nextLine).text.trim()
                    : ". Skip ahead to the waiting call"
                el.onmousedown = event => event.preventDefault()
                el.onclick = () => {
                    if (view.destroyed || !el.isConnected) return
                    const current = view.state.field(field, false)
                    if (current?.callerHook !== this.hook) return
                    const { term, visitCount, walk, walkIndex: origin } = current
                    roll(target - origin, { term, visitCount, walk, origin })
                }
            }
            el.setAttribute("aria-label", el.title)
            return el
        }
        ignoreEvent() { return true }
    }

    const seconds = ms => `${Math.round(ms) / 1000}s`

    class WaitTether extends WidgetType {
        constructor(tether) {
            super()
            this.tether = tether
            this.line = tether.line
        }
        eq(other) {
            return sameWaitTether(this.tether, other.tether)
        }
        toDOM(view) {
            const { kind, targetName, targetLine, targetSeq, observed, startMs, wakeMs, waitMs, interactive, witness } = this.tether
            const clickable = targetName && interactive && (observed != null ? EditorView.scrollIntoView : jumpVisit)
            const el = view.dom.ownerDocument.createElement(clickable ? "button" : "span")
            el.className = "cm-return-hook cm-wait-tether"
            el.dataset.kind = kind
            if (targetName) {
                el.dataset.ready = "true"
                el.dataset.source = targetName + (waitMs > 0 ? " · " + seconds(waitMs) : "")
                const where = targetLine ? ` (line ${targetLine})` : ""
                const span = waitMs > 0 ? ` · ${seconds(startMs)} → ${seconds(wakeMs)}` : ""
                const waited = waitMs > 0 ? "Waited " + seconds(waitMs) : "Waited"
                const action = observed != null ? "Show observed value" : "Jump to waking line"
                el.title = (kind === "source" ? "From " : waited + " for ") + targetName + where + span
                if (clickable) el.title += ". " + action
                if (clickable) {
                    el.type = "button"
                    el.onmousedown = event => event.preventDefault()
                    el.onclick = () => {
                        if (view.destroyed || !el.isConnected) return
                        const current = view.state.field(field, false)
                        if (!sameWaitTether(current?.waitTether, this.tether)) return
                        if (observed == null) return jumpVisit(targetSeq, witness)
                        const pos = view.state.doc.line(targetLine).to
                        view.dispatch({ effects: EditorView.scrollIntoView(pos) })
                        view.dom.querySelector(".cm-observed")?.focus()
                    }
                }
            } else {
                el.textContent = `${seconds(startMs)} → ${seconds(wakeMs)}`
                el.title = `${kind === "wait" ? "Waits" : "Runs"} ${seconds(waitMs)} (${el.textContent})`
            }
            el.setAttribute("aria-label", el.title)
            return el
        }
        ignoreEvent() { return true }
    }

    class ObservedValue extends WidgetType {
        constructor(tether, term) {
            super()
            this.line = tether.targetLine
            this.text = number(tether.observed)
            this.title = (term?.text ?? tether.targetName) + " = " + this.text
        }
        eq(other) { return this.line === other.line && this.title === other.title }
        toDOM(view) {
            const value = view.dom.ownerDocument.createElement("span")
            value.className = "cm-observed"
            value.tabIndex = -1
            value.textContent = this.text
            value.title = this.title
            value.setAttribute("role", "note")
            value.setAttribute("aria-label", this.title)
            return value
        }
        ignoreEvent() { return true }
    }
    class ProbeReading extends WidgetType {
        constructor(line, text, reserve) {
            super()
            this.line = line
            this.text = text
            this.reserve = reserve
        }
        toDOM(view) {
            const doc = view.dom.ownerDocument
            const slot = doc.createElement("span")
            slot.className = "cm-witness-lens cm-probe-reading"
            slot.dataset.focused = "true"
            slot.dataset.reserve = this.reserve ? "  " + this.reserve : " "
            if (this.text) slot.appendChild(doc.createElement("span")).textContent = "  " + this.text
            return slot
        }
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
            this.hideEffect = badge.hideEffect === true
            this.step = badge.step ?? null
            this.reading = badge.reading
            this.run = spec.run
            this.runAtTurn = !spec.walk && spec.turn && spec.turn.line !== spec.line
            this.place = badge.reading && spec.place
            this.continuing = spec.continuing
            this.focused = badge.focused === true
            this.specTerm = spec.term ?? null
            this.term = watch && !spec.stale && (spec.watching || spec.phase !== "holding") ? spec.term : null
            this.watching = !!spec.watching
            this.walk = spec.walk
            this.walkIndex = spec.walkIndex
            this.resumed = badge.resumed
            this.canRoll = !!roll && this.visitCount > 1 && !spec.following && !this.reading?.preview && spec.phase !== "holding"
            this.following = !!spec.following
            this.samples = !(this.walk && this.visitIndex != null) && (this.canRoll || this.following) && this.visitCount > 1 &&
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
                other.focused === this.focused &&
                other.specTerm === this.specTerm &&
                other.term === this.term && other.watching === this.watching && other.canRoll === this.canRoll &&
                other.walk === this.walk && other.walkIndex === this.walkIndex &&
                other.resumed === this.resumed &&
                other.following === this.following && other.samples === this.samples && other.loopPosition === this.loopPosition &&
                other.text === this.text && other.effect === this.effect && other.hideEffect === this.hideEffect &&
                other.run === this.run && other.runAtTurn === this.runAtTurn &&
                other.continuing === this.continuing && other.place?.column === this.place?.column &&
                sameTermStep(other.step, this.step) &&
                sameReading(other.reading, this.reading) &&
                sameSwatches(other.swatches, this.swatches)
        }

        toDOM(view) {
            const doc = view?.dom?.ownerDocument ?? globalThis.document
            const span = doc.createElement(this.term ? "button" : "span")
            this.render(span, view, doc)
            if (!this.step) return span
            const group = doc.createElement("span")
            group.className = "cm-witness-group"
            group.appendChild(span)
            this.renderStep(group, view, doc)
            return group
        }

        renderStep(group, view, doc) {
            const button = group.children[1] ?? group.appendChild(doc.createElement("button"))
            renderStepButton(button, this, view)
            const run = this.visitCount > 1 && !this.walk && !this.runAtTurn && this.run
            if (run) {
                const binding = group.children[2] ?? group.appendChild(doc.createElement("span"))
                binding.className = "cm-witness-binding"
                binding.textContent = " · " + run
            } else group.children[2]?.remove()
        }

        render(span, view, doc) {
            if (this.term) {
                span.type = "button"
                span.title = (this.watching ? "Release " : "Watch ") + (this.term.label ?? this.term.text)
                if (this.visitIndex == null && this.visitCount > 1)
                    span.title += ` · ${this.visitCount}${this.truncated ? "+" : ""} visits`
                if (this.walk && this.visitIndex != null) {
                    span.title += " · drag or scroll through the turtle’s movements"
                }
                if (this.samples && this.visitIndex != null)
                    span.title += ` · visit ${this.visitIndex + 1}/${this.visitCount}`
                if (this.run) span.title += " · " + this.run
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
                    watch(this.term)
                }
            }
            span.className = this.stale ? "cm-witness-lens cm-witness-lens-stale" : "cm-witness-lens"
            align(span, this.place, view)
            if (this.continuing) span.dataset.continuing = "true"
            else delete span.dataset.continuing
            if (this.resumed) span.dataset.resumed = "true"
            else delete span.dataset.resumed
            if (this.focused) span.dataset.focused = "true"
            else delete span.dataset.focused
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
                    ["binding", this.walk && this.visitIndex != null && this.term?.label &&
                        (this.run ? this.run + " · " : "") + this.term.label + " = "],
                    ["before", old],
                    ["join", join],
                    [this.samples ? "reel" : holding ? "join" : "now", this.reading.refusal ?? number],
                    ["effect", !this.hideEffect && this.effect && " " + this.effect],
                    ["input", this.text && " " + this.text],
                    ["binding", !this.step && !this.walk && !this.runAtTurn && this.run && " · " + this.run],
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
                    } else if (label.children.length) label.textContent = text
                    else paintText(label, text)
                }
                while (span.children.length > i) span.lastElementChild.remove()
            } else {
                paintText(span, `  ${this.text}${this.swatches.length ? " " : ""}`)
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
            const grouped = dom.className === "cm-witness-group"
            if (Boolean(this.step) !== grouped) return false
            const target = grouped ? dom.firstElementChild : dom
            if (!target || target.tagName !== (this.term ? "BUTTON" : "SPAN")) return false
            if (!this.term && (this.swatches.length || target.children.length || this.reading)) return false
            const doc = dom.ownerDocument
            this.render(target, view, doc)
            if (grouped) this.renderStep(dom, view, doc)
            return true
        }
        destroy(dom) {
            if (this.term) reel.unbind(dom.className === "cm-witness-group" ? dom.firstElementChild : dom)
        }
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
                else if (effect.is(setStepPreview) && next && !next.stale && !next.carry && !next.waiting && !next.afterglow) {
                    const preview = effect.value ?? null
                    if (preview || next.stepPreview) next = { ...next, stepPreview: preview }
                }
            }
            return next
        },
        provide: f => EditorView.decorations.compute([f, "doc", "selection"], state => {
            const spec = state.field(f)
            const shown = visibleVisit(spec)
            if (spec?.afterglow) {
                const { from, to } = spec.afterglow
                return Decoration.set([Decoration.mark({ class: "cm-witness-afterglow" }).range(from, to)])
            }
            const widgets = []
            const tether = !spec?.stale && !spec?.probe && !spec?.callerHook ? spec?.waitTether : null
            const add = (line, widget, side = 1) => {
                if (line >= 1 && line <= state.doc.lines)
                    widgets.push(Decoration.widget({ widget, side }).range(state.doc.line(line).to))
            }
            if (tether) {
                if ((tether.targetName || tether.kind === "wait") && !spec.action?.flow)
                    lightCall(state.doc, widgets, { line: tether.line, phase: "wait" })
                add(tether.line, new WaitTether(tether), 4)
                if (tether.observed != null && tether.interactive)
                    add(tether.targetLine, new ObservedValue(tether, spec.term), 4)
            }
            if (shown?.spans || shown?.tests?.length) {
                if (shown.action && shown.endLine) quietBody(state.doc, widgets, shown)
                else for (const { line, endLine } of skippedBlocks(shown)) {
                    for (let n = line + 1; n < endLine && n <= state.doc.lines; n++)
                        widgets.push(Decoration.line({ class: "cm-witness-skipped" }).range(state.doc.line(n).from))
                }
                for (const span of shown.spans ?? [])
                    widgets.push(Decoration.mark({ class: "cm-family-read" }).range(span.from, span.to))
            }
            const reading = spec?.reading
            const stepPreview = !spec?.stale ? spec?.stepPreview : null
            if (stepPreview &&
                (isValidDigest(spec.basisDigest) ? spec.basisDigest : null) === stepPreview.basisDigest &&
                stepPreview.from >= 0 && stepPreview.to <= state.doc.length && stepPreview.from < stepPreview.to &&
                sliceDoc(state.doc, stepPreview.from, stepPreview.to) === stepPreview.text) {
                widgets.push(Decoration.mark({ class: "cm-term-step-target" }).range(stepPreview.from, stepPreview.to))
            }
            if (watch && spec?.term && !spec.stale) {
                const { from, to } = spec.term
                if (from < to && to <= state.doc.length) {
                    const mark = reading?.holding ? "cm-witness-term-held" :
                        spec.spans || spec.write ? "cm-family-read" : "cm-witness-term"
                    const held = spec.watching && !reading?.holding ? " cm-witness-watching" : ""
                    widgets.push(Decoration.mark({ class: mark + held }).range(from, to))
                }
            }
            if (spec?.waiting) {
                add(spec.line, new Waiting(spec.place))
                return Decoration.set(widgets, true)
            }
            if (reading) {
                const input = reading.old ? spec.sharedInput : shown.compositeInput
                const text = spec.caller ? `trial · ${inputLabel(spec.caller, spec.visitIndex)}`
                    : input && !reading.preview ? `${input.name} = ${number(input.value)}` : ""
                const live = !spec.stale && !reading.preview && !spec.probe
                if (live) {
                    if (roll && spec.callerHook) add(spec.callerHook.line, new ReturnHook(spec), 2)
                    lightCall(state.doc, widgets, spec.action?.flow)
                }
                const prior = spec.priorLinks?.filter(link => !spec.samples || link.index !== spec.visitIndex - 1)
                const links = focusVisit && !reading.preview && !reading.holding && !spec.stale
                    ? prior?.length ? [...prior, ...spec.links] : spec.links : null
                const { effects, reserve, uses } = witnessLines(spec, links)
                for (const { from, to } of uses)
                    widgets.push(Decoration.mark({ class: "cm-witness-use" }).range(from, to))
                for (const [line, result] of effects) {
                    if (line === spec.line) continue
                    add(line, reserve ? new ProbeReading(line, result, reserve.get(line))
                        : new WitnessLensWidget({ line }, { text: result, focused: true }))
                }
                const source = shown.supplier ?? input?.origin
                const name = source?.nameRange
                if (spec.watching && name && !spec.termsTruncated && !reading.preview && !reading.holding &&
                    source.line !== spec.line && name.to <= state.doc.length && state.doc.sliceString(name.from, name.to) === name.name) {
                    widgets.push(Decoration.mark({ class: "cm-witness-source" }).range(name.from, name.to))
                }
                const beside = text && spec.samples && !spec.following && !spec.caller
                const termStep = enclosingTermStep(spec, state.doc)
                const lineEffect = effects.get(spec.line)
                const hideEffect = Boolean(termStep && typeof lineEffect === "string" &&
                    lineEffect.startsWith("→ ") && !lineEffect.includes(", "))
                add(spec.line, new WitnessLensWidget(spec, {
                    text: beside ? "" : text, reading, effect: lineEffect, hideEffect, step: termStep, focused: true,
                    resumed: live && spec.action?.flow?.phase === "down",
                }))
                if (beside) add(spec.line, new WitnessLensWidget({ line: spec.line }, { text }), 2)
                if (focusVisit && spec.watching && spec.walkIndex != null && !spec.stale && !reading.preview) {
                    const { term, visitIndex } = spec
                    add(spec.site.line, new LensAction("cm-fork-link", "branch", "Show branch at " + term.label + " = " + reading.number,
                        () => focusVisit(term, visitIndex)), 3)
                }
                if (links?.length) {
                    const groups = new Map()
                    for (const link of links) {
                        const key = link.prior ? -link.line : link.line
                        if (!groups.has(key)) groups.set(key, [])
                        groups.get(key).push(link)
                    }
                    for (const group of groups.values()) {
                        const widget = new PassageLink(spec, group)
                        const { line, to } = group[0]
                        if (spec.walk && to != null)
                            widgets.push(Decoration.widget({ widget, side: 3 }).range(to))
                        else add(line, widget, 3)
                    }
                }
                if (spec.frame && spec.watching && !spec.stale) {
                    const { line, distance, degrees } = spec.frame
                    const residue = []
                    if (distance > 1e-9) residue.push("offset " + number(distance))
                    if (degrees > 1e-6) residue.push("net " + number(degrees) + "°")
                    if (residue.length) add(line, new WitnessLensWidget({ line }, {
                        text: (reading.preview ? "trial · " : "") + residue.join(" · "),
                    }))
                }
                if (shown.turn && shown.turn.line !== spec.line) {
                    const count = shown.turnCount ? "/" + shown.turnCount : ""
                    const owner = !shown.walk && shown.run ? shown.run + " · " : ""
                    add(shown.turn.line, new WitnessLensWidget({ line: shown.turn.line }, { text: owner + (shown.turn.index + 1) + count }))
                }
            } else if (spec && Number.isInteger(spec.line) && isValidDigest(spec.basisDigest)) {
                const settled = !spec.stale && spec.settlement && spec.visitCount === 1 &&
                    !spec.omittedCount && !spec.filtered && !spec.swatches?.length && spec.tieCount < 2
                const compact = watch && !spec.stale && spec.visitCount && !spec.omittedCount && !spec.filtered &&
                    !spec.swatches?.length && spec.tieCount < 2 && (spec.turn || spec.readings?.length)
                if (compact) {
                    let focusedAdded = false
                    for (const s of spec.readings) {
                        const focused = s.line === spec.line
                        if (focused) focusedAdded = true
                        const previous = s.previous != null ? number(s.previous) + " → " : ""
                        const text = focused && settled ? spec.settlement.text : "= " + previous + number(s.scalar)
                        add(s.line, new WitnessLensWidget({ line: s.line, basisDigest: spec.basisDigest }, { text, stale: false, focused }))
                    }
                    if (settled && !focusedAdded) {
                        add(spec.line, new WitnessLensWidget({ line: spec.line, basisDigest: spec.basisDigest }, {
                            text: spec.settlement.text, stale: false, focused: true,
                        }))
                    }
                } else if (settled) {
                    add(spec.line, new WitnessLensWidget(spec, { stale: false, text: spec.settlement.text, focused: true }))
                } else {
                    add(spec.line, new WitnessLensWidget(spec, formatBadge(spec)))
                }
            }
            if (transfer && spec?.watchSource && !reading?.preview) {
                const term = watchTarget(spec.watchSource, spec.term, state.doc, state.selection.main, spec.site)
                const here = spec.spans?.some(span => span.from === term?.from && span.to === term?.to)
                if (term && !here) {
                    const title = "Watch " + term.text
                    add(term.line, new LensAction("cm-witness-lens", title, title, () => transfer(term, spec.watchSource)), 2)
                }
            }
            return Decoration.set(widgets, true)
        }),
    })

    const sameCompositeInput = (a, b) => a === b || (Boolean(a && b) &&
        a.name === b.name && a.value === b.value && a.origin === b.origin)

    const sameWaitTether = (a, b) => a === b || (Boolean(a && b) &&
        a.kind === b.kind && a.line === b.line && a.targetName === b.targetName &&
        a.targetLine === b.targetLine && a.targetSeq === b.targetSeq && a.observed === b.observed &&
        a.startMs === b.startMs && a.wakeMs === b.wakeMs && a.waitMs === b.waitMs &&
        a.interactive === b.interactive && a.witness === b.witness)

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
            a.probe === b.probe && a.write === b.write && a.evidence === b.evidence &&
            a.walkIndex === b.walkIndex &&
            a.callLine === b.callLine && a.reached === b.reached && a.turn === b.turn &&
            a.phase === b.phase && a.caller === b.caller &&
            a.watchSource === b.watchSource && a.watching === b.watching && a.following === b.following &&
            sameReading(a.reading, b.reading) &&
            a.term === b.term && a.value === b.value &&
            a.samples === b.samples &&
            (a.previous ?? null) === (b.previous ?? null) &&
            a.supplier === b.supplier && a.termsTruncated === b.termsTruncated &&
            sameCompositeInput(a.compositeInput, b.compositeInput) &&
            sameCompositeInput(a.sharedInput, b.sharedInput) &&
            sameWaitTether(a.waitTether, b.waitTether) &&
            (a.settlement?.text ?? null) === (b.settlement?.text ?? null) &&
            a.launchedBy === b.launchedBy &&
            a.run === b.run &&
            sameSwatches(a.swatches, b.swatches)
    }

    const extension = [field]
    if (gutterLineClass) {
        class Step extends GutterMarker {
            elementClass = "cm-witness-step"
        }
        const step = new Step()
        extension.push(gutterLineClass.compute([field, "doc"], state => {
            const line = stepLine(state.field(field))
            const marks = new RangeSetBuilder()
            if (line > 0 && line <= state.doc.lines) {
                const at = state.doc.line(line).from
                marks.add(at, at, step)
            }
            return marks.finish()
        }))
    }
    return {
        extension,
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
