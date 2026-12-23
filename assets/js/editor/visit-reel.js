import { formatReading } from './series-reading.js'
import { visitDrag, visitWheel, withinGrip } from './visit-motion.js'

const indexAt = event => {
    const index = event.target?.dataset?.visit
    return index == null ? null : Number(index)
}
const motion = win => win?.matchMedia?.('(prefers-reduced-motion: no-preference)').matches

export function paintReel(reel, { samples, visitIndex: at, visitCount: count, reading, loopPosition, following }, doc) {
    const first = at == null ? 0 : at - 1
    const previous = reel.dataset.center === '' ? 1 : Number(reel.dataset.center)
    const slide = at != null && at !== previous && Number.isFinite(previous) &&
        !reel.parentElement?.dataset.winding && motion(doc.defaultView)
    reel.dataset.center = at ?? ''
    reel.dataset.progress = at == null ? count > 3 ? '…' : '' : `${at + 1}/${count}`
    if (loopPosition) reel.dataset.loopPosition = 'true'
    else delete reel.dataset.loopPosition
    for (let i = 0; i < 3; i++) {
        const index = first + i
        const cell = reel.children[i] ?? reel.appendChild(doc.createElement('span'))
        cell.className = index === at ? 'cm-witness-now' : 'cm-witness-neighbor'
        cell.style?.setProperty('--slot', i + 1)
        cell.style?.setProperty('--side', i - 1)
        if (index < 0 || index >= count || (following && index > at)) {
            delete cell.dataset.visit
            cell.textContent = ''
            cell.title = ''
        } else {
            cell.dataset.visit = String(index)
            cell.textContent = index === at ? reading.number : formatReading(samples[index])
            cell.title = following ? '' : `Visit ${index + 1}/${count} · click to focus, drag or scroll to scrub`
        }
        if (slide) cell.animate([{ translate: `${Math.sign(at - previous) * 80}%` }, { translate: '0%' }],
            { duration: 145, easing: 'cubic-bezier(.2,.85,.3,1)' })
    }
}

function settle(button, hand) {
    if (!hand) return
    if (hand.frame != null) hand.win.cancelAnimationFrame(hand.frame)
    hand.frame = null
    delete button.dataset.winding
    button.style?.removeProperty('--wind')
}

function coast(button, hand, trajectory, wind) {
    if (!trajectory) return settle(button, hand)
    const start = hand.win.performance.now()
    function tick(now) {
        if (!button.isConnected) return settle(button, hand)
        wind(trajectory.at(now - start))
        if (hand.frame == null) return
        if (now - start >= trajectory.duration) settle(button, hand)
        else hand.frame = hand.win.requestAnimationFrame(tick)
    }
    hand.frame = hand.win.requestAnimationFrame(tick)
}

