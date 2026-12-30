import {
    facingPlane, touchPlane,
    birthLocal, requestedPose, hitTest, eligibility,
} from "./handle.js"
import { outcomeOf, readout, OUTCOME } from "./outcome.js"
import { SE3 } from '../se3.js'
import { HIT_RADIUS, DRAG_SLOP, DOUBLE_TAP_MS, ORIGIN_MAGNET_IN, ORIGIN_MAGNET_OUT } from "./feel.js"
import { handFor } from "./hand.js"

const CHOICE_TIE_PX = 1

export function pointerSamples(event) {
    const coalesced = typeof event?.getCoalescedEvents === "function" ? event.getCoalescedEvents() : null
    return coalesced && coalesced.length ? coalesced : [event]
}

export function moveGesture(handle, event) {
    let cancelled = false
    for (const sample of pointerSamples(event)) {
        const answer = handle.pointerMove({ pointerId: sample.pointerId, x: sample.clientX, y: sample.clientY })
        if (answer?.cancelled) cancelled = true
    }
    return cancelled
}

function screenChoice(locus, current, target, project) {
    if (locus?.kind !== 'points' || !(locus.at?.length > 1)) return null
    const want = project(target)
    const held = project(current)
    if (!want || !held || ![want.x, want.y, held.x, held.y].every(Number.isFinite)) return null
    let best = null
    let bestD = Infinity
    for (const p of locus.at) {
        const s = project(p)
        if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y)) continue
        const d = Math.hypot(s.x - want.x, s.y - want.y)
        if (d < bestD) { bestD = d; best = p }
    }
    if (!best) return null
    const heldD = Math.hypot(held.x - want.x, held.y - want.y)
    return heldD <= bestD + CHOICE_TIE_PX ? [...current] : [...best]
}

