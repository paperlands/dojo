import { initialWitnessField, projectWitnessView, stepWitness } from "../../editor/witness-field.js"
import { observeVisit } from "../../editor/series-reading.js"
import { evaluateCandidate } from "../../turtling/detached_eval.js"
import { exhaleTurns, visitCue } from "../../turtling/visit_cue.js"

export function createWitnessField({
    turtle,
    viewOf = null,
    witnessLens = null,
    comparison = null,
    isSuppressed = null,
    onRevealLine = null,
    onStateChange = null,
    onPreviewChange = null,
} = {}) {
    let alive = true
    let state = initialWitnessField()
    let revealingLine = null
    let syncing = false
    let projected = null
    function paintCue(departing = null) {
        const shown = projected?.probe ?? projected
        turtle?.setCue?.("witness", shown?.cue ?? departing)
    }

    function paintLens(payload) {
        const view = viewOf?.()
        if (!view || !witnessLens?.paint) return
        const probe = projected?.probe?.lens
        witnessLens.paint(view, probe?.write ? { ...payload, probe } : payload)
    }

    function syncView(targetState, exhale = false) {
        if (!alive || state !== targetState) return
        const prevSyncing = syncing
        syncing = true
        try {
            const visible = targetState.phase !== "idle" && !isSuppressed?.()
            const departing = exhale ? exhaleTurns((projected?.probe ?? projected)?.cue, performance.now()) : null
            const series = visible ? comparison?.read(targetState) : null
            if (!alive || state !== targetState) return
            if (!visible) projected = null
            else if (projected?.state !== targetState || projected.series !== series) {
                const { highlight, prior, lens } = projectWitnessView(targetState, series)
                projected = { state: targetState, series, lens, cue: visitCue(highlight, prior) }
            }
            paintCue(departing)
            if (!alive || state !== targetState) return
            paintLens(projected?.lens ?? null)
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
        if (!alive) return false
        const prev = state
        const reply = stepWitness(state, event)
        const next = reply.state
        state = next
        if (next !== prev) {
            comparison?.select(next, viewOf?.()?.state?.doc)
            syncView(next, event.exhale)
        }
        if (!alive || state !== next) return reply.consumed
        runActions(reply.effects, next)
        if (!alive || state !== next) return reply.consumed
        if (next !== prev) onStateChange?.(next)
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
        attend(witness, line, head, docRevision, term = null, play = null) {
            return dispatch({ type: "attend", witness, line, head, docRevision, term, play })
        },
        rewatch(witness, line, docRevision, term, family) {
            return dispatch({ type: "rewatch", witness, line, docRevision, head: term.from, term: family ? null : term })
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
        previewVisit(term, index) {
            if (!alive || !projected || state.term !== term || state.following || isSuppressed?.()) return
            if (index == null) {
                if (!projected.probe) return
                projected.probe = null
            } else {
                if (!Number.isInteger(index) || index < 0 || index >= state.values.length) return
                const delta = index - (state.visitIndex ?? -1)
                const next = stepWitness(state, { type: "stepVisit", delta }).state
                if (next.visitIndex !== index) return
                const { highlight, prior, lens } = projectWitnessView(next, projected.series)
                projected.probe = { state: next, cue: visitCue(highlight, prior), lens }
            }
            paintCue()
            if (!alive || projected?.state !== state) return
            paintLens(projected.lens)
            onPreviewChange?.()
        },
        selectVisit(seq) {
            return dispatch({ type: "selectVisit", seq })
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
        pickScreenPoint(screenPoint, project, { maxDistPx, tieEpsPx } = {}) {
            if (typeof project !== "function") return false
            return dispatch({
                type: "pickPoint",
                screenPoint,
                project,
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
        dispose() {
            if (!alive) return
            alive = false
            projected = null
            turtle?.setCue?.("witness", null)
            paintLens(null)
            state = initialWitnessField()
        },
    }
}
