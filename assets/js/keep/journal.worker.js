import { createEngine } from "./journal.store.js"
import { VERB_SET } from "./verbs.js"

const journal = createEngine()

self.onmessage = async (ev) => {
    const msg = ev.data
    if (!msg || (typeof msg.id !== "number" && typeof msg.id !== "string")) return
    const { id, op, args = [] } = msg
    if (!VERB_SET.has(op)) {
        self.postMessage({ id, ok: false, error: `unknown op: ${op}` })
        return
    }
    try {
        const value = await journal[op](...args)
        self.postMessage({ id, ok: true, value })
    } catch (e) {
        self.postMessage({
            id,
            ok: false,
            error: e && e.message ? e.message : String(e),
            name: e && typeof e.name === "string" ? e.name : "Error",
            code: e && typeof e.code === "string" ? e.code : null,
        })
    }
}
