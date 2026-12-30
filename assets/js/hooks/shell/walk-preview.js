import { canonicalCommandName } from "../../turtling/forms.js"
import { witnessClosed } from "../../turtling/witness.js"
import { handTrace } from "../../turtling/profile/hand_trace.js"
import { isNumericLiteral } from "../../turtling/mafs/number.js"
import { readWalkMeasure } from "../../turtling/walk_measure.js"
import { observeCandidate } from "../../turtling/detached_eval.js"
import { captureConditions, compareWholeWalks, createTrialFrontier, observeTrial, readWholeWalk } from "../../turtling/trial_reading.js"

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
            binding: input?.slot === 1 && !!sighting.nameRange && !sighting.termsTruncated &&
                witnessClosed(baseline.witness),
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

export function createWalkPreview({ getAmbients, clock, requestFrame, cancelFrame, beforeDraw, canPreview, publish }) {
    const frame = beforeDraw && !requestFrame ? latestFrame(beforeDraw, stop => stop()) : latestFrame(requestFrame, cancelFrame)
    let held = null
    let active = null
    let preempted = false

    function demand({ fromSnapshot, toSnapshot, change }, open, inspection) {
        if (!held?.frontier || held.fromSnapshot !== fromSnapshot) return null
        const handle = open.handle
        const inspect = held.conditions.comparable && (handle || inspection)
        const readingsOnly = inspection?.terms === true && held.reference?.binding === true &&
            handle?.kind === "literal" && handle.handleLine === open.line && handle === held.open.handle &&
            change && change.from === handle.handleFrom && change.to === handle.handleTo &&
            fromSnapshot.source.slice(change.from, change.to) === handle.text && isNumericLiteral(change.insert)
        if (!inspect) return held.frontier.ask(toSnapshot)
        const full = held.frontier.ask(toSnapshot, { witness: true, terms: !!handle, ...inspection })
        return readingsOnly && !full.known
            ? held.frontier.ask(toSnapshot, { witness: true, terms: true, ...inspection, readingsOnly: true }) : full
    }

    function* observe(edit, open, inspection, question) {
        const { fromSnapshot, toSnapshot } = edit
        const progressive = { clock, onTick: handTrace?.tick }
        const whole = { ...progressive, prefixes: false }
        if (held?.fromSnapshot !== fromSnapshot) {
            held?.before?.return()
            held?.frontier?.close()
            const inputs = { ambients: getAmbients(), caps: PREVIEW_CAPS, allowRandom: /\brandom\b/.test(fromSnapshot.source) }
            const { conditions } = captureConditions(inputs)
            const before = conditions?.comparable
                ? observeTrial(fromSnapshot, conditions, {
                    witness: !!(open.command || open.handle), terms: !!open.handle,
                    maxSightings: inspection?.maxSightings,
                }, whole) : null
            held = { fromSnapshot, inputs, conditions, before, open, displayed: null,
                frontier: conditions && createTrialFrontier(conditions), comparisons: new WeakMap() }
        }
        const { conditions, before } = held
        const timing = held.displayed || open.whole ? whole : progressive
        if (!conditions) return yield* observeCandidate(toSnapshot.source, held.inputs, timing)
        const request = question ?? demand(edit, open, inspection)
        const result = yield* request.run(timing)
        if (!request.known) handTrace?.flow?.record('candidate', result)
        if (!before || result.status !== "ready") return result
        if (!held.reference) {
            let step = before.next()
            if (!step.done) {
                yield held.displayed ? null : result
                while (!(step = before.next()).done) yield
            }
            handTrace?.flow?.record('reference', step.value)
            held.reference = readWalkReference(step.value, held.open, held.open.occurrence)
        }
        let comparison = held.comparisons.get(result.basis)
        if (!comparison) {
            comparison = held.reference.compare(result)
            held.comparisons.set(result.basis, comparison)
        }
        return { ...result, ...comparison }
    }

    function advance() {
        const owner = active
        if (!canPreview()) return clear()
        if (owner !== active) return
        const { done, value } = handTrace ? handTrace.slice(owner.trace, owner.run) : owner.run.next()
        if (owner !== active) return
        owner.sampling = !done && !value
        if (done) {
            active = owner.next ?? null
            handTrace?.finish(owner.trace, active ? "behind" : value?.status)
        }
        if (value) {
            if (!active) preempted = false
            held.displayed = value.status === "ready" ? value.basis : null
            const reference = done ? held.reference : null
            if (handTrace) handTrace.run(owner.trace, () => {
                handTrace.offer(value, reference)
                publish(value, owner.edit, reference)
            })
            else publish(value, owner.edit, reference)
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

    function cancelActive() {
        if (active) {
            handTrace?.finish(active.trace, "cancelled")
            handTrace?.finish(active.next?.trace, "coalesced")
            active.run.return()
            active = null
        }
    }

    function replace(edit, open, inspection) {
        const question = edit && demand(edit, open, inspection)
        if (question?.known && held.reference && held.displayed === question.basis) {
            cancelActive()
            preempted = false
            frame.clear()
            return
        }
        const next = edit ? { edit, run: observe(edit, open, inspection, question), trace: handTrace?.begin("scrub", open) } : null
        if (next && !question?.known && active?.sampling && edit.fromSnapshot === active.edit.fromSnapshot) {
            const same = edit.toSnapshot.source === active.edit.toSnapshot.source
            if (same || !open.whole || !held?.reference || !held.displayed || preempted) {
                handTrace?.finish(active.next?.trace, "coalesced")
                if (same) handTrace?.finish(next.trace, "coalesced")
                active.next = same ? null : next
                return
            }
            preempted = true
        }
        if (!edit || edit.fromSnapshot !== held?.fromSnapshot) preempted = false
        cancelActive()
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
        held?.frontier?.close()
        held = null
        replace(null)
    }

    return { replace, clear }
}
