import { paintText } from '../kernel/motion.js'
import { formatReading as number } from './series-reading.js'
import { skippedBlocks, stepLine } from './witness-lines.js'
import { createVisitReel, paintReel } from './visit-reel.js'
import { watchTarget } from './term-focus.js'
import { displayWitness, intervalText, sameInput, seconds } from './witness-display.js'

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
    const controls = { watch: !!watch, focusVisit: !!focusVisit, roll: !!roll }
    const reel = createVisitReel(roll, previewVisit, focusVisit)
    const currentScene = view => view.state.field(field, false)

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
                const current = currentScene(view)?.spec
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
        const { step } = widget
        button.type = "button"
        button.className = "cm-term-step"
        button.textContent = step.label
        button.title = step.title
        button.setAttribute("aria-label", step.title)
        const valid = () => !view.destroyed && button.isConnected && currentScene(view)?.primary?.step === step
        const show = () => {
            if (valid()) view.dispatch({ effects: setStepPreview.of(step) })
        }
        const clear = () => {
            if (!view.destroyed && currentScene(view)?.stepPreview === step)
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
                userEvent: "inspect.step",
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
                    const current = currentScene(view)?.spec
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

    class WaitTether extends WidgetType {
        constructor(tether) {
            super()
            this.tether = tether
            this.line = tether.line
        }
        eq(other) {
            return this.tether === other.tether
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
                const span = waitMs > 0 ? " · " + intervalText(startMs, wakeMs) : ""
                const waited = waitMs > 0 ? "Waited " + seconds(waitMs) : "Waited"
                const action = observed != null ? "Show observed value" : "Jump to waking line"
                el.title = (kind === "source" ? "From " : waited + " for ") + targetName + where + span
                if (clickable) el.title += ". " + action
                if (clickable) {
                    el.type = "button"
                    el.onmousedown = event => event.preventDefault()
                    el.onclick = () => {
                        if (view.destroyed || !el.isConnected) return
                        if (currentScene(view)?.tether !== this.tether) return
                        if (observed == null) return jumpVisit(targetSeq, witness)
                        const pos = view.state.doc.line(targetLine).to
                        view.dispatch({ effects: EditorView.scrollIntoView(pos) })
                        view.dom.querySelector(".cm-observed")?.focus()
                    }
                }
            } else {
                el.textContent = intervalText(startMs, wakeMs)
                el.title = `${kind === "wait" ? "Waits" : "Runs"} ${seconds(waitMs)} (${el.textContent})`
            }
            el.setAttribute("aria-label", el.title)
            return el
        }
        ignoreEvent() { return true }
    }

    function receiptFits(view, lineNo, text) {
        const box = view.contentDOM?.getBoundingClientRect?.()
        const ch = view.defaultCharacterWidth
        if (!box || !box.width || !ch || lineNo < 1 || lineNo > view.state.doc.lines) return true
        const line = view.state.doc.line(lineNo)
        let end = null
        try { end = view.coordsAtPos?.(line.to) } catch {}
        const used = end ? end.right - box.left : line.length * ch
        const need = (text.length * 0.86 + 3.3) * ch
        return used + need <= box.width - 4
    }

    class ObservedValue extends WidgetType {
        constructor(tether, term, receipt = false) {
            super()
            this.line = tether.targetLine
            this.text = number(tether.observed)
            this.title = (term?.text ?? tether.targetName) + " = " + this.text
            this.receipt = Boolean(receipt)
        }
        eq(other) { return this.line === other.line && this.title === other.title && this.receipt === other.receipt }
        toDOM(view) {
            const value = view.dom.ownerDocument.createElement("span")
            value.className = "cm-observed"
            if (this.receipt) {
                value.dataset.receipt = "true"
                if (!receiptFits(view, this.line, this.text)) value.dataset.fit = "false"
            }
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
        constructor(face) {
            super()
            Object.assign(this, face)
        }

        eq(other) {
            return other instanceof WitnessLensWidget && sameInput(this, other)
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
            const run = this.stepRun
            if (run) {
                const binding = group.children[2] ?? group.appendChild(doc.createElement("span"))
                binding.className = "cm-witness-binding"
                binding.textContent = " · " + run
            } else group.children[2]?.remove()
        }

        render(span, view, doc) {
            if (this.term) {
                span.type = "button"
                span.title = this.title
                span.setAttribute("aria-label", this.label)
                span.setAttribute("aria-pressed", String(this.watching))
                span.onmousedown = e => e.preventDefault()
                if (this.canRoll) reel.bind(span, this)
                else reel.unbind(span)
                span.onclick = e => {
                    if (view.destroyed || currentScene(view)?.primary?.parts !== this.parts || reel.activate(span, e)) return
                    watch(this.term)
                }
            }
            span.className = this.stale ? "cm-witness-lens cm-witness-lens-stale" : "cm-witness-lens"
            align(span, this.place, view)
            span.dataset.stale = this.stale ? "true" : "false"
            span.dataset.line = String(this.line)
            span.dataset.visitCount = String(this.visitCount)
            for (const [key, value] of [
                ["roll", this.canRoll || null],
                ["tethered", this.tethered || null],
                ["continuing", this.continuing || null],
                ["resumed", this.resumed || null],
                ["focused", this.focused || null],
                ["reading", this.reading ? true : null],
                ["preview", this.reading?.preview || null],
                ["basisDigest", this.basisDigest],
                ["visitIndex", this.visitIndex],
                ["truncated", !this.stale && this.truncated ? true : null],
                ["omittedCount", !this.stale && this.omittedCount || null],
            ]) {
                if (value == null) delete span.dataset[key]
                else span.dataset[key] = String(value)
            }
            if (this.reading) {
                while (span.lastElementChild?.className === "cm-witness-swatch") span.lastElementChild.remove()
                let i = 0
                for (const [part, text] of this.parts) {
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


    function editedPlace(place, tr) {
        if (!place || tr.newSelection.ranges.length !== 1 || !tr.newSelection.main.empty ||
            tr.newDoc.lines !== tr.startState.doc.lines) return null
        let local = true
        tr.changes.iterChangedRanges((a, b) => { if (a < place.from || b > place.to) local = false })
        return local ? { kind: "carry", place: { ...place, to: tr.changes.mapPos(place.to, 1) } } : null
    }

    function decorate(scene, { doc, selection }) {
        if (!scene || scene.kind === "carry") return Decoration.none
        if (scene.kind === "afterglow") {
            const { from, to } = scene.term
            return Decoration.set([Decoration.mark({ class: "cm-witness-afterglow" }).range(from, to)])
        }
        const widgets = []
        const add = (line, widget, side = 1) => {
            if (line >= 1 && line <= doc.lines)
                widgets.push(Decoration.widget({ widget, side }).range(doc.line(line).to))
        }
        if (scene.kind === "waiting") {
            add(scene.place.line, new Waiting(scene.place))
            return Decoration.set(widgets)
        }

        const { spec, shown, stepPreview, tether, primary, source } = scene
        const highlight = ({ from, to }, style, text) => {
            if (from >= 0 && from < to && to <= doc.length && (!text || sliceDoc(doc, from, to) === text)) {
                widgets.push(Decoration.mark({ class: style }).range(from, to))
                return true
            }
            return false
        }
        for (const { span, style } of scene.marks) highlight(span, style)
        if (stepPreview) highlight(stepPreview, "cm-term-step-target", stepPreview.text)
        if (source?.nameRange && source.line !== spec.line)
            highlight(source.nameRange, "cm-witness-source", source.nameRange.name)
        if (scene.flow) lightCall(doc, widgets, scene.flow)
        if (scene.caller) add(scene.caller.line, new ReturnHook(spec), 2)
        if (tether) {
            add(tether.line, new WaitTether(tether), 4)
            if (tether.observed != null && tether.interactive)
                add(tether.targetLine, new ObservedValue(tether, spec.term), 4)
        }
        for (const item of scene.arrivals ?? []) {
            if (highlight(item, "cm-witness-term", item.text))
                add(item.line, new ObservedValue({
                    targetLine: item.line, targetName: item.sourceName, observed: item.value,
                }, item, true), 4)
        }
        if (shown.action || shown.tests?.length) {
            if (shown.action && shown.endLine) quietBody(doc, widgets, shown)
            else for (const { line, endLine } of skippedBlocks(shown)) {
                for (let n = line + 1; n < endLine && n <= doc.lines; n++)
                    widgets.push(Decoration.line({ class: "cm-witness-skipped" }).range(doc.line(n).from))
            }
        }
        if (primary) {
            const { effects, reserve } = scene.lines
            for (const [line, result] of effects) {
                if (line === spec.line) continue
                add(line, reserve ? new ProbeReading(line, result, reserve.get(line))
                    : new WitnessLensWidget({ line, text: result, focused: true, swatches: [], visitCount: 0 }))
            }
            add(primary.line, new WitnessLensWidget(primary))
            if (scene.branch) {
                const { term, visitIndex } = spec
                add(spec.site.line, new LensAction("cm-fork-link", "branch", "Show branch at " + term.label + " = " + primary.reading.number,
                    () => focusVisit(term, visitIndex)), 3)
            }
            for (const group of scene.groups) {
                const widget = new PassageLink(spec, group)
                const { line, to } = group[0]
                if (spec.walk && to != null) widgets.push(Decoration.widget({ widget, side: 3 }).range(to))
                else add(line, widget, 3)
            }
        }
        for (const note of scene.notes) add(note.line, new WitnessLensWidget(note), note.side)
        if (transfer && spec.watchSource && !spec.reading?.preview) {
            const term = watchTarget(spec.watchSource, spec.term, doc, selection.main, spec.site)
            const here = spec.spans?.some(span => span.from === term?.from && span.to === term?.to)
            if (term && !here) {
                const title = "Watch " + term.text
                add(term.line, new LensAction("cm-witness-lens", title, title, () => transfer(term, spec.watchSource)), 2)
            }
        }
        return Decoration.set(widgets, true)
    }

    const field = StateField.define({
        create: () => null,
        update(value, tr) {
            let next = tr.docChanged ? editedPlace(value?.place, tr) : value
            if (!tr.docChanged && tr.selection && next?.kind === "carry") next = null
            for (const effect of tr.effects) {
                if (effect.is(setLens)) next = effect.value
                else if (effect.is(setStepPreview) && next?.primary?.step &&
                    (!effect.value || effect.value === next.primary.step))
                    next = { ...next, stepPreview: effect.value }
            }
            return next
        },
        provide: f => EditorView.decorations.compute([f, "doc", "selection"], state => decorate(state.field(f), state)),
    })

    const extension = [field]
    if (gutterLineClass) {
        class Step extends GutterMarker {
            elementClass = "cm-witness-step"
        }
        const step = new Step()
        extension.push(gutterLineClass.compute([field, "doc"], state => {
            const line = stepLine(state.field(field)?.spec)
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
            const place = currentScene(view)?.place
            return place && selection.head >= place.from && selection.head <= place.to ? place : null
        },
        wait(view, place) {
            const pending = { kind: "waiting", place }
            view.dispatch({ effects: setLens.of(pending) })
            return () => {
                if (!view.destroyed && view.state.field(field, false) === pending)
                    view.dispatch({ effects: setLens.of(null) })
            }
        },
        paint(view, spec) {
            if (!view || view.destroyed) return
            const cur = currentScene(view) ?? null
            const next = displayWitness(spec, cur, view.state.doc, controls)
            if (next !== cur) view.dispatch({ effects: setLens.of(next) })
        },
        exhale(view, term) {
            if (!view?.dom || view.destroyed || view.state.field(field, false) !== null ||
                !term.text || view.state.doc.sliceString(term.from, term.to) !== term.text ||
                !view.dom.ownerDocument?.defaultView?.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) return
            const pulse = { kind: "afterglow", term }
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
            return currentScene(view)?.spec ?? null
        },
    }
}
