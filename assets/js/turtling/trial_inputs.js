import { Versor } from "./mafs/versors.js"
import { isRatio } from "./mafs/rational.js"
import { KIND, tagTuple } from "./mafs/value.js"
export { valueKey } from "./mafs/value.js"
import { ambientFacets } from "./ambient_facets.js"

const EMPTY_LIST = Object.freeze([])
const EMPTY_OBJ = Object.freeze({})
const captured = new WeakSet()
export const canonicalNumber = n => Object.is(n, -0) ? 0 : n

export function readOwnData(obj, key) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) return { present: false, ok: true, value: undefined }
    const desc = Object.getOwnPropertyDescriptor(obj, key)
    if (!desc || "get" in desc || "set" in desc) return { present: true, ok: false, value: undefined }
    return { present: true, ok: true, value: desc.value }
}

export function hasOnlyDataProps(obj) {
    for (const key of Object.getOwnPropertyNames(obj)) {
        const desc = Object.getOwnPropertyDescriptor(obj, key)
        if (!desc || "get" in desc || "set" in desc) return false
    }
    return true
}

export function clonePureValue(value, depth = 8) {
    if (typeof value === "number") return Number.isFinite(value) ? canonicalNumber(value) : undefined
    if (typeof value === "bigint" && Number.isFinite(Number(value))) return value
    if (isRatio(value) && Number.isFinite(Number(value))) return value
    if (typeof value === "string" || typeof value === "boolean") return value
    if (depth <= 0) return undefined
    if (Array.isArray(value)) {
        const kind = readOwnData(value, KIND)
        if (!kind.ok || (kind.present && typeof kind.value !== 'string')) return undefined
        const out = []
        for (let i = 0; i < value.length; i++) {
            const prop = readOwnData(value, String(i))
            if (!prop.ok) return undefined
            const item = clonePureValue(prop.value, depth - 1)
            if (item === undefined) return undefined
            out.push(item)
        }
        return Object.freeze(tagTuple(out, kind.value))
    }
    return undefined
}

export function cloneVars(vars) {
    if (vars && Object.hasOwn(vars, "__depth__")) return undefined
    return cloneFields(vars)
}

function cloneFields(vars) {
    if (vars == null) return EMPTY_OBJ
    if (typeof vars !== "object" || Object.getPrototypeOf(vars) !== Object.prototype) return undefined
    const out = {}
    for (const key of Object.keys(vars).sort()) {
        if (key === "__proto__") return undefined
        const prop = readOwnData(vars, key)
        if (!prop.ok) return undefined
        const value = clonePureValue(prop.value)
        if (value === undefined) return undefined
        out[key] = value
    }
    return Object.freeze(out)
}

export function clonePose(pose) {
    if (pose == null) return null
    if (typeof pose !== "object" || Array.isArray(pose)) return undefined
    const pos = readOwnData(pose, "position").value
    const rot = readOwnData(pose, "rotation").value
    if (!Array.isArray(pos) || pos.length !== 3 || !rot || typeof rot !== "object") return undefined
    const xyz = [0, 1, 2].map(i => readOwnData(pos, i).value)
    const q = ["w", "x", "y", "z"].map(key => readOwnData(rot, key).value)
    if (!xyz.every(Number.isFinite) || !q.every(Number.isFinite)) return undefined
    const len = Math.hypot(...q)
    if (!Number.isFinite(len) || len <= 1e-6) return undefined
    return Object.freeze({
        position: Object.freeze(xyz.map(canonicalNumber)),
        rotation: Object.freeze(Versor.raw(...q.map(n => canonicalNumber(n / len)))),
    })
}

const facetKeys = new Map(Object.entries(ambientFacets).map(([key, table]) => [table, key]))

