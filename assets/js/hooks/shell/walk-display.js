import { gestureLight } from "../../turtling/cue_light.js"
import { scrubBeat } from "../../turtling/measure_cue.js"
import { makeProposalCue } from "../../turtling/play_cue_paint.js"

export function createWalkDisplay({
    turtle, key, kind, scrubbing = false, onVisibilityChange,
    now = () => performance.now(),
    reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true,
}) {
    let shown = null, light = null, beat = null

    function display(next) {
        const previous = shown
        shown = next
        if (!next && !previous) return
        turtle?.setCue?.(key, next?.cue ?? null)
        if (!next || !previous) onVisibilityChange?.({ visible: !!next, bufferId: (next ?? previous).bufferId })
    }

    function clear() {
        light = beat = null
        display(null)
    }

    function move(x, y) {
        light = gestureLight(light, now(), x, y)
    }

    function show(bufferId, source, reading, aim = null, priorFrameId = null) {
        if (!reading?.cue) return clear()
        const { cue, measure, diff, pivotPose, status } = reading
        const at = now()
        beat = scrubBeat(beat, measure, at)
        const sample = {
            kind, scrubbing, cue, diff, pivotPose, measure, aim, priorFrameId, light, partial: status === "partial",
            startedAt: beat?.startedAt ?? at, immediate: true, reducedMotion: reducedMotion(),
        }
        const painted = makeProposalCue(sample)
        display(painted.layers.length ? { bufferId, source, sample, cue: painted } : null)
    }

    function reaim(aim, x, y) {
        const prior = shown?.sample.aim
        if (!prior || !shown.cue.passage || aim.hit.every((v, i) => v === prior.hit[i])) return false
        move(x, y)
        const sample = { ...shown.sample, aim, light }
        display({ ...shown, sample, cue: makeProposalCue(sample) })
        return true
    }

    function snapshot() {
        if (!shown?.cue.passage) return null
        const { bufferId, source, cue, sample } = shown
        return { bufferId, source, cue: sample.aim ? makeProposalCue({ ...sample, aim: null }) : cue }
    }

    return { move, show, reaim, snapshot, clear, get visible() { return !!shown } }
}
