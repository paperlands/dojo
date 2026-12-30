import { name } from "../keep/entry.js"

export function ingest(keeps, versions) {
    for (const bytes of versions) {
        const id = name(bytes)
        const row = keeps.get(id)
        if (row) row.bytes = bytes
        else keeps.set(id, { bytes })
    }
}

export function prune(keeps, want) {
    for (const [id, row] of keeps) {
        if (want.has(id)) continue
        if (row.face) URL.revokeObjectURL(row.face)
        keeps.delete(id)
    }
}

export function clear(keeps) {
    for (const row of keeps.values()) {
        if (row.face) URL.revokeObjectURL(row.face)
    }
    keeps.clear()
}

export function faceOf(keeps, id) {
    return keeps.get(id)?.face ?? null
}

export function bytesOf(keeps, id) {
    return keeps.get(id)?.bytes ?? null
}
