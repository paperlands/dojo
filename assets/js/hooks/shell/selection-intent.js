import { selectorFor } from "./outer-recovery.js"

export function createSelectionIntent() {
    let pending = null
    let owner = null
    let released = false
    let local = new WeakSet()
    let decisions = new WeakMap()

    const decide = (payload, accepted) => {
        decisions.set(payload, { accepted, owner })
    }

    return {

        open(payload) {
            if (released || !payload || typeof payload !== "object") return null
            const addr = payload.addr
            if (typeof addr !== "string" || addr === "") return null
            const token = { addr }
            owner = token
            pending = token
            local.add(payload)
            decide(payload, true)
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
                    owner = { addr: null }
                    pending = owner
                    decide(payload, true)
                    return true
                }

                if (pending != null) {
                    if (payload && typeof payload === "object") decide(payload, false)
                    return true
                }

                owner = { addr: null }
                pending = null
                if (payload && typeof payload === "object") decide(payload, true)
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
                owner = { addr: null }
                decide(payload, true)
                return
            }
            if (owner == null) owner = { addr }
            decide(payload, owner.addr === addr)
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
            owner = null
            local = new WeakSet()
            decisions = new WeakMap()
        },

        pending: () => pending,
    }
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

let current = null

export function installSelection(selection) {
    if (current && current !== selection) current.release()
    current = selection
}

export function releaseSelection(selection) {
    if (current === selection) current = null
}

export function selection() {
    return current
}
