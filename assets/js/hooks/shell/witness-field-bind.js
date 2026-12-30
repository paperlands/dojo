import { initialWitnessField, projectWitnessView, stepWitness } from "../../editor/witness-field.js"
import { handTrace } from "../../turtling/profile/hand_trace.js"
import { observeVisit, REEL_SIZE } from "../../editor/series-reading.js"
import { overviewRoom } from "../../editor/witness-lines.js"
import { evaluateCandidate } from "../../turtling/detached_eval.js"
import { exhaleVisit, visitCue, visitMeasure } from "../../turtling/visit_cue.js"
import { guideEnvelope, readingEnvelope, restingGuideEnvelope } from "../../turtling/cue_light.js"
import { seatSource } from "../../turtling/cue_ledger.js"
import { createReceiptClock } from "./witness-clock.js"

function labelRequest(turtle, admitted, witness, sighting) {
    const inscription = sighting?.inscription
    if (!inscription || !admitted || !witness?.experiment?.source) return null
    const live = admitted(sighting)
    if (live?.code !== witness.experiment.source) return null
    const request = { inscription, provenance: null }
    return () => {
        const seat = seatSource(turtle.scheduler, live.slot, live.source)
        request.provenance = seat?.sourceAdmission.provenance
        return request
    }
}

function lensFor(frame) {
    const held = frame?.lens ?? null
    const probe = frame?.probe
    if (!probe?.lens || probe.source === "link") return held
    if (probe.source === "canvas") return probe.lens
    return held && { ...held, probe: probe.lens }
}

