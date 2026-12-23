import { name, read } from "./entry.js"

const CANCELLED = "keep cancelled — nothing changed"

export function originRoot(origin, workId) {
    if (typeof origin !== "string" || typeof workId !== "string" || !workId) return null
    if (name(origin) !== workId) return null
    try {
        const value = read(origin)
        return value.target == null && typeof value.root === "string" && value.root
            ? value.root
            : null
    } catch {
        return null
    }
}

export function decideHand(hand) {
    const signing = hand?.signing ?? null
    const root = typeof hand?.root === "string" && hand.root ? hand.root : null
    if (signing === "unavailable") {
        return {
            kind: "refuse",
            reason: "signing-unavailable",
            message: "keep needs a secure context — open PaperLand over trusted HTTPS to sign",
        }
    }
    if (signing === "none" || signing === "keyless") {
        return {
            kind: "confirm-new-hand",
            reason: signing,
            expectedRoot: root,
            prompt: signing === "keyless"
                ? "This journal's hand can't sign (its key is missing). Create a new hand for a new work? Old keeps stay readable."
                : "This journal has no signing hand. Create a new hand for a new work?",
            cancelMessage: CANCELLED,
        }
    }
    if (signing !== "ready" || !root) {
        return {
            kind: "refuse",
            reason: "no-hand",
            message: "keep needs a hand — keep again",
        }
    }
    return { kind: "ready", root }
}

export function decideNewHand({ seated = null, error = null } = {}) {
    if (error) {
        const stale = error?.code === "stale-hand"
        return {
            kind: "refuse",
            reason: stale ? "stale-hand" : "new-hand-failed",
            message: stale
                ? "the hand changed — keep again"
                : "could not create a new hand — keep again",
        }
    }
    const root = typeof seated?.root === "string" && seated.root ? seated.root : null
    if (seated?.changed !== true) {
        return {
            kind: "restored",
            root,
            message: "hand available again — keep again",
        }
    }
    return {
        kind: "prepare",
        root,
        message: "new hand ready — keep again for the new work",
    }
}

export function decideOrigin({ workId = null, handRoot = null, origin = null, proof = null } = {}) {
    if (!workId) return { kind: "continue", workId: null }
    const root = originRoot(origin, workId)
    if (root && root === handRoot && proof != null) {
        return { kind: "continue", workId }
    }
    const reason = !root ? "invalid-origin"
        : root !== handRoot ? "foreign-origin"
        : "unproven-origin"
    return {
        kind: "confirm-fork",
        reason,
        prompt: "This hand can’t continue the old work. Start a new work from this draft? The old work stays unchanged.",
        cancelMessage: CANCELLED,
        preparedMessage: "new work ready — keep again",
    }
}

export function decideSnapshot({ shot = null, claim = null, source = null } = {}) {
    const path = shot && typeof shot === "object" ? shot.path ?? null : null
    const document = shot && typeof shot === "object" ? shot.body : null
    if (!document || typeof document.source !== "string") {
        return { kind: "refuse", reason: "missing-document", message: "no picture — not kept" }
    }
    if (shot.claim !== claim || document.source !== source) {
        return { kind: "refuse", reason: "snapshot-mismatch", message: "no picture — not kept" }
    }
    return { kind: "mint", document, path }
}

export function mintErrorMessage(error) {
    if (error?.code === "needs-hand") return "keep needs a hand — keep again"
    if (error?.code === "stale-hand") return "the hand changed — keep again"
    if (error?.name === "QuotaExceededError") return "storage is full — could not keep"
    return "keep not confirmed — try again"
}
