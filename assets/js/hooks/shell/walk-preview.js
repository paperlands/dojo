import { canonicalCommandName } from "../../turtling/forms.js"
import { readWalkMeasure } from "../../turtling/walk_measure.js"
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

export function readWalkReference(baseline, { line, command, handle }, occurrence = 0) {
    const before = readWholeWalk(baseline)
    const name = canonicalCommandName(command).toLowerCase()
    const visits = before.status === "ready" && baseline.witness ? baseline.witness.sightings.filter(s =>
        s.line === line && s.nodeType === "Call" && !s.invocation &&
        (handle || canonicalCommandName(s.nodeValue).toLowerCase() === name)
    ) : []
    const at = index => {
        const sighting = visits[index]
        const input = handle && sighting?.terms?.find(t => t.argument && t.from <= handle.handleFrom && t.to >= handle.handleTo)
        const pivotPose = sighting?.rotation
            ? Object.freeze({ position: sighting.position, rotation: sighting.rotation }) : null
        return {
            baseline, sighting, pivotPose, at, count: visits.length,
            compare(trial) {
                const diff = compareWholeWalks(before, readWholeWalk(trial))
                if (diff.status !== "ready") return null
                const slot = handle ? input?.slot : 0
                const measure = slot == null ? null : readWalkMeasure(baseline.witness, trial, sighting, slot)
                return { diff, measure, pivotPose: handle ? measure?.pivotPose ?? (input ? pivotPose : null) : pivotPose }
            },
        }
    }
    return at(occurrence)
}

export function createWalkPreview({ getAmbients, clock, requestFrame, cancelFrame, canPreview, publish }) {
    const frame = latestFrame(requestFrame, cancelFrame)
    const progressive = { clock }, whole = { clock, prefixes: false }
    let held = null
    let active = null

    function* observe({ fromSnapshot, toSnapshot }, open, inspection) {
        if (held?.fromSnapshot !== fromSnapshot) {
            held?.before?.return()
            const inputs = { ambients: getAmbients(), caps: PREVIEW_CAPS, allowRandom: /\brandom\b/.test(fromSnapshot.source) }
            const { conditions } = captureConditions(inputs)
            const before = conditions?.comparable
                ? observeTrial(fromSnapshot, conditions, {
                    witness: !!(open.command || open.handle), terms: !!open.handle,
                    maxSightings: inspection?.maxSightings,
                }, whole) : null
            held = { fromSnapshot, inputs, conditions, before, open, displayed: null }
        }
        const { conditions, before } = held
        const timing = held.displayed || open.whole ? whole : progressive
        if (!conditions) return yield* observeCandidate(toSnapshot.source, held.inputs, timing)
        const inspect = conditions.comparable && (open.handle || (inspection && !conditions.ambients.length))
        const result = yield* observeTrial(toSnapshot, conditions, inspect ? { witness: true, terms: !!open.handle, ...inspection } : {}, timing)
        if (!before || result.status !== "ready") return result
        if (!held.reference) {
            let step = before.next()
            if (!step.done) {
                yield held.displayed ? null : result
                while (!(step = before.next()).done) yield
            }
            held.reference = readWalkReference(step.value, held.open, held.open.occurrence)
        }
        return { ...result, ...held.reference.compare(result) }
    }

    function advance() {
        const owner = active
        if (!canPreview()) return clear()
        if (owner !== active) return
        const { done, value } = owner.run.next()
        if (owner !== active) return
        owner.sampling = !done && !value
        if (done) active = owner.next ?? null
        if (value) {
            held.displayed = value.status === "ready" ? owner.edit.toSnapshot : null
            publish(value, owner.edit, done ? held.reference : null)
        }
        if (done) {
            if (active && active === owner.next) frame.queue(advance)
            return
        }
        if (active !== owner) return
        if (!value && !requestFrame && globalThis.scheduler?.yield) {
            globalThis.scheduler.yield().then(() => { if (active === owner) advance() })
        } else frame.queue(advance)
    }

    function replace(edit, open, inspection) {
        if (edit && held?.fromSnapshot === edit.fromSnapshot && held.conditions?.comparable &&
            held.reference && held.displayed?.source === edit.toSnapshot.source) {
            active?.run.return()
            active = null
            frame.clear()
            return
        }
        const next = edit ? { edit, run: observe(edit, open, inspection) } : null
        if (next && active?.sampling && edit.fromSnapshot === active.edit.fromSnapshot) {
            active.next = edit.toSnapshot.source === active.edit.toSnapshot.source ? null : next
            return
        }
        active?.run.return()
        active = next
        if (active) frame.queue(advance)
        else {
            frame.clear()
            if (held) held.displayed = null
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
