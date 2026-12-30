import { createEffect, paintText, pulse, whenDone } from '../kernel/motion.js'
import { controlsOf, moonControlsOf, sameVerb } from './controls.js'
import { CLOSED, LAP_MS, OPEN, START_DEG, TRACK, dialAngle, nearestAngle, openAt, radians, sealAt } from './ring.js'
import { canScrubNow, projectAttention } from './sill-attention.js'
import { RAIL_CENTER, RAIL_LABEL_COUNT, RAIL_WIDTH, railEdgeRate, railEndMs, railLabel, railLayout, railLimitMs, railMsAt, railScale, railTime, snapOrigin } from './sill-rail.js'
import { visitAxis, visitLayout } from './visit-rail.js'
import { handTrace } from '../turtling/profile/hand_trace.js'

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

export function mountSill(el, { read, visits = null, onEscape = null }) {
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
              <line class="sill-rail-origin" x1="0" y1="2" x2="0" y2="7" hidden/>
              <line class="sill-rail-hover" x1="0" y1="8" x2="0" y2="21" hidden/>
              <g class="sill-rail-series">
                <path class="sill-rail-breath" d=""/>
                <path class="sill-rail-siblings" d=""/>
                <path class="sill-rail-memory" d=""/>
                <path class="sill-rail-values" d=""/>
              </g>
            </g>
            <g class="sill-rail-cursor">
              <ellipse class="sill-rail-halo" cx="${RAIL_CENTER - 1}" cy="8" rx="14" ry="9" fill="url(#${railHalo})"/>
              <line class="sill-rail-cut" x1="${RAIL_CENTER}" y1="5" x2="${RAIL_CENTER}" y2="21"/>
              <circle class="sill-rail-cue" cx="${RAIL_CENTER}" cy="5" r="2.4"/>
              <path class="sill-rail-limb" d="M${RAIL_CENTER - 2.4} 5.1A2.4 2.4 0 0 1 ${RAIL_CENTER + .65} 2.69"/>
              <text class="sill-rail-label sill-rail-selection" x="${RAIL_CENTER}" y="33" hidden></text>
              <line class="sill-rail-thread" x1="${RAIL_CENTER}" x2="${RAIL_CENTER}" hidden/>
              <circle class="sill-rail-prior" cx="${RAIL_CENTER}" cy="12" r="2.7" hidden/>
              <circle class="sill-rail-sample" cx="${RAIL_CENTER}" cy="12" r="2.3" hidden/>
              <circle class="sill-rail-probe" r="3" hidden/>
              <text class="sill-rail-label sill-rail-value" y="-2" hidden><tspan class="sill-rail-before" x="${RAIL_CENTER - 10}"></tspan><tspan class="sill-rail-join" x="${RAIL_CENTER}"></tspan><tspan class="sill-rail-now" x="${RAIL_CENTER}"></tspan></text>
            </g>
            <g class="sill-difference" hidden>
              <title></title>
              <path class="sill-difference-link"/>
              <circle class="sill-difference-before" r="2.5"/>
              <circle class="sill-difference-now" r="2.2"/>
              <path class="sill-difference-return" d="M-4 4h-5l2.5-2.5M-9 4l2.5 2.5"/>
              <rect class="sill-difference-hit" x="-12" y="-4" width="24" height="24" fill="transparent"/>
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
    const railOrigin = el.querySelector('.sill-rail-origin')
    const railLabels = [...(el.querySelectorAll?.('.sill-rail-mark') ?? [])]
    const railEnd = el.querySelector('.sill-rail-end')
    const railCursor = el.querySelector('.sill-rail-cursor')
    const railSelection = el.querySelector('.sill-rail-selection')
    const railSeries = el.querySelector('.sill-rail-series')
    const railBreath = el.querySelector('.sill-rail-breath')
    const railSiblings = el.querySelector('.sill-rail-siblings')
    const railMemory = el.querySelector('.sill-rail-memory')
    const railPrior = el.querySelector('.sill-rail-prior')
    const difference = el.querySelector('.sill-difference')
    const differenceHit = el.querySelector('.sill-difference-hit')
    const differenceTitle = el.querySelector('.sill-difference title')
    const differenceLink = el.querySelector('.sill-difference-link')
    const differenceBefore = el.querySelector('.sill-difference-before')
    const differenceNow = el.querySelector('.sill-difference-now')
    const railValues = el.querySelector('.sill-rail-values')
    const railSample = el.querySelector('.sill-rail-sample')
    const railProbe = el.querySelector('.sill-rail-probe')
    const railValue = el.querySelector('.sill-rail-value')
    const railThread = el.querySelector('.sill-rail-thread')
    const railBefore = el.querySelector('.sill-rail-before')
    const railJoin = el.querySelector('.sill-rail-join')
    const railNow = el.querySelector('.sill-rail-now')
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
    let returnVisit = null
    let touch = null
    let grip = null, suppressClick = false
    let seekingTimeDrag = null
    let edgeFrame = null
    let edgeTime = null
    let railHoverX = null
    let domRuler = 'hidden'
    let domPlot = null
    let drawn = null
    let paintGen = 0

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
        'is-dirty', 'is-bead', 'has-rail', 'is-hand-grabbing', 'visits-only', ...PHASE_CLASSES,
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
        if (grip) {
            try { dial.releasePointerCapture?.(grip.id) } catch {}
            grip = null
        }
        touch = null
        const active = drag
        drag = null
        if (seekingTimeDrag === active) seekingTimeDrag = null
        railHoverX = null
        stopEdge()
        if (active) {
            rail.removeAttribute('data-rail-contact')
            try { active.surface.releasePointerCapture?.(active.id) } catch {}
        }
    }

    function paintReading({ old = '', join = '', number = '', preview = false, holding = false } = {}) {
        railValue?.toggleAttribute('hidden', !old && !number)
        rail?.toggleAttribute?.('data-preview', preview)
        rail?.toggleAttribute?.('data-holding', holding)
        if (railBefore) paintText(railBefore, old)
        if (railJoin) paintText(railJoin, join)
        if (railNow) {
            railNow.setAttribute('x', String(RAIL_CENTER + (old ? 10 : 0)))
            railNow.setAttribute('text-anchor', old ? 'start' : 'middle')
            paintText(railNow, number)
        }
    }
    function clearVisitsSvg() {
        difference?.setAttribute('hidden', '')
        returnVisit = null
        rail?.removeAttribute?.('data-visits')
        rail?.removeAttribute?.('data-visit-probe')
        railCursor?.removeAttribute('transform')
        el.style?.removeProperty?.('--visits')
        railValues?.setAttribute('d', '')
        railSiblings?.setAttribute('d', '')
        railBreath?.setAttribute('d', '')
        railMemory?.setAttribute('d', '')
        railSeries?.removeAttribute?.('transform')
        railPrior?.setAttribute('hidden', '')
        railThread?.setAttribute('hidden', '')
        railSample?.setAttribute('hidden', '')
        railProbe?.setAttribute('hidden', '')
        railValue?.removeAttribute('transform')
        domPlot = null
        drawn = null
    }

    function clearRailChrome() {
        if (domRuler === 'visits' || domPlot !== null) clearVisitsSvg()
        if (domRuler !== 'hidden') {
            rail?.removeAttribute?.('data-beyond-end')
            rail?.removeAttribute?.('data-rail-pointer-focus')
            rail?.setAttribute?.('aria-label', 'Scrub time')
            rail?.setAttribute?.('aria-valuemin', '0')
            rail?.setAttribute?.('aria-valuenow', '0')
            rail?.removeAttribute?.('aria-valuemax')
            rail?.removeAttribute?.('aria-valuetext')
            rail?.removeAttribute?.('aria-disabled')
            rail?.removeAttribute?.('aria-keyshortcuts')
            rail?.removeAttribute?.('aria-description')
            paintReading()
            railSelection?.setAttribute('hidden', '')
            railSelection?.removeAttribute('data-seekable')
            if (railSelection) railSelection.textContent = ''
            pointLine(railHover, null)
            pointLine(railOrigin, null)
            domRuler = 'hidden'
        }
    }

    function vanish() {
        sunset.end()
        settle.end()
        resetRailDrag()
        if (!owned()) return
        clearRailChrome()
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


    const dragValid = (active, r, proj, axis, raw, { allowKeyChange = false } = {}) => {
        if (!active || r?.handGrabbing === true) return false
        if (active.ruler !== proj.ruler) return false
        if ((active.series ?? null) !== (axis?.key ?? null)) return false
        if ((active.rawSeries ?? null) !== (raw?.key ?? null)) return false
        if (!allowKeyChange && r?.key !== active.key) return false
        if ((proj.magnet ?? null) !== (active.origin ?? null)) return false
        if (active.ruler === 'visits') {
            return r?.phase === active.phase &&
                (axis?.timeLinked ?? false) === active.timeLinked
        }
        return active.ruler === 'time' && canScrubNow(r)
    }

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

    function railView(play) {
        const raw = visitAxis(visits, play)
        const proj = projectAttention({ axis: raw, play })
        return { raw, axis: proj.ruler === 'visits' ? raw : null, proj }
    }

    function paintDifference(axis, layout) {
        const index = axis?.difference
        difference?.toggleAttribute('hidden', index == null)
        if (index == null) return null
        const before = axis.plot.oldLevels[index], now = axis.plot.levels[index]
        const returning = returnVisit != null
        const action = returning ? `Return to visit ${returnVisit.at + 1}`
            : axis.at !== index ? `First difference at visit ${index + 1}` : null
        difference?.setAttribute('transform', `translate(${layout.differenceX} 0)`)
        difference?.toggleAttribute('data-return', returning)
        difference?.toggleAttribute('data-action', !!action)
        differenceLink?.setAttribute('d', `M0 ${before}V${now}`)
        differenceBefore?.setAttribute('cy', String(before))
        differenceNow?.setAttribute('cy', String(now))
        if (differenceTitle) paintText(differenceTitle, action ? `${action} (Shift+Enter)` : 'First difference')
        return action
    }
    function drawPath(node, path = '') {
        node?.setAttribute('d', path)
        handTrace?.paths(path.length)
    }
    function paintRail(r, moon, hoverMs, scale, digits, axis, rawAxis, proj) {
        if (revertBtn) revertBtn.hidden = moon.revert == null
        if (clearRefBtn) clearRefBtn.hidden = moon.clearReference == null
        const scrubbable = canScrubNow(r) || !!rawAxis?.catchTime
        const canSeek = proj.seekOffer !== null
        if (!railWrap) return
        const visible = (proj.ruler === 'visits' && axis != null) || (proj.ruler === 'time' && scale != null)
        if (!visible) {
            clearRailChrome()
            railWrap.hidden = true
            return
        }
        railWrap.hidden = false
        if (returnVisit && (returnVisit.plot !== axis?.plot || returnVisit.key !== r.key ||
            axis.at !== axis.difference || r.handGrabbing)) returnVisit = null
        if (axis && domRuler === 'visits' && domPlot === axis.plot &&
            painted?.ruler === 'visits' && painted.series === axis.key && painted.visit === axis.at &&
            painted.probing === axis.probing &&
            painted.phase === r.phase && painted.key === r.key &&
            painted.pinAt === axis.pinAt && painted.timeLinked === axis.timeLinked &&
            painted.canSeek === canSeek && painted.selectedAtMs === axis.selectedAtMs &&
            painted.hoverX === railHoverX && painted.grabbing === r.handGrabbing) return
        const layout = axis ? visitLayout(axis, railHoverX) : railLayout(r, hoverMs, scale)
        if (axis && domPlot !== axis.plot) el.style?.setProperty?.('--visits', axis.end + 1)
        const cursor = layout.cursor ?? RAIL_CENTER
        if (axis?.profile) railCursor?.setAttribute('transform', `translate(${cursor - RAIL_CENTER} 0)`)
        else if (domPlot) railCursor?.removeAttribute('transform')
        const differenceAction = paintDifference(axis, layout)
        const trace = rawAxis?.trace?.(railTime(r), scale.msPerPx, railHoverX != null && scrubbable ? hoverMs : null)
        if (axis || trace) {
            const plot = trace ?? layout
            rail?.toggleAttribute?.('data-visits', true)
            rail?.toggleAttribute?.('data-visit-probe', !!axis?.probing)
            if (trace || domRuler !== 'visits' || domPlot !== axis.plot) {
                if (drawn?.path !== plot.path) drawPath(railValues, plot.path)
                if (drawn?.siblings !== plot.siblings) drawPath(railSiblings, plot.siblings)
                if (drawn?.breath !== plot.breath) drawPath(railBreath, plot.breath)
                if (drawn?.ghost !== plot.ghost) drawPath(railMemory, plot.ghost)
                drawn = plot
                domPlot = axis?.plot ?? null
            }
            railSeries?.setAttribute('transform', `translate(${plot.offset} 0)`)
            railThread?.toggleAttribute('hidden', !plot.thread)
            if (plot.thread) {
                railThread?.setAttribute('y1', String(plot.oldY))
                railThread?.setAttribute('y2', String(plot.y))
            }
            railPrior?.toggleAttribute('hidden', plot.oldY == null || plot.oldY === plot.y)
            if (plot.oldY != null) railPrior?.setAttribute('cy', String(plot.oldY))
            railSample?.toggleAttribute('hidden', plot.y == null)
            if (plot.y != null) railSample?.setAttribute('cy', String(plot.y))
            domRuler = 'visits'
        } else {
            if (domRuler !== 'time' || domPlot !== null) clearVisitsSvg()
            domRuler = 'time'
        }
        const probe = trace?.probe
        railProbe?.toggleAttribute('hidden', probe?.y == null)
        if (probe?.y != null) {
            railProbe?.setAttribute('cx', String(probe.x))
            railProbe?.setAttribute('cy', String(probe.y))
        }
        if (probe) {
            const margin = probe.reading.old ? 64 : 30
            railValue?.setAttribute('transform', `translate(${Math.max(margin, probe.x) - RAIL_CENTER} 0)`)
        } else if (axis?.profile && axis.reading) {
            const { old, number } = axis.reading
            const margin = Math.min(RAIL_CENTER, old ? 12 + 6 * Math.max(old.length, number.length) : 4 + 3 * number.length)
            const x = Math.max(margin, Math.min(RAIL_WIDTH - margin, cursor))
            railValue?.setAttribute('transform', `translate(${x - cursor} 0)`)
        } else railValue?.removeAttribute('transform')
        paintReading(probe?.reading ?? axis?.reading ?? (trace ? rawAxis.reading : undefined))
        railTrack?.setAttribute('x1', String(layout.trackStart))
        railTrack?.setAttribute('x2', String(layout.trackEnd))
        railTicksMajor?.setAttribute('d', ticksPath(layout.ticks, true))
        railTicksMinor?.setAttribute('d', ticksPath(layout.ticks, false))
        const seconds = (ms) => `${Math.round(ms) / 1000}s`
        const instant = axis?.selectedAtMs == null ? null : seconds(axis.selectedAtMs)
        const axisLocal = axis?.localMs == null ? null : `τ ${seconds(axis.localMs)}`
        const axisActor = axis?.multiOwner && axis.actor ? axis.actor : null
        const traceSubject = probe ?? rawAxis
        const traceStep = !probe && rawAxis?.instant ? `${rawAxis.instant.pos + 1}/${rawAxis.instant.size}` : null
        const tracing = !axis && trace && !layout.beyondEnd
        const source = tracing ? traceSubject?.source : null
        const delay = source?.waitMs > 0 ? seconds(source.waitMs) : null
        const actor = traceSubject?.multiOwner ? traceSubject.actor : null
        const traceTag = tracing
            ? [
                source ? `${actor ? actor + ' ' : ''}✦ ${source.name}` : actor,
                delay,
                traceSubject?.localMs != null ? `τ ${seconds(traceSubject.localMs)}` : null,
                traceStep,
            ].filter(Boolean).join(' · ')
            : ''
        const endX = layout.endX
        const endLabelX = endX >= 18 && endX <= RAIL_WIDTH - 18 &&
            (!layout.beyondEnd || Math.abs(endX - RAIL_CENTER) >= 28) ? endX : null
        const marks = layout.ticks.filter((tick) => tick.major &&
            (!(layout.beyondEnd || axis || traceTag) ||
                Math.abs(tick.x - cursor) >= (axis?.selectedAtMs != null || traceTag ? 58 : 34)) &&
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
            const text = mark.label ?? railLabel(mark.ms)
            paintText(label, text)
        })
        lineSpan(railBaseline, layout.baselineSpan)
        pointLine(railRest, endX != null && Math.abs(endX - RAIL_CENTER) >= 4 ? endX : null)
        pointLine(railHover, layout.hoverX)
        pointLine(railOrigin, layout.originX)
        const now = railTime(r)
        if (railSelection) {
            railSelection.toggleAttribute('hidden', !axis && !layout.beyondEnd && !traceTag)
            railSelection.toggleAttribute('data-seekable', canSeek)
            if (axis) paintText(railSelection, [axisActor, axis.count, instant, axisLocal].filter(Boolean).join(' · '))
            else if (layout.beyondEnd) {
                const text = reading(Math.round(now / 1000 * 10 ** digits), digits).join('')
                paintText(railSelection, text)
            } else if (traceTag) {
                paintText(railSelection, traceTag)
            } else if (railSelection.textContent) {
                railSelection.textContent = ''
            }
        }
        handTrace?.stage('railMs')
        if (rail) {
            rail.setAttribute('aria-label', axis?.label ?? 'Scrub time')
            if (axis) {
                const noun = axis.isLoopPass ? 'pass' : 'visit'
                const keys = [canSeek && 'Enter', differenceAction && 'Shift+Enter'].filter(Boolean)
                const hints = [
                    canSeek && `Tap the time or press Enter to move the pause mark to this ${noun}`,
                    differenceAction && `${differenceAction}. Tap the marked point or press Shift+Enter`,
                ].filter(Boolean)
                if (keys.length) {
                    rail.setAttribute('aria-keyshortcuts', keys.join(' '))
                    rail.setAttribute('aria-description', hints.join('. '))
                } else {
                    rail.removeAttribute('aria-keyshortcuts')
                    rail.removeAttribute('aria-description')
                }
            } else if (rawAxis?.catchTime) {
                rail.setAttribute('aria-keyshortcuts', 'Enter')
                rail.setAttribute('aria-description', 'Enter to hold. Left and right pause and step through readings.')
            } else if (Number.isFinite(r.originMs)) {
                rail.setAttribute('aria-keyshortcuts', 'Enter')
                rail.setAttribute('aria-description', 'Press Enter to return to the pause mark')
            } else {
                rail.removeAttribute('aria-keyshortcuts')
                rail.removeAttribute('aria-description')
            }
            rail.setAttribute('aria-valuemin', String(axis?.at === -1 ? 0 : axis?.first ?? 0))
            if (axis) {
                rail.removeAttribute('data-beyond-end')
                rail.setAttribute('aria-valuenow', String(axis.at + axis.first))
                rail.setAttribute('aria-valuemax', String(axis.end + axis.first))
                const here = axis.difference === axis.at ? ', first difference' : ''
                const who = axisActor ? `, ${axisActor}` : ''
                const age = axis.localMs != null ? `, age ${seconds(axis.localMs)}` : ''
                rail.setAttribute('aria-valuetext', axis.description + (instant ? ` at ${instant}` : '') + who + age + here)
                rail.setAttribute('aria-disabled', String(r.handGrabbing === true || axis.end === 0))
                return
            }
            rail.toggleAttribute?.('data-beyond-end', layout.beyondEnd)
            rail.setAttribute('aria-valuenow', String(now / 1000))
            const text = `${Math.round(now) / 1000} seconds`
            const who = trace && actor ? `, ${actor}` : ''
            const provenance = !source ? '' : source.waitMs == null ? `, from ${source.name}`
                : `, waited${delay ? ' ' + delay : ''} for ${source.name}`
            const age = trace && traceSubject?.localMs != null ? `, age ${seconds(traceSubject.localMs)}` : ''
            const stepText = trace && !probe && rawAxis?.instant
                ? `, step ${rawAxis.instant.pos + 1} of ${rawAxis.instant.size}` : ''
            const base = layout.beyondEnd ? `${text}; playback ends at ${Math.round(r.tMs ?? r.ms) / 1000} seconds` : `${text}${who}${age}${provenance}${stepText}`
            rail.setAttribute('aria-valuetext', base)
            const limit = railLimitMs(r)
            if (Number.isFinite(limit) && now <= limit) rail.setAttribute('aria-valuemax', String(limit / 1000))
            else rail.removeAttribute('aria-valuemax')
            rail.setAttribute('aria-disabled', String(!scrubbable))
        }
    }

    function paint() {
        if (dead || !owned()) return
        const gen = ++paintGen
        const r = read()
        const { raw: rawAxis, axis, proj } = railView(r)
        if (dead || !owned() || gen !== paintGen) return
        if (!r && !axis) return painted?.series ? vanish() : hide()
        if (r && (!Number.isFinite(r.ms) || r.ms < 0)) return hide()
        revive()
        el.classList.toggle('visits-only', !r)
        const paused = r?.phase === 'paused'
        const grabbing = r?.handGrabbing === true
        if (touch && (touch.key !== r?.key || touch.series !== rawAxis?.key || touch.method !== rawAxis?.catchTime)) touch = null
        if (drag && !dragValid(drag, r, proj, axis, rawAxis, {
            allowKeyChange: drag === seekingTimeDrag && drag.ruler === 'time',
        })) resetRailDrag()
        if (painted?.ruler !== proj.ruler || (painted?.rawSeries ?? null) !== (rawAxis?.key ?? null) ||
            (rawAxis?.trace && !rawAxis.catchTime && !canScrubNow(r))) railHoverX = null
        if (!r) {
            el.classList.add('has-rail')
            el.classList.remove('is-hand-grabbing')
            dial.disabled = winder.disabled = true
            paintRail({}, {}, null, null, null, axis, rawAxis, proj)
            painted = {
                ruler: proj.ruler, hasQuestion: proj.hasQuestion,
                series: axis.key, rawSeries: rawAxis?.key ?? null, plot: axis.plot, visit: axis.at,
                probing: axis.probing,
                pinAt: axis.pinAt, timeLinked: axis.timeLinked, canSeek: false, selectedAtMs: axis.selectedAtMs,
                hoverX: railHoverX, standalone: true,
            }
            el.hidden = false
            return
        }
        if (painted?.standalone) painted = null

        const moon = moonControlsOf(r)
        const scale = proj.ruler === 'time' ? (drag?.scale ?? railScale(r)) : null
        const steps = r.timed === false
        const digits = steps ? 0 : scale?.majorMs < 1000 ? 2 : 1
        const railHoverMs = scale && railHoverX !== null
            ? snapOrigin(railMsAt(railHoverX, railTime(r), scale), r.originMs, scale.msPerPx) : null
        const hoverMs = railHoverMs != null && railHoverMs <= railLimitMs(r) ? railHoverMs : moon.hoverMs
        const dialMs = steps ? 0 : paused && Number.isFinite(r.tMs) ? r.tMs : r.ms

        el.classList.toggle('has-moon', moon.hasMoon)
        el.classList.toggle('is-comparing', moon.comparing)
        el.classList.toggle('is-dirty', moon.dirty)
        el.classList.toggle('is-bead', Number.isFinite(hoverMs))
        el.classList.toggle('has-rail', proj.ruler !== 'hidden')
        el.classList.toggle('is-hand-grabbing', grabbing)

        const shownMs = Number.isFinite(hoverMs) ? hoverMs : dialMs
        const step = steps ? r.step : Math.round(shownMs / 1000 * 10 ** digits)
        if (painted?.step !== step || painted.digits !== digits) {
            const [value, suffix] = steps ? [`Step ${step}`, ''] : reading(step, digits)
            paintText(time, value)
            if (unit) paintText(unit, suffix)
        }
        if (painted?.caught !== r.caught) el.classList.toggle('is-caught', r.caught === true)
        const shown = controlsOf(r)
        const method = dialGrip(r, rawAxis)
        if (painted?.method !== method) {
            dial.toggleAttribute('data-time-grip', !!method)
            dial.title = method ? 'Drag sideways to scrub time' : ''
        }
        if (painted?.phase !== r.phase) {
            for (const cls of PHASE_CLASSES) el.classList.toggle(cls, cls === `is-${r.phase}`)
        }
        if (painted?.name !== shown.name) dial.setAttribute('aria-label', shown.name)
        const restartVerb = shown.restart?.verb ?? 'Restart from beginning'
        if (painted?.restartVerb !== restartVerb) {
            winder.setAttribute('aria-label', restartVerb)
            winder.title = restartVerb
        }
        paintRail(r, moon, hoverMs, scale, digits, axis, rawAxis, proj)

        const beam = angle
        const light = renderedDeg(beam ?? START_DEG) // must precede turnTo: a read taken after its own retarget can answer mid-glide (D079)
        turnTo(r, dialMs)

        showFace(r.phase === 'finished', beam, light)

        if (!sameVerb(painted?.toggle, shown.toggle)) dial.disabled = shown.toggle == null
        if (!sameVerb(painted?.restart, shown.restart)) winder.disabled = shown.restart == null
        const canSeek = proj.seekOffer !== null
        painted = {
            method,
            catchTime: rawAxis?.catchTime,
            step, digits, ms: dialMs, key: r.key, phase: r.phase, caught: r.caught,
            ruler: proj.ruler, hasQuestion: proj.hasQuestion,
            series: axis?.key ?? null, rawSeries: rawAxis?.key ?? null, plot: axis?.plot ?? null, visit: axis?.at ?? null,
            probing: axis?.probing,
            pinAt: axis?.pinAt ?? null, timeLinked: axis?.timeLinked ?? false,
            canSeek, selectedAtMs: axis?.selectedAtMs ?? null,
            hoverX: railHoverX, grabbing: r.handGrabbing,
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

    function toggle(e) {
        if (suppressClick && e.detail !== 0) { suppressClick = false; return }
        invoke('toggle')
    }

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


    function jumpDifference(axis) {
        if (axis?.difference == null || axis.plot !== painted?.plot || axis.at !== painted.visit) return false
        const next = returnVisit?.at ?? axis.difference
        if (next === axis.at) return false
        returnVisit = returnVisit ? null : { at: axis.at, plot: axis.plot, key: painted.key }
        railHoverX = null
        if (!axis.seek(next)) returnVisit = null
        paint()
        return true
    }
    function seekToVisit() {
        if (dead || !owned() || !painted) return false
        const r = read()
        const { axis, proj } = railView(r)
        if (!axis || proj.seekOffer === null || r.caughtUp === false) { paint(); return false }
        if (r.key !== painted.key || axis.key !== painted.series || axis.at !== painted.visit) { paint(); return false }
        if (!painted.canSeek || proj.seekOffer !== painted.selectedAtMs) { paint(); return false }
        const target = proj.seekOffer
        if (!Number.isFinite(target) || target < 0 || target === r.tMs) { paint(); return false }
        resetRailDrag()
        railHoverX = null
        const moved = r.scrubTo(target) === true
        paint()
        return moved
    }

    function railReading() {
        if (dead || !owned() || !painted) return null
        const r = read()
        const activeDrag = drag
        if (r?.handGrabbing || r?.key !== (activeDrag ? activeDrag.key : painted.key)) return null
        const { raw, axis, proj } = railView(r)
        if (proj.ruler !== painted.ruler) return null
        if ((axis?.key ?? null) !== (painted.series ?? null)) return null
        if ((raw?.key ?? null) !== (painted.rawSeries ?? null)) return null
        if (activeDrag && !dragValid(activeDrag, r, proj, axis, raw)) return null
        if (proj.ruler === 'visits') {
            if (r?.phase !== painted.phase || (axis?.origin ?? null) !== (painted.pinAt ?? null) || (axis?.timeLinked ?? false) !== painted.timeLinked) return null
            return axis?.end ? axis : null
        }
        if (proj.ruler !== 'time' || r?.phase !== painted.phase) return null
        if (!canScrubNow(r)) {
            if (!raw?.catchTime || raw.catchTime !== painted.catchTime) return null
            const { key } = r
            return {
                end: railEndMs(r),
                take() {
                    if (!r[raw.catchTime]()) { paint(); return null }
                    railHoverX = null
                    paint()
                    if (painted?.phase !== 'paused' || painted.key !== key || painted.rawSeries !== raw.key) return null
                    const held = railReading()
                    return held?.seek ? held : null
                },
            }
        }
        const scale = activeDrag?.scale ?? railScale(r)
        return {
            at: railTime(r), end: railEndMs(r), limit: railLimitMs(r),
            adjacent: raw?.adjacent,
            stepInstant: raw?.stepInstant,
            origin: proj.magnet,
            unit: scale.msPerPx, minor: scale.minorMs, major: scale.majorMs, scale,
            seek: value => value === r.originMs && r.goToOrigin ? r.goToOrigin() : r.scrubTo(value),
        }
    }

    function railPoint(clientX) {
        const rect = rail.getBoundingClientRect()
        return rect.width > 0 && Number.isFinite(clientX)
            ? Math.min(RAIL_WIDTH, Math.max(0, (clientX - rect.left) * RAIL_WIDTH / rect.width))
            : RAIL_CENTER
    }

    const railTarget = (r, target, limit) => target === r.end || target === r.origin || target >= limit
        ? Math.min(limit, target)
        : Math.min(limit, Math.max(0, Math.round(target)))

    function scrubRail(r, target, exact = false) {
        if (handTrace) return handTrace.input('seek', () => seekRail(r, target, exact))
        return seekRail(r, target, exact)
    }

    function seekRail(r, target, exact) {
        const now = r.at
        const limit = r.limit
        const next = exact ? Math.min(limit, target) : railTarget(r, target, limit)
        const active = drag
        const ownTimeSeek = active != null && active.ruler === 'time'
        if (ownTimeSeek) seekingTimeDrag = active
        let moved = false
        try {
            moved = (now <= limit || target < now) && next !== now && r.seek(next) === true
        } finally {
            if (seekingTimeDrag === active) seekingTimeDrag = null
        }
        if (moved && active && drag === active && active.ruler === 'time') {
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
        const now = r.at
        active.limit = r.limit
        active.time = Math.min(Math.max(now, active.limit), Math.max(0, active.time + px * r.unit))
        const target = snapOrigin(active.time, r.origin, r.unit)
        if ((now <= active.limit && railTarget(r, target, active.limit) === now) || scrubRail(r, target)) return true
        active.time = r.at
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

    function atTimestamp(e) {
        if (painted?.selectedAtMs == null || !Number.isFinite(e.clientY)) return false
        const { left, top, width, height } = rail.getBoundingClientRect()
        const span = Math.max(44, railSelection.getBoundingClientRect().width + 8)
        return Math.abs(e.clientX - left - width / 2) <= span / 2 &&
            e.clientY >= top + height / 2 && e.clientY <= top + height
    }

    function dialGrip(r, axis) {
        if (!r?.authorized || r.timed === false || !r.alone || r.key == null || r.handGrabbing || r.caughtUp === false ||
            r.caught || r.moon?.comparing || (axis && !axis.trace)) return null
        if (canScrubNow(r)) return 'scrubTo'
        if (r.phase === 'running' && r.can?.hold && r.pause) return 'pause'
        if (r.phase === 'finished' && r.can?.replay && r.pinFinish) return 'pinFinish'
        return null
    }

    function onDialDown(e) {
        if (e.isPrimary === false || (e.button != null && e.button !== 0)) return
        suppressClick = false
        if (drag || touch || !painted?.method || !Number.isFinite(e.clientX)) return
        grip = { id: e.pointerId, x: e.clientX, key: painted.key, method: painted.method, series: painted.rawSeries }
        try { dial.setPointerCapture?.(grip.id) } catch { grip = null }
    }

    function onDialMove(e) {
        if (drag?.surface === dial) return onRailPointerMove(e)
        if (!grip || grip.id !== e.pointerId || !Number.isFinite(e.clientX) || Math.abs(e.clientX - grip.x) < 5) return
        const { x, key, method, series } = grip
        grip = null
        suppressClick = true
        if (dead || !owned() || drag || touch) return
        const play = read(), axis = railView(play).raw
        if (play?.key !== key || (axis?.key ?? null) !== series || dialGrip(play, axis) !== method) return
        if (method !== 'scrubTo' && !play[method]()) return
        paint()
        if (painted?.key !== key || painted.phase !== 'paused' || painted.rawSeries !== series) return
        const held = railReading()
        if (!held?.seek || held.profile) return
        startContact(e, held, x, dial)
        if (drag) onRailPointerMove(e)
    }

    function finishDial(e) {
        if (grip?.id === e.pointerId) {
            if (grip.key !== painted?.key || grip.method !== painted?.method) suppressClick = true
            grip = null
        }
        if (drag?.surface === dial) finishRailPointer(e)
    }
    function onRailPointerDown(e) {
        if (grip || drag || touch || e.isPrimary === false || (e.button != null && e.button !== 0)) return
        const offer = railReading()
        if (offer?.take && e.pointerType === 'touch') {
            touch = { id: e.pointerId, x: e.clientX, key: painted.key, series: painted.rawSeries, method: painted.catchTime }
            return
        }
        startContact(e, offer, e.clientX)
    }

    function startContact(e, offer, clientX, surface = rail) {
        const r = offer?.take ? offer.take() : offer
        if (!r) return
        drag = {
            id: e.pointerId, key: painted.key, ruler: painted.ruler,
            series: painted.series, rawSeries: painted.rawSeries,
            phase: painted.phase, origin: r.origin ?? null, timeLinked: painted.timeLinked,
            surface, x: surface === rail ? railPoint(clientX) : clientX,
            time: r.at, scale: r.scale, moved: false, rate: 0,
            timestamp: atTimestamp(e) ? painted.selectedAtMs : null,
            difference: differenceHit && e.target === differenceHit && r.at === painted.visit ? painted.plot : null,
        }
        if (e.type !== 'pointerup') {
            try { surface.setPointerCapture?.(drag.id) } catch {}
        }
        rail.setAttribute('data-rail-contact', '')
        rail.setAttribute('data-rail-pointer-focus', '')
        rail.focus?.({ preventScroll: true })
        e.preventDefault?.()
        railHoverX = null
        paint()
    }

    function takeTouch(e) {
        const { x } = touch
        touch = null
        const offer = railReading()
        if (offer?.take) startContact(e, offer, x)
    }
    function onRailPointerMove(e) {
        if (touch) {
            if (touch.id !== e.pointerId || Math.abs(e.clientX - touch.x) < 4) return
            takeTouch(e)
            if (!drag) return
        }
        if (drag && e.pointerId !== drag.id) return
        const r = railReading()
        if (!r) {
            if (drag || railHoverX !== null) { resetRailDrag(); paint() }
            return
        }
        const x = drag?.surface === dial ? e.clientX : railPoint(e.clientX)
        if (!drag) {
            if (railHoverX !== x) { railHoverX = x; paint() }
            return
        }
        const dx = drag.x - x
        if (!drag.moved && Math.abs(dx) < 4) return
        drag.moved = true
        drag.x = x
        if (r.profile) {
            scrubRail(r, r.indexAt(x))
            return
        }
        const edge = drag.surface === rail ? railEdgeRate(x) : 0
        if (dx !== 0) drag.rate = Math.sign(edge) === Math.sign(dx) ? edge : 0
        if (scrubDrag(r, dx) && canRollEdge()) startEdge()
        else stopEdge()
    }

    function finishRailPointer(e) {
        if (touch && touch.id === e.pointerId) {
            if (e.type === 'pointerup') takeTouch(e)
            else touch = null
        }
        if (!drag || e.pointerId !== drag.id) return
        const r = e.type === 'pointerup' && !drag.moved ? railReading() : null
        const tap = drag.timestamp
        const marked = drag.difference
        const x = r ? railPoint(e.clientX) : null
        const stillHere = r && r.at === drag.time && Math.abs(x - drag.x) < 4
        const seek = r && tap !== null && painted.canSeek && tap === painted.selectedAtMs &&
            stillHere && atTimestamp(e)
        const target = r?.indexAt ? r.indexAt(x) : r && r.at + (x - RAIL_CENTER) * r.unit
        const next = r && tap === null ? snapOrigin(target, r.origin, r.unit) : null
        resetRailDrag()
        if (marked) {
            if (!stillHere || r.plot !== marked || !jumpDifference(r)) paint()
        } else if (seek) seekToVisit()
        else if (next !== null) scrubRail(r, next)
        else paint()
    }

    function onRailPointerLeave() {
        if (!drag && railHoverX !== null) { railHoverX = null; paint() }
    }

    function clearRailPointerFocus() { rail.removeAttribute('data-rail-pointer-focus') }
    function onRailKeyDown(e) {
        if (dead || !owned()) return
        clearRailPointerFocus()
        if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
        if (e.key === 'Escape' && painted?.hasQuestion && visits) {
            const r = read()
            if (r?.handGrabbing === true || moonControlsOf(r).comparing) return
            const raw = visitAxis(visits, r)
            if (!raw || (raw.key ?? null) !== (painted.rawSeries ?? null)) { paint(); return }
            if (onEscape) {
                if (onEscape(e)) e.preventDefault?.()
                return
            }
            e.preventDefault?.()
            visits.clear()
            return
        }
        if (e.key === 'Enter' && e.shiftKey && painted?.ruler === 'visits') {
            if (!e.repeat && !drag && !touch && jumpDifference(railReading())) e.preventDefault?.()
            return
        }
        if (e.key === 'Enter' && !e.shiftKey && painted?.ruler === 'visits') {
            if (painted.canSeek) {
                e.preventDefault?.()
                seekToVisit()
            }
            return
        }
        const offer = railReading()
        if (!offer) return
        const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
        const backward = e.key === 'ArrowLeft' || e.key === 'ArrowDown'
        const arrow = horizontal || e.key === 'ArrowUp' || e.key === 'ArrowDown'
        if (e.key === 'Enter' && !e.shiftKey && offer.take) {
            if (offer.take()) e.preventDefault?.()
            return
        }
        if (!arrow && e.key !== 'Home' && !(e.key === 'End' && Number.isFinite(offer.end)) &&
            !(e.key === 'Enter' && !e.shiftKey && Number.isFinite(offer.origin))) return
        const r = offer.take ? offer.take() : offer
        if (!r) return
        const direction = backward ? -1 : 1
        if (horizontal && !e.shiftKey && r.stepInstant) {
            const step = r.stepInstant(direction)
            if (step?.sameInstant) {
                e.preventDefault?.()
                resetRailDrag()
                step.apply(read())
                paint()
                return
            }
            if (step) {
                e.preventDefault?.()
                resetRailDrag()
                if (scrubRail(r, step.atMs, true)) {
                    step.apply(read())
                    paint()
                }
                return
            }
        }
        const instant = horizontal && !e.shiftKey ? r.adjacent?.(direction) : null
        const step = e.shiftKey ? r.major : r.minor
        let next
        if (arrow) next = instant ?? r.at + direction * step
        else if (e.key === 'Home') next = 0
        else if (e.key === 'End' && Number.isFinite(r.end)) next = r.end
        else if (e.key === 'Enter' && !e.shiftKey && Number.isFinite(r.origin)) next = r.origin
        else return
        e.preventDefault?.()
        resetRailDrag()
        scrubRail(r, next, instant != null)
    }

    function onRailWheel(e) {
        if (drag || e.ctrlKey || e.metaKey) return
        const mode = e.deltaMode
        const dx = e.deltaX ?? 0, dy = e.deltaY ?? 0
        const pixels = Math.abs(dx) > Math.abs(dy) ? dx : e.shiftKey ? dy : 0
        if (!pixels) return
        const offer = railReading()
        const r = offer?.take ? offer.take() : offer
        if (!r) return
        const scale = mode === 1 ? 16 : mode === 2 ? RAIL_WIDTH : 1
        e.preventDefault?.()
        railHoverX = null
        scrubRail(r, r.at + pixels * scale * r.unit)
    }

    winder.addEventListener('click', replay)
    dial.addEventListener('click', toggle)
    dial.addEventListener('pointerdown', onDialDown)
    dial.addEventListener('pointermove', onDialMove)
    dial.addEventListener('pointerup', finishDial)
    dial.addEventListener('pointercancel', finishDial)
    dial.addEventListener('lostpointercapture', finishDial)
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
            dial.removeEventListener('pointerdown', onDialDown)
            dial.removeEventListener('pointermove', onDialMove)
            dial.removeEventListener('pointerup', finishDial)
            dial.removeEventListener('pointercancel', finishDial)
            dial.removeEventListener('lostpointercapture', finishDial)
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

