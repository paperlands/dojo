export function openWatch() {
    return { user_attention: "peer", peerAt: null, ownCaret: null }
}

function stash(state, head) {
    return (state.ownCaret != null || head == null) ? state.ownCaret : head
}

export function step(state, event) {
    switch (event.kind) {
    case "open":
        return { state: openWatch() }

    case "draftView":
        return { state: { ...state, peerAt: null }, mark: null, chase: null }

    case "peerLine": {
        const { line, docLines, head } = event
        if (line != null && (line < 1 || line > docLines)) return { state, stir: true }
        if (line === state.peerAt) return { state, stir: true, chase: line }

        const moved = { ...state, peerAt: line }
        if (state.user_attention === "reader" || line == null) {
            return { state: moved, stir: true, mark: line, chase: line }
        }
        return {
            state: { ...moved, ownCaret: stash(state, head) },
            stir: true, mark: line, chase: line, claim: line, viewport: line,
        }
    }

    case "resume": {
        const at = event.line ?? null
        const next = { ...state, user_attention: "peer", peerAt: at, ownCaret: stash(state, event.head) }
        if (at == null) return { state: next, mark: null, chase: null }
        return { state: next, mark: at, chase: at, claim: at, viewport: at }
    }

    case "hand":
        if (state.user_attention === "reader") return { state }
        return {
            state: {
                ...state,
                user_attention: "reader",
                ownCaret: event.spendCaret ? null : state.ownCaret,
            },
            halt: true,
            claim: event.caret ?? null,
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
