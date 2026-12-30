import { paintText } from '../kernel/motion.js'
import { formatReading } from './series-reading.js'
import { createDeltaScrubSession, findScrubTargetAt } from './numeric-scrubber.js'
import { applyCheckedSplice, createSourceSnapshot } from '../turtling/trial_reading.js'

const DRAG_THRESHOLD_PX = 3
const DOUBLE_TAP_MS = 350
const EDGE_PX = 24
const EDGE_DWELL_MS = 150
const EDGE_RAMP_MS = 500
const EDGE_PX_PER_MS = 0.24

const NOOP_SCRUBBER = Object.freeze({
    extension: Object.freeze([]),
    isScrubbing: () => false,
    pressed: () => false,
    cancel: () => false,
    dispose() {},
})

function createEdgeHold(win, advance) {
    let frame = null, start = null, last = null, rate = 0, cue = null

    function stop() {
        if (frame != null) win.cancelAnimationFrame(frame)
        frame = start = last = null
        rate = 0
        cue?.remove()
        cue = null
    }

    function canContinue(snap) {
        const limit = rate < 0 ? snap.spec.min : snap.spec.max
        return limit == null || (rate < 0 ? snap.current > limit : snap.current < limit)
    }

    function tick(now) {
        frame = null
        start ??= now + EDGE_DWELL_MS
        last ??= start
        if (now > last) {
            const ramp = Math.min(1, (now - start) / EDGE_RAMP_MS)
            const snap = advance(rate * ramp * Math.min(32, now - last))
            last = now
            if (!rate || !snap || !canContinue(snap)) return stop()
        }
        frame = win.requestAnimationFrame(tick)
    }

    function move({ clientX, clientY }, dx, snap) {
        if (cue) cue.style.top = edgeTop(clientY)
        if (!dx || !win?.requestAnimationFrame) return
        const distance = dx < 0 ? clientX : win.innerWidth - 1 - clientX
        if (!(distance < EDGE_PX)) return stop()
        if (dx * rate < 0) stop()
        const strength = 1 - Math.max(0, distance) / EDGE_PX
        rate = Math.sign(dx) * EDGE_PX_PER_MS * (0.1 + 0.9 * strength ** 2)
        if (!canContinue(snap)) return stop()
        if (frame == null) {
            cue = win.document.createElement('span')
            cue.className = rate < 0 ? 'cm-scrub-edge left' : 'cm-scrub-edge right'
            cue.setAttribute('aria-hidden', 'true')
            cue.style.top = edgeTop(clientY)
            win.document.body.appendChild(cue)
            frame = win.requestAnimationFrame(tick)
        }
        cue.style.opacity = 0.5 + 0.5 * strength
    }

    function edgeTop(y) {
        return `clamp(0px, ${y < 32 ? y + 4 : y - 36}px, 100vh - 32px)`
    }

    return { move, stop }
}
function sameRange(a, b) {
    if (a === b) return true
    if (!a || !b) return false
    return a.from === b.from && a.to === b.to
}

function sameHover(a, b) {
    if (a === b) return true
    if (!a || !b) return false
    return sameRange(a.hover, b.hover) && sameRange(a.link, b.link)
}

function withinTokenBox(view, range, clientX, clientY) {
    if (typeof view.coordsAtPos !== 'function') return true
    const start = view.coordsAtPos(range.from)
    if (!start) return true
    const end = view.coordsAtPos(range.to) ?? view.coordsAtPos(Math.max(range.from, range.to - 1)) ?? start
    const left = Math.min(start.left, end.left) - 2
    const right = Math.max(start.right, end.right) + 4
    const top = Math.min(start.top, end.top) - 2
    const bottom = Math.max(start.bottom, end.bottom) + 2
    return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom
}

