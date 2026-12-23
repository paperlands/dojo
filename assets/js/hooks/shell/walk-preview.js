import { canonicalCommandName } from "../../turtling/forms.js"
import { observeCandidate } from "../../turtling/detached_eval.js"
import { captureConditions, compareWholeWalks, observeTrial, readWholeWalk } from "../../turtling/trial_reading.js"

export const PREVIEW_CAPS = Object.freeze({ maxCommands: 2048 })

export function latestFrame(request, cancel) {
    let pending = null
    return {
        queue(run) {
            if (pending) {
                pending.run = run
                return true
            }
            const frame = pending = { run }
            const flush = () => {
                if (pending !== frame) return false
                pending = null
                return frame.run()
            }
            frame.id = request ? request(flush) : globalThis.requestAnimationFrame?.(flush)
            return frame.id == null && pending === frame ? flush() : true
        },
        clear() {
            const frame = pending
            pending = null
            if (frame?.id != null) {
                if (cancel) cancel(frame.id)
                else globalThis.cancelAnimationFrame?.(frame.id)
            }
        },
    }
}

export function readWalkReference(baseline, { line, command }, occurrence = 0) {
    const before = readWholeWalk(baseline)
    const name = canonicalCommandName(command).toLowerCase()
    const visits = before.status === "ready" && baseline.witness ? baseline.witness.sightings.filter(s =>
        s.line === line && s.nodeType === "Call" && !s.invocation &&
        canonicalCommandName(s.nodeValue).toLowerCase() === name
    ) : []
    const at = index => {
        const sighting = visits[index]
        const pivotPose = sighting?.rotation
            ? Object.freeze({ position: sighting.position, rotation: sighting.rotation }) : null
        return {
            baseline, sighting, pivotPose, at, count: visits.length,
            compare(trial) {
                const diff = compareWholeWalks(before, readWholeWalk(trial))
                return diff.status === "ready" ? { diff, pivotPose } : null
            },
        }
    }
    return at(occurrence)
}

export function createWalkPreview({ getAmbients, clock, requestFrame, cancelFrame, canPreview, publish }) {
    const frame = latestFrame(requestFrame, cancelFrame)
    const timing = { clock }
    let held = null
    let active = null

    function* observe({ fromSnapshot, toSnapshot }, open, inspection) {
        if (held?.fromSnapshot !== fromSnapshot) {
            held?.before?.return()
            const inputs = { ambients: getAmbients(), caps: PREVIEW_CAPS, allowRandom: /\brandom\b/.test(fromSnapshot.source) }
            const { conditions } = captureConditions(inputs)
            const before = conditions?.comparable
                ? observeTrial(fromSnapshot, conditions, { witness: !!open.command }, timing) : null
            held = { fromSnapshot, inputs, conditions, before, open }
        }
        const { conditions, before } = held
        if (!conditions) return yield* observeCandidate(toSnapshot.source, held.inputs, timing)
        const inspect = inspection && conditions.comparable && !conditions.ambients.length
        const result = yield* observeTrial(toSnapshot, conditions, inspect ? { witness: true, ...inspection } : {}, timing)
        if (!before || result.status !== "ready") return result
        if (!held.reference) {
            let step = before.next()
            if (!step.done) {
                yield result
                while (!(step = before.next()).done) yield
            }
            held.reference = readWalkReference(step.value, held.open)
        }
        return { ...result, ...held.reference.compare(result) }
    }

    function advance() {
        const owner = active
        if (!canPreview()) return clear()
        if (owner !== active) return
        const { done, value } = owner.run.next()
        if (owner !== active) return
        if (done) active = null
        if (value) publish(value, owner.edit)
        if (active === owner) frame.queue(advance)
    }

    function replace(edit, open, inspection) {
        active?.run.return()
        active = edit ? { edit, run: observe(edit, open, inspection) } : null
        if (active) frame.queue(advance)
        else {
            frame.clear()
            publish(null)
        }
    }

    function clear() {
        if (!active && !held) return
        held?.before?.return()
        held = null
        replace(null)
    }

    return { replace, clear }
}
