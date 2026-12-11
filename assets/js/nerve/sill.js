import { createEffect, pulse, whenDone } from '../kernel/motion.js'
import { controlsOf, moonControlsOf, sameVerb } from './controls.js'
import { CLOSED, LAP_MS, OPEN, START_DEG, TRACK, dialAngle, nearestAngle, openAt, radians, sealAt } from './ring.js'
import { RAIL_PAD_LEFT, RAIL_SPAN, RAIL_WIDTH, railLayout, railMsFromFraction } from './sill-rail.js'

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

function ticksPath(ticks, major) {
    const y1 = major ? 9.5 : 11.5
    const y2 = major ? 18.5 : 16.5
    let d = ''
    for (let i = 0; i < ticks.length; i++) {
        if (ticks[i].major !== major) continue
        d += `M${ticks[i].x} ${y1}V${y2}`
    }
    return d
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
    const railFade = `sill-rail-fade-${n}`
    const railMask = `sill-rail-mask-${n}`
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
      <span class="sill-time"><span></span><small>s</small></span>
      <span class="sill-rail-wrap" hidden>
        <div class="sill-rail" role="slider" tabindex="0" aria-label="Scrub time" aria-valuemin="0" aria-valuenow="0">
          <svg viewBox="0 0 ${RAIL_WIDTH} 28" aria-hidden="true">
            <defs>
              <linearGradient id="${railFade}" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stop-color="white" stop-opacity="1"/>
                <stop offset="0.72" stop-color="white" stop-opacity="1"/>
                <stop offset="1" stop-color="white" stop-opacity="0"/>
              </linearGradient>
              <mask id="${railMask}" maskUnits="userSpaceOnUse" x="0" y="0" width="${RAIL_WIDTH}" height="28">
                <rect x="0" y="0" width="${RAIL_WIDTH}" height="28" fill="url(#${railFade})"/>
              </mask>
            </defs>
            <g class="sill-rail-body" mask="url(#${railMask})">
              <line class="sill-rail-track" x1="${RAIL_PAD_LEFT}" y1="14" x2="${RAIL_WIDTH - 2}" y2="14"/>
              <path class="sill-rail-ticks-major" d=""/>
              <path class="sill-rail-ticks-minor" d=""/>
              <line class="sill-rail-baseline" x1="0" y1="20.5" x2="0" y2="20.5" hidden/>
            </g>
            <g class="sill-rail-pin" hidden>
              <line class="sill-rail-pin-cut" x1="0" y1="6.5" x2="0" y2="21.5"/>
              <circle class="sill-rail-pin-ring" cx="0" cy="14" r="2.2"/>
            </g>
            <line class="sill-rail-hover" x1="0" y1="5.5" x2="0" y2="22.5" hidden/>
            <g class="sill-rail-cursor">
              <line class="sill-rail-cut" x1="${RAIL_PAD_LEFT}" y1="4.5" x2="${RAIL_PAD_LEFT}" y2="23.5"/>
              <circle class="sill-rail-cue" cx="${RAIL_PAD_LEFT}" cy="14" r="3.4"/>
            </g>
          </svg>
        </div>
        <span class="sill-rail-actions">
          <button type="button" class="sill-revert" aria-label="Revert to baseline" title="Revert to baseline (Esc)" hidden>
            <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M5.2 6.6H11a3.9 3.9 0 0 1 0 7.8H7.6"/><path d="M7.6 4 5.2 6.6 7.6 9.2"/></svg>
          </button>
          <button type="button" class="sill-clear-ref" aria-label="Clear reference" title="Clear reference" hidden>
            <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M10.6 3.2a5.8 5.8 0 1 0 4.2 9.5 6.6 6.6 0 0 1-4.2-9.5Z"/><path d="M4.2 13.8 2.6 15.4"/></svg>
          </button>
        </span>
      </span>`
    const winder = el.querySelector('.sill-winder')
    const dial = el.querySelector('.sill-dial')
    const railWrap = el.querySelector('.sill-rail-wrap')
    const rail = el.querySelector('.sill-rail')
    const railTicksMajor = el.querySelector('.sill-rail-ticks-major')
    const railTicksMinor = el.querySelector('.sill-rail-ticks-minor')
    const railBaseline = el.querySelector('.sill-rail-baseline')
    const railPin = el.querySelector('.sill-rail-pin')
    const railPinCut = el.querySelector('.sill-rail-pin-cut')
    const railPinRing = el.querySelector('.sill-rail-pin-ring')
    const railHover = el.querySelector('.sill-rail-hover')
    const railCut = el.querySelector('.sill-rail-cut')
    const railCue = el.querySelector('.sill-rail-cue')
    const revertBtn = el.querySelector('.sill-revert')
    const clearRefBtn = el.querySelector('.sill-clear-ref')
    const band = el.querySelector('.sill-band')
    const coronaMask = el.querySelector('.sill-corona-mask')
    const turns = typeof el.querySelectorAll === 'function' ? [...el.querySelectorAll('.sill-turn')] : []
    const time = el.querySelector('.sill-time span')
    const unit = el.querySelector('.sill-time small')
    let dead = false
    let painted = null
    let angle = null
    let lapOffset = 0
    let railDragPointer = null
    let dragHorizonMs = null
    let railHoverMs = null
    let lastRailHorizon = null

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

    const STATE_CLASSES = [
        'is-rewinding', 'is-leaving', 'is-caught', 'has-moon', 'is-comparing',
        'is-dirty', 'is-bead', 'has-rail', 'is-hand-grabbing', ...PHASE_CLASSES,
    ]
    el.classList.remove(...STATE_CLASSES)
    el.removeAttribute('inert')

    const calm = () => {
        const source = typeof matchMedia === 'function' ? matchMedia : null
        if (source !== CALM_SRC) {
            CALM_SRC = source
            CALM = source ? source('(prefers-reduced-motion: reduce)') : null
        }
        return CALM?.matches === true
    }

    function resetRailDrag({ clearHorizon = false } = {}) {
        if (railDragPointer !== null) {
            try { rail?.releasePointerCapture?.(railDragPointer) } catch {}
        }
        railDragPointer = null
        dragHorizonMs = null
        railHoverMs = null
        if (clearHorizon) lastRailHorizon = null
    }

    function vanish() {
        sunset.end()
        settle.end()
        resetRailDrag({ clearHorizon: true })
        if (!owned()) return
        el.classList.remove(...STATE_CLASSES)
        el.removeAttribute('inert')
        if (railWrap) railWrap.hidden = true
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
        resetRailDrag({ clearHorizon: true })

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

    function turnTo(r, dialMs) {
        if (!turns.length) return
        let next
        if (calm()) {
            next = r.phase === 'finished' ? 0 : START_DEG
        } else if (r.phase === 'finished') {
            next = angle == null ? 0 : painted?.phase === 'finished' ? angle : nearestAngle(angle, 0)
        } else {
            const raw = dialAngle(dialMs)
            const continuous = painted != null && painted.phase !== 'finished' &&
                r.key === painted.key && dialMs >= painted.ms && dialMs - painted.ms <= LAP_MS
            if (angle == null) {
                next = dialAngle(dialMs % LAP_MS)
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

    function paintRail(r, paused, moon, hoverMs) {
        if (revertBtn) revertBtn.hidden = moon.revert == null
        if (clearRefBtn) clearRefBtn.hidden = moon.clearReference == null
        if (!railWrap) return
        railWrap.hidden = !paused
        if (!paused) return

        const layout = railLayout(r, { lockedHorizonMs: dragHorizonMs, hoverMs })
        if (layout.horizonMs !== lastRailHorizon) {
            lastRailHorizon = layout.horizonMs
            railTicksMajor?.setAttribute('d', ticksPath(layout.ticks, true))
            railTicksMinor?.setAttribute('d', ticksPath(layout.ticks, false))
        }
        if (railBaseline) {
            railBaseline.hidden = !layout.baselineSpan
            if (layout.baselineSpan) {
                railBaseline.setAttribute('x1', String(layout.baselineSpan.x0))
                railBaseline.setAttribute('x2', String(layout.baselineSpan.x1))
            }
        }
        if (railPin) {
            railPin.hidden = !layout.showPinGhost
            if (layout.showPinGhost) {
                const px = String(layout.pinX)
                railPinCut?.setAttribute('x1', px)
                railPinCut?.setAttribute('x2', px)
                railPinRing?.setAttribute('cx', px)
            }
        }
        if (railHover) {
            railHover.hidden = layout.hoverX == null
            if (layout.hoverX != null) {
                const hx = String(layout.hoverX)
                railHover.setAttribute('x1', hx)
                railHover.setAttribute('x2', hx)
            }
        }
        const nx = String(layout.nowX)
        railCut?.setAttribute('x1', nx)
        railCut?.setAttribute('x2', nx)
        railCue?.setAttribute('cx', nx)
        if (rail) {
            const nowMs = Math.round(Number.isFinite(r.tMs) ? r.tMs : r.ms)
            const scrubbable = r.canScrub === true && typeof r.scrubTo === 'function' && r.handGrabbing !== true
            rail.setAttribute('aria-valuemax', String(layout.horizonMs))
            rail.setAttribute('aria-valuenow', String(nowMs))
            rail.setAttribute('aria-disabled', scrubbable ? 'false' : 'true')
        }
    }

    function paint() {
        if (dead || !owned()) return
        const r = read()
        if (!r) return hide()

        if (!Number.isFinite(r.ms) || r.ms < 0) return hide()
        revive()
        const paused = r.phase === 'paused'
        const grabbing = r.handGrabbing === true
        if (!paused || grabbing) resetRailDrag({ clearHorizon: !paused })

        const moon = moonControlsOf(r)
        const hoverMs = Number.isFinite(railHoverMs) ? railHoverMs : moon.hoverMs
        const dialMs = paused && Number.isFinite(r.tMs) ? r.tMs : r.ms

        el.classList.toggle('has-moon', moon.hasMoon)
        el.classList.toggle('is-comparing', moon.comparing)
        el.classList.toggle('is-dirty', moon.dirty)
        el.classList.toggle('is-bead', Number.isFinite(hoverMs))
        el.classList.toggle('has-rail', paused)
        el.classList.toggle('is-hand-grabbing', grabbing)

        const shownMs = Number.isFinite(hoverMs) ? hoverMs : dialMs
        const step = Math.round(shownMs / 100)
        if (painted?.step !== step) {
            const [value, suffix] = reading(step)
            time.textContent = value
            if (unit && unit.textContent !== suffix) unit.textContent = suffix
        }
        if (painted?.caught !== r.caught) el.classList.toggle('is-caught', r.caught === true)
        const shown = controlsOf(r)
        if (painted?.phase !== r.phase) {
            for (const cls of PHASE_CLASSES) el.classList.toggle(cls, cls === `is-${r.phase}`)
        }
        if (painted?.name !== shown.name) dial.setAttribute('aria-label', shown.name)
        const restartVerb = shown.restart?.verb ?? 'Restart from beginning'
        if (painted?.restartVerb !== restartVerb) {
            winder.setAttribute('aria-label', restartVerb)
            winder.title = restartVerb
        }
        paintRail(r, paused, moon, hoverMs)

        const beam = angle
        const light = renderedDeg(beam ?? START_DEG) // must precede turnTo: a read taken after its own retarget can answer mid-glide (D079)
        turnTo(r, dialMs)

        showFace(r.phase === 'finished', beam, light)

        if (!sameVerb(painted?.toggle, shown.toggle)) dial.disabled = shown.toggle == null
        if (!sameVerb(painted?.restart, shown.restart)) winder.disabled = shown.restart == null
        painted = {
            step, ms: dialMs, key: r.key, phase: r.phase, caught: r.caught,
            toggle: shown.toggle, restart: shown.restart, name: shown.name, restartVerb,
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

    const moonAction = (pick) => () => {
        if (dead || !owned()) return
        const r = read()
        const control = pick(moonControlsOf(r))
        if (!control || typeof r?.[control.method] !== 'function' || painted?.key !== control.key) { paint(); return }
        r[control.method]()
        paint()
    }
    const revert = moonAction((moon) => moon.revert)
    const clearRef = moonAction((moon) => moon.clearReference)

    const canScrubNow = (r) =>
        r?.phase === 'paused' && r.handGrabbing !== true &&
        r.canScrub === true && typeof r.scrubTo === 'function'

    function fractionFromClientX(clientX) {
        const rect = rail?.getBoundingClientRect?.()
        if (!rect || !rect.width) return 0
        const left = rect.left + (RAIL_PAD_LEFT / RAIL_WIDTH) * rect.width
        const span = (RAIL_SPAN / RAIL_WIDTH) * rect.width
        if (span <= 0) return 0
        return (clientX - left) / span
    }

    function onRailPointerDown(e) {
        if (dead || !owned()) return
        if (e.button != null && e.button !== 0) return
        const r = read()
        if (!canScrubNow(r)) return
        dragHorizonMs = lastRailHorizon ?? railLayout(r).horizonMs
        railDragPointer = e.pointerId ?? 0
        try { rail.setPointerCapture?.(railDragPointer) } catch {}
        e.preventDefault?.()
        railHoverMs = null
        r.scrubTo(railMsFromFraction(fractionFromClientX(e.clientX), dragHorizonMs))
        paint()
    }

    function onRailPointerMove(e) {
        if (dead || !owned()) return
        const r = read()
        if (!canScrubNow(r)) {
            if (railDragPointer !== null || railHoverMs !== null) {
                resetRailDrag()
                paint()
            }
            return
        }
        if (railDragPointer !== null && (e.pointerId ?? 0) === railDragPointer) {
            const horizon = dragHorizonMs ?? lastRailHorizon ?? railLayout(r).horizonMs
            r.scrubTo(railMsFromFraction(fractionFromClientX(e.clientX), horizon))
            paint()
            return
        }
        if (railDragPointer === null) {
            const horizon = lastRailHorizon ?? railLayout(r).horizonMs
            const ms = railMsFromFraction(fractionFromClientX(e.clientX), horizon)
            if (railHoverMs !== ms) {
                railHoverMs = ms
                paint()
            }
        }
    }

    function onRailPointerUp(e) {
        if (railDragPointer === null || (e.pointerId ?? 0) !== railDragPointer) return
        try { rail.releasePointerCapture?.(railDragPointer) } catch {}
        railDragPointer = null
        dragHorizonMs = null
        paint()
    }

    function onRailPointerLeave() {
        if (railDragPointer === null && railHoverMs !== null) {
            railHoverMs = null
            paint()
        }
    }

    function onRailKeyDown(e) {
        if (dead || !owned()) return
        const r = read()
        if (!canScrubNow(r)) return
        const nowMs = Number.isFinite(r.tMs) ? r.tMs : r.ms
        const step = e.shiftKey ? 500 : 100
        let next = null
        if (e.key === 'ArrowLeft') next = Math.max(0, Math.round(nowMs - step))
        else if (e.key === 'ArrowRight') next = Math.max(0, Math.round(nowMs + step))
        else if (e.key === 'Home') next = 0
        else return
        e.preventDefault?.()
        railHoverMs = null
        r.scrubTo(next)
        paint()
    }

    winder.addEventListener('click', replay)
    dial.addEventListener('click', toggle)
    revertBtn?.addEventListener('click', revert)
    clearRefBtn?.addEventListener('click', clearRef)
    rail?.addEventListener('pointerdown', onRailPointerDown)
    rail?.addEventListener('pointermove', onRailPointerMove)
    rail?.addEventListener('pointerup', onRailPointerUp)
    rail?.addEventListener('pointercancel', onRailPointerUp)
    rail?.addEventListener('lostpointercapture', onRailPointerUp)
    rail?.addEventListener('pointerleave', onRailPointerLeave)
    rail?.addEventListener('keydown', onRailKeyDown)

    return {
        paint,
        destroy() {
            dead = true

            beat.end()
            sunset.end()
            settle.end()
            resetRailDrag({ clearHorizon: true })
            winder.removeEventListener('click', replay)
            dial.removeEventListener('click', toggle)
            revertBtn?.removeEventListener('click', revert)
            clearRefBtn?.removeEventListener('click', clearRef)
            rail?.removeEventListener('pointerdown', onRailPointerDown)
            rail?.removeEventListener('pointermove', onRailPointerMove)
            rail?.removeEventListener('pointerup', onRailPointerUp)
            rail?.removeEventListener('pointercancel', onRailPointerUp)
            rail?.removeEventListener('lostpointercapture', onRailPointerUp)
            rail?.removeEventListener('pointerleave', onRailPointerLeave)
            rail?.removeEventListener('keydown', onRailKeyDown)

            if (!owned()) return
            el.classList.remove(...STATE_CLASSES)
            el.removeAttribute('inert')
            el.replaceChildren()
            el.hidden = true
        },
    }
}

