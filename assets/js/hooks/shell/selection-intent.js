import { createCell } from "../../kernel/cell.js"
import { selectorFor } from "./outer-recovery.js"

export function createSelectionIntent() {
    let pending = null
    let owner = null
    let sourceAt = null
    let released = false
    let local = new WeakSet()
    let decisions = new WeakMap()

    const decide = (payload, accepted) => {
        decisions.set(payload, { accepted, owner })
    }

    const notify = () => { if (active.get() === intent) active.changed() }
    const commit = (token, payload) => {
        owner = token
        sourceAt = null
        if (payload && typeof payload === "object") decide(payload, true)
        notify()
    }

    const intent = {

        open(payload) {
            if (released || !payload || typeof payload !== "object") return null
            const addr = payload.addr
            if (typeof addr !== "string" || addr === "") return null
            const token = { addr, chosenHere: true }
            pending = token
            local.add(payload)
            commit(token, payload)
            return token
        },

        install(ownerToken, payload) {
            if (released || !payload || typeof payload !== "object") return false
            if (!ownerToken || ownerToken !== owner) return false
            if ((payload.addr ?? null) !== (ownerToken.addr ?? null)) return false
            local.add(payload)
            decide(payload, true)
            return true
        },

        supersede(addr) {
            if (released) return null
            pending = { addr }
            return pending
        },

        ack(token) {
            if (released || token == null || pending !== token) return false
            pending = null
            return true
        },

        arrive(name, payload) {
            if (released) return false

            if (name === "outerClose") {
                if (payload && typeof payload === "object" && decisions.has(payload)) return false
                if (payload && typeof payload === "object" && payload.local === true) {
                    pending = { addr: null }
                    commit(pending, payload)
                    return true
                }

                if (pending != null) {
                    if (payload && typeof payload === "object") decide(payload, false)
                    return true
                }

                commit({ addr: null }, payload)
                return true
            }

            if (name === "outerLive") {
                if (payload == null || typeof payload !== "object") return
                if (decisions.has(payload)) return
                decide(payload, pending == null)
                return
            }

            if (name !== "seeOuterShell" && name !== "outerIntent") return
            if (payload == null || typeof payload !== "object") return
            if (decisions.has(payload)) return

            const addr = payload.addr
            const known = name === "seeOuterShell"
                ? typeof addr === "string" && addr !== ""
                : addr === null || (typeof addr === "string" && addr !== "")
            if (!known) {
                decide(payload, false)
                return
            }

            if (name === "outerIntent" && !selectorFor(payload, addr)) {
                decide(payload, false)
                return
            }

            if (pending != null) {
                decide(payload, false)
                return
            }

            if (addr === null) {
                commit({ addr: null }, payload)
                return
            }
            const first = owner == null
            if (first) owner = { addr }
            const accepted = owner.addr === addr
            decide(payload, accepted)
            if (accepted && name === "seeOuterShell" && payload.state === "success" && sourceAt === null) {
                sourceAt = performance.now()
                notify()
            } else if (first) notify()
        },

        isLocal(payload) {
            return local.has(payload)
        },

        current() {
            return owner
        },

        owns(token) {
            return !released && token != null && token === owner
        },

        accepted(payload) {
            if (released) return false
            if (payload == null || typeof payload !== "object") return false
            const d = decisions.get(payload)
            if (!d || !d.accepted || d.owner !== owner) return false
            if ("addr" in payload && (payload.addr ?? null) !== (owner?.addr ?? null)) return false
            return true
        },

        acceptedClose(payload) {
            if (released || payload == null || typeof payload !== "object") return false
            const d = decisions.get(payload)
            return !!d && d.accepted && d.owner === owner
        },

        release() {
            released = true
            pending = null
            local = new WeakSet()
            decisions = new WeakMap()
            commit(null)
        },

        pending: () => pending,
        sourceAt: () => sourceAt,
    }
    return intent
}

export function completeSelection(intent, token, reply) {
    const descriptor = selectorFor(reply, token?.addr)
    if (!descriptor) return null
    if (!intent?.ack?.(token)) return null
    return descriptor
}

export async function requestSelection(intent, token, send, accept) {
    try {
        const request = send()
        if (typeof request?.then !== "function") return
        const descriptor = completeSelection(intent, token, await request)
        if (descriptor) accept?.(descriptor)
    } catch {  }
}

const active = createCell()
let unseat = null

export function installSelection(next) {
    const current = active.get()
    if (current === next) return
    current?.release()
    unseat = active.register(next)
}

export function releaseSelection(current) {
    if (active.get() !== current) return
    const release = unseat
    unseat = null
    release?.()
}

export const selection = active.get
export const watchSelection = active.watch
