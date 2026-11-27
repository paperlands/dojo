export const REVEAL_MODES = ["visible", "delayed"]

export const REVEAL_MOVE_TOL = 1e-6

export const normalizeReveal = (mode) => mode === "delayed" ? "delayed" : "visible"

export const hintsVisible = (mode, revealed) =>
    normalizeReveal(mode) !== "delayed" || revealed === true

export function movedEnough(from, to, tol = REVEAL_MOVE_TOL) {
    if (!Array.isArray(from) || !Array.isArray(to)) return false
    if (from.length < 3 || to.length < 3) return false
    if (![...from, ...to].every(Number.isFinite)) return false
    return Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) > tol
}
