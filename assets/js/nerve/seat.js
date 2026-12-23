import { makeSlot, statusText } from './slot.js'
import { pulse, whenDone } from '../kernel/motion.js'

const BASE = Object.freeze({ fadeMs: 0, css: 'nerve-error' })

function heliosApex(signal) {
    return (signal?.msg ?? '').startsWith('ˏ')
}

function sameSeat(a, b) {
    if (a.kind !== b.kind) return false
    if (a.kind === 'helios') return true
    return statusText(a) === statusText(b)
}

export function createStatusSeat(zone, { health = () => null, nav = () => {} } = {}) {
    let event = null
    let fadeTimer = null
    let slot = null
    let fresh = false
    const leaving = new Set()

    function armFade() {
        clearTimeout(fadeTimer)
        fadeTimer = null
        if (!event) return
        if (event.signal.kind === 'helios' && event.signal.living) return
        fadeTimer = setTimeout(() => { event = null; fadeTimer = null; render() },
                               event.ch.fadeMs)
    }

    function baseSignal(h) {
        return {
            msg: h.msg, payload: h.payload ?? null, source: 'system',
            kind: 'health', ref: h.ref ?? null, tally: h.tally ?? 0, living: false,
        }
    }

    function want() {
        const h = health()
        if (h) return { signal: baseSignal(h), ch: BASE }
        return event
    }

    function render() {
        const next = want()
        if (!next) return retire()
        if (slot && sameSeat(slot.signal, next.signal)) {
            const arrived = fresh
            fresh = false
            const resumed = slot.signal.held && !next.signal.held && slot.signal.msg === next.signal.msg
            slot.update(next.signal)
            if (next.signal.kind === 'helios') {
                slot.el.classList.remove('helios-exit', 'helios-arrive')
                light(slot.el, next.signal, arrived && !resumed)
            }
            return
        }
        if (slot?.signal.kind === 'health') clear()
        else part()
        seat(next)
    }

    function seat(next) {
        const fade = next.ch.fadeMs > 0
        const s = makeSlot(next.signal, next.ch, {
            showSource: false,
            fade: next.signal.kind === 'health' ? true : fade,
        })

        if (next.signal.kind === 'health') {
            s.el.style.removeProperty('--hud-fade')
            s.el.classList.add('error-arrive')
        }
        if (next.signal.ref) s.el.addEventListener('click', () => nav(next.signal))
        if (next.signal.kind === 'helios') {
            if (!next.signal.held) s.el.classList.add('helios-arrive')
            light(s.el, next.signal, true)
        }
        slot = s
        zone.appendChild(s.el)
        for (const d of leaving) {
            d.el.classList.add('nerve-part')
            zone.appendChild(d.el)
        }
    }

    function light(el, signal, changed) {
        const held = signal.held === true
        el.classList.toggle('helios-held', held)
        el.classList.toggle('helios-living', signal.living === true && !held)
        el.classList.toggle('helios-apex', heliosApex(signal))
        if (held) el.classList.remove('helios-lit')

        else if (changed) pulse(el, 'helios-lit', { names: ['helios-radiate', 'helios-radiate-apex'], within: '.nerve-msg' })
    }

    function retire() {
        if (!slot) return
        if (slot.signal.kind !== 'helios') return clear()
        const el = slot.el
        slot = null
        el.classList.remove('helios-living')
        el.classList.add('helios-exit')
        leave(el, 'helios-exit', 700)
    }

    function part() {
        if (!slot) return
        const el = slot.el
        slot = null
        el.classList.remove('helios-living', 'helios-arrive', 'error-arrive')

        el.classList.add('nerve-part', 'nerve-dissolve')
        leave(el, 'nerve-dissolve', 400)
    }

    function leave(el, animation, fallbackMs) {
        const done = () => {
            leaving.delete(done)
            el.remove()
        }
        done.el = el
        done.now = whenDone(el, { animation, ms: fallbackMs }, done)
        leaving.add(done)
    }

    function clear() {
        if (!slot) return
        slot.el.remove()
        slot = null
    }

    return {
        push(signal, ch) { event = { signal, ch }; fresh = true; armFade(); render() },
        refresh: render,
        destroy() {
            clearTimeout(fadeTimer); fadeTimer = null; event = null

            for (const d of leaving) d.now()
            clear()
        },
    }
}
