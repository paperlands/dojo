import { read } from "../keep/entry.js"
import { applyMode, isOpen, modeOf, seatOf } from "./mode.js"
import { bytesOf } from "./keeps.js"

export const BEAT = Object.freeze({
    IGNITE_MS: 700,

    KEEP_GUARD_MS: 8000,
    HOLD_MIN_MS: 320,
    LAND_MS: 800,
    COPIED_MS: 1100,
    BLUSH_MS: 1100,
})

export function titleOf(bytes) {
    try {
        const title = read(bytes).title
        return typeof title === "string" ? title : null
    } catch {
        return null
    }
}

export function captionOf({ at, sealing, draft, keeps, empty }) {
    if (sealing != null) {
        return { word: sealing, placeholder: null, message: null, clearMessage: false }
    }

    const seat = seatOf(at)
    if (isOpen(seat)) {
        if (seat === "draft") {
            const from = draft?.from && bytesOf(keeps, draft.from)
            const parent = (from && titleOf(from)) || null
            return {
                word: null,
                placeholder: parent ? `from ${parent}` : "YOUR MESSAGE",
                message: typeof draft?.title === "string" ? draft.title : "",
                clearMessage: false,
            }
        }
        return {
            word: null,
            placeholder: empty ? "YOUR TITLE" : "YOUR MESSAGE",
            message: null,
            clearMessage: false,
        }
    }
    const bytes = at.id && bytesOf(keeps, at.id)
    return {
        word: (bytes && titleOf(bytes)) || "—",
        placeholder: null,
        message: null,
        clearMessage: true,
    }
}

export function paintChrome({
    root,
    word,
    message,
    at,
    sharedIds,
    sealing,
    draft,
    keeps,
    empty,
}) {
    const cap = captionOf({ at, sealing, draft, keeps, empty })
    if (cap.word != null) word.textContent = cap.word
    if (cap.placeholder != null) message.placeholder = cap.placeholder
    if (cap.message != null && document.activeElement !== message) {
        message.value = cap.message
    }
    if (cap.clearMessage && message.value && document.activeElement !== message) {
        message.value = ""
    }
    applyMode(root, modeOf({
        at,
        sharedIds,
        sealing,
        caption: message.value,
    }))
}
