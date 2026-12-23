import { VERDICT_DECAY_MS } from "./feel.js"
import { sub } from "./vec3.js"
import { movedEnough } from "./reveal.js"

export function displacement(before, landed) {
    return { before, landed, delta: sub(landed, before) }
}

function fulfillment(move, requested, native) {
    if (!requested) return null
    if (!movedEnough(requested, move.landed)) return 'admitted'
    if (!native) return null
    return movedEnough(move.before, move.landed) ? 'law_projected' : 'law_refused'
}

export function motionEffect([move, ...others], requested, native) {
    const followed = others.filter(other => other.delta.some(x => x !== 0))
    const refusal = requested && sub(requested, move.landed)
    const classification = fulfillment(move, requested, native)
    return { ...move, requested, followed, refusal, classification }
}

export const OUTCOME = {
    accepted: 'accepted',
    rejected: 'rejected',
    busy: 'busy',
    unresolved: 'unresolved',
    obsolete: 'obsolete',
    cancelled: 'cancelled',
    fault: 'fault',

    unsupported: 'unsupported',
}

const OUTCOME_OF = {
    accept: OUTCOME.accepted,
    refuse: OUTCOME.rejected,
    busy: OUTCOME.busy,
    unresolved: OUTCOME.unresolved,
    stale: OUTCOME.obsolete,
    fault: OUTCOME.fault,
}

export function outcomeOf(verdict) {
    return OUTCOME_OF[verdict?.kind] ?? 'unknown'
}

const position = point => point ? [...point] : null

// A readout is evidence in world coordinates; no live handles reach the overlay.
export function readout({ id, point, before, requested, landed, followed = [], outcome, reason = null }) {
    return { id, point, before: position(before), requested: position(requested), landed: position(landed),
        followed: followed.map(move => ({ id: move.id, before: position(move.before), landed: position(move.landed) })),
        outcome, reason }
}

const CUES = {
    [OUTCOME.rejected]: { text: 'Move refused' },
    [OUTCOME.busy]: { text: 'Waiting for the figure', uncertain: true },
    [OUTCOME.unresolved]: { text: 'Couldn’t place this', uncertain: true },
    [OUTCOME.unsupported]: { text: 'Can’t move this point yet', uncertain: true },
    [OUTCOME.obsolete]: { text: 'This grab expired', uncertain: true },
    [OUTCOME.fault]: { text: 'Couldn’t complete the move' },
    unknown: { text: 'No answer yet', uncertain: true },
}

export function gestureCue({ outcome, reason } = {}) {
    const cue = CUES[outcome]
    return cue ? { ...cue, text: reason && [OUTCOME.rejected, OUTCOME.unresolved].includes(outcome) ? reason : cue.text } : null
}

export function verdictFade(age, span = VERDICT_DECAY_MS) {
    if (!(age >= 0) || age >= span) return 0
    return 1 - age / span
}
