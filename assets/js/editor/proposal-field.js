const IDLE = Object.freeze({
    phase: 'idle',
    proposal: null,
    computedDigest: null,
    staleReason: null,
})

const REPLY = (state, effects = [], consumed = false) => Object.freeze({
    state,
    effects: Object.freeze(effects),
    consumed,
})

export const initialProposalField = () => IDLE

const nonNegative = value => Number.isInteger(value) && value >= 0 ? value : null

function normalizeAnchor(anchor) {
    if (anchor == null) return null
    const from = nonNegative(anchor.from)
    const to = nonNegative(anchor.to)
    if (from === null || to === null || to < from) return undefined
    return Object.freeze({ from, to })
}

export const hasCueContent = cue => Boolean(
    cue && (
        cue.segments?.length ||
        cue.glides?.length ||
        cue.turns?.length ||
        cue.heads?.length ||
        cue.anchors?.length
    ),
)

function normalizeProposal(proposal) {
    if (proposal == null || typeof proposal !== 'object') return undefined
    if (proposal.id == null || proposal.id === '') return undefined
    const ghostText = typeof proposal.ghostText === 'string' ? proposal.ghostText : null
    const cue = hasCueContent(proposal.cue) ? proposal.cue : null
    const epochs = Array.isArray(proposal.epochs) ? proposal.epochs : []
    if (ghostText === null && cue === null && epochs.length === 0) return undefined
    const anchor = ghostText === null ? null : normalizeAnchor(proposal.anchor ?? null)
    if (anchor === undefined) return undefined
    const replacement = proposal.replacement
    const patch = anchor && typeof replacement === 'string'
        ? Object.freeze({ ...anchor, insert: replacement }) : null
    return Object.freeze({
        id: proposal.id,
        kind: proposal.kind ?? null,
        ghostText,
        anchor,
        replacement: typeof replacement === 'string' ? replacement : null,
        cue,
        epochs: Object.freeze([...epochs]),
        basis: proposal.basis ?? null,
        context: proposal.context ?? null,
        candidateDoc: proposal.candidateDoc ?? null,
        patch: proposal.kind === 'completion' ? null : patch,
        change: proposal.meta?.change ?? patch,
        meta: proposal.meta ?? null,
    })
}

const digestOf = proposal => {
    const digest = proposal?.basis?.digest
    return typeof digest === 'string' ? digest : null
}

const proposedState = (proposal, computedDigest) => Object.freeze({
    phase: 'proposed',
    proposal,
    computedDigest,
    staleReason: null,
})

const idleState = () => IDLE

function propose(state, event) {
    const proposal = normalizeProposal(event.proposal)
    if (proposal === undefined) return REPLY(state, [], false)
    const computedDigest = digestOf(proposal)
    return REPLY(proposedState(proposal, computedDigest), [], true)
}

function clearToIdle(state) {
    if (state.phase === 'idle') return REPLY(state, [], false)
    return REPLY(idleState(), [], true)
}

function staleState(state, reason) {
    return Object.freeze({
        phase: 'stale',
        proposal: state.proposal,
        computedDigest: state.computedDigest,
        staleReason: reason,
    })
}