export function createGesture(deps) {
    const {
        candidates,

        hoverCandidates = candidates,
        anchorOf,
        birthOf,
        registered,
        canTouch = () => true,
        poseOf = frame => frame.transform.deref(),
        requestMotion,
        homeOf = frame => frame.transform.deref(),
        onAccepted = null,
        revision,
        wake,
        view = () => deps,
        capture,
        release,
        setControls,
        controlsEnabled,
        onReadout,
        radius = HIT_RADIUS,
        slop = DRAG_SLOP,
        locusOf = null,
        originOf = null,
        detents = null,
        now = () => performance.now(),
    } = deps

    let grab = null
    let lastTap = null

    const submit = (frame, name, accepted, requested, intent = null) => {
        const before = anchorOf(frame).position
        const wish = SE3.apply(birthOf(frame), requested.position)
        const verdict = requestMotion(frame, requested, revision(), null, intent)
        const outcome = outcomeOf(verdict)
        const motion = verdict.motion
        const landed = outcome === OUTCOME.accepted ? (motion?.landed ?? anchorOf(frame).position) : null
        if (landed && onAccepted) onAccepted({ frame, from: accepted.position, to: poseOf(frame).position })
        const reason = verdict.message ?? null
        onReadout(motion ? { ...motion, point: name, outcome, reason }
            : readout({ id: frame.id, point: name, before, requested: wish, landed, outcome, reason }))
        if (landed) wake()
        return outcome
    }

    const endCapture = (reason, acceptedPosition, armed = grab?.armed === true, docked = grab?.docked === true) => {
        if (!grab) return false
        const { pointerId, name, frame, controlsWasEnabled, close } = grab
        grab = null
        release({ pointerId, armed, docked })
        setControls(controlsWasEnabled)
        close?.({ armed })
        if (reason) {
            onReadout(readout({ id: frame.id, point: name, before: acceptedPosition, outcome: reason }))
        }
        return true
    }

    const hitAt = (here, candidate, project, at = null) => {

        if (!at && !canTouch(candidate.frame)) return null

        const anchor = at ? null : anchorOf(candidate.frame).position
        const projected = at ?? project(anchor)
        if (!projected || !hitTest(here, projected, radius)) return null
        const accepted = poseOf(candidate.frame)
        const gate = eligibility({
            frame: candidate.frame,
            registered: registered(candidate.frame),
            accepted,
        })
        return { anchor, projected, accepted, gate }
    }

    return {

        pointerDown({ pointerId, x, y }) {
            if (grab) return { claimed: false }
            const { project, rayAt, facing } = view()
            const previousTap = lastTap
            lastTap = null
            const here = { x, y }
            for (const candidate of candidates()) {
                const found = hitAt(here, candidate, project)
                if (!found) continue
                const { anchor, gate } = found
                if (!gate.ok) {
                    onReadout(readout({
                        id: candidate.frame.id, point: candidate.name, before: anchor, outcome: gate.reason,
                    }))
                    return { claimed: false }
                }
                const ray = rayAt(x, y)
                if (!ray) return { claimed: false }

                const face = facing()
                const plane = facingPlane(anchor, face)
                const hit = touchPlane(ray, plane)
                if (!hit) return { claimed: false }

                const locus = locusOf?.(candidate.frame)
                let hand = handFor(locus)
                let handState = null
                if (hand) {
                    handState = hand.freeze({ anchor, ray, facing: face, pointer: { x, y }, project, locus, detents })
                    if (!handState) {
                        if (hand.rejects) return { claimed: false }
                        hand = null
                    }
                }
                const controlsWasEnabled = controlsEnabled()
                const close = capture({ pointerId, frame: candidate.frame })
                const rawOrigin = originOf?.(candidate.frame)
                const origin = rawOrigin ? [rawOrigin[0], rawOrigin[1], rawOrigin[2]] : [...anchor]
                const originScreen = rawOrigin ? project(origin) : null
                const leftOrigin = Boolean(originScreen && Math.hypot(x - originScreen.x, y - originScreen.y) > ORIGIN_MAGNET_OUT)
                grab = {
                    pointerId,
                    name: candidate.name,
                    frame: candidate.frame,
                    plane,
                    hand,
                    handState,
                    origin,
                    offset: [anchor[0] - hit[0], anchor[1] - hit[1], anchor[2] - hit[2]],
                    down: { x, y },
                    armed: false,
                    leftOrigin,
                    docked: false,
                    startedAt: now(),
                    previousTap,
                    controlsWasEnabled,
                    close,
                }
                setControls(false)

                return { claimed: true, point: candidate.name, frame: candidate.frame }
            }
            return { claimed: false }
        },

        pointerMove({ pointerId, x, y }) {
            if (!grab || grab.pointerId !== pointerId) return { moved: false }
            const { project, rayAt } = view()

            const accepted = poseOf(grab.frame)
            const gate = eligibility({
                frame: grab.frame,
                registered: registered(grab.frame),
                accepted,
            })

            if (!gate.ok || !canTouch(grab.frame)) {
                endCapture(gate.ok ? OUTCOME.cancelled : gate.reason, registered(grab.frame) && gate.ok ? anchorOf(grab.frame).position : null)
                return { moved: false, cancelled: true }
            }

            if (!grab.armed) {
                if (Math.hypot(x - grab.down.x, y - grab.down.y) <= slop) return { moved: false }
                grab.armed = true
            }

            const birth = birthOf(grab.frame)
            let request = null
            const intent = grab.hand?.drag?.(grab.handState, grab.previous, detents) ?? { drag: true }
            if (detents?.origin === true) {
                const originScreen = project(grab.origin) ?? grab.down
                const originDist = Math.hypot(x - originScreen.x, y - originScreen.y)
                if (!grab.leftOrigin && originDist > ORIGIN_MAGNET_OUT) {
                    grab.leftOrigin = true
                }
                if (grab.leftOrigin) {
                    if (!grab.docked && originDist <= ORIGIN_MAGNET_IN) {
                        grab.docked = true
                    } else if (grab.docked && originDist > ORIGIN_MAGNET_OUT) {
                        grab.docked = false
                    }
                }
                if (grab.docked) request = grab.origin
            }

            if (!request) {
                const ray = rayAt(x, y)
                if (!ray) return { moved: false }
                const placed = grab.hand
                    ? grab.hand.place(grab.handState, { ray, pointer: { x, y }, project, detents,
                        anchor: anchorOf(grab.frame).position, intent })
                    : null
                request = placed
                if (!request) {
                    const hit = touchPlane(ray, grab.plane)
                    if (!hit) return { moved: false }
                    request = [hit[0] + grab.offset[0], hit[1] + grab.offset[1], hit[2] + grab.offset[2]]
                    const choice = screenChoice(locusOf?.(grab.frame), anchorOf(grab.frame).position, request, project)
                    if (choice) request = choice
                }
            }
            const requested = requestedPose(accepted, birthLocal(request, birth))
            const active = grab
            const outcome = submit(active.frame, active.name, accepted, requested, intent)
            if (outcome === OUTCOME.accepted) active.previous = intent
            return { moved: true, outcome }
        },

        pointerUp({ pointerId, x = grab?.down.x, y = grab?.down.y }) {
            if (!grab || grab.pointerId !== pointerId) return { ended: false }
            const { frame, name, down, previousTap, docked } = grab
            const at = now()
            const accepted = poseOf(frame)
            const gate = eligibility({ frame, registered: registered(frame), accepted })
            let mutated = grab.armed && !docked
            if (!grab.armed && at - grab.startedAt <= DOUBLE_TAP_MS
                && Math.hypot(x - down.x, y - down.y) <= slop && gate.ok && canTouch(frame)) {
                if (previousTap?.frame === frame && previousTap.revision === revision()
                    && at - previousTap.at <= DOUBLE_TAP_MS
                    && Math.hypot(x - previousTap.x, y - previousTap.y) <= radius) {
                    if (submit(frame, name, accepted, requestedPose(accepted, homeOf(frame).position), { reset: true }) === OUTCOME.accepted) {
                        mutated = true
                    }
                } else {
                    lastTap = { frame, x, y, at, revision: revision() }
                }
            }
            endCapture(null, null, mutated, docked)
            return { ended: true }
        },

        pointerCancel({ pointerId }) {
            if (!grab || grab.pointerId !== pointerId) return { ended: false }
            endCapture(OUTCOME.cancelled, anchorOf(grab.frame).position, false, false)
            return { ended: true }
        },

        hoveredAt({ x, y }) {
            const here = { x, y }
            let mapping
            for (const candidate of hoverCandidates()) {
                const project = candidate.at ? null : (mapping ??= view()).project
                if (hitAt(here, candidate, project, candidate.at)?.gate.ok) return true
            }
            return false
        },

        dispose() {
            lastTap = null
            const ended = endCapture(OUTCOME.cancelled, grab ? anchorOf(grab.frame).position : null, false, false)
            return { ended }
        },

        get grabbed() {
            if (!grab || !registered(grab.frame)) return null
            return { name: grab.name, pointerId: grab.pointerId, frame: grab.frame, docked: grab.docked, origin: grab.origin }
        },
    }
}
