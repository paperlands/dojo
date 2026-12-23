import { name, read } from "./entry.js"
import { hashBytes } from "./hash.js"
import { PAGE } from "./page.js"

export const KEEP_EVENT = "keep"

const PROVED = Object.freeze({ proved: true })

async function lineage(door) {
    if (door && typeof door.roots === "function") {
        const meta = await door.roots()
        if (!meta || typeof meta !== "object" || !Array.isArray(meta.prior)) {
            throw new TypeError("keep/wire: roots() must return {active, prior}")
        }
        const active = typeof meta.active === "string" && meta.active ? meta.active : null
        const out = []
        const seen = new Set()
        if (active) {
            out.push(active)
            seen.add(active)
        }
        for (const root of meta.prior) {
            if (typeof root !== "string" || !root || seen.has(root)) continue
            seen.add(root)
            out.push(root)
        }
        return { active, roots: out }
    }
    if (door && typeof door.root === "function") {
        const root = await door.root()
        return typeof root === "string" && root
            ? { active: root, roots: [root] }
            : { active: null, roots: [] }
    }
    return { active: null, roots: [] }
}

function debugAnnounce(err) {
    try {
        console.debug?.("[keep/wire] announce:", err?.message || err)
    } catch {

    }
}

export function createWire(opts = {}) {
    const hook = opts.hook
    const door = opts.door
    const onDrop = opts.onDrop
    const onNote = opts.onNote
    const page =
        typeof opts.page === "number" && opts.page > 0 ? opts.page : PAGE

    let running = false
    let passWanted = false
    let epoch = 0

    async function say(eventName, payload = {}) {
        if (!hook || typeof hook.pushEvent !== "function") return undefined
        try {
            const result = hook.pushEvent(eventName, payload)
            if (result != null && typeof result.then === "function") {
                try {
                    return await result
                } catch (err) {
                    noteDrop(eventName, err)
                    return undefined
                }
            }

            return undefined
        } catch (err) {

            noteDrop(eventName, err)
            return undefined
        }
    }

    async function announce() {
        passWanted = true
        if (running) return
        const run = ++epoch
        running = run
        try {
            passes: do {
                passWanted = false
                const mine = ++epoch
                try {
                    const { active, roots } = await lineage(door)
                    if (mine !== epoch) return

                    let progressed = false
                    let silenced = false
                    let more = false

                    for (const root of roots) {
                        if (mine !== epoch) return
                        let held
                        try {
                            held = await door.local(root, page, PROVED)
                            if (mine !== epoch) return

                            for (const bytes of held) {
                                if (mine !== epoch) return
                                const id = name(bytes)
                                const { payload, imageDigest } = await pack(door, id, bytes, root === active)
                                if (mine !== epoch) return

                                const reply = await say(KEEP_EVENT, payload)
                                if (mine !== epoch) return

                                if (reply == null) {
                                    silenced = true
                                    break
                                }

                                const outcome = await settle(door, reply, note, id, imageDigest)
                                if (outcome) progressed = true
                            }
                        } catch (err) {

                            debugAnnounce(err)
                        }
                        if (silenced) break
                        if (Array.isArray(held) && held.length >= page) more = true
                    }

                    if (mine === epoch && progressed && !silenced && more) passWanted = true
                } catch (err) {
                    debugAnnounce(err)
                }

                await new Promise((r) => queueMicrotask(r))

            } while (passWanted && running === run)
        } finally {
            if (running === run) running = 0
        }
    }

    function reconnected() {
        epoch += 1
        running = 0
        return announce()
    }

    function noteDrop(eventName, err) {
        try {
            onDrop?.(eventName, err)
            if (!onDrop) {
                console.debug?.(
                    `[keep/wire] drop ${eventName}:`,
                    err?.message || err,
                )
            }
        } catch {

        }
    }

    function note(n) {
        try {
            onNote?.(n)
            if (!onNote) console.debug?.(`[keep/wire] ${n.kind} ${n.id}:`, n.why)
        } catch {

        }
    }

    return { say, announce, reconnected }
}

async function pack(door, id, bytes, current) {

    const payload = { id, message: bytes }

    if (!current) payload.current = false

    payload.proof = await door.proof(bytes)
    if (!payload.proof) throw new Error("keep: no signing proof")
    let imageDigest = null
    try {
        const v = read(bytes)
        const sid = v && v.source_id
        if (typeof sid === "string" && sid && typeof door.source === "function") {
            const text = await door.source(sid)
            if (typeof text === "string") payload.source = text
        }
    } catch {

    }
    try {
        if (typeof door.image === "function") {
            const blob = await door.image(id)
            if (blob != null) {
                const facts = await blobFacts(blob)
                if (facts.image) payload.image = facts.image
                imageDigest = facts.digest
            }
        }
    } catch {

    }
    return { payload, imageDigest }
}

async function settle(door, reply, note, expectedId, imageDigest = null) {
    if (!reply || typeof reply !== "object") return null
    if (typeof expectedId !== "string" || !expectedId) return null
    if (reply.id !== expectedId || typeof reply.at !== "number") return null

    const verified = reply.why == null && typeof imageDigest === "string" &&
        typeof reply.image_digest === "string" && reply.image_digest === imageDigest
    await door.share(reply.id, {
        at: reply.at,
        node: reply.node,
        ...(verified ? { retained: { image: imageDigest } } : { retained: false }),
    })

    if (reply.why != null) {
        note({ kind: "refused", id: reply.id, why: reply.why })
        return "refused"
    }
    return "shared"
}

async function blobFacts(blob) {
    const buf = await blob.arrayBuffer()
    const bytes = new Uint8Array(buf)
    let bin = ""

    for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    }
    return { image: globalThis.btoa(bin), digest: hashBytes(bytes) }
}
