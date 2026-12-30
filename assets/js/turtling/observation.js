import { Multivector, mapTuple } from './mafs/value.js'
import { isRatio } from './mafs/rational.js'

export function frameLabel(frame, id = frame.id) {
    return { id, name: frame?.name ?? null, address: frame?.address ?? null }
}

export function snapshotFact(value) {
    if (value === null || typeof value !== 'object' || isRatio(value) || value instanceof Multivector) return value
    if (Array.isArray(value)) return Object.freeze(mapTuple(value, snapshotFact))
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, part]) => [key, snapshotFact(part)])))
}
