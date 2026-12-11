const SELECTOR = ["addr", "view", "draft_live", "follow_peer"]
const CHROME = ["name", "root"]
const VIEWS = new Set(["watch", "draft", "recall"])
function snapshot(intent) {
    const closed = intent?.addr === null
    if (!intent || (!closed && (typeof intent.addr !== "string" || intent.addr === ""))) return null
    if (!VIEWS.has(intent.view)) return null
    if (typeof intent.draft_live !== "boolean" || typeof intent.follow_peer !== "boolean") return null

    const out = {}
    for (const key of SELECTOR) out[key] = intent[key]
    for (const key of CHROME) {
        if (typeof intent[key] === "string" && intent[key] !== "") out[key] = intent[key]
    }
    return Object.freeze(out)
}

export function selectorFor(intent, expectedAddr) {
    const next = snapshot(intent)
    if (!next || next.addr !== expectedAddr) return null
    return next
}

export function createOuterRecovery({ send }) {
    let latest = null
    let released = false

    return {

        mirror(intent) {
            if (released) return false

            if (intent == null || (typeof intent === "object" && "addr" in intent && intent.addr === null)) {
                latest = null
                return true
            }
            const next = snapshot(intent)
            if (!next) return false
            latest = next
            return true
        },

        restore(facts = {}) {
            if (released || !latest) return false
            const out = { ...latest }
            if (latest.addr === facts.visibleAddr) {
                if (typeof facts.name === "string" && facts.name !== "") out.name = facts.name
                if (typeof facts.root === "string" && facts.root !== "") out.root = facts.root
                if (facts.drafting) {
                    out.view = "draft"
                    out.draft_live = !!facts.draftLive
                }
            }
            send(out)
            return true
        },

        clear() {
            latest = null
        },

        release() {
            released = true
            latest = null
        },
    }
}
