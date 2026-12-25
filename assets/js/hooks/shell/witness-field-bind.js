import { initialWitnessField, projectWitnessView, stepWitness } from "../../editor/witness-field.js"
import { handTrace } from "../../turtling/profile/hand_trace.js"
import { observeVisit, REEL_SIZE } from "../../editor/series-reading.js"
import { overviewRoom } from "../../editor/witness-lines.js"
import { evaluateCandidate } from "../../turtling/detached_eval.js"
import { exhaleTurns, visitCue } from "../../turtling/visit_cue.js"
import { seatSource } from "../../turtling/cue_ledger.js"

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
} = {}) {
    let alive = true
    let state = initialWitnessField()
    let revealingLine = null
    let syncing = false
    let projected = null

    function receiptAge(owner, atMs) {
        const { following, followKey, witness } = owner
        if (!following || followKey == null || !readCut || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return null
        return () => {
            if (!alive || state !== owner) return null
            const cut = readCut()
            return cut && cut.key === followKey && cut.witness === witness ? cut.tMs - atMs : null
        }
    }
    function project(state, series) {
        const { highlight, prior, lens } = projectWitnessView(state, series)
        const target = labelRequest(turtle, admitted, state.witness, highlight?.sighting)
        const spark = highlight && lens?.waitTether?.spark
        const sampled = highlight?.figure ?? spark
        const receiver = sampled && state.following ? { age: receiptAge(state, sampled.atMs) } : null
        return { state, series, lens, receiver, cue: visitCue(highlight, prior, target, spark, receiver) }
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
    function paintCue(departing = null) {
        const shown = projected?.probe ?? projected
        turtle?.setCue?.("witness", shown?.cue ?? departing)
    }

    let lit = null
    function paintReceipt() {
        const age = alive ? projected?.receiver?.age?.() : null
        const style = age != null && age >= 0 && age < 360 ? viewOf?.()?.dom?.style : null
        if (lit && style !== lit) lit.removeProperty('--witness-receipt-age')
        lit = style
        if (lit) lit.setProperty('--witness-receipt-age', String(Math.round(age)))
    }
    function paintLens(payload) {
        const view = viewOf?.()
        if (!view || !witnessLens?.paint) return
        const probe = projected?.probe?.lens
        if (projected?.probe?.source === "link") witnessLens.paint(view, payload)
        else if (projected?.probe?.source === "canvas" && probe) witnessLens.paint(view, probe)
        else witnessLens.paint(view, probe && payload ? { ...payload, probe } : payload)
        handTrace?.stage("editorMs")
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
                projected = project(targetState, series)
                const overview = overviewRoom(projected.lens, i => preview(i)?.lens)
                if (overview) projected.lens = { ...projected.lens, overview }
            }
            paintCue(departing)
            if (!alive || state !== targetState) return
            paintLens(projected?.lens ?? null)
            paintReceipt()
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
            projected.probe = null
            syncView(next)
            if (alive && state === next) onPreviewChange?.()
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
                projected.probe = null
            } else {
                if (!Number.isInteger(index) || index < 0 || index >= state.values.length) return
                if (projected.probe?.state.visitIndex === index && projected.probe.source === source) return
                const visit = preview(index)
                if (!visit) return
                projected.probe = { ...visit, source }
            }
            paintCue()
            if (!alive || projected?.state !== state) return
            paintLens(projected.lens)
            onPreviewChange?.()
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
        paintReceipt,
        dispose() {
            if (!alive) return
            alive = false
            projected = null
            turtle?.setCue?.("witness", null)
            paintLens(null)
            paintReceipt()
            state = initialWitnessField()
        },
    }
}
