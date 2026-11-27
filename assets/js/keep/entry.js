import { hash } from "./hash.js"

import SKELETON from "../../../priv/keep/skeleton.json" with { type: "json" }

export const V = 1

const CATALOG = ["v", "kind", "root", "ts", "target"]

export function write(kind, body, { root, target, ts } = {}) {
    const rest = { ...body }
    for (const key of CATALOG) delete rest[key]
    const catalog = { v: V, kind }
    if (typeof root === "string") catalog.root = root
    if (stamp(ts)) catalog.ts = ts
    if (typeof target === "string") catalog.target = target
    return JSON.stringify({ ...rest, ...catalog })
}

function stamp(ts) {
    return (
        ts != null &&
        typeof ts.t === "number" &&
        typeof ts.n === "number"
    )
}

export function read(bytes) {
    return JSON.parse(bytes)
}

export function name(bytes) {
    return hash(bytes)
}

const MISSING = Symbol("missing")

function fetchPath(obj, path) {
    let cur = obj
    for (const key of path.split(".")) {
        if (cur == null || typeof cur !== "object" || !(key in cur)) {
            return MISSING
        }
        cur = cur[key]
    }
    return cur
}

function typeOk(value, type) {
    if (value === MISSING) return false
    switch (type) {
        case "string":
            return typeof value === "string"
        case "nonneg_int":
            return Number.isInteger(value) && value >= 0
        case "int>=1":
            return Number.isInteger(value) && value >= 1
        default:
            throw new Error(`unknown skeleton type: ${type}`)
    }
}

function whyOf(field) {
    const i = field.indexOf(".")
    return i === -1 ? field : field.slice(0, i)
}

export function unshaped(value) {
    if (value == null || typeof value !== "object") return "message"
    for (const { field, type, max } of SKELETON) {
        const held = fetchPath(value, field)
        if (!typeOk(held, type) || (max != null && held > max)) return whyOf(field)
    }
    return null
}
