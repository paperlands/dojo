import { createCell } from "../kernel/cell.js"
import { createObservable } from "../kernel/observable.js"

const doorCell = createCell()
const keeperCell = createCell()
const folding = createObservable()

export function registerDoor(door, adopt) {
    return doorCell.register(door, adopt)
}

export function getDoor() {
    return doorCell.get()
}

export const doorSeat = {
    get: getDoor,
    watch: (fn) => doorCell.watch(fn),
}

export function touched() {
    folding.notify()
}

export function watchTouched(fn) {
    return folding.watch(fn)
}

export function registerKeeper(keeper) {
    return keeperCell.register(keeper)
}

export async function askKeep(title, { prev = null, name = null, peer = null } = {}) {
    const keeper = keeperCell.get()
    if (!keeper) return null
    const ask = { title }
    if (typeof prev === "string" && prev) ask.prev = prev
    if (typeof name === "string" && name) ask.name = name
    if (
        peer &&
        typeof peer.root === "string" &&
        peer.root &&
        typeof peer.name === "string" &&
        peer.name
    ) {
        ask.peer = { root: peer.root, name: peer.name }
    }
    try {
        return (await keeper(ask)) ?? null
    } catch (e) {

        try {
            console.warn("[keep] askKeep: keeper threw —", e?.message ?? e)
        } catch {

        }
        return null
    }
}

export function peerOf(shell, { presenceName } = {}) {
    const origin = shell?.currentOrigin?.()
    if (!origin || typeof origin.root !== "string" || !origin.root) return null

    const addr = typeof origin.addr === "string" && origin.addr ? origin.addr : null
    let letters = null
    if (addr) {
        const live =
            typeof presenceName === "function" ? presenceName(addr) : livePresenceName(addr)
        if (typeof live === "string" && live) letters = live
    }

    if (!letters && typeof origin.name === "string" && origin.name) letters = origin.name
    if (!letters) return null
    return { root: origin.root, name: letters }
}

function livePresenceName(addr) {
    try {
        if (typeof document === "undefined") return null
        const safe =
            typeof CSS !== "undefined" && typeof CSS.escape === "function"
                ? CSS.escape(addr)
                : addr.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
        const seat = document.querySelector(`[data-disciple][phx-value-addr="${safe}"]`)
        const text = seat?.querySelector(".name")?.textContent?.trim()
        return text || null
    } catch {
        return null
    }
}
