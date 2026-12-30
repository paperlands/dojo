export const PRESENT = "present"
export const DRAFT = "draft"

export const MODE_CLASSES = Object.freeze([
    "at-open",
    "at-keep",
    "is-shared",
    "is-ready",
    "is-keeping",
])

export function isOpen(seat) {
    return seat === "present" || seat === "draft"
}

export function applyMode(root, mode) {
    const want = classSetOf(mode)
    for (const c of MODE_CLASSES) root.classList.toggle(c, want.has(c))

    if (isOpen(mode.seat) && mode.sealing == null) root.dataset.seat = mode.seat
    else delete root.dataset.seat
}

export function classSetOf(mode) {
    const out = new Set()
    if (mode.sealing != null) {
        out.add("at-keep")
        out.add("is-keeping")
        return out
    }
    if (isOpen(mode.seat)) out.add("at-open")
    else out.add("at-keep")
    if (mode.shared) out.add("is-shared")
    if (mode.ready) out.add("is-ready")
    return out
}

export function modeOf({ at, sharedIds, sealing = null, caption = "" }) {
    const seat = seatOf(at)
    const seal = sealing ?? null
    const onKeep = seat === "keep" && !!at.id
    const ready =
        seal == null &&
        isOpen(seat) &&
        caption.trim().length > 0
    return {
        seat,
        shared: onKeep && sharedIds.has(at.id),
        ready,
        sealing: seal,
    }
}

export function seatOf(at) {
    if (at?.key === PRESENT) return "present"
    if (at?.key === DRAFT) return "draft"
    return "keep"
}
