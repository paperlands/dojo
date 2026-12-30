export function openWatch() {
    return { user_attention: "reader", peerAt: null, ownCaret: null }
}

export function step(state, event) {
    switch (event.kind) {
    case "open":
        return { state: openWatch(), halt: true, mark: null }

    case "land":
        return { state, viewport: event.line }

    case "draftView":
        return { state: { ...state, user_attention: "reader", peerAt: null }, halt: true, mark: null }

    case "peerLine": {
        const { line, docLines } = event
        if (line != null && (!Number.isSafeInteger(line) || line < 1 || line > docLines)) return { state }
        if (line === state.peerAt) return { state }

        const moved = { ...state, peerAt: line }
        if (line == null) return { state: moved, halt: true, mark: null }
        if (state.user_attention === "reader") return { state: moved, stir: true, mark: line }
        return { state: moved, stir: true, mark: line, claim: line, viewport: line }
    }

    case "resume": {
        const at = state.peerAt
        if (at == null || state.user_attention === "peer") return { state }
        const next = { ...state, user_attention: "peer", ownCaret: state.ownCaret ?? event.head ?? null }
        return { state: next, claim: at, viewport: at }
    }

    case "hand": {
        const ownCaret = event.spendCaret ? null : state.ownCaret
        if (state.user_attention === "reader") {
            return { state: ownCaret === state.ownCaret ? state : { ...state, ownCaret } }
        }
        const next = { ...state, user_attention: "reader", ownCaret }
        return { state: next, halt: true, claim: event.caret ?? null }
    }

    case "reassert":
        return { state, claim: state.user_attention === "peer" ? state.peerAt : (event.caret ?? null) }

    case "draftEnter":
        if (state.ownCaret == null) return { state }
        return { state: { ...state, ownCaret: null }, caret: state.ownCaret }

    default:
        throw new Error(`watch-law: unknown event "${event.kind}"`)
    }
}
