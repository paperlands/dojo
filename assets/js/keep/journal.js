import { name } from "./entry.js"
import { VERB_SET } from "./verbs.js"

export function createJournal(opts = {}) {
    const transport = makeTransport(opts)
    let closed = false

    let cached = null

    let rootP = null

    async function request(op, args) {
        if (closed) throw new Error("journal: closed")
        if (!VERB_SET.has(op)) throw new Error(`journal: unknown op ${op}`)
        return transport.request(op, args)
    }

    function clearRoot() {
        cached = null
        rootP = null
    }

    function root() {
        if (closed) return Promise.reject(new Error("journal: closed"))
        if (cached != null) return Promise.resolve(cached)
        if (rootP) return rootP

        const pending = request("genesis", []).then((bytes) => {
            if (closed) throw new Error("journal: closed")
            const value = name(bytes)
            if (rootP === pending) cached = value
            return value
        })
        rootP = pending
        pending.then(null, () => {
            if (rootP === pending) rootP = null
        })
        return pending
    }

    const door = {

        root,

        roots() {
            return request("roots", [])
        },

        put(bytes, extras) {
            return request("put", [bytes, extras ?? {}])
        },
        get(id) {
            return request("get", [id])
        },
        list(r, n) {
            return request("list", n === undefined ? [r] : [r, n])
        },

        local(r, n, opts) {
            if (n === undefined && opts === undefined) return request("local", [r])
            if (opts === undefined) return request("local", [r, n])
            return request("local", [r, n, opts])
        },
        share(id, shared) {
            return request("share", [id, shared])
        },
        image(id) {
            return request("image", [id])
        },

        proof(bytes) {
            return request("proof", [bytes])
        },
        source(sourceId) {
            return request("source", [sourceId])
        },

        async genesis() {
            const bytes = await request("genesis", [])
            if (closed) throw new Error("journal: closed")
            return bytes
        },

        async hand() {
            clearRoot()
            const reading = await request("hand", [])
            if (closed) throw new Error("journal: closed")
            return reading
        },

        async newHand({ expectedRoot } = {}) {
            try {
                const result = await request("newHand", [{ expectedRoot }])
                if (closed) throw new Error("journal: closed")
                clearRoot()
                return result
            } catch (err) {
                clearRoot()
                throw err
            }
        },

        async close() {
            closed = true
            cached = null
            rootP = null
            await transport.close()
        },
    }

    void root().catch(() => {})

    try {
        globalThis.navigator?.storage?.persist?.()
    } catch {

    }

    return door
}

function makeTransport(opts) {

    if (opts.engine) {
        const engine = opts.engine
        return {
            request: (op, args) => Promise.resolve(engine[op](...args)),
            close: async () => {
                if (typeof engine.close === "function") await engine.close()
            },
        }
    }

    return workerTransport(opts)
}

function workerTransport(opts) {
    const WorkerCtor = opts.Worker ?? globalThis.Worker
    if (!WorkerCtor) {
        throw new Error("journal: no Worker (inject opts.engine under node)")
    }

    const url =
        opts.workerUrl ??
        (typeof document !== "undefined" &&
            document
                .querySelector?.('meta[name="keep-journal-worker"]')
                ?.getAttribute("content")) ??
        "/assets/js/keep/journal.worker.js"

    const worker = opts.worker ?? new WorkerCtor(url)
    let seq = 0

    const pending = new Map()

    let dead = null

    function latchDead(inFlight) {
        if (dead) return
        dead = new Error("journal: worker dead")
        const err = inFlight ?? dead
        for (const p of pending.values()) p.reject(err)
        pending.clear()
    }

    worker.onmessage = (ev) => {
        const msg = ev.data
        if (!msg || (typeof msg.id !== "number" && typeof msg.id !== "string")) return
        const p = pending.get(msg.id)
        if (!p) return
        pending.delete(msg.id)
        if (msg.ok) p.resolve(msg.value)
        else {
            const error = new Error(msg.error || "journal error")
            if (typeof msg.name === "string" && msg.name) error.name = msg.name
            if (typeof msg.code === "string" && msg.code) error.code = msg.code
            p.reject(error)
        }
    }

    worker.onerror = (ev) => {
        latchDead(new Error(ev?.message || "journal worker error"))
    }

    worker.onmessageerror = () => {
        latchDead()
    }

    return {
        request(op, args) {
            if (dead) return Promise.reject(dead)
            const id = ++seq
            return new Promise((resolve, reject) => {
                pending.set(id, { resolve, reject })
                try {
                    worker.postMessage({ id, op, args })
                } catch (e) {
                    pending.delete(id)
                    reject(e)
                }
            })
        },
        async close() {
            for (const p of pending.values()) {
                p.reject(new Error("journal: closed"))
            }
            pending.clear()
            worker.terminate()
        },
    }
}
