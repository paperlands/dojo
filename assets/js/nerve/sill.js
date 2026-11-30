import { createEffect, pulse, whenDone } from '../kernel/motion.js'
import { controlsOf, sameVerb } from './controls.js'
import { CLOSED, LAP_MS, OPEN, START_DEG, TRACK, dialAngle, nearestAngle, openAt, radians, sealAt } from './ring.js'

const EXIT_MS = 700
const SEAL_MS = 620
const UNSEAL_MS = 340
const PHASE_CLASSES = ['is-running', 'is-paused', 'is-finished', 'is-fault']

let FACES = 0

let CALM = null, CALM_SRC = null

function reading(step) {
    const sec = step / 10
    if (sec < 60) return [sec.toFixed(1), 's']
    if (sec < 3600) return [`${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`, '']
    return [(sec / 3600).toFixed(1), 'h']
}

export function mountSill(el, { read }) {
    if (!el) return { paint() {}, destroy() {} }
    el.classList.add('nerve-sill')
    const n = ++FACES
    const face = `sill-face-${n}`
    const blur = `sill-blur-${n}`
    const haze = `sill-haze-${n}`
    const halo = `sill-halo-${n}`
    const ink = `sill-ink-${n}`
    el.innerHTML = `
      <button type="button" class="sill-winder" aria-label="Restart from beginning">
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4.4 13.6A6.35 6.35 0 1 0 3.25 6.35M2.55 3.65 3.25 6.35 6.05 5.55"/><path class="sill-hands" d="M9 5.65V9L11.4 10.25"/></svg>
      </button>
      <button type="button" class="sill-dial" aria-label="Pause">
        <span class="sill-ring" aria-hidden="true">
          <svg class="sill-defs" width="0" height="0">
            <defs>
              <clipPath id="${face}" clip-rule="evenodd"><path class="sill-band" d="${OPEN}"/></clipPath>
              <filter id="${blur}" x="-35%" y="-35%" width="170%" height="170%"><feGaussianBlur stdDeviation="2.2"/></filter>
              <mask id="${haze}" maskUnits="userSpaceOnUse" x="0" y="0" width="56" height="56">
                <path class="sill-corona-mask" transform="translate(8 8)" fill-rule="evenodd" fill="white" filter="url(#${blur})" d="${OPEN}"/>
              </mask>
            </defs>
          </svg>
          <span class="sill-corona" style="mask:url(#${haze});-webkit-mask:url(#${haze})">
            <svg class="sill-turn" viewBox="0 0 56 56">
              <defs>
                <linearGradient id="${halo}" gradientUnits="userSpaceOnUse" x1="28" y1="9" x2="28" y2="47">
                  <stop class="sill-glow" offset="0" stop-opacity="1"/>
                  <stop class="sill-glow" offset="0.48" stop-opacity="0.28"/>
                  <stop class="sill-glow" offset="1" stop-opacity="0"/>
                </linearGradient>
              </defs>
              <circle cx="28" cy="28" r="27" fill="url(#${halo})"/>
            </svg>
          </span>
          <span class="sill-face" style="clip-path:url(#${face})">
            <svg class="sill-turn" viewBox="0 0 40 40">
              <defs>
                <linearGradient id="${ink}" gradientUnits="userSpaceOnUse" x1="20" y1="3.4" x2="20" y2="36.6">
                  <stop class="sill-head" offset="0"/><stop class="sill-tail" offset="0.78"/>
                </linearGradient>
              </defs>
              <circle cx="20" cy="20" r="20" fill="url(#${ink})"/>
            </svg>
            <svg class="sill-overlay" viewBox="0 0 40 40">
              <path class="sill-wave" pathLength="1" d="${TRACK}"/>
            </svg>
          </span>
          <span class="sill-center">
            <svg class="sill-phase" viewBox="0 0 16 16"><g class="sill-moon" fill="currentColor"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width=".8"/><path d="M8 3 A5 5 0 0 0 8 13Z"/></g><g class="sill-stall" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3.5v5.5"/><circle cx="8" cy="12" r=".7" fill="currentColor" stroke="none"/></g></svg>
            <svg class="sill-action" viewBox="0 0 16 16"><path class="sill-play" d="M5 3.5 12 8 5 12.5Z"/><path class="sill-pause" d="M6 4v8m4-8v8"/><path class="sill-replay" d="M4 5.6A5 5 0 1 1 4 11.5M4 2.8v3.8h3.8"/></svg>
          </span>
        </span>
      </button>
      <span class="sill-time"><span></span><small>s</small></span>`
    const winder = el.querySelector('.sill-winder')
    const dial = el.querySelector('.sill-dial')
    const band = el.querySelector('.sill-band')
    const coronaMask = el.querySelector('.sill-corona-mask')
    const turns = typeof el.querySelectorAll === 'function' ? [...el.querySelectorAll('.sill-turn')] : []
    const time = el.querySelector('.sill-time span')
    const unit = el.querySelector('.sill-time small')
    let dead = false
    let painted = null
    let angle = null
    let lapOffset = 0

    let faceKey = null
    let seal = 0, sealGoal = 0, sealing = false
    const settle = createEffect()

    // The face's `d` cannot be interpolated by CSS (the open band is one contour, the ring two), so the seat between them is walked here. (id:nav-core-sill)
    function faceTo(deg, seat) {
        const key = seat >= 1 ? 'sealed' : seat <= 0 ? deg : `${seat.toFixed(4)}:${deg}`
        if (key === faceKey) return
        faceKey = key
        const d = seat >= 1 ? CLOSED : seat <= 0 ? openAt(radians(deg)) : sealAt(radians(deg), seat)
        band?.setAttribute('d', d)
        coronaMask?.setAttribute('d', d)
    }

    const clock = () => (typeof performance === 'object' && typeof performance.now === 'function' ? performance.now() : Date.now())

    function renderedDeg(fallback) {
        if (typeof getComputedStyle !== 'function' || !turns.length) return fallback
        const m = getComputedStyle(turns[0]).transform
        const n = m?.startsWith('matrix') ? m.slice(m.indexOf('(') + 1, -1).split(',').map(Number) : null
        if (!n || !Number.isFinite(n[0]) || !Number.isFinite(n[1]) || (!n[0] && !n[1])) return fallback
        return Math.round(nearestAngle(fallback, Math.atan2(n[1], n[0]) * 180 / Math.PI) * 100) / 100
    }

    function settleTo(goal, fromDeg, toDeg) {
        const from = seal
        sealing = true
        sealGoal = goal
        settle.start((fenced) => {
            const ms = goal === 1 ? SEAL_MS : UNSEAL_MS
            const begun = clock()
            let id = 0
            const frame = () => {
                if (!fenced()) return
                if (dead || !owned()) { sealing = false; return }
                const k = Math.min(1, Math.max(0, (clock() - begun) / ms))
                const e = 1 - Math.pow(1 - k, 5)
                seal = from + (goal - from) * e
                faceTo(fromDeg + (toDeg - fromDeg) * e, seal)
                if (k < 1) { id = requestAnimationFrame(frame); return }
                sealing = false
                faceTo(toDeg, seal)
            }
            frame()
            return () => {
                sealing = false
                if (id) cancelAnimationFrame(id)
            }
        })
    }

    function showFace(settled, beam, light) {
        const goal = settled ? 1 : 0
        const toDeg = angle ?? START_DEG
        if (sealing) {
            if (goal === sealGoal) return
            settle.end()
        }
        if (goal === seal) { faceTo(light, seal); return }
        if (beam == null || calm() || typeof requestAnimationFrame !== 'function') {
            seal = goal
            faceTo(light, seal)
            return
        }
        settleTo(goal, light, toDeg)
    }

    const beat = createEffect()
    const sunset = createEffect()

    el.classList.remove('is-rewinding', 'is-leaving', 'is-caught', ...PHASE_CLASSES)
    el.removeAttribute('inert')

    const calm = () => {
        const source = typeof matchMedia === 'function' ? matchMedia : null
        if (source !== CALM_SRC) {
            CALM_SRC = source
            CALM = source ? source('(prefers-reduced-motion: reduce)') : null
        }
        return CALM?.matches === true
    }

    function vanish() {

        sunset.end()
        settle.end()
        if (!owned()) return
        el.classList.remove('is-leaving', 'is-caught', ...PHASE_CLASSES)
        el.removeAttribute('inert')
        painted = null
        angle = null
        lapOffset = 0
        seal = 0
        sealing = false
        faceKey = null
        el.hidden = true
    }

    function revive() {
        if (!el.classList.contains('is-leaving')) return
        sunset.end()
        el.classList.remove('is-leaving')
        el.removeAttribute('inert')
    }

    function hide() {
        painted = null

        if (el.classList.contains('is-rewinding')) {
            beat.end()
            el.classList.remove('is-rewinding')
        }
        if (el.hidden || el.classList.contains('is-leaving')) return
        if (calm()) return vanish()
        sunset.start((fenced) => {
            el.classList.add('is-leaving')
            el.setAttribute('inert', '')

            return whenDone(el, { animation: 'sill-exit', ms: EXIT_MS }, () => {
                if (fenced()) vanish()
            })
        })
    }

    const owned = () => el.contains(winder)

    function turnTo(r) {
        if (!turns.length) return
        let next
        if (calm()) {
            next = r.phase === 'finished' ? 0 : START_DEG
        } else if (r.phase === 'finished') {
            next = angle == null ? 0 : painted?.phase === 'finished' ? angle : nearestAngle(angle, 0)
        } else {
            const raw = dialAngle(r.ms)
            const continuous = painted != null && painted.phase !== 'finished' &&
                r.key === painted.key && r.ms >= painted.ms && r.ms - painted.ms <= LAP_MS
            if (angle == null) {
                next = dialAngle(r.ms % LAP_MS)
                lapOffset = next - raw
            } else if (continuous) {
                next = lapOffset + raw
            } else {
                next = nearestAngle(angle, raw)
                lapOffset = next - raw
            }
        }
        next = Math.round(next * 100) / 100
        if (next === angle) return
        angle = next
        const rot = `rotate(${next}deg)`
        for (const t of turns) t.style.transform = rot
    }

    function paint() {
        if (dead || !owned()) return
        const r = read()
        if (!r) return hide()

        if (!Number.isFinite(r.ms) || r.ms < 0) return hide()
        revive()
        const step = Math.round(r.ms / 100)
        if (painted?.step !== step) {
            const [value, suffix] = reading(step)
            time.textContent = value
            if (unit && unit.textContent !== suffix) unit.textContent = suffix
        }
        if (painted?.caught !== r.caught) el.classList.toggle('is-caught', r.caught === true)
        const shown = controlsOf(r)
        if (painted?.phase !== r.phase) {
            for (const cls of PHASE_CLASSES) el.classList.toggle(cls, cls === `is-${r.phase}`)

            dial.setAttribute('aria-label', shown.name)
        }
        const beam = angle
        const light = renderedDeg(beam ?? START_DEG) // must precede turnTo: a read taken after its own retarget can answer mid-glide (D079)
        turnTo(r)

        showFace(r.phase === 'finished', beam, light)

        if (!sameVerb(painted?.toggle, shown.toggle)) dial.disabled = shown.toggle == null
        if (!sameVerb(painted?.restart, shown.restart)) winder.disabled = shown.restart == null
        painted = {
            step, ms: r.ms, key: r.key, phase: r.phase, caught: r.caught,
            toggle: shown.toggle, restart: shown.restart,
        }
        if (el.hidden) el.hidden = false
    }

    function invoke(kind) {
        if (dead || !owned()) return { done: false, moved: false }
        const r = read()
        const now = controlsOf(r)[kind]
        const seen = painted?.[kind]
        if (!now) { paint(); return { done: false, moved: false } }
        if (!sameVerb(seen, now)) {
            paint()
            return { done: false, moved: true }
        }
        const done = r[now.method]() === true
        paint()
        return { done, moved: false }
    }

    function acknowledge() {
        if (dead || !owned() || painted == null) return
        beat.start((fenced) => {

            pulse(el, 'is-rewinding', { names: ['sill-rewind', 'sill-ack'], within: ['.sill-winder', '.sill-wave'] })
            const timer = setTimeout(() => {
                if (fenced() && owned()) el.classList.remove('is-rewinding')
            }, 560)
            return () => clearTimeout(timer)
        })
    }

    function replay() {

        if (invoke('restart').done) acknowledge()
    }

    function toggle() { invoke('toggle') }

    winder.addEventListener('click', replay)
    dial.addEventListener('click', toggle)

    return {
        paint,
        destroy() {
            dead = true

            beat.end()
            sunset.end()
            settle.end()
            winder.removeEventListener('click', replay)
            dial.removeEventListener('click', toggle)

            if (!owned()) return
            el.classList.remove('is-rewinding', 'is-leaving', 'is-caught', ...PHASE_CLASSES)
            el.removeAttribute('inert')
            el.replaceChildren()
            el.hidden = true
        },
    }
}
