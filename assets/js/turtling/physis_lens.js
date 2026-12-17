import {
    applyIntervention,
    createImpulseIntervention,
    createKnot,
    createRigidRotorSystem,
    rotorEnergy,
} from './dynamics.js'

const ZERO_TOL = 1e-12
const EMPTY = Object.freeze([])

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const len = (v) => Math.hypot(v[0], v[1], v[2])
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
const freezeVec3 = (v) => Object.freeze([v[0], v[1], v[2]])
const isVec3 = (v) => Array.isArray(v) && v.length === 3 &&
    Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
const refusal = (reason) => Object.freeze({ ok: false, reason })

function separatrixInfo(inertia, Lb) {
    const radius = len(Lb)
    if (!(radius > ZERO_TOL)) return null
    const energy = rotorEnergy(Lb, inertia)
    const order = [0, 1, 2].sort((i, j) => inertia[i] - inertia[j])
    const [iMin, iMid, iMax] = order
    if (inertia[iMin] === inertia[iMid] || inertia[iMid] === inertia[iMax]) {
        return Object.freeze({
            hasSeparatrix: false,
            axisOrder: Object.freeze(order),
            energy,
            criticalEnergy: null,
            planes: EMPTY,
            nearestDistanceRad: null,
            nearestNormal: null,
            region: 'symmetric',
        })
    }
    const criticalEnergy = (radius * radius) / (2 * inertia[iMid])
    const a = Math.sqrt(1 / inertia[iMin] - 1 / inertia[iMid])
    const b = Math.sqrt(1 / inertia[iMid] - 1 / inertia[iMax])
    const norm = Math.hypot(a, b)
    const makeNormal = (sign) => {
        const n = [0, 0, 0]
        n[iMin] = a / norm
        n[iMax] = (sign * b) / norm
        return freezeVec3(n)
    }
    const dir = scale(Lb, 1 / radius)
    const planes = Object.freeze([makeNormal(1), makeNormal(-1)].map((normal) => {
        const signedDot = dot(normal, dir)
        return Object.freeze({
            normal,
            signedDot,
            distanceRad: Math.asin(Math.min(1, Math.abs(signedDot))),
        })
    }))
    const nearest = planes[0].distanceRad <= planes[1].distanceRad ? planes[0] : planes[1]
    const eps = 1e-15 * Math.max(1, criticalEnergy)
    const region = energy > criticalEnergy + eps
        ? 'min-axis'
        : energy < criticalEnergy - eps
            ? 'max-axis'
            : 'separatrix'
    return Object.freeze({
        hasSeparatrix: true,
        axisOrder: Object.freeze(order),
        energy,
        criticalEnergy,
        planes,
        nearestDistanceRad: nearest.distanceRad,
        nearestNormal: nearest.normal,
        region,
    })
}

export function poinsotSeparatrix(system, Lb) {
    const sys = createRigidRotorSystem(system)
    if (!isVec3(Lb)) throw new Error('Lb must be a finite 3-vector')
    const info = separatrixInfo(sys.inertia, Lb)
    if (!info) throw new Error('Lb must be non-zero')
    return info
}

export function projectPoinsot(epoch) {
    if (!epoch || typeof epoch !== 'object' || typeof epoch.knots !== 'function' ||
        !epoch.system || !epoch.witness?.charges) {
        return refusal('invalid-epoch')
    }
    const knotList = epoch.knots()
    if (!Array.isArray(knotList) || knotList.length === 0) return refusal('invalid-epoch')
    if (epoch.witness.charges.bodyMomentumNorm?.expected !== 'exact') {
        return refusal('non-conserved-body-norm')
    }
    const first = knotList[0]
    if (!isVec3(first?.Lb)) return refusal('invalid-epoch')
    const radius = len(first.Lb)
    if (!(radius > ZERO_TOL)) return refusal('zero-momentum')
    const inertia = epoch.system.inertia
    const energy = rotorEnergy(first.Lb, inertia)
    const ellipsoidRadii = Object.freeze([
        Math.sqrt(2 * energy * inertia[0]),
        Math.sqrt(2 * energy * inertia[1]),
        Math.sqrt(2 * energy * inertia[2]),
    ])
    let maxSphereError = 0
    const polhode = knotList.map((k) => {
        const r = len(k.Lb)
        const err = Math.abs(r - radius)
        if (err > maxSphereError) maxSphereError = err
        return Object.freeze({
            t: k.t,
            Lb: freezeVec3(k.Lb),
            unitLb: freezeVec3(scale(k.Lb, 1 / r)),
        })
    })
    const last = knotList[knotList.length - 1]
    return Object.freeze({
        ok: true,
        kind: 'poinsot-s2',
        source: 'knots',
        radius,
        energy,
        ellipsoidRadii,
        maxSphereError,
        interval: epoch.witness.interval,
        start: polhode[0],
        end: polhode[polhode.length - 1],
        polhode: Object.freeze(polhode),
        separatrix: Object.freeze({
            start: separatrixInfo(inertia, first.Lb),
            end: separatrixInfo(inertia, last.Lb),
        }),
        witness: epoch.witness,
    })
}

