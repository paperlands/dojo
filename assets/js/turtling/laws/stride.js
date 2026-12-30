import { SE3 } from '../se3.js'
import { screwPosition } from '../flow.js'
import { minimumNorm } from './affine.js'
import { AUTHORED, pointSubjects } from './authored.js'
import { lawContext } from './candidate.js'
import { heldIdentity } from './constraints.js'
import { ACCEPT_TOL, REL_TOL } from './relationships.js'
import { cross, dot, finite3, len, scale, sub } from './vec3.js'

const unavailable = { reason: 'the ground has no regular continuation here' }
const transverse = { reason: 'forward needs a heading tangent to the ground' }
const incompatible = { reason: 'the heading is tangent, but the relationships disagree on how it must bend' }

function variations(laws, ctx, at, velocity) {
    const rows = []
    for (const law of laws) {
        const row = AUTHORED[law.feature]
        if (!pointSubjects(law).includes(ctx.writerId) || row.tautology?.(law)) continue
        const variation = row.variation?.(law, ctx, at, velocity)
        if (!variation) return null
        if (!variation.guard) rows.push(variation)
    }
    return rows
}

export function normalAcceleration(laws, ctx, at, velocity) {
    if (!finite3(at) || !finite3(velocity)) return unavailable
    return bendFromVariations(variations(laws, ctx, at, velocity), velocity)
}

function normalRows(variations) {
    if (!variations) return null
    const rows = []
    for (const { gradient, second } of variations) {
        const norm = len(gradient)
        if (!(norm > REL_TOL) || !Number.isFinite(norm) || !Number.isFinite(second / norm)) return null
        rows.push({ normal: scale(gradient, 1 / norm), bend: -second / norm })
    }
    return rows
}

export function bendFromVariations(variations, velocity) {
    if (!finite3(velocity)) return unavailable
    const rows = normalRows(variations)
    if (!rows) return unavailable
    const equations = []
    let largest = 0
    for (const { normal, bend } of rows) {
        if (Math.abs(dot(normal, velocity)) > REL_TOL * len(velocity)) return transverse
        equations.push([...normal, bend])
        largest = Math.max(largest, Math.abs(bend))
    }
    const acceleration = minimumNorm(equations, 3, { tolerance: REL_TOL * largest })
    if (!acceleration) return incompatible
    return finite3(acceleration) ? { acceleration } : unavailable
}

function departure(laws, ctx, at, chord) {
    const rows = normalRows(variations(laws, ctx, at, chord))
    if (!rows) return unavailable
    const equations = rows.map(({ normal }) => [...normal, dot(normal, chord)])
    const tolerance = REL_TOL * len(chord)
    const normalPart = minimumNorm(equations, 3, { tolerance })
    if (!normalPart) return unavailable
    const along = sub(chord, normalPart)
    if (len(along) <= tolerance) return { reason: 'goto needs a waypoint to choose a direction on this ground' }
    return { direction: scale(along, 1 / len(along)) }
}

export function walkOnGround(frame, from, goal, laws, registry, world) {
    if (!goal || !laws.length) return null
    const held = id => id === frame.id || heldIdentity(registry.get(id), laws, registry, new Set([frame.id]))
    const own = laws.filter(law => {
        if (law.frame === frame.id || !law.endpoints.includes(frame.id)) return false
        const subjects = pointSubjects(law)
        return subjects.includes(frame.id) && subjects.every(held)
    })
    if (!own.some(law => law.kind === 'length')) return null

    const ctx = lawContext(registry, null, world, { writerId: frame.id })
    const pose = SE3.compose(world.transform(frame), from)
    const { position, rotation } = pose
    const chord = Array.isArray(goal) ? sub(goal, position) : null
    if (chord && len(chord) <= REL_TOL) return null
    const start = chord ? departure(own, ctx, position, chord) : { direction: rotation.rotateVec(1, 0, 0) }
    if (start.reason) return start
    const v = start.direction
    const bend = normalAcceleration(own, ctx, position, v)
    if (bend.reason) return bend
    const a = bend.acceleration
    const k = len(a)
    if (!k) return null
    const distance = chord ? Math.atan2(k * dot(v, chord), 1 - dot(a, chord)) / k : goal
    const body = SE3.invert(pose).rotation
    const vDisp = body.rotateVec(...scale(v, distance))
    const omegaRad = body.rotateVec(...scale(cross(v, a), distance))
    if (chord && len(sub(goal, screwPosition(position, rotation, omegaRad, vDisp, 1))) > ACCEPT_TOL) {
        return { reason: 'goto cannot reach this target along the ground' }
    }
    return { omegaRad, vDisp }
}
