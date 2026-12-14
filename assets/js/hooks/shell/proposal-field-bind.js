import { hasCueContent, initialProposalField, projectProposalView, stepProposal } from "../../editor/proposal-field.js"
import { evaluateCandidate } from "../../turtling/detached_eval.js"
import { makeProposalCue } from "../../turtling/play_cue_paint.js"
import { formatSightingLabel, sightingsAtLine } from "../../turtling/witness.js"

const EMPTY_LIST = Object.freeze([])


function sightingsToCue(witness, focus) {
    if (!witness || !Array.isArray(witness.sightings) || witness.sightings.length === 0 || !focus) return null
    const endLine = Number.isInteger(focus.endLine) && focus.endLine >= focus.line ? focus.endLine : focus.line
    const anchors = []
    for (const s of witness.sightings) {
        if (s.line < focus.line || s.line > endLine) continue
        const pos = Array.isArray(s.endPosition) ? s.endPosition : s.position
        if (Array.isArray(pos) && pos.length >= 3) {
            anchors.push(Object.freeze({ position: Object.freeze([pos[0], pos[1], pos[2]]), kind: "from-here" }))
        }
    }
    if (anchors.length === 0) return null
    return Object.freeze({
        segments: EMPTY_LIST,
        glides: EMPTY_LIST,
        turns: EMPTY_LIST,
        heads: EMPTY_LIST,
        anchors: Object.freeze(anchors),
    })
}

export function createProposalField({
    turtle,
    viewOf = null,
    ghostText = null,
    onCommitEdit = null,
    onExhaled = null,
    onStateChange = null,
    group = "proposal",
    now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true,
} = {}) {
    let alive = true
    let state = initialProposalField()
    let projected = null
    let syncing = false

    function clearCue({ gentle = false } = {}) {
        const prev = projected?.cue
        projected = null
        if (!turtle?.setCue) return
        if (gentle && prev?.snapshotForExhale) {
            const at = now()
            const exhaling = prev.snapshotForExhale(at)
            if (exhaling) {
                turtle.setCue(group, makeProposalCue({
                    startedAt: at,
                    reducedMotion: Boolean(reducedMotion()),
                    exhaling,
                }))
                return
            }
        }
        turtle.setCue(group, null)
    }

    function paintGhostText(payload) {
        const view = viewOf?.()
        if (!view || !ghostText?.paint) return
        ghostText.paint(view, payload)
    }

    function syncView(targetState, { gentleClear = false } = {}) {
        if (!alive || state !== targetState) return
        const prevSyncing = syncing
        syncing = true
        try {
            const { cue, ghostText } = projectProposalView(targetState)
            if (!cue) clearCue({ gentle: gentleClear })
            else {
                if (projected?.state !== targetState) {
                    const next = makeProposalCue({
                        cue: cue.cue,
                        stale: cue.stale,
                        startedAt: now(),
                        reducedMotion: Boolean(reducedMotion()),
                        immediate: projected !== null,
                    })
                    if (!alive || state !== targetState) return
                    projected = { state: targetState, cue: next }
                }
                turtle?.setCue?.(group, projected.cue)
            }
            if (!alive || state !== targetState) return
            paintGhostText(ghostText)
        } finally {
            syncing = prevSyncing
        }
    }

    function runActions(effects, targetState) {
        for (const effect of effects) {
            if (!alive || state !== targetState) return
            if (effect.type === "commitEdit") {
                onCommitEdit?.({
                    anchor: effect.anchor,
                    replacement: effect.replacement,
                    proposal: effect.proposal,
                    source: effect.source,
                })
            } else if (effect.type === "exhaled") {
                onExhaled?.(effect.proposal)
            }
        }
    }

    function summarizeProposalWitness(witness, focus) {
        if (!witness || !Array.isArray(witness.sightings) || witness.sightings.length === 0) return null
        let pool = witness.sightings
        if (focus && Number.isInteger(focus.line)) {
            const endLine = Number.isInteger(focus.endLine) && focus.endLine >= focus.line
                ? focus.endLine
                : focus.line
            const inRange = witness.sightings.filter(s => s.line >= focus.line && s.line <= endLine)
            pool = inRange.length > 0 ? inRange : sightingsAtLine(witness, focus.line)
            if (pool.length === 0) return null
        }
        let chosen = null
        let label = ""
        for (const s of pool) {
            const candidate = formatSightingLabel(s)
            if (candidate) {
                chosen = s
                label = candidate
                break
            }
        }
        if (!chosen) return null
        let visits = 0
        for (const s of pool) {
            if (s.line === chosen.line) visits += 1
        }
        return visits > 1 ? `${label} (${visits} visits)` : label
    }

    function dispatch(event) {
        if (!alive) return false
        const prev = state
        const reply = stepProposal(state, event)
        const next = reply.state
        state = next
        if (next !== prev) syncView(next, { gentleClear: event?.type === "exhale" })
        if (!alive || state !== next) return reply.consumed
        runActions(reply.effects, next)
        if (!alive || state !== next) return reply.consumed
        if (next !== prev) onStateChange?.(next)
        return reply.consumed
    }

    return {
        get state() { return state },
        propose(proposal) {
            return dispatch({ type: "propose", proposal })
        },
        proposeCandidate(source, evalOpts = {}, proposalMeta = {}) {
            if (!alive) return Object.freeze({ ok: false, result: null, state })
            const result = evaluateCandidate(source, evalOpts)
            if (result.status !== "ready") return Object.freeze({ ok: false, result, state })
            const focus = evalOpts?.focus ?? null
            let cue = hasCueContent(result.cue) ? result.cue : null
            if (!cue && focus && proposalMeta?.kind === "completion") {
                cue = sightingsToCue(result.witness, focus)
            }
            const explicitLabel = proposalMeta?.meta?.readout ?? proposalMeta?.meta?.witnessLabel
            const witnessLabel = typeof explicitLabel === "string" && explicitLabel.length > 0
                ? explicitLabel
                : summarizeProposalWitness(result.witness, focus)
            const mergedMeta = result.witness || proposalMeta.meta
                ? Object.freeze({
                    ...(proposalMeta.meta ?? {}),
                    ...(result.witness ? { witness: result.witness } : {}),
                    ...(witnessLabel ? { witnessLabel } : {}),
                })
                : null
            const ok = dispatch({
                type: "propose",
                proposal: {
                    ...proposalMeta,
                    candidateDoc: source,
                    ...(mergedMeta ? { meta: mergedMeta } : {}),
                    cue,
                    epochs: result.epochs,
                    basis: result.basis,
                },
            })
            return Object.freeze({ ok, result, state })
        },
        onContextChange(context) {
            return dispatch({ type: "contextChange", context })
        },
        handleTab() {
            return dispatch({ type: "kindle", source: "tab" })
        },
        handleEnter() {
            return dispatch({ type: "kindle", source: "enter" })
        },
        exhale() {
            return dispatch({ type: "exhale" })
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
            clearCue()
            paintGhostText(null)
            state = initialProposalField()
        },
    }
}