export function poinsotPull({ knot, system, gesture, normTolerance = 1e-9 } = {}) {
    if (!Number.isFinite(normTolerance) || normTolerance <= 0) return refusal('invalid-input')
    let base
    let sys
    try {
        base = createKnot(knot)
        sys = createRigidRotorSystem(system)
    } catch {
        return refusal('invalid-input')
    }
    if (sys.kind !== 'free-rotor') return refusal('forced-system')
    const radius = len(base.Lb)
    if (!(radius > ZERO_TOL)) return refusal('zero-momentum')
    if (!gesture || typeof gesture !== 'object') return refusal('unsupported-gesture')
    if (gesture.kind === 'scalar-energy') return refusal('ambiguous-scalar-energy')
    if (gesture.kind === 'screen-point') return refusal('ambiguous-2d-projection')

    const u0 = scale(base.Lb, 1 / radius)
    let targetLb
    if (gesture.kind === 'sphere-point') {
        if (!isVec3(gesture.pointBody)) return refusal('invalid-gesture')
        const rTarget = len(gesture.pointBody)
        if (Math.abs(rTarget - radius) > normTolerance * Math.max(1, radius)) {
            return refusal('off-sphere-point')
        }
        targetLb = freezeVec3(gesture.pointBody)
    } else if (gesture.kind === 'great-circle-arc') {
        if (!isVec3(gesture.guideBody) || !Number.isFinite(gesture.angleRad)) {
            return refusal('invalid-gesture')
        }
        const rawTangent = sub(gesture.guideBody, scale(u0, dot(gesture.guideBody, u0)))
        const tanLen = len(rawTangent)
        if (!(tanLen > ZERO_TOL)) return refusal('degenerate-arc')
        const tangent = scale(rawTangent, 1 / tanLen)
        targetLb = freezeVec3(scale(
            add(scale(u0, Math.cos(gesture.angleRad)), scale(tangent, Math.sin(gesture.angleRad))),
            radius,
        ))
    } else {
        return refusal('unsupported-gesture')
    }

    const label = gesture.label === undefined ? 'poinsot-pull' : gesture.label
    let intervention
    let applied
    try {
        intervention = createImpulseIntervention({ targetLb, label })
        applied = applyIntervention({ knot, system: sys, intervention })
    } catch {
        return refusal('invalid-gesture')
    }
    const u1 = scale(targetLb, 1 / len(targetLb))
    const angleRad = Math.acos(Math.max(-1, Math.min(1, dot(u0, u1))))
    const fromSep = separatrixInfo(sys.inertia, base.Lb)
    const toSep = separatrixInfo(sys.inertia, targetLb)
    const crossesSeparatrix = fromSep.hasSeparatrix &&
        ((fromSep.energy > fromSep.criticalEnergy && toSep.energy < toSep.criticalEnergy) ||
            (fromSep.energy < fromSep.criticalEnergy && toSep.energy > toSep.criticalEnergy))

    return Object.freeze({
        ok: true,
        kind: 'poinsot-pull-candidate',
        basisSampleKind: applied.basisSampleKind,
        intervention,
        targetLb: applied.knot.Lb,
        exchange: Object.freeze({
            ...applied.exchange,
            impulseNorm: len(applied.exchange.deltaLs),
            angleRad,
            radius,
        }),
        separatrix: Object.freeze({
            hasSeparatrix: fromSep.hasSeparatrix,
            criticalEnergy: fromSep.criticalEnergy,
            fromEnergy: fromSep.energy,
            toEnergy: toSep.energy,
            fromRegion: fromSep.region,
            toRegion: toSep.region,
            crossesSeparatrix,
            fromNearestRad: fromSep.nearestDistanceRad,
            toNearestRad: toSep.nearestDistanceRad,
            planes: fromSep.planes,
        }),
    })
}
