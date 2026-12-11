import { initialWitnessField, projectWitnessView, stepWitness } from "../../editor/witness-field.js"
import { evaluateCandidate } from "../../turtling/detached_eval.js"
import { createGhostLease } from "../../turtling/ghost_lease.js"
import { sightingEpoch } from "../../turtling/witness.js"

export function createWitnessField({
    turtle,
    viewOf = null,
    witnessLens = null,
    onRevealLine = null,
    onStateChange = null,
    group = "witness",
} = {}) {
    const lease = createGhostLease(turtle, group)
    let alive = true
    let state = initialWitnessField()
    let revealingLine = null
    let syncing = false

    function publishHighlight(sighting, basisDigest) {
        const spec = sightingEpoch(sighting)
        if (!spec) return lease.clear()
        const sig = JSON.stringify([basisDigest, sighting.seq, sighting.line, sighting.displaced])
        lease.publish(sig, [{
            ...spec,
            voice: "hold",
            pick: null,
            mode: "detached",
            origin: "witness",
            meta: Object.freeze({
                seq: sighting.seq,
                line: sighting.line,
                callDepth: sighting.callDepth,
                basisDigest,
            }),
        }])
    }

    function paintLens(payload) {
        const view = viewOf?.()
        if (!view || !witnessLens?.paint) return
        witnessLens.paint(view, payload)
    }

    function syncView(targetState) {
        if (!alive || state !== targetState) return
        const prevSyncing = syncing
        syncing = true
        try {
            const { highlight, lens } = projectWitnessView(targetState)
            if (highlight) {
                publishHighlight(highlight.sighting, highlight.basisDigest)
            } else {
                lease.clear()
            }
            if (!alive || state !== targetState) return
            paintLens(lens)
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
        if (next !== prev) syncView(next)
        if (!alive || state !== next) return reply.consumed
        runActions(reply.effects, next)
        if (!alive || state !== next) return reply.consumed
        if (next !== prev) onStateChange?.(next)
        return reply.consumed
    }

    return {
        get state() { return state },
        inspectWitness(witness, line, docRevision = null) {
            return dispatch({ type: "inspect", witness, line, docRevision })
        },
        inspectSource(source, line, { docRevision = null, evalOpts = {} } = {}) {
            if (!alive) return Object.freeze({ ok: false, result: null, state })
            const result = evaluateCandidate(source, { ...evalOpts, witness: evalOpts.witness ?? true })
            if (result.status !== "ready" || !result.witness) {
                return Object.freeze({ ok: false, result, state })
            }
            const ok = dispatch({ type: "inspect", witness: result.witness, line, docRevision })
            return Object.freeze({ ok, result, state })
        },
        focusLine(line) {
            if (revealingLine !== null && line === revealingLine) return false
            return dispatch({ type: "focusLine", line })
        },
        stepVisit(delta) {
            return dispatch({ type: "stepVisit", delta })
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
        clear() {
            return dispatch({ type: "clear" })
        },
        dispose() {
            if (!alive) return
            alive = false
            lease.dispose()
            paintLens(null)
            state = initialWitnessField()
        },
    }
}
