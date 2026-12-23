import { write, name } from "../entry.js"
import { stamp } from "../../utils/stamp.js"

export function writeSnap({
    root,
    work_id = null,
    source = "",
    title = null,
    diagnostics = [],
    buffer_id = null,
    prev = null,
    name: letters = null,
    peer = null,
    choices = undefined,
    ts,
}) {
    if (
        ts == null ||
        typeof ts.t !== "number" ||
        !Number.isFinite(ts.t) ||
        typeof ts.n !== "number" ||
        !Number.isFinite(ts.n)
    ) {
        throw new TypeError("writeSnap: ts is required — {t, n} finite numbers")
    }
    const source_id = name(source)
    const body = { source_id, title, diagnostics, buffer_id }
    if (choices !== undefined) body.choices = choices

    if (typeof prev === "string" && prev) body.prev = prev
    const signature_of = signatureOf(root, letters, peer)
    if (signature_of) body.signature_of = signature_of
    const ctx = { root, ts }
    if (typeof work_id === "string" && work_id) ctx.target = work_id
    return write("snap", body, ctx)
}

function signatureOf(root, letters, peer) {
    const map = {}
    if (typeof root === "string" && root && typeof letters === "string" && letters) {
        map[root] = letters
    }
    if (
        peer &&
        typeof peer.root === "string" &&
        peer.root &&
        typeof peer.name === "string" &&
        peer.name
    ) {
        map[peer.root] = peer.name
    }
    return Object.keys(map).length > 0 ? map : null
}

export function toBlob(path) {
    if (path == null) return null
    if (typeof Blob !== "undefined" && path instanceof Blob) return path
    if (typeof path !== "string") return null
    if (path.startsWith("data:")) return dataUrlToBlob(path)
    return null
}

export async function mintSnap(ask, reflection, ids, door, path) {
    if (!door) {
        say("mintSnap: no door")
        return null
    }
    if (!ask) {
        say("mintSnap: no ask")
        return null
    }

    if (!reflection || typeof reflection.source !== "string") {
        say("no source — not kept")
        return null
    }

    const image = toBlob(path)
    if (image == null) {
        say("no picture — not kept")
        return null
    }

    try {
        const root =
            typeof ids?.root === "string" && ids.root ? ids.root : await door.root()
        const source = reflection.source
        const work_id =
            typeof ids?.work_id === "string" && ids.work_id ? ids.work_id : null
        const bytes = writeSnap({
            root,
            work_id,
            source,
            title: typeof ask.title === "string" && ask.title ? ask.title : null,
            diagnostics: reflection?.diagnostics ?? [],
            buffer_id: ids?.buffer_id ?? null,
            prev: typeof ask.prev === "string" && ask.prev ? ask.prev : null,
            name: typeof ask.name === "string" && ask.name ? ask.name : null,
            peer: ask.peer ?? null,
            choices: reflection?.choices,
            ts: stamp(),
        })

        return await door.put(bytes, { source, image, authored: true })
    } catch (e) {
        say("mintSnap failed:", e && e.message ? e.message : e)
        if (e?.code === "needs-hand" || e?.code === "stale-hand" || e?.name === "QuotaExceededError") {
            throw e
        }
        return null
    }
}

function say(...args) {
    try {
        console.warn("[keep]", ...args)
    } catch {

    }
}

function dataUrlToBlob(dataUrl) {
    const comma = dataUrl.indexOf(",")
    if (comma < 0) return null
    const header = dataUrl.slice(0, comma)
    const data = dataUrl.slice(comma + 1)
    const mime = (header.match(/^data:([^;,]+)/i) || [])[1] || "application/octet-stream"
    const isBase64 = /;base64/i.test(header)

    if (isBase64) {
        const bin = globalThis.atob(data)
        const arr = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
        return new Blob([arr], { type: mime })
    }

    const str = decodeURIComponent(data)
    return new Blob([str], { type: mime })
}