export function createVisitReel(roll, preview, focus) {
    const moved = new WeakSet()
    const hands = new WeakMap()

    function clearProbe(hand, restore) {
        if (!hand?.cell) return
        delete hand.cell.dataset.probe
        hand.cell = null
        hand.at = null
        if (restore) preview?.(hand.term, null)
    }

    function gripEmber(button, widget, event, hand) {
        if (event.button !== 0 || event.isPrimary === false || hand.down) return
        settle(button, hand)
        const { pointerId, clientX, clientY } = event
        const { term, visitIndex, visitCount } = widget
        const grip = { term, visitIndex, visitCount }
        const hit = indexAt(event)
        const drag = visitDrag(grip, atFocus(hand, event) ? visitIndex : hit, event.timeStamp)
        hand.tap = null
        const animate = motion(hand.win)
        let last = visitIndex
        moved.delete(button)
        hand.down = true
        button.setPointerCapture(pointerId)

        function wind({ index: next, offset }) {
            if (animate) button.style.setProperty('--wind', offset)
            clearProbe(hand, last === next)
            if (last === next) return
            last = next
            roll(next == null ? 0 : next - (visitIndex ?? -1), grip)
        }

        button.onpointermove = e => {
            if (e.pointerId !== pointerId) return
            const sample = drag.move(e.clientX - clientX, (clientY ?? 0) - (e.clientY ?? 0), e.timeStamp)
            if (!sample) return
            hand.focus = null
            moved.add(button)
            button.dataset.winding = 'true'
            wind(sample)
        }
        button.onpointerup = button.onpointercancel = button.onlostpointercapture = e => {
            if (e.pointerId !== pointerId) return
            hand.down = false
            button.onpointermove = hand.hover
            button.onpointerup = button.onpointercancel = button.onlostpointercapture = null
            if (!moved.has(button)) {
                if (e.type === 'pointerup') hand.tap = hit
                if (e.type !== 'pointerup' || !button.matches?.(':hover')) clearProbe(hand, true)
                return
            }
            if (e.type !== 'pointerup' || (!widget.watching && !button.matches?.(':hover'))) {
                settle(button, hand)
                roll(0, grip)
                return
            }
            if (!widget.watching) hand.restore ??= grip
            coast(button, hand, animate && drag.release(e.timeStamp), wind)
        }
    }

    function atFocus(hand, event) {
        const point = hand.focus
        if (!point) return false
        if (withinGrip(event.clientX - point.x, event.clientY - point.y)) return true
        hand.focus = null
        return false
    }

    function activate(button, event) {
        if (moved.delete(button) && event?.detail) return true
        const hand = hands.get(button)
        if (!hand || !event || !focus) return false
        const index = indexAt(event) ?? (event.detail ? hand.tap : null)
        hand.tap = null
        if (index == null) return false
        clearProbe(hand, false)
        hand.restore = null
        hand.wheel = visitWheel()
        hand.focus = { x: event.clientX, y: event.clientY }
        focus(hand.term, index)
        return true
    }

    function bind(button, widget) {
        let hand = hands.get(button)
        if (!hand || hand.term !== widget.term) {
            unbind(button)
            hand = { term: widget.term, wheel: visitWheel(), win: button.ownerDocument?.defaultView }
            hands.set(button, hand)
        }
        const { term, visitIndex, visitCount } = widget
        const grip = { term, visitIndex, visitCount }
        if (hand.at != null && (hand.center !== visitIndex || hand.watching !== widget.watching))
            clearProbe(hand, false)
        hand.center = visitIndex
        hand.watching = widget.watching
        hand.hover = e => {
            if (e.pointerType === 'touch' || hand.down || hand.frame != null) return
            if (atFocus(hand, e)) return
            const index = indexAt(e)
            if (hand.at === index) return
            clearProbe(hand, false)
            if (index != null) {
                hand.at = index
                hand.cell = e.target
                hand.cell.dataset.probe = 'true'
            }
            preview?.(term, index)
        }
        if (!hand.down) button.onpointermove = hand.hover
        button.onpointerleave = () => {
            if (hand.down) return
            hand.focus = null
            clearProbe(hand, true)
            if (hand.restore && !widget.watching) {
                settle(button, hand)
                roll(0, hand.restore)
            }
            hand.restore = null
        }
        button.onpointerdown = e => gripEmber(button, widget, e, hand)
        button.onwheel = e => {
            if (e.ctrlKey || e.metaKey || hand.down) return
            const distance = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
            if (!distance) return
            e.preventDefault()
            e.stopPropagation()
            settle(button, hand)
            const hit = atFocus(hand, e) ? visitIndex : indexAt(e)
            const next = hand.wheel(distance, e.deltaMode, e.timeStamp, grip, hit)
            if (next == null) return
            clearProbe(hand, visitIndex === next)
            if (next === visitIndex) return
            if (!widget.watching) hand.restore ??= grip
            roll(next - (visitIndex ?? -1), grip)
        }
    }

    function unbind(button) {
        const hand = hands.get(button)
        clearProbe(hand, false)
        settle(button, hand)
        button.onpointerdown = button.onpointermove = button.onpointerleave = button.onwheel = null
        button.onpointerup = button.onpointercancel = button.onlostpointercapture = null
        hands.delete(button)
    }

    return { bind, unbind, activate }
}
