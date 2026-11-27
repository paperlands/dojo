export const KIND = { length: "length", angle: "angle", duration: "duration", scalar: "scalar", point: "point" }

import { RELATIONAL_NAMES, SPATIAL_NAMES } from "./relations.js"
import { AXES } from "./relationships.js"
import { AUTHORED } from "./authored.js"
import { finite3 } from "./vec3.js"

const familyOf = (name) =>
    RELATIONAL_NAMES.includes(name) ? "relational"
        : SPATIAL_NAMES.includes(name) ? "spatial" : null

const row = (name, kind, guard, bounds) => ({ family: familyOf(name), kind, guard, bounds })

export const axisOk = (axis) => AXES.includes(axis)

const READS = {
    sync: row("sync", KIND.duration, { finite: true }, null),
    x: row("x", KIND.scalar, { finite: true }, null),
    y: row("y", KIND.scalar, { finite: true }, null),
    z: row("z", KIND.scalar, { finite: true }, null),
    heading: row("heading", KIND.angle, { finite: true }, null),

    elevation: row("elevation", KIND.angle, { finite: true }, { min: -90, max: 90 }),
}

export const RELATION = { ...AUTHORED, ...READS }

export function relationOf(feature) {
    return RELATION[feature] ?? null
}

export function kindOf(feature) {
    return relationOf(feature)?.kind ?? KIND.scalar
}

export function guardsOf(feature) {
    const row = relationOf(feature)
    return row ? { ...row.guard } : null
}

export function boundsOf(feature) {
    const row = relationOf(feature)
    return row?.bounds ? { ...row.bounds } : null
}

export function predicateOk(feature, value) {
    const guard = relationOf(feature)?.guard
    if (!guard) return true

    if (guard.finite3) return finite3(value)
    if (guard.finite && !Number.isFinite(value)) return false
    if (guard.nonNegative && value < 0) return false
    return true
}

export function boundedValue(value, bounds = { min: -Infinity, max: Infinity }) {
    const v = Number.isFinite(value) ? value : bounds.min
    return Math.min(bounds.max, Math.max(bounds.min, v))
}