function captureAmbient(name, raw, allowHost) {
    if (raw === false || raw == null) return Object.freeze({ name, present: false })
    if (typeof raw !== "object" || Object.getPrototypeOf(raw) !== Object.prototype || !hasOnlyDataProps(raw)) return undefined
    const facetSet = raw.facets == null ? raw.facetSet : facetKeys.get(raw.facets)
    if (facetSet != null && (typeof facetSet !== "string" || !Object.hasOwn(ambientFacets, facetSet))) return undefined
    if (!allowHost && raw.sync != null) return undefined
    if (raw.opaqueFacets != null && (facetSet || raw.facets != null)) return undefined
    if (raw.detail != null && typeof raw.detail !== "string") return undefined
    if (raw.spatial !== undefined && typeof raw.spatial !== "boolean") return undefined
    if (raw.spawn !== undefined && typeof raw.spawn !== "boolean") return undefined

    const row = { name, present: raw.present !== false }
    if (facetSet) row.facetSet = facetSet
    else if (raw.facets != null) {
        const table = raw.facets
        if (typeof table !== "object" || ![null, Object.prototype].includes(Object.getPrototypeOf(table))) return undefined
        const names = Object.getOwnPropertyNames(table).sort()
        if (!names.every(name => typeof readOwnData(table, name).value === "function")) return undefined
        if (allowHost) row.facets = table
        else row.opaqueFacets = Object.freeze(names)
    } else if (raw.opaqueFacets != null) {
        const names = clonePureValue(raw.opaqueFacets)
        if (!Array.isArray(names) || !names.every(name => typeof name === 'string')) return undefined
        row.opaqueFacets = names
    }
    if (raw.detail != null) row.detail = raw.detail
    if (raw.spatial !== undefined) row.spatial = raw.spatial
    if (raw.spawn !== undefined) row.spawn = raw.spawn
    if (!row.present) return Object.freeze(row)

    const pose = clonePose(raw)
    const extra = raw.extra == null ? null : cloneFields(raw.extra)
    let delegate = raw.delegate ?? raw.delegateName ?? null
    if (allowHost && typeof delegate === "object" && delegate) delegate = readOwnData(delegate, "name").value
    if (!pose || extra === undefined) return undefined
    if (delegate !== null && typeof delegate !== "string") return undefined
    return Object.freeze({ ...row, ...pose, extra, delegate })
}

export function captureAmbients(input, { allowHost = false } = {}) {
    if (input == null) return EMPTY_LIST
    if (captured.has(input)) return input
    const list = Array.isArray(input)
    if (!list && (typeof input !== "object" || Object.getPrototypeOf(input) !== Object.prototype)) return undefined
    const rows = []
    const names = new Set()
    const keys = list ? Array.prototype.keys.call(input) : Object.keys(input)
    for (const key of keys) {
        const { ok, value } = readOwnData(input, key)
        if (!ok || (list && (!value || typeof value !== "object"))) return undefined
        const name = list ? readOwnData(value, "name").value : key
        if (typeof name !== "string" || !name || names.has(name)) return undefined
        names.add(name)
        const row = captureAmbient(name, value, allowHost)
        if (!row) return undefined
        rows.push(row)
    }
    rows.sort((a, b) => a.name.localeCompare(b.name))
    if (!allowHost) captured.add(rows)
    return Object.freeze(rows)
}

const facetsOf = row => row.facetSet ? ambientFacets[row.facetSet] : row.facets

export function mountAmbients(store, rows, refuseOpaque) {
    for (const row of rows) {
        const facets = row.opaqueFacets
            ? Object.fromEntries(row.opaqueFacets.map(name => [name, refuseOpaque]))
            : facetsOf(row)
        store.mount(row.name, { ...row, facets })
        store.update(row.name, row)
    }
}

export function ambientBasis(rows) {
    return Object.freeze(rows.map(row => {
        const basis = {
            name: row.name, present: row.present, spawn: row.spawn !== false,
            facetSet: row.facetSet ?? null, facetNames: row.opaqueFacets ?? Object.freeze(Object.keys(facetsOf(row) ?? {}).sort()),
        }
        if (!row.present) return Object.freeze(basis)
        const { w, x, y, z } = row.rotation
        return Object.freeze({
            ...basis, position: row.position, rotation: Object.freeze([w, x, y, z]),
            delegateName: row.delegate, extra: row.extra,
        })
    }))
}