function contextChange(state, event) {
    if (state.phase === 'idle') return REPLY(state, [], false)
    const context = event.context ?? {}
    const tracked = state.proposal?.context ?? {}

    if (context.peerAddr !== undefined && tracked.peerAddr !== undefined && tracked.peerAddr !== context.peerAddr) return clearToIdle(state)
    if (context.bufferId !== undefined && tracked.bufferId !== undefined && tracked.bufferId !== context.bufferId) return clearToIdle(state)
    if (context.drafting !== undefined && tracked.drafting !== undefined && Boolean(tracked.drafting) !== Boolean(context.drafting)) return clearToIdle(state)
    if (state.proposal?.kind === 'completion' || state.proposal?.kind === 'spatial') {
        const differs =
            (context.docRevision !== undefined && context.docRevision !== tracked.docRevision) ||
            (context.selectionSignature !== undefined && context.selectionSignature !== tracked.selectionSignature) ||
            (context.bufferId !== undefined && context.bufferId !== tracked.bufferId) ||
            (context.peerAddr !== undefined && context.peerAddr !== tracked.peerAddr) ||
            (context.drafting !== undefined && Boolean(context.drafting) !== Boolean(tracked.drafting)) ||
            (context.basisDigest !== undefined && context.basisDigest !== state.computedDigest)
        if (differs) return clearToIdle(state)
    }
    if (state.phase === 'stale') return REPLY(state, [], false)

    let reason = null
    if (reason === null && context.docRevision !== undefined && tracked.docRevision !== undefined &&
        context.docRevision !== tracked.docRevision) reason = 'doc-changed'
    if (reason === null && context.selectionSignature !== undefined && tracked.selectionSignature !== undefined &&
        context.selectionSignature !== tracked.selectionSignature) reason = 'selection-changed'
    if (reason === null && state.computedDigest !== null && context.basisDigest !== undefined &&
        context.basisDigest !== state.computedDigest) reason = 'basis-drifted'
    if (reason === null) return REPLY(state, [], false)

    return REPLY(staleState(state, reason), [], true)
}

function kindle(state, event) {
    if (state.phase !== 'proposed') return REPLY(state, [], false)
    if (event.expectedId != null && event.expectedId !== state.proposal.id) return REPLY(state, [], false)
    const proposal = state.proposal
    if (!proposal.patch) return REPLY(state)
    return REPLY(idleState(), [
        Object.freeze({ type: 'commitEdit', anchor: proposal.anchor, replacement: proposal.replacement, proposal, source: event.source ?? null }),
    ], true)
}

function exhale(state) {
    if (state.phase !== 'proposed' && state.phase !== 'stale') return REPLY(state, [], false)
    return REPLY(idleState(), [
        Object.freeze({ type: 'exhaled', proposal: state.proposal }),
    ], true)
}

export function projectProposalView(state) {
    const field = state ?? IDLE
    if (field.phase === 'idle' || !field.proposal) {
        return Object.freeze({ cue: null, ghosts: null, ghostText: null })
    }
    const proposal = field.proposal
    const stale = field.phase === 'stale'
    const cue = proposal.cue
        ? Object.freeze({
            proposal,
            cue: proposal.cue,
            stale,
            computedDigest: field.computedDigest,
            staleReason: field.staleReason,
        })
        : null
    const ghosts = proposal.epochs.length > 0
        ? Object.freeze({
            proposal,
            stale,
            computedDigest: field.computedDigest,
            staleReason: field.staleReason,
        })
        : null
    const ghostText = proposal.ghostText != null && proposal.anchor != null
        ? Object.freeze({
            anchor: proposal.anchor,
            ghostText: proposal.ghostText,
            ...(proposal.meta?.layout ? { layout: proposal.meta.layout } : {}),
            ...(!stale && proposal.meta?.caption ? { caption: proposal.meta.caption } : {}),
            stale,
            optional: Boolean(proposal.meta?.optional),
            armed: proposal.meta?.pointerArmed === true,
            computedDigest: field.computedDigest,
            staleReason: field.staleReason,
            witnessLabel: stale ? null : (proposal.meta?.witnessLabel ?? null),
        })
        : null
    return Object.freeze({ cue, ghosts, ghostText })
}

export function stepProposal(state, event) {
    const field = state ?? IDLE
    const type = event?.type
    if (type === 'propose') return propose(field, event)
    if (type === 'contextChange') return contextChange(field, event)
    if (type === 'kindle') return kindle(field, event)
    if (type === 'exhale') return exhale(field)
    if (type === 'clear') return clearToIdle(field)
    return REPLY(field, [], false)
}
