import {
    facingPlane, touchPlane,
    birthLocal, requestedPose, hitTest, eligibility,
} from "./handle.js"
import { outcomeOf, readout, OUTCOME } from "./outcome.js"
import { SE3 } from '../se3.js'
import { HIT_RADIUS, DRAG_SLOP, DOUBLE_TAP_MS } from "./feel.js"
import { handFor } from "./hand.js"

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

export function createGesture(deps) {
    const {
        candidates,

        hoverCandidates = candidates,
        anchorOf,
        birthOf,
        registered,
        canTouch = () => true,
        requestMotion,
        homeOf = frame => frame.transform.deref(),
        onAccepted = null,
        revision,
        wake,
        project,
        rayAt,
        facing,
        capture,
        release,
        setControls,
        controlsEnabled,
        onReadout,
        radius = HIT_RADIUS,
        slop = DRAG_SLOP,
        locusOf = null,
        detents = null,
        now = () => performance.now(),
    } = deps

    const poseOf = (frame) => frame.transform.deref()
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
        onReadout(readout({ id: frame.id, point: name, before: motion?.before ?? before,
            requested: motion?.requested ?? wish, landed, followed: motion?.followed,
            outcome, reason: verdict.message ?? null }))
        if (landed) wake()
        return outcome
    }

    const endCapture = (reason, acceptedPosition) => {
        if (!grab) return false
        const { pointerId, name, frame, controlsWasEnabled, close } = grab
        grab = null
        release({ pointerId })
        setControls(controlsWasEnabled)
        close?.()
        if (reason) {
            onReadout(readout({ id: frame.id, point: name, before: acceptedPosition, outcome: reason }))
        }
        return true
    }

    const hitAt = (here, candidate, at = null) => {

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
            const previousTap = lastTap
            lastTap = null
            const here = { x, y }
            for (const candidate of candidates()) {
                const found = hitAt(here, candidate)
                if (!found) continue
                const { anchor, accepted, gate } = found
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
                    handState = hand.freeze({ anchor, ray, facing: face, pointer: { x, y }, project, locus })
                    if (!handState) {
                        if (hand.rejects) return { claimed: false }
                        hand = null
                    }
                }
                grab = {
                    pointerId,
                    name: candidate.name,
                    frame: candidate.frame,
                    plane,
                    hand,
                    handState,
                    origin: [...anchor],
                    offset: [anchor[0] - hit[0], anchor[1] - hit[1], anchor[2] - hit[2]],
                    down: { x, y },
                    armed: false,
                    startedAt: now(),
                    previousTap,
                    controlsWasEnabled: controlsEnabled(),
                }
                grab.close = capture({ pointerId, frame: candidate.frame })
                setControls(false)

                return { claimed: true, point: candidate.name, frame: candidate.frame }
            }
            return { claimed: false }
        },

        pointerMove({ pointerId, x, y }) {
            if (!grab || grab.pointerId !== pointerId) return { moved: false }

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
            const ray = rayAt(x, y)
            if (!ray) return { moved: false }

            const placed = grab.hand
                ? grab.hand.place(grab.handState, { ray, pointer: { x, y }, project, detents, anchor: anchorOf(grab.frame).position })
                : null
            let request = placed
            if (!request) {
                const hit = touchPlane(ray, grab.plane)
                if (!hit) return { moved: false }
                request = [hit[0] + grab.offset[0], hit[1] + grab.offset[1], hit[2] + grab.offset[2]]
            }
            const requested = requestedPose(accepted, birthLocal(request, birth))
            return { moved: true, outcome: submit(grab.frame, grab.name, accepted, requested) }
        },

        pointerUp({ pointerId, x = grab?.down.x, y = grab?.down.y }) {
            if (!grab || grab.pointerId !== pointerId) return { ended: false }
            const { frame, name, down, previousTap } = grab
            const at = now()
            const accepted = poseOf(frame)
            const gate = eligibility({ frame, registered: registered(frame), accepted })
            if (!grab.armed && at - grab.startedAt <= DOUBLE_TAP_MS
                && Math.hypot(x - down.x, y - down.y) <= slop && gate.ok && canTouch(frame)) {
                if (previousTap?.frame === frame && previousTap.revision === revision()
                    && at - previousTap.at <= DOUBLE_TAP_MS
                    && Math.hypot(x - previousTap.x, y - previousTap.y) <= radius) {
                    submit(frame, name, accepted, requestedPose(accepted, homeOf(frame).position), { reset: true })
                } else {
                    lastTap = { frame, x, y, at, revision: revision() }
                }
            }
            endCapture(null)
            return { ended: true }
        },

        pointerCancel({ pointerId }) {
            if (!grab || grab.pointerId !== pointerId) return { ended: false }
            endCapture(OUTCOME.cancelled, anchorOf(grab.frame).position)
            return { ended: true }
        },

        hoveredAt({ x, y }) {
            const here = { x, y }
            for (const candidate of hoverCandidates()) {
                if (hitAt(here, candidate, candidate.at ?? null)?.gate.ok) return true
            }
            return false
        },

        dispose() {
            lastTap = null
            const ended = endCapture(OUTCOME.cancelled, grab ? anchorOf(grab.frame).position : null)
            return { ended }
        },

        get grabbed() {
            return grab ? { name: grab.name, pointerId: grab.pointerId, frame: grab.frame } : null
        },
    }
}
