import { createEffect, pulse, whenDone } from '../kernel/motion.js'
import { controlsOf, moonControlsOf, sameVerb } from './controls.js'
import { CLOSED, LAP_MS, OPEN, START_DEG, TRACK, dialAngle, nearestAngle, openAt, radians, sealAt } from './ring.js'
import { RAIL_CENTER, RAIL_LABEL_COUNT, RAIL_WIDTH, railEdgeRate, railEndMs, railLabel, railLayout, railLimitMs, railMsAt, railScale, railTime } from './sill-rail.js'

const EXIT_MS = 700
const SEAL_MS = 620
const UNSEAL_MS = 340
const PHASE_CLASSES = ['is-running', 'is-paused', 'is-finished', 'is-fault']

let FACES = 0

let CALM = null, CALM_SRC = null

function reading(step, digits = 1) {
    const sec = step / 10 ** digits
    if (sec < 60) return [sec.toFixed(digits), 's']
    if (sec < 3600) return [`${Math.floor(sec / 60)}:${(sec % 60).toFixed(digits).padStart(3 + digits, '0')}`, '']
    return [`${Math.floor(sec / 3600)}h${String(Math.floor(sec / 60) % 60).padStart(2, '0')}`, 'm']
}

function ticksPath(ticks, major) {
    const y1 = major ? 9 : 14
    const y2 = 21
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
    const railMajor = `sill-rail-major-${n}`
    const railLight = `sill-rail-light-${n}`
    const railBeam = `sill-rail-beam-${n}`
    const railHalo = `sill-rail-halo-${n}`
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
        <span class="sill-rail" role="spinbutton" tabindex="0" aria-label="Scrub time" aria-valuemin="0" aria-valuenow="0">
          <svg viewBox="0 0 ${RAIL_WIDTH} 36" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="${railFade}" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stop-color="white" stop-opacity="0"/>
                <stop offset="0.17" stop-color="white" stop-opacity="1"/>
                <stop offset="0.83" stop-color="white" stop-opacity="1"/>
                <stop offset="1" stop-color="white" stop-opacity="0"/>
              </linearGradient>
              <mask id="${railMask}" maskUnits="userSpaceOnUse" x="0" y="0" width="${RAIL_WIDTH}" height="36">
                <rect width="${RAIL_WIDTH}" height="36" fill="url(#${railFade})"/>
              </mask>
              <path id="${railMajor}" class="sill-rail-ticks-major" d=""/>
              <linearGradient id="${railLight}" gradientUnits="userSpaceOnUse" x1="${RAIL_CENTER - 12}" x2="${RAIL_CENTER + 10}" y1="0" y2="0">
                <stop offset="0" stop-color="white" stop-opacity="0"/>
                <stop offset=".45" stop-color="white"/>
                <stop offset=".62" stop-color="white" stop-opacity=".62"/>
                <stop offset="1" stop-color="white" stop-opacity="0"/>
              </linearGradient>
              <mask id="${railBeam}" maskUnits="userSpaceOnUse" x="0" y="0" width="${RAIL_WIDTH}" height="36">
                <rect width="${RAIL_WIDTH}" height="36" fill="url(#${railLight})"/>
              </mask>
              <radialGradient id="${railHalo}">
                <stop class="sill-rail-halo-ink" offset="0"/>
                <stop class="sill-rail-halo-ink" offset="1" stop-opacity="0"/>
              </radialGradient>
            </defs>
            <g mask="url(#${railMask})">
              <line class="sill-rail-track" x1="${RAIL_CENTER}" y1="21" x2="${RAIL_WIDTH}" y2="21"/>
              <use class="sill-rail-engraving" href="#${railMajor}"/>
              <path class="sill-rail-ticks-minor" d=""/>
              <use class="sill-rail-graze" href="#${railMajor}" mask="url(#${railBeam})"/>
              ${'<text class="sill-rail-label sill-rail-mark" y="33" hidden></text>'.repeat(RAIL_LABEL_COUNT)}
              <text class="sill-rail-label sill-rail-end" y="33" hidden>end</text>
              <line class="sill-rail-baseline" x1="0" y1="24" x2="0" y2="24" hidden/>
              <line class="sill-rail-rest" x1="0" y1="6" x2="0" y2="21" hidden/>
              <line class="sill-rail-hover" x1="0" y1="8" x2="0" y2="21" hidden/>
            </g>
            <g class="sill-rail-cursor">
              <ellipse class="sill-rail-halo" cx="${RAIL_CENTER - 1}" cy="8" rx="14" ry="9" fill="url(#${railHalo})"/>
              <line class="sill-rail-cut" x1="${RAIL_CENTER}" y1="5" x2="${RAIL_CENTER}" y2="21"/>
              <circle class="sill-rail-cue" cx="${RAIL_CENTER}" cy="5" r="2.4"/>
              <path class="sill-rail-limb" d="M${RAIL_CENTER - 2.4} 5.1A2.4 2.4 0 0 1 ${RAIL_CENTER + .65} 2.69"/>
              <text class="sill-rail-label sill-rail-selection" x="${RAIL_CENTER}" y="33" hidden></text>
            </g>
          </svg>
        </span>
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
    const railTrack = el.querySelector('.sill-rail-track')
    const railRest = el.querySelector('.sill-rail-rest')
    const railHover = el.querySelector('.sill-rail-hover')
    const railLabels = [...(el.querySelectorAll?.('.sill-rail-mark') ?? [])]
    const railEnd = el.querySelector('.sill-rail-end')
    const railSelection = el.querySelector('.sill-rail-selection')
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
    let drag = null
    let edgeFrame = null
    let edgeTime = null
    let railHoverX = null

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

    function stopEdge() {
        if (edgeFrame !== null) cancelAnimationFrame(edgeFrame)
        edgeFrame = edgeTime = null
    }

    function resetRailDrag() {
        const active = drag
        drag = null
        railHoverX = null
        stopEdge()
        if (active) {
            rail.removeAttribute('data-rail-contact')
            try { rail.releasePointerCapture?.(active.id) } catch {}
        }
    }

    function vanish() {
        sunset.end()
        settle.end()
        resetRailDrag()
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
        resetRailDrag()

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

    const canScrubNow = (r) =>
        r?.phase === 'paused' && r.handGrabbing !== true &&
        r.canScrub === true && typeof r.scrubTo === 'function'

    function lineSpan(line, span) {
        if (!line) return
        if (!span) { line.setAttribute('hidden', ''); return }
        line.removeAttribute('hidden')
        line.setAttribute('x1', String(span.x0))
        line.setAttribute('x2', String(span.x1))
    }

    function pointLine(line, x) {
        lineSpan(line, x == null ? null : { x0: x, x1: x })
    }

    function paintRail(r, moon, hoverMs, scale, digits) {
        if (revertBtn) revertBtn.hidden = moon.revert == null
        if (clearRefBtn) clearRefBtn.hidden = moon.clearReference == null
        if (!railWrap) return
        railWrap.hidden = !scale
        if (!scale) return

        const layout = railLayout(r, hoverMs, scale)
        railTrack?.setAttribute('x1', String(layout.trackStart))
        railTrack?.setAttribute('x2', String(layout.trackEnd))
        railTicksMajor?.setAttribute('d', ticksPath(layout.ticks, true))
        railTicksMinor?.setAttribute('d', ticksPath(layout.ticks, false))
        const endX = layout.endX
        const endLabelX = endX >= 18 && endX <= RAIL_WIDTH - 18 &&
            (!layout.beyondEnd || Math.abs(endX - RAIL_CENTER) >= 28) ? endX : null
        const marks = layout.ticks.filter((tick) => tick.major &&
            (!layout.beyondEnd || Math.abs(tick.x - RAIL_CENTER) >= 24) &&
            (endLabelX == null || Math.abs(tick.x - endLabelX) >= 20))
        if (railEnd) {
            railEnd.toggleAttribute('hidden', endLabelX == null)
            if (endLabelX != null) railEnd.setAttribute('x', String(endLabelX))
        }
        railLabels.forEach((label, i) => {
            const mark = marks[i]
            label.toggleAttribute('hidden', !mark)
            if (!mark) return
            label.setAttribute('x', String(mark.x))
            const text = railLabel(mark.ms)
            if (label.textContent !== text) label.textContent = text
        })
        lineSpan(railBaseline, layout.baselineSpan)
        pointLine(railRest, endX != null && Math.abs(endX - RAIL_CENTER) >= 4 ? endX : null)
        pointLine(railHover, layout.hoverX)
        const now = railTime(r)
        if (railSelection) {
            railSelection.toggleAttribute('hidden', !layout.beyondEnd)
            if (layout.beyondEnd) {
                const text = reading(Math.round(now / 1000 * 10 ** digits), digits).join('')
                if (railSelection.textContent !== text) railSelection.textContent = text
            }
        }
        if (rail) {
            rail.toggleAttribute?.('data-beyond-end', layout.beyondEnd)
            rail.setAttribute('aria-valuenow', String(now / 1000))
            const text = `${Math.round(now) / 1000} seconds`
            rail.setAttribute('aria-valuetext', layout.beyondEnd ? `${text}; playback ends at ${Math.round(r.tMs ?? r.ms) / 1000} seconds` : text)
            const limit = railLimitMs(r)
            if (Number.isFinite(limit) && now <= limit) rail.setAttribute('aria-valuemax', String(limit / 1000))
            else rail.removeAttribute('aria-valuemax')
            rail.setAttribute('aria-disabled', String(!canScrubNow(r)))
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
        if (!canScrubNow(r)) resetRailDrag()

        const moon = moonControlsOf(r)
        const scale = paused ? (drag?.scale ?? railScale(r)) : null
        const digits = scale?.majorMs < 1000 ? 2 : 1
        const railHoverMs = paused && railHoverX !== null ? railMsAt(railHoverX, railTime(r), scale) : null
        const hoverMs = railHoverMs != null && railHoverMs <= railLimitMs(r) ? railHoverMs : moon.hoverMs
        const dialMs = paused && Number.isFinite(r.tMs) ? r.tMs : r.ms

        el.classList.toggle('has-moon', moon.hasMoon)
        el.classList.toggle('is-comparing', moon.comparing)
        el.classList.toggle('is-dirty', moon.dirty)
        el.classList.toggle('is-bead', Number.isFinite(hoverMs))
        el.classList.toggle('has-rail', paused)
        el.classList.toggle('is-hand-grabbing', grabbing)

        const shownMs = Number.isFinite(hoverMs) ? hoverMs : dialMs
        const step = Math.round(shownMs / 1000 * 10 ** digits)
        if (painted?.step !== step || painted.digits !== digits) {
            const [value, suffix] = reading(step, digits)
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
        paintRail(r, moon, hoverMs, scale, digits)

        const beam = angle
        const light = renderedDeg(beam ?? START_DEG) // must precede turnTo: a read taken after its own retarget can answer mid-glide (D079)
        turnTo(r, dialMs)

        showFace(r.phase === 'finished', beam, light)

        if (!sameVerb(painted?.toggle, shown.toggle)) dial.disabled = shown.toggle == null
        if (!sameVerb(painted?.restart, shown.restart)) winder.disabled = shown.restart == null
        painted = {
            step, digits, ms: dialMs, key: r.key, phase: r.phase, caught: r.caught,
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

    function railReading() {
        if (dead || !owned() || !painted) return null
        const r = read()
        return canScrubNow(r) && r.key === (drag ? drag.key : painted.key) ? r : null
    }

    function railPoint(clientX) {
        const rect = rail.getBoundingClientRect()
        return rect.width > 0 && Number.isFinite(clientX)
            ? Math.min(RAIL_WIDTH, Math.max(0, (clientX - rect.left) * RAIL_WIDTH / rect.width))
            : RAIL_CENTER
    }

    const railTarget = (r, target, limit) => target === railEndMs(r) || target >= limit
        ? Math.min(limit, target)
        : Math.min(limit, Math.max(0, Math.round(target)))

    function scrubRail(r, target) {
        const now = railTime(r)
        const limit = railLimitMs(r)
        const next = railTarget(r, target, limit)
        const active = drag
        const moved = (now <= limit || target < now) && next !== now && r.scrubTo(next) === true
        if (moved && active && drag === active) {
            const after = read()
            active.key = after?.key
            if (after) {
                active.limit = railLimitMs(after)
                active.time = Math.min(active.time, active.limit)
            }
        }
        paint()
        return moved
    }

    function scrubDrag(r, px) {
        const active = drag
        const now = railTime(r)
        active.limit = railLimitMs(r)
        active.time = Math.min(Math.max(now, active.limit), Math.max(0, active.time + px * active.scale.msPerPx))
        if ((now <= active.limit && railTarget(r, active.time, active.limit) === now) || scrubRail(r, active.time)) return true
        active.time = railTime(r)
        active.rate = 0
        return false
    }

    const canRollEdge = () => drag != null && (drag.rate > 0 ? drag.time < drag.limit : drag.rate < 0 && drag.time > 0)

    function scrollEdge(now) {
        edgeFrame = null
        const r = railReading()
        if (!r || !drag) {
            resetRailDrag()
            paint()
            return
        }
        if (edgeTime === null) edgeTime = now
        if (now - edgeTime >= 32) {
            const elapsed = Math.min(64, now - edgeTime)
            edgeTime = now
            if (!scrubDrag(r, drag.rate * elapsed)) return stopEdge()
        }
        if (canRollEdge()) startEdge()
        else stopEdge()
    }

    function startEdge() {
        if (edgeFrame === null && typeof requestAnimationFrame === 'function') {
            edgeFrame = requestAnimationFrame(scrollEdge)
        }
    }

    function onRailPointerDown(e) {
        if (drag || (e.button != null && e.button !== 0)) return
        const r = railReading()
        if (!r) return
        drag = { id: e.pointerId, key: r.key, x: railPoint(e.clientX), time: railTime(r), scale: railScale(r), moved: false, rate: 0 }
        try { rail.setPointerCapture?.(drag.id) } catch {}
        rail.setAttribute('data-rail-contact', '')
        rail.setAttribute('data-rail-pointer-focus', '')
        rail.focus?.({ preventScroll: true })
        e.preventDefault?.()
        railHoverX = null
        paint()
    }

    function onRailPointerMove(e) {
        if (drag && e.pointerId !== drag.id) return
        const r = railReading()
        if (!r) {
            if (drag || railHoverX !== null) { resetRailDrag(); paint() }
            return
        }
        const x = railPoint(e.clientX)
        if (!drag) {
            if (railHoverX !== x) { railHoverX = x; paint() }
            return
        }
        const dx = drag.x - x
        if (!drag.moved && Math.abs(dx) < 4) return
        drag.moved = true
        drag.x = x
        const edge = railEdgeRate(x)
        if (dx !== 0) drag.rate = Math.sign(edge) === Math.sign(dx) ? edge : 0
        if (scrubDrag(r, dx) && canRollEdge()) startEdge()
        else stopEdge()
    }

    function finishRailPointer(e) {
        if (!drag || e.pointerId !== drag.id) return
        const r = e.type === 'pointerup' && !drag.moved ? railReading() : null
        const next = r ? railMsAt(railPoint(e.clientX), railTime(r), drag.scale) : null
        resetRailDrag()
        if (r) scrubRail(r, next)
        else paint()
    }

    function onRailPointerLeave() {
        if (!drag && railHoverX !== null) { railHoverX = null; paint() }
    }

    function clearRailPointerFocus() { rail.removeAttribute('data-rail-pointer-focus') }
    function onRailKeyDown(e) {
        clearRailPointerFocus()
        const r = railReading()
        if (!r) return
        const now = railTime(r)
        const scale = drag?.scale ?? railScale(r)
        const step = e.shiftKey ? scale.majorMs : scale.minorMs
        let next
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = now - step
        else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = now + step
        else if (e.key === 'Home') next = 0
        else if (e.key === 'End' && Number.isFinite(railEndMs(r))) next = railEndMs(r)
        else return
        e.preventDefault?.()
        resetRailDrag()
        scrubRail(r, next)
    }

    function onRailWheel(e) {
        if (drag || e.ctrlKey || e.metaKey) return
        const r = railReading()
        if (!r) return
        const mode = e.deltaMode
        const dx = e.deltaX ?? 0, dy = e.deltaY ?? 0
        const pixels = Math.abs(dx) > Math.abs(dy) ? dx : e.shiftKey ? dy : 0
        if (!pixels) return
        const scale = mode === 1 ? 16 : mode === 2 ? RAIL_WIDTH : 1
        e.preventDefault?.()
        railHoverX = null
        scrubRail(r, railTime(r) + pixels * scale * railScale(r).msPerPx)
    }

    winder.addEventListener('click', replay)
    dial.addEventListener('click', toggle)
    revertBtn?.addEventListener('click', revert)
    clearRefBtn?.addEventListener('click', clearRef)
    rail?.addEventListener('pointerdown', onRailPointerDown)
    rail?.addEventListener('pointermove', onRailPointerMove)
    rail?.addEventListener('pointerup', finishRailPointer)
    rail?.addEventListener('pointercancel', finishRailPointer)
    rail?.addEventListener('lostpointercapture', finishRailPointer)
    rail?.addEventListener('pointerleave', onRailPointerLeave)
    rail?.addEventListener('keydown', onRailKeyDown)
    rail?.addEventListener('blur', clearRailPointerFocus)
    rail?.addEventListener('wheel', onRailWheel, { passive: false })

    return {
        paint,
        destroy() {
            dead = true

            beat.end()
            sunset.end()
            settle.end()
            resetRailDrag()
            winder.removeEventListener('click', replay)
            dial.removeEventListener('click', toggle)
            revertBtn?.removeEventListener('click', revert)
            clearRefBtn?.removeEventListener('click', clearRef)
            rail?.removeEventListener('pointerdown', onRailPointerDown)
            rail?.removeEventListener('pointermove', onRailPointerMove)
            rail?.removeEventListener('pointerup', finishRailPointer)
            rail?.removeEventListener('pointercancel', finishRailPointer)
            rail?.removeEventListener('lostpointercapture', finishRailPointer)
            rail?.removeEventListener('pointerleave', onRailPointerLeave)
            rail?.removeEventListener('keydown', onRailKeyDown)
            rail?.removeEventListener('blur', clearRailPointerFocus)
            rail?.removeEventListener('wheel', onRailWheel)

            if (!owned()) return
            el.classList.remove(...STATE_CLASSES)
            el.removeAttribute('inert')
            el.replaceChildren()
            el.hidden = true
        },
    }
}

