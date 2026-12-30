import { observeFigureInk } from './detached_eval.js'
import { PATHS_PER_POLL } from './scheduler.js'
import { visitSketch } from './visit_sketch.js'
import { figureInk } from './cue_ledger.js'
import { freePoint } from './laws/batch.js'
import { localPoseAt, worldTransform } from './frame_tree.js'
import { isPath, snapshotPath } from './geometry.js'
import { clonePureValue, readOwnData } from './trial_inputs.js'
import { uncoveredInk } from './ink_subtract.js'
import { makeProposalCue } from './play_cue_paint.js'

function seatOf(frame) {
    while (frame?.parent?.parent) frame = frame.parent
    return frame
}

function material(value) {
    if (!isPath(value)) return clonePureValue(value)
    const runs = readOwnData(value, 'runs')
    return runs.ok && runs.present ? snapshotPath(runs.value) : undefined
}

function rehearsal(frame, question) {
    const { seed, name, address } = frame
    const body = seed?.functions?.[seed.recipe]?.body
    if (!frame.closed || frame.profile !== 'derived' || !body || frame.targetFrame || frame.installation ||
        !frame.capture || frame.parent?.closed || seed.bindings.size) return null
    const places = new Map()
    const inputs = []
    for (const input of question[0]) {
        if (freePoint(input)) {
            const key = `place:${input.id}`
            places.set(key, { origin: worldTransform(input), transform: localPoseAt(input) })
            inputs.push({ key })
        } else {
            const value = material(input)
            if (value === undefined) return null
            inputs.push(value)
        }
    }
    const held = frame.capture
    const values = new Map()
    let valid = true
    function binding(key) {
        if (!held.has(key)) return undefined
        if (!values.has(key)) {
            const value = material(held.get(key))
            if (value === undefined) valid = false
            values.set(key, { value })
        }
        return values.get(key)
    }
    const capture = { binding, has: held.has, get: key => binding(key)?.value }
    return { seed, name, address, body, places, inputs, capture, origin: worldTransform(frame), valid: () => valid }
}

function firstInk(figure, previous, clock) {
    const sketch = visitSketch(figure, previous, PATHS_PER_POLL)
    if (!sketch) return null
    const trial = observeFigureInk(sketch, clock)
    const step = trial.next()
    trial.return()
    return step.done ? step.value : step.value?.cue?.segments
}

function* propose(scheduler, target, clock) {
    const seat = seatOf(target)
    const segments = [], removed = []
    for (const frame of scheduler.readouts.deferredScopes()) {
        const question = frame._pendingToken
        if (!question || seatOf(frame) !== seat) continue
        const figure = rehearsal(frame, question)
        if (!figure) continue
        const before = figureInk(scheduler, frame)
        if (!before) continue
        const sample = firstInk(figure, before, clock)
        if (sample?.length) yield { cue: { segments: sample }, underlay: before }
        const after = yield* observeFigureInk(figure, clock, { prefixes: !sample?.length })
        if (!after || frame._pendingToken !== question) continue
        segments.push(...uncoveredInk(after, before))
        removed.push(...uncoveredInk(before, after))
    }
    if (!segments.length && !removed.length) return null
    return makeProposalCue({
        kind: 'hand-proposal', cue: { segments }, scrubbing: true, immediate: true,
        startedAt: clock(), reducedMotion: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
        diff: { status: 'ready', ink: { status: 'ready', changed: true, added: segments, removed } },
    })
}

function nextSlice(fn) {
    const timer = setTimeout(fn, 0)
    return () => clearTimeout(timer)
}

export function createHandPreview({ scheduler, current, schedule = nextSlice, beforeDraw = schedule, publish, clock = () => performance.now() }) {
    let cancel, run, target, revision, shown, nextProof

    function clear(land = false) {
        cancel?.()
        cancel = null
        run?.return()
        const landable = land && shown && current(target) && revision === scheduler.motionRevision
        run = target = null
        publish(landable ? shown.yieldLight(clock()) : null)
        shown = null
    }

    function advance() {
        cancel = null
        if (!target || !current(target) || revision !== scheduler.motionRevision) return clear()
        const first = !run
        run ??= propose(scheduler, target, clock)
        const step = run.next()
        if (!step.done) {
            const segments = step.value?.cue?.segments
            if (segments?.length >= nextProof && current(target) && revision === scheduler.motionRevision) {
                nextProof = 2 * segments.length
                publish(makeProposalCue({
                    kind: 'hand-proposal', cue: { segments }, scrubbing: true,
                    immediate: true, partial: true, underlay: step.value.underlay, startedAt: clock(),
                }))
            }
            cancel = first ? beforeDraw(advance) : schedule(advance)
            return
        }
        run = null
        if (current(target) && revision === scheduler.motionRevision) {
            shown = step.value
            publish(shown)
        }
    }

    return {
        move(frame) {
            if (!current(frame)) return clear()
            if (target === frame && revision === scheduler.motionRevision) return
            cancel?.()
            run?.return()
            run = null
            target = frame
            revision = scheduler.motionRevision
            nextProof = 1
            shown = null
            publish(null)
            cancel = beforeDraw(advance)
        },
        clear,
    }
}
