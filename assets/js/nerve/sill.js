// Draws the pulled reading. A click runs the painted intent; the shell re-asks.
// (id:nav-core-sill)
import { createEffect, pulse, whenDone } from '../kernel/motion.js'
import { controlsOf, sameVerb } from './controls.js'
import { CLOSED, LAP_MS, OPEN, START_DEG, TRACK, dialAngle, nearestAngle, openAt, radians } from './ring.js'

// Fallback if the exit animation never ends.
const EXIT_MS = 700

// ONE CRESCENT PER MOUNT. Static contours mask two turning light layers (band +
// directional corona), driven directly by elapsed time with zero perpetual animation.
// (id:nav-core-sill)
let FACES = 0

// The page's reduced-motion list, resolved once. (id:nav-core-sill)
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
    // ONE SILHOUETTE, TWO CONSUMERS: the clip that holds the light, and the mask that
    // spends it on haze. Keyed on its INPUTS, never on the built string: a contour is two
    // arrays and ~700 strings, so a still ring must not build one to discover it is idle.
    // (id:nav-core-sill)
    let faceKey = null
    function faceTo(sealed, head) {
        const key = sealed ? 'sealed' : head
        if (key === faceKey) return
        faceKey = key
        const d = sealed ? CLOSED : openAt(head)
        band?.setAttribute('d', d)
        coronaMask?.setAttribute('d', d)
    }
    // TWO transients, ONE lifetime convention: a start supersedes, an end
    // retires, and a completion only writes while its own start stands.
    // (id:outer-sill-lifetime)
    const beat = createEffect()
    const sunset = createEffect()

    // A successor takes presentation it OWNS. A predecessor may have left a glow
    // or an exit on the shared host, with a completion that can no longer write
    // here — so the state must not be inherited either. (id:outer-sill-lifetime)
    el.classList.remove('is-rewinding', 'is-leaving')
    el.removeAttribute('inert')

    // One MediaQueryList for the page: asking matchMedia() again on every tick hands back
    // a fresh list per instrument per frame. The cached list still tracks the OS setting
    // live, and a host that swaps the source (a test shim) re-resolves once and only then.
    // (id:nav-core-sill)
    const calm = () => {
        const source = typeof matchMedia === 'function' ? matchMedia : null
        if (source !== CALM_SRC) {
            CALM_SRC = source
            CALM = source ? source('(prefers-reduced-motion: reduce)') : null
        }
        return CALM?.matches === true
    }

    function vanish() {
        // A late sunset must not write a successor's host. (id:outer-sill-lifetime)
        sunset.end()
        if (!owned()) return
        el.classList.remove('is-leaving', 'is-caught')
        el.removeAttribute('inert')
        // A hidden instrument advertises no play. (id:outer-sill)
        delete el.dataset.playback
        painted = null
        angle = null
        lapOffset = 0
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
        // A beat outlives no instrument: the glow is this play's, not the next
        // one's. Cancel it here, where the reading it belonged to dies.
        // (id:outer-sill-lifetime)
        // Only touch the host when there is an effect to retire: a concealment
        // that writes nothing must record nothing. (id:outer-sill)
        if (el.classList.contains('is-rewinding')) {
            beat.end()
            el.classList.remove('is-rewinding')
        }
        if (el.hidden || el.classList.contains('is-leaving')) return
        if (calm()) return vanish()   // reduced motion: no sunset, and no linger
        sunset.start((fenced) => {
            el.classList.add('is-leaving')
            el.setAttribute('inert', '')
            // A late completion is not a statement about a successor.
            return whenDone(el, { animation: 'sill-exit', ms: EXIT_MS }, () => {
                if (fenced()) vanish()
            })
        })
    }
    // Still our nodes? A successor may own the element. (id:outer-sill-lifetime)
    const owned = () => el.contains(winder)

    // The head's position IS elapsed time; discontinuities unwrap within ±180°
    // so a rewind or reseat glides cleanly instead of whipping across laps.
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
        // An instant the reader never supplied is not invented as zero: the
        // instrument says nothing rather than a wrong time. (id:outer-sill)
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
            el.dataset.playback = r.phase
            el.classList.toggle('is-resting', r.phase !== 'running')
            // The seat stays named whether or not it may act. (id:nav-core-sill)
            dial.setAttribute('aria-label', shown.name)
        }
        turnTo(r)
        // Closure is a STATE, not an animation: the settle bloom covers the frame the
        // ring sheathes. While a play stands the band is a loaded brush whose wet end
        // rides the head, so the silhouette is written with the light it holds.
        // (id:nav-core-sill)
        faceTo(r.phase === 'finished', radians(angle ?? START_DEG))
        // A control that cannot act says so, and an absent fact is not a grant.
        // (id:outer-sill)
        if (!sameVerb(painted?.toggle, shown.toggle)) dial.disabled = shown.toggle == null
        if (!sameVerb(painted?.restart, shown.restart)) winder.disabled = shown.restart == null
        painted = {
            step, ms: r.ms, key: r.key, phase: r.phase, caught: r.caught,
            toggle: shown.toggle, restart: shown.restart,
        }
        if (el.hidden) el.hidden = false
    }
    // A PRESS RUNS THE VERB IT PAINTED OR NOTHING AT ALL. A world that moves under
    // the pointer repaints instead of inverting the hand: an offer standing now
    // that the hand never saw — another phase, another play's same-named verb — is
    // not the one this click was for, so the click only re-offers it.
    // Admission stays below, in dial.js. (id:outer-sill)
    function invoke(kind) {
        if (dead || !owned()) return { done: false, moved: false }
        const r = read()
        const now = controlsOf(r)[kind]
        const seen = painted?.[kind]
        if (!now) { paint(); return { done: false, moved: false } }   // no offer, no act
        if (!sameVerb(seen, now)) {
            paint()                                   // the seat moved: re-offer, never act
            return { done: false, moved: true }
        }
        const done = r[now.method]() === true
        paint()
        return { done, moved: false }
    }

    // The beat belongs to the reading that earned it: absent instrument, dead
    // mount, or a successor's host means no beat at all. (id:outer-sill-lifetime)
    function acknowledge() {
        if (dead || !owned() || painted == null) return
        beat.start((fenced) => {
            // A second accepted rewind must RESTART the named one-shot, not merely
            // extend a class that is already there. (id:nav-core-sill)
            pulse(el, 'is-rewinding', { names: ['sill-rewind', 'sill-ack'], within: ['.sill-winder', '.sill-wave'] })
            const timer = setTimeout(() => {
                if (fenced() && owned()) el.classList.remove('is-rewinding')
            }, 560)
            return () => clearTimeout(timer)
        })
    }

    // The winder's own gesture, and never a second beat for the same press. A
    // replay that died with its reading donates no glow. (id:outer-sill-lifetime)
    function replay() {
        // Only an act earns the beat; acknowledge refuses a reading already gone.
        if (invoke('restart').done) acknowledge()
    }

    function toggle() { invoke('toggle') }

    winder.addEventListener('click', replay)
    dial.addEventListener('click', toggle)

    return {
        paint,
        destroy() {
            dead = true
            // Retire first: a late completion writes nothing.
            beat.end()
            sunset.end()
            winder.removeEventListener('click', replay)
            dial.removeEventListener('click', toggle)
            // A dead sill does not write a successor's host. (id:outer-sill-lifetime)
            if (!owned()) return
            el.classList.remove('is-rewinding', 'is-leaving')
            el.removeAttribute('inert')
            el.replaceChildren()
            el.hidden = true
        },
    }
}