export function createWitnessField({
    turtle,
    admitted = null,
    readCut = null,
    viewOf = null,
    witnessLens = null,
    comparison = null,
    isSuppressed = null,
    onRevealLine = null,
    onStateChange = null,
    onPreviewChange = null,
    now = () => performance.now(),
} = {}) {
    let alive = true
    let state = initialWitnessField()
    let revealingLine = null
    let syncing = false
    let projected = null
    const light = createReceiptClock({ stateOf: () => state, readCut, viewOf, now })
    const previews = new WeakMap()

    function entrance(envelope) {
        return envelope(now(), globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
    }
    function project(targetState, series, clock) {
        const held = series?.preview && previews.get(series)
        const view = held?.state === targetState ? held.view : projectWitnessView(targetState, series)
        if (series?.preview) handTrace?.flow?.project(series, view, held?.state === targetState)
        if (series?.preview && !held) previews.set(series, { state: targetState, view })
        const { highlight, prior, lens } = view
        const target = labelRequest(turtle, admitted, targetState.witness, highlight?.sighting)
        const receipt = lens?.receipt ?? null
        const sparks = highlight ? (lens?.waitTether?.spark ? [lens.waitTether.spark] : null) : (receipt?.sparks ?? null)
        const spark = sparks?.[0] ?? null
        const sampled = highlight?.figure ?? (highlight ? spark : null)
        const receiver = clock?.receive(targetState, sampled, receipt) ?? null
        const accent = !lens?.term ? null : lens.watching ? 'watch' : 'moon'
        const guideLight = projected ? projected.guideLight
            : targetState.glance && !targetState.following
                ? entrance(targetState.rested ? restingGuideEnvelope : guideEnvelope) : null
        const measureLight = lens?.watching ? projected?.measureLight ?? entrance(readingEnvelope) : null
        const holding = targetState.phase === "holding" && targetState.watching && !targetState.question?.onTime
        const previous = holding && projected?.cue?.measure
        const lastValue = previous && targetState.checking ? previous.value ?? previous.lastValue : null
        const callout = view.trialMovement ? visitMeasure(view.trialMovement)
            : previous ? { ...previous, value: null, lastValue } : null
        const cue = visitCue(highlight, { prior, labelTarget: target, sparks, receiver, accent, guideLight, measureLight, callout })
        return { state: targetState, series, lens, cue, guideLight, measureLight }
    }
    function preview(index) {
        const cached = projected.previews?.[index]
        if (cached) return cached
        const delta = index - (state.visitIndex ?? -1)
        const next = stepWitness(state, { type: "stepVisit", delta }).state
        if (next.visitIndex !== index) return null
        const visit = project(next, projected.series)
        if (index < REEL_SIZE) (projected.previews ??= [])[index] = visit
        return visit
    }
    function publish(departing = null) {
        const frame = projected
        turtle?.setCue?.("witness", (frame?.probe ?? frame)?.cue ?? departing)
        if (frame !== projected || !alive) return false
        const view = viewOf?.()
        if (view && witnessLens?.paint) {
            witnessLens.paint(view, lensFor(frame))
            handTrace?.stage("editorMs")
        }
        if (frame !== projected || !alive) return false
        light.paint()
        return true
    }

    function syncView(targetState, exhale = false) {
        if (!alive || state !== targetState) return
        const prevSyncing = syncing
        syncing = true
        try {
            const visible = targetState.phase !== "idle" && !isSuppressed?.()
            const departing = exhale ? exhaleVisit((projected?.probe ?? projected)?.cue, now()) : null
            const series = visible ? comparison?.read(targetState) : null
            if (!alive || state !== targetState) return
            if (!visible) {
                light.reset()
                projected = null
            } else if (projected?.state !== targetState || projected.series !== series) {
                projected = project(targetState, series, light)
                const overview = overviewRoom(projected.lens, i => preview(i)?.lens)
                if (overview) projected.lens = { ...projected.lens, overview }
            }
            publish(departing)
        } finally {
            syncing = prevSyncing
        }
    }

    function runActions(effects, targetState) {
        for (const effect of effects) {
            if (!alive || state !== targetState) return
            if (effect.type === "revealLine") {
                revealingLine = effect.line
                try {
                    onRevealLine?.({
                        line: effect.line,
                        sighting: targetState.selectedSighting,
                        tieSeqs: targetState.tieSeqs,
                    })
                } finally {
                    revealingLine = null
                }
            }
        }
    }

    function dispatch(event) {
        if (handTrace && (event.type === "stepVisit" || event.type === "focusVisit" || event.type === "selectVisit" || event.type === "follow"))
            return handTrace.input(event.type, applyEvent, event)
        return applyEvent(event)
    }

    function applyEvent(event) {
        if (!alive) return false
        const prev = state
        const reply = stepWitness(state, event)
        const next = reply.state
        state = next
        if (next !== prev) {
            comparison?.select(next, viewOf?.()?.state?.doc)
            syncView(next, event.exhale)
        } else if (reply.consumed && projected?.probe) {
            projected = { ...projected, probe: null }
            syncView(next)
            if (alive && state === next) onPreviewChange?.()
        }
        if (!alive || state !== next) return reply.consumed
        runActions(reply.effects, next)
        if (!alive || state !== next) return reply.consumed
        if (next !== prev) onStateChange?.(next, projected?.cue ? projected.guideLight : null)
        return reply.consumed
    }

    return {
        get state() { return state },
        observe() { return observeVisit(state, comparison?.read(state)) },
        showSeries(series, docRevision, visitIndex = 0, question = null) {
            return dispatch({ type: "series", series, docRevision, visitIndex, question })
        },
        inspectWitness(witness, line, docRevision = null, term = null, anchor = null, question = null, play = null) {
            return dispatch({ type: "inspect", witness, line, docRevision, term, anchor, question, following: !!play, playKey: play?.key })
        },
        attend(witness, line, head, docRevision, term = null, play = null, rested = false) {
            return dispatch({ type: "attend", witness, line, head, docRevision, term, play, rested })
        },
        rewatch(witness, line, docRevision, term, family) {
            return dispatch({ type: "rewatch", witness, line, docRevision, head: term.from, term: family ? null : term })
        },
        switchParameter(head) {
            return dispatch({ type: "switchParameter", head })
        },
        watch(term, head = null) {
            return dispatch({ type: "watch", term, head })
        },
        follow(index, play = null) {
            return dispatch({ type: "follow", index, playKey: play?.key, tMs: play?.tMs })
        },
        inspectSource(source, line, { docRevision = null, evalOpts = {}, term = null, anchor = null } = {}) {
            if (!alive) return Object.freeze({ ok: false, result: null, state })
            const result = evaluateCandidate(source, { ...evalOpts, witness: evalOpts.witness ?? true })
            if (result.status !== "ready" || !result.witness) {
                return Object.freeze({ ok: false, result, state })
            }
            const resolvedAnchor = typeof anchor === "function" ? anchor(result.witness, line, term) : anchor
            const ok = dispatch({ type: "inspect", witness: result.witness, line, docRevision, term, anchor: resolvedAnchor })
            return Object.freeze({ ok, result, state })
        },
        focusLine(line, term = null) {
            if (revealingLine !== null && line === revealingLine) return false
            return dispatch({ type: "focusLine", line, term })
        },
        focusVisit(term, index) {
            return dispatch({ type: "focusVisit", term, index })
        },
        stepVisit(delta, grip = null) {
            return dispatch({ type: "stepVisit", delta, grip })
        },
        probe() { return projected?.probe?.state ?? null },
        previewVisit(term, index, source = "reel") {
            if (!alive || !projected || state.term !== term || state.following || isSuppressed?.()) return
            if (index == null) {
                if (projected.probe?.source !== source) return
                projected = { ...projected, probe: null }
            } else {
                if (!Number.isInteger(index) || index < 0 || index >= state.values.length) return
                if (projected.probe?.state.visitIndex === index && projected.probe.source === source) return
                const visit = preview(index)
                if (!visit) return
                projected = { ...projected, probe: { ...visit, source } }
            }
            if (publish()) onPreviewChange?.()
        },
        selectVisit(seq, opts) {
            return dispatch({
                type: "selectVisit",
                seq,
                ...(opts?.direct ? { direct: true } : null),
                ...(opts?.witness !== undefined ? { witness: opts.witness } : null),
            })
        },
        selectMatches(witness, seqs) {
            return dispatch({ type: "pickMatches", witness, seqs })
        },
        pickWorldPoint(worldPoint, { maxDist } = {}) {
            return dispatch({
                type: "pickPoint",
                worldPoint,
                ...(Number.isFinite(maxDist) ? { maxDist } : {}),
            })
        },
        pickScreenPoint(screenPoint, project, { maxDistPx, tieEpsPx, projectSegment } = {}) {
            if (typeof project !== "function") return false
            return dispatch({
                type: "pickPoint",
                screenPoint,
                project,
                projectSegment,
                ...(Number.isFinite(maxDistPx) ? { maxDistPx } : {}),
                ...(Number.isFinite(tieEpsPx) ? { tieEpsPx } : {}),
            })
        },
        onContextChange(context) {
            return dispatch({ type: "contextChange", context })
        },
        refresh() {
            if (!alive || syncing || state.phase === "idle") return
            syncView(state)
        },
        clear({ exhale = false } = {}) {
            return dispatch({ type: "clear", exhale })
        },
        paintReceipt: light.paint,
        dispose() {
            if (!alive) return
            alive = false
            light.reset()
            projected = null
            turtle?.setCue?.("witness", null)
            const view = viewOf?.()
            if (view) witnessLens?.paint?.(view, null)
            state = initialWitnessField()
        },
    }
}