export function functionBead(term, pos) {
    if (!term || pos < term.from || pos > term.to) return null
    for (const match of term.text.matchAll(/(?<![A-Za-z_.])(sin|cos)(?=[[(])/g)) {
        const from = term.from + match.index, to = from + match[0].length
        if (pos >= from && pos <= to) {
            const text = match[0]
            const other = text === 'sin' ? 'cos' : 'sin'
            return { kind: 'choice', text, from, to, handleFrom: from, handleTo: to,
                at: dx => Math.abs(dx) >= 20 ? { text: other } : { text, magnetized: true } }
        }
    }
    return null
}

function hitTestScrubTarget(view, clientX, clientY, term) {
    if (!view || view.destroyed || typeof view.posAtCoords !== 'function') return null
    const pos = view.posAtCoords({ x: clientX, y: clientY })
    if (pos == null) return null
    const hit = functionBead(term, pos) ?? findScrubTargetAt(view.state.doc.toString(), pos)
    if (!hit) return null
    if (!withinTokenBox(view, { from: hit.handleFrom, to: hit.handleTo }, clientX, clientY)) return null
    return { hit, pos }
}

function shiftedHandleRange(state, textLength) {
    if (!state.isVariable) return null
    const delta = textLength - state.initialText.length
    const shift = state.from < state.initialHandleFrom ? delta : 0
    return {
        from: state.initialHandleFrom + shift,
        to: state.initialHandleTo + shift,
    }
}

export function createNumberScrubExtension(cm6, {
    onTap = null,
    onScrubStart = null,
    inspectedTerm = null,
    onScrubChange = null,
    onScrubEnd = null,
    shouldYield = null,
    now = () => Date.now(),
} = {}) {
    if (!cm6?.EditorView?.domEventHandlers || !cm6.StateEffect || !cm6.StateField || !cm6.Decoration) {
        return NOOP_SCRUBBER
    }

    const { EditorView, StateEffect, StateField, Decoration, WidgetType } = cm6
    const setVisualEffect = StateEffect.define()
    const hoverMark = Decoration.mark({ class: 'cm-number-scrub-hover' })
    const linkMark = Decoration.mark({ class: 'cm-number-scrub-link' })
    const activeMark = Decoration.mark({ class: 'cm-number-scrubbing' })
    const magnetMark = Decoration.mark({ class: 'cm-number-scrubbing cm-number-scrub-magnet' })

    const BaseWidget = typeof WidgetType === 'function' ? WidgetType : class {}

    class ScrubValueWidget extends BaseWidget {
        constructor(text, magnetized, readout = false) {
            super()
            this.text = text
            this.magnetized = Boolean(magnetized)
            this.readout = readout
        }
        eq(other) {
            return other instanceof ScrubValueWidget && other.readout === this.readout &&
                other.text === this.text && other.magnetized === this.magnetized
        }
        toDOM() {
            const el = document.createElement('span')
            this.updateDOM(el)
            return el
        }
        updateDOM(el) {
            const role = this.readout ? 'cm-number-scrub-readout' : 'cm-number-scrubbing cm-number-scrub-ghost'
            const style = this.magnetized ? role + ' cm-number-scrub-magnet' : role
            if (el.className !== style) el.className = style
            paintText(el, this.readout ? '=' + this.text : this.text)
            return true
        }
        ignoreEvent() {
            return false
        }
    }

    class ObservationWidget extends BaseWidget {
        constructor(value) {
            super()
            this.text = formatReading(value)
        }
        eq(other) {
            return other instanceof ObservationWidget && other.text === this.text
        }
        toDOM() {
            const el = document.createElement('span')
            el.className = 'cm-scrub-observation'
            this.updateDOM(el)
            return el
        }
        updateDOM(el) {
            paintText(el, this.text)
            return true
        }
    }
    const canReplaceWidget = typeof WidgetType === 'function' && typeof Decoration.replace === 'function'
    const canPointWidget = typeof WidgetType === 'function' && typeof Decoration.widget === 'function'

    const buildDecor = (visual) => {
        if (!visual) return Decoration.none
        const ranges = []
        if (visual.active && visual.active.to > visual.active.from) {
            const mark = visual.magnetized ? magnetMark : activeMark
            if (canReplaceWidget && typeof visual.text === 'string') {
                ranges.push(
                    Decoration.replace({
                        widget: new ScrubValueWidget(visual.text, visual.magnetized),
                    }).range(visual.active.from, visual.active.to),
                )
            } else {
                ranges.push(mark.range(visual.active.from, visual.active.to))
            }
            const handle = visual.handle
            if (handle && handle.to > handle.from && !sameRange(handle, visual.active)) {
                ranges.push(mark.range(handle.from, handle.to))
                if (canPointWidget && typeof visual.text === 'string') {
                    ranges.push(
                        Decoration.widget({
                            widget: new ScrubValueWidget(visual.text, visual.magnetized, true),
                            side: 1,
                        }).range(handle.to),
                    )
                }
            }
            if (canPointWidget && visual.reading) {
                const { at, value } = visual.reading
                ranges.push(Decoration.widget({ widget: new ObservationWidget(value), side: 1 }).range(at))
            }
        } else if (visual.hover && visual.hover.to > visual.hover.from) {
            ranges.push(hoverMark.range(visual.hover.from, visual.hover.to))
            const link = visual.link
            if (link && link.to > link.from && !sameRange(link, visual.hover)) {
                ranges.push(linkMark.range(link.from, link.to))
            }
        }
        if (ranges.length === 0) return Decoration.none
        ranges.sort((a, b) => a.from - b.from || a.to - b.to)
        return Decoration.set(ranges)
    }

    const visualField = StateField.define({
        create() {
            return Decoration.none
        },
        update(value, tr) {
            let next = value
            let updated = false
            for (const effect of tr.effects) {
                if (effect.is(setVisualEffect)) {
                    next = buildDecor(effect.value)
                    updated = true
                }
            }
            if (tr.docChanged && !updated) return Decoration.none
            return next
        },
        provide: (field) => EditorView.decorations.from(field),
    })

    let alive = true
    let drag = null
    let hoverVisual = null
    let lastTap = { time: 0, from: -1, to: -1, count: 0 }

    const docOf = (view) => view?.dom?.ownerDocument ?? globalThis.document ?? null
    const winOf = (view) => docOf(view)?.defaultView ?? globalThis.window ?? null

    const setScrubState = (view, on) => {
        view?.dom?.toggleAttribute?.('data-number-scrubbing', on)
        const root = docOf(view)?.documentElement
        if (!root?.classList) return
        if (on) root.classList.add('cm-number-scrubbing-active')
        else root.classList.remove('cm-number-scrubbing-active')
    }

    const dispatchVisual = (view, visual) => {
        if (!view || view.destroyed) return
        view.dispatch({ effects: setVisualEffect.of(visual) })
    }

    function showSample(state, edit, reading = null) {
        state.shown = edit
        dispatchVisual(state.view, {
            hover: null,
            active: { from: state.from, to: state.to },
            handle: state.isVariable ? { from: state.initialHandleFrom, to: state.initialHandleTo } : null,
            text: edit.change.insert,
            reading,
            magnetized: state.magnetized,
        })
    }
    const setHover = (view, next) => {
        if (sameHover(hoverVisual, next)) return
        hoverVisual = next
        if (!drag?.dragging) {
            dispatchVisual(view, next ? { hover: next.hover, link: next.link, active: null } : null)
        }
    }

    const releaseCapture = (state) => {
        try {
            if (state?.captureEl && state.pointerId != null) {
                state.captureEl.releasePointerCapture?.(state.pointerId)
            }
        } catch {}
    }

    const detachWindow = (state) => {
        const win = state?.win
        if (!win) return
        win.removeEventListener?.('pointermove', state.onMove)
        win.removeEventListener?.('pointerup', state.onUp)
        win.removeEventListener?.('pointercancel', state.onCancel)
        win.removeEventListener?.('keydown', state.onKeyDown, true)
        win.removeEventListener?.('keyup', state.modifiers, true)
        win.removeEventListener?.('blur', state.onCancel)
        state.captureEl?.removeEventListener?.('lostpointercapture', state.onCancel)
        state.edge?.stop()
    }

    const cancel = (view = null, docChanged = false) => {
        if (!drag) return false
        const state = drag
        const target = view ?? state.view
        drag = null
        detachWindow(state)
        releaseCapture(state)
        setScrubState(target, false)
        hoverVisual = null
        if (!state.dragging) return false
        if (!docChanged) dispatchVisual(target, { hover: null, active: null })
        onScrubEnd?.({
            view: target,
            target: state.hit,
            committed: false,
            reverted: true,
            text: state.initialText,
            initialText: state.initialText,
        })
        return true
    }

    const current = state => state && state === drag && alive && !state.view.destroyed &&
        !state.view.state.readOnly && shouldYield?.() !== true && state.view.state.doc.toString() === state.snapshot.source
    const finishDrag = (state, { cancelled = false, event } = {}) => {
        if (drag !== state) return
        const target = state.view
        if (cancelled || !current(state)) {
            cancel(target)
            return
        }
        drag = null
        detachWindow(state)
        releaseCapture(state)
        setScrubState(target, false)
        hoverVisual = null

        if (!state.dragging) {
            lastTap = { time: now(), from: state.initialHandleFrom, to: state.initialHandleTo, count: 1 }
            if (target && !target.destroyed) {
                target.focus?.()
                const anchor = Math.max(0, Math.min(target.state.doc.length, state.clickPos))
                target.dispatch({ selection: { anchor } })
                if (event?.pointerType === 'mouse' && Math.abs(event.clientY - state.startY) < DRAG_THRESHOLD_PX)
                    onTap?.(target, anchor)
            }
            return
        }

        const edit = state.shown
        const { change } = edit
        const changed = change.insert !== edit.expectedText
        let committed = false
        if (target && !target.destroyed) {
            const docNow = target.state.doc.toString()
            const handle = shiftedHandleRange(state, change.insert.length)
            const term = inspectedTerm?.()
            const { selection } = target.state
            const keep = term && term.from <= state.initialHandleFrom && term.to >= state.initialHandleTo &&
                term.from <= selection.main.from && term.to >= selection.main.to
            if (changed) {
                const nextDocLen = edit.toSnapshot.source.length
                const caret = Math.min(nextDocLen, handle?.to ?? change.from + change.insert.length)
                target.dispatch({
                    changes: change,
                    selection: keep ? selection.map(target.state.changes(change)) : { anchor: caret },
                    effects: setVisualEffect.of({ hover: null, active: null }),
                    userEvent: 'input.scrub',
                })
                committed = true
            } else {
                const caret = state.isVariable
                    ? Math.max(0, Math.min(docNow.length, state.initialHandleTo))
                    : Math.max(0, Math.min(docNow.length, state.to))
                target.dispatch({
                    selection: keep ? selection : { anchor: caret },
                    effects: setVisualEffect.of({ hover: null, active: null }),
                })
            }
            target.focus?.()
        }
        onScrubEnd?.({
            view: target,
            target: state.hit,
            committed,
            reverted: !committed && changed,
            text: committed ? change.insert : state.initialText,
            initialText: state.initialText,
        })
    }

    const domHandlers = EditorView.domEventHandlers({
        pointermove(event, view) {
            if (!alive || drag || view.state.readOnly) return false
            if ((event.buttons ?? 0) !== 0 || shouldYield?.() === true) {
                setHover(view, null)
                return false
            }
            const found = hitTestScrubTarget(view, event.clientX, event.clientY, inspectedTerm?.())
            if (!found) {
                setHover(view, null)
                return false
            }
            const { hit } = found
            setHover(view, {
                hover: { from: hit.handleFrom, to: hit.handleTo },
                link: hit.kind === 'variable' ? { from: hit.from, to: hit.to } : null,
            })
            return false
        },
        pointerleave(_event, view) {
            if (!drag) setHover(view, null)
            return false
        },
        pointerdown(event, view) {
            if (!alive || drag || view.state.readOnly) return false
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return false
            if (shouldYield?.() === true) return false
            const found = hitTestScrubTarget(view, event.clientX, event.clientY, inspectedTerm?.())
            if (!found) return false

            const { hit, pos } = found
            const t = now()
            const repeated = (t - lastTap.time) < DOUBLE_TAP_MS &&
                lastTap.from === hit.handleFrom &&
                lastTap.to === hit.handleTo
            if (repeated && lastTap.count === 1) {
                lastTap = { time: t, from: hit.handleFrom, to: hit.handleTo, count: 2 }
                event.preventDefault()
                setHover(view, null)
                view.focus?.()
                view.dispatch({ selection: { anchor: hit.handleFrom, head: hit.handleTo } })
                return true
            }
            if (repeated && lastTap.count >= 2) {
                lastTap = { time: 0, from: -1, to: -1, count: 0 }
                setHover(view, null)
                return false
            }

            event.preventDefault()

            const win = winOf(view)
            const captureEl = typeof view.dom?.setPointerCapture === 'function'
                ? view.dom
                : (typeof event.target?.setPointerCapture === 'function' ? event.target : null)
            const state = {
                view,
                win,
                hit,
                isVariable: hit.kind === 'variable',
                initialHandleFrom: hit.handleFrom,
                initialHandleTo: hit.handleTo,
                clickPos: pos,
                startX: event.clientX,
                startY: event.clientY,
                lastX: event.clientX,
                pointerId: event.pointerId,
                captureEl,
                dragging: false,
                session: null,
                snapshot: createSourceSnapshot(view.state.doc.toString()),
                from: hit.from,
                to: hit.to,
                initialText: hit.text,
                edit: null,
                magnetized: false,
                onMove: null,
                onUp: null,
                onCancel: null,
                onKeyDown: null,
            }

            const owns = ev => ev?.pointerId == null || state.pointerId == null || state.pointerId === ev.pointerId
            state.modifiers = ev => {
                state.fine = ev.shiftKey === true
                state.coarse = ev.altKey === true
            }
            function advance(deltaPx) {
                if (!current(state)) {
                    if (drag === state) cancel(view)
                    return null
                }
                const snap = hit.at ? hit.at(state.lastX - state.startX) : state.session.scrubBy(deltaPx, state)
                preview(snap)
                return snap
            }
            state.onMove = (ev) => {
                if (drag !== state || !owns(ev)) return
                if (!state.dragging) {
                    if (!current(state)) return cancel(view)
                    if (Math.abs(ev.clientX - state.startX) < DRAG_THRESHOLD_PX) return
                    view.focus?.()
                    if (!current(state)) return cancel(view)
                    state.dragging = true
                    if (!hit.at) {
                        state.session = createDeltaScrubSession(hit.text, hit.commandName)
                        state.edge = createEdgeHold(win, advance)
                    }
                    try {
                        if (state.pointerId != null) state.captureEl?.setPointerCapture?.(state.pointerId)
                    } catch {}
                    setScrubState(view, true)
                    onScrubStart?.({ view, target: hit, startX: state.startX, initialDoc: state.snapshot.source })
                }
                const deltaPx = ev.clientX - state.lastX
                state.lastX = ev.clientX
                state.modifiers(ev)
                const snap = advance(deltaPx)
                if (snap && drag === state) state.edge?.move(ev, deltaPx, snap)
            }

            function preview(snap) {
                const nextMagnet = snap.magnetized === true
                const textChanged = snap.text !== state.edit?.change.insert
                const magnetChanged = nextMagnet !== state.magnetized
                if (!textChanged && !magnetChanged) return

                if (textChanged) {
                    const checked = applyCheckedSplice(state.snapshot, {
                        from: state.from, to: state.to, expectedText: state.initialText, insert: snap.text,
                    })
                    if (!checked.ok) return cancel(view)
                    state.edit = checked.edit
                }
                state.magnetized = nextMagnet
                if (snap.text === state.initialText) state.sampled = false
                if (!state.sampled) showSample(state, state.edit)
                if (textChanged) {
                    const { edit } = state
                    onScrubChange?.({
                        clientX: state.lastX,
                        view,
                        target: hit,
                        edit,
                        initialDoc: edit.fromSnapshot.source,
                        candidateDoc: edit.toSnapshot.source,
                        text: snap.text,
                        value: snap.current,
                        magnetized: nextMagnet,
                        changed: snap.text !== state.initialText,
                    })
                }
            }

            state.onUp = ev => owns(ev) && finishDrag(state, { event: ev })
            state.onCancel = ev => owns(ev) && finishDrag(state, { cancelled: true })
            state.onKeyDown = (ev) => {
                if (drag !== state || !state.dragging) return
                state.modifiers(ev)
                if (ev.key === 'Escape') {
                    ev.preventDefault()
                    ev.stopPropagation()
                    cancel(view)
                }
            }

            drag = state
            win?.addEventListener?.('pointermove', state.onMove)
            win?.addEventListener?.('pointerup', state.onUp)
            win?.addEventListener?.('pointercancel', state.onCancel)
            win?.addEventListener?.('keydown', state.onKeyDown, true)
            win?.addEventListener?.('keyup', state.modifiers, true)
            win?.addEventListener?.('blur', state.onCancel)
            captureEl?.addEventListener?.('lostpointercapture', state.onCancel)
            return true
        },
    })

    return {
        extension: [visualField, domHandlers],
        pressed: () => drag !== null,
        isScrubbing: () => Boolean(drag?.dragging),
        cancel,
        canPreview: () => current(drag) && drag.dragging,
        present(edit, complete, reading = null) {
            if (!drag?.dragging || drag.snapshot !== edit.fromSnapshot) return
            drag.sampled = complete
            if (edit !== drag.shown || reading) showSample(drag, edit, reading)
        },
        dispose() {
            if (!alive) return
            alive = false
            cancel()
            hoverVisual = null
        },
    }
}

