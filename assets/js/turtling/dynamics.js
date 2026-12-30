import { Versor } from './mafs/versors.js'
import { dyadicUnits } from './mafs/dyadic.js'
import { add, cross, dot, len, scale, sub, unitAxis } from './laws/vec3.js'

const ZERO3 = Object.freeze([0, 0, 0])
const ID_VERSOR = Object.freeze(Versor.raw(1, 0, 0, 0))
const MIDPOINT_ITERATIONS = 20
const MIDPOINT_TOLERANCE = 1e-14
const UNIT_AXES = Object.freeze([
    Object.freeze([1, 0, 0]),
    Object.freeze([0, 1, 0]),
    Object.freeze([0, 0, 1]),
])

const freezeVec3 = (v) => Object.freeze([v[0], v[1], v[2]])

function assertVec3(v, name) {
    if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
        throw new Error(`${name} must be a finite 3-vector`)
    }
}

function assertPositiveVec3(v, name) {
    assertVec3(v, name)
    if (v[0] <= 0 || v[1] <= 0 || v[2] <= 0) {
        throw new Error(`${name} components must be strictly positive`)
    }
}

function assertLabel(label) {
    if (label != null && typeof label !== 'string') throw new Error('label must be a string or null')
}

function normalizeVersor(q) {
    if (!q || !Number.isFinite(q.w) || !Number.isFinite(q.x) || !Number.isFinite(q.y) || !Number.isFinite(q.z)) {
        throw new Error('R must be a finite quaternion')
    }
    const n = Math.hypot(q.w, q.x, q.y, q.z)
    if (n < 1e-15) throw new Error('R must have non-zero norm')
    return Object.freeze(Versor.raw(q.w / n, q.x / n, q.y / n, q.z / n))
}

function conjugate(q) {
    return Versor.raw(q.w, -q.x, -q.y, -q.z)
}

function cayleyVersor(alpha) {
    const n = Math.hypot(1, 0.5 * alpha[0], 0.5 * alpha[1], 0.5 * alpha[2])
    return Object.freeze(Versor.raw(1 / n, (0.5 * alpha[0]) / n, (0.5 * alpha[1]) / n, (0.5 * alpha[2]) / n))
}

function slerpSigned(q0, q1, u) {
    let d = q0.w * q1.w + q0.x * q1.x + q0.y * q1.y + q0.z * q1.z
    let q1w = q1.w, q1x = q1.x, q1y = q1.y, q1z = q1.z
    if (d < 0) {
        d = -d
        q1w = -q1w; q1x = -q1x; q1y = -q1y; q1z = -q1z
    }
    if (d > 1 - 1e-12) {
        const w = q0.w + (q1w - q0.w) * u
        const x = q0.x + (q1x - q0.x) * u
        const y = q0.y + (q1y - q0.y) * u
        const z = q0.z + (q1z - q0.z) * u
        const n = Math.hypot(w, x, y, z)
        return Object.freeze(Versor.raw(w / n, x / n, y / n, z / n))
    }
    const theta = Math.acos(Math.min(1, Math.max(-1, d)))
    const sinT = Math.sin(theta)
    const a = Math.sin((1 - u) * theta) / sinT
    const b = Math.sin(u * theta) / sinT
    return Object.freeze(Versor.raw(
        a * q0.w + b * q1w,
        a * q0.x + b * q1x,
        a * q0.y + b * q1y,
        a * q0.z + b * q1z,
    ))
}

function collinear(a, b) {
    const [x, y, z] = a.map(dyadicUnits)
    const [u, v, w] = b.map(dyadicUnits)
    return x * v === y * u && x * w === z * u && y * w === z * v
}

function createPort(kind, { strength, spaceAxis, sourceAxis, bodyAxis }) {
    if (!Number.isFinite(strength)) throw new Error('strength must be finite')
    assertVec3(spaceAxis, 'spaceAxis')
    const source = sourceAxis === undefined ? spaceAxis : sourceAxis
    assertVec3(source, 'sourceAxis')
    const axis = unitAxis(source)
    if (!axis) throw new Error('spaceAxis must have a representable non-zero direction')
    if (sourceAxis !== undefined && !axis.every((x, i) => x === spaceAxis[i])) {
        throw new Error('spaceAxis disagrees with sourceAxis')
    }
    assertVec3(bodyAxis, 'bodyAxis')
    if (bodyAxis.every(x => x === 0)) throw new Error('bodyAxis must be non-zero')
    return Object.freeze({ kind, strength, sourceAxis: freezeVec3(source), spaceAxis: Object.freeze(axis), bodyAxis: freezeVec3(bodyAxis) })
}

export function createGravityPort({ strength, spaceAxis = [0, 0, 1], sourceAxis, bodyAxis = [0, 0, 1] }) {
    return createPort('gravity', { strength, spaceAxis, sourceAxis, bodyAxis })
}

export function createAnisotropyPort({ strength, spaceAxis = [1, 0, 0], sourceAxis, bodyAxis = [0, 0, 1] }) {
    return createPort('anisotropy', { strength, spaceAxis, sourceAxis, bodyAxis })
}

function portOf(port) {
    if (!port || typeof port !== 'object') throw new Error('a port must be an object')
    if (port.kind === 'gravity') return createGravityPort(port)
    if (port.kind === 'anisotropy') return createAnisotropyPort(port)
    throw new Error(`unknown port kind: ${String(port.kind)}`)
}

const activePorts = (ports) => (Array.isArray(ports) ? ports : []).filter(port => port.strength !== 0)

function assertTorqueFree(system, caller) {
    if (activePorts(system?.ports).length > 0) throw new Error(`${caller} refuses a ported system`)
}

export function createRigidRotorSystem({ inertia, ports = [], label = null }) {
    assertPositiveVec3(inertia, 'inertia')
    assertLabel(label)
    if (!Array.isArray(ports)) throw new Error('ports must be an array')
    const bound = ports.map(portOf)
    return Object.freeze({
        kind: activePorts(bound).length === 0 ? 'free-rotor' : 'rigid-rotor',
        inertia: freezeVec3(inertia),
        ports: Object.freeze(bound),
        label,
    })
}

export function createFreeRotorSystem({ inertia, label = null }) {
    return createRigidRotorSystem({ inertia, ports: [], label })
}

export function potentialOf(system, R) {
    let value = 0
    for (const port of activePorts(system.ports)) {
        const u = R.rotateVec(port.bodyAxis[0], port.bodyAxis[1], port.bodyAxis[2])
        const proj = dot(port.spaceAxis, u)
        value += port.kind === 'gravity' ? port.strength * proj : port.strength * proj * proj
    }
    return value
}

export function torqueOf(system, R) {
    const inverse = conjugate(R)
    let torque = [0, 0, 0]
    for (const port of activePorts(system.ports)) {
        const u = R.rotateVec(port.bodyAxis[0], port.bodyAxis[1], port.bodyAxis[2])
        const proj = dot(port.spaceAxis, u)
        const gradient = port.kind === 'gravity'
            ? scale(port.spaceAxis, port.strength)
            : scale(port.spaceAxis, 2 * port.strength * proj)
        const space = cross(gradient, u)
        torque = add(torque, inverse.rotateVec(space[0], space[1], space[2]))
    }
    return freezeVec3(torque)
}

export function rotorEnergy(Lb, inertia) {
    return 0.5 * (
        (Lb[0] * Lb[0]) / inertia[0] +
        (Lb[1] * Lb[1]) / inertia[1] +
        (Lb[2] * Lb[2]) / inertia[2]
    )
}

export function bodyOmega(Lb, inertia) {
    return freezeVec3([Lb[0] / inertia[0], Lb[1] / inertia[1], Lb[2] / inertia[2]])
}

export function spatialMomentum(R, Lb) {
    return freezeVec3(R.rotateVec(Lb[0], Lb[1], Lb[2]))
}

export function createKnot({ t = 0, R = ID_VERSOR, Lb }) {
    if (!Number.isFinite(t)) throw new Error('t must be finite')
    assertVec3(Lb, 'Lb')
    return Object.freeze({
        t,
        R: normalizeVersor(R),
        Lb: freezeVec3(Lb),
    })
}

function sphericalMidpoint(s0, inertia, hSec, maxIter, tol) {
    const radius = len(s0)
    if (radius < 1e-15) return { s: ZERO3, alpha: ZERO3 }
    let sNext = [s0[0], s0[1], s0[2]]
    let alpha = ZERO3
    let converged = false
    for (let k = 0; k < maxIter; k++) {
        const sum = add(s0, sNext)
        const sumLen = len(sum)
        if (!(sumLen > 1e-15)) throw new Error('rotor midpoint step collapsed')
        const scaleMid = (2 * radius) / sumLen
        const u = scale(sum, 0.5 * scaleMid)
        const omegaMid = [u[0] / inertia[0], u[1] / inertia[1], u[2] / inertia[2]]
        alpha = scale(omegaMid, hSec * scaleMid)
        const f = cross(u, omegaMid)
        const cand = [s0[0] + hSec * f[0], s0[1] + hSec * f[1], s0[2] + hSec * f[2]]
        const diff = len(sub(cand, sNext))
        if (!Number.isFinite(diff)) throw new Error('rotor midpoint step diverged')
        sNext = cand
        if (diff <= tol) {
            converged = true
            break
        }
    }
    if (!converged) throw new Error(`rotor midpoint step did not converge within ${maxIter} iterations`)
    return { s: sNext, alpha }
}

function advanceRotor(start, system, hSec, t, maxIter = MIDPOINT_ITERATIONS, tol = MIDPOINT_TOLERANCE) {
    if (!Number.isFinite(t) || t <= start.t) throw new Error('step must advance finite logical time')
    const driven = activePorts(system.ports).length > 0
    const tau0 = driven ? torqueOf(system, start.R) : null
    const half = tau0
        ? [start.Lb[0] + 0.5 * hSec * tau0[0], start.Lb[1] + 0.5 * hSec * tau0[1], start.Lb[2] + 0.5 * hSec * tau0[2]]
        : start.Lb
    if (!driven && len(half) < 1e-15) {
        return Object.freeze({ t, R: start.R, Lb: ZERO3 })
    }
    const { s, alpha } = sphericalMidpoint(half, system.inertia, hSec, maxIter, tol)
    const Rnext = normalizeVersor(start.R.multiply(cayleyVersor(alpha)))
    const tau1 = driven ? torqueOf(system, Rnext) : null
    const Lnext = tau1
        ? [s[0] + 0.5 * hSec * tau1[0], s[1] + 0.5 * hSec * tau1[1], s[2] + 0.5 * hSec * tau1[2]]
        : s
    return Object.freeze({ t, R: Rnext, Lb: freezeVec3(Lnext) })
}

export function stepRotor(knot, system, hSec, { maxIter = MIDPOINT_ITERATIONS, tol = MIDPOINT_TOLERANCE } = {}) {
    if (!Number.isFinite(hSec) || hSec <= 0) throw new Error('hSec must be positive')
    if (!Number.isInteger(maxIter) || maxIter < 1) throw new Error('maxIter must be a positive integer')
    if (!Number.isFinite(tol) || tol <= 0) throw new Error('tol must be positive')
    const start = createKnot(knot)
    const sys = createRigidRotorSystem(system)
    return advanceRotor(start, sys, hSec, start.t + hSec, maxIter, tol)
}

export function stepFreeRotor(knot, system, hSec, opts = {}) {
    assertTorqueFree(system, 'stepFreeRotor')
    return stepRotor(knot, system, hSec, opts)
}

function readingOf(knot, system, sampleKind) {
    const T = rotorEnergy(knot.Lb, system.inertia)
    const V = potentialOf(system, knot.R)
    return Object.freeze({
        t: knot.t,
        R: knot.R,
        Lb: knot.Lb,
        Ls: spatialMomentum(knot.R, knot.Lb),
        omega: bodyOmega(knot.Lb, system.inertia),
        T,
        V,
        H: T + V,
        sampleKind,
    })
}

export function measureRotor({ knot, system }) {
    const sampleKind = knot.sampleKind ?? 'knot'
    if (sampleKind !== 'knot' && sampleKind !== 'dense') throw new TypeError('invalid rotor sample kind')
    return readingOf(createKnot(knot), createRigidRotorSystem(system), sampleKind)
}

function chargePlan(system) {
    const active = activePorts(system.ports)
    let axis = null
    if (active.length && active.every(port => collinear(port.sourceAxis, active[0].sourceAxis))) {
        axis = active[0].spaceAxis
    }
    let axisIndex = null
    for (let k = 0; k < 3; k++) {
        const i = (k + 1) % 3
        const j = (k + 2) % 3
        if (system.inertia[i] !== system.inertia[j]) continue
        const axisOfSpin = UNIT_AXES[k]
        if (!active.every(port => collinear(port.bodyAxis, axisOfSpin))) continue
        axisIndex = k
        break
    }
    return { axis, axisIndex }
}

function witnessOf({ t0, t1, h, system, table, baseSample, origin }) {
    const start = baseSample(t0)
    const plan = chargePlan(system)
    const startAxis = plan.axis ? dot(plan.axis, start.Ls) : 0
    const startSpin = plan.axisIndex === null ? 0 : start.Lb[plan.axisIndex]
    let knotMaxDH = 0
    let knotMaxDLmag = 0
    let knotMaxDLs = 0
    let denseMaxDH = 0
    let denseMaxDLmag = 0
    let denseMaxDLs = 0
    let axisKnot = 0
    let axisDense = 0
    let spinKnot = 0
    let spinDense = 0
    const measure = (reading, knot, dense) => {
        const dH = Math.abs(reading.H - start.H)
        const dLmag = Math.abs(len(reading.Lb) - len(start.Lb))
        const dLs = len(sub(reading.Ls, start.Ls))
        if (knot) {
            knotMaxDH = Math.max(knotMaxDH, dH)
            knotMaxDLmag = Math.max(knotMaxDLmag, dLmag)
            knotMaxDLs = Math.max(knotMaxDLs, dLs)
        } else {
            denseMaxDH = Math.max(denseMaxDH, dH)
            denseMaxDLmag = Math.max(denseMaxDLmag, dLmag)
            denseMaxDLs = Math.max(denseMaxDLs, dLs)
        }
        if (plan.axis) {
            const dAxis = Math.abs(dot(plan.axis, reading.Ls) - startAxis)
            if (knot) axisKnot = Math.max(axisKnot, dAxis)
            else axisDense = Math.max(axisDense, dAxis)
        }
        if (plan.axisIndex !== null) {
            const dSpin = Math.abs(reading.Lb[plan.axisIndex] - startSpin)
            if (knot) spinKnot = Math.max(spinKnot, dSpin)
            else spinDense = Math.max(spinDense, dSpin)
        }
    }
    for (const entry of table) {
        if (entry.t <= t0 || entry.t > t1) continue
        measure(readingOf(entry, system, 'knot'), true, false)
    }
    for (let i = 0; i < table.length - 1; i++) {
        const tMid = 0.5 * (table[i].t + table[i + 1].t)
        if (tMid < t0 || tMid > t1) continue
        measure(baseSample(tMid), false, true)
    }
    const free = activePorts(system.ports).length === 0
    const charges = Object.freeze({
        energy: Object.freeze({ expected: free ? 'exact' : 'bounded', knotMax: knotMaxDH, denseMax: denseMaxDH }),
        spatialMomentum: Object.freeze({ expected: free ? 'exact' : 'not-conserved', knotMax: knotMaxDLs, denseMax: denseMaxDLs }),
        bodyMomentumNorm: Object.freeze({ expected: free ? 'exact' : 'not-conserved', knotMax: knotMaxDLmag, denseMax: denseMaxDLmag }),
        spatialAxisMomentum: plan.axis
            ? Object.freeze({ axis: plan.axis, expected: 'exact', knotMax: axisKnot, denseMax: axisDense })
            : null,
        bodyAxisSpin: plan.axisIndex === null
            ? null
            : Object.freeze({ axisIndex: plan.axisIndex, expected: 'exact', knotMax: spinKnot, denseMax: spinDense }),
    })
    return Object.freeze({
        model: system.kind,
        basis: 'body-principal-axes',
        origin,
        basisSampleKind: start.sampleKind,
        interval: Object.freeze([t0, t1]),
        stepSec: h,
        gridOrigin: table[0].t,
        H0: start.H,
        Lmag0: len(start.Lb),
        Ls0: start.Ls,
        knot: Object.freeze({ maxDH: knotMaxDH, maxDLmag: knotMaxDLmag, maxDLs: knotMaxDLs }),
        denseMidpoint: Object.freeze({ maxDH: denseMaxDH, maxDLmag: denseMaxDLmag, maxDLs: denseMaxDLs }),
        charges,
    })
}

function buildEpochView({ t0, t1, h, steps, system, table, witness, baseSample }) {
    const clampedSample = (tSec) => {
        if (!Number.isFinite(tSec)) throw new RangeError('epoch sample requires a finite time')
        if (tSec <= t0) return baseSample(t0)
        if (tSec >= t1) return baseSample(t1)
        return baseSample(tSec)
    }

    const restrict = (start, end = t1) => {
        if (!(Number.isFinite(start) && Number.isFinite(end) && t0 <= start && start < end && end <= t1)) {
            throw new RangeError(`restrict(${start}, ${end}) is outside [${t0}, ${t1}]`)
        }
        const clipped = { t0: start, t1: end, h, system, table, baseSample }
        return buildEpochView({
            ...clipped,
            steps: table.reduce((n, knot, i) => n + Number(i > 0 && knot.t > start && table[i - 1].t < end), 0),
            witness: witnessOf({ ...clipped, origin: 'restricted-suffix' }),
        })
    }

    const traceBodyAxis = (axisBody, segments = 120) => {
        assertVec3(axisBody, 'axisBody')
        const count = Math.max(2, Math.round(segments))
        const pts = new Array(count + 1)
        const span = t1 - t0
        for (let i = 0; i <= count; i++) {
            const s = clampedSample(t0 + (span * i) / count)
            pts[i] = freezeVec3(s.R.rotateVec(axisBody[0], axisBody[1], axisBody[2]))
        }
        return Object.freeze(pts)
    }

    const knots = () => Object.freeze(table.filter(entry => entry.t >= t0 && entry.t <= t1))

    return Object.freeze({
        t0,
        t1,
        h,
        steps,
        system,
        start: clampedSample(t0),
        end: clampedSample(t1),
        witness,
        sample: clampedSample,
        knots,
        restrict,
        traceBodyAxis,
    })
}

export function integrateRotorEpoch({ knot, system, horizonSec, stepSec = 0.005 }) {
    if (!Number.isFinite(horizonSec) || horizonSec <= 0) throw new Error('horizonSec must be positive')
    if (!Number.isFinite(stepSec) || stepSec <= 0) throw new Error('stepSec must be positive')
    const startKnot = createKnot(knot)
    const sys = createRigidRotorSystem(system)
    const t0 = startKnot.t
    const t1 = t0 + horizonSec
    const h = stepSec
    const count = horizonSec / h
    const nearest = Math.round(count)
    const aligned = nearest > 0 && Math.abs(count - nearest) <= 8 * Number.EPSILON * Math.max(1, count)
    const steps = aligned ? nearest : Math.max(1, Math.ceil(count))
    const table = new Array(steps + 1)
    table[0] = startKnot
    for (let i = 1; i <= steps; i++) {
        const knotT = aligned && i === steps ? t1 : t0 + i * h
        table[i] = advanceRotor(table[i - 1], sys, h, knotT)
    }

    const blendSample = (a, b, u, tSec) => {
        const R = slerpSigned(a.R, b.R, u)
        const Lb = freezeVec3(add(scale(a.Lb, 1 - u), scale(b.Lb, u)))
        return readingOf(Object.freeze({ t: tSec, R, Lb }), sys, 'dense')
    }

    const baseSample = (tSec) => {
        if (tSec <= t0) return readingOf(table[0], sys, 'knot')
        if (tSec >= table[steps].t) return readingOf(table[steps], sys, 'knot')
        const raw = (tSec - t0) / h
        const k = Math.min(steps - 1, Math.floor(raw))
        const u = raw - k
        if (u < 1e-12) return readingOf(table[k], sys, 'knot')
        if (1 - u < 1e-12) return readingOf(table[k + 1], sys, 'knot')
        return blendSample(table[k], table[k + 1], u, tSec)
    }

    const witness = witnessOf({ t0, t1, h, system: sys, table, baseSample, origin: 'integrated' })

    return buildEpochView({ t0, t1, h, steps, system: sys, table, witness, baseSample })
}

export function integrateFreeRotorEpoch({ knot, system, horizonSec, stepSec = 0.005 }) {
    assertTorqueFree(system, 'integrateFreeRotorEpoch')
    return integrateRotorEpoch({ knot, system, horizonSec, stepSec })
}

export function createInertiaIntervention({ inertia, label = null }) {
    assertPositiveVec3(inertia, 'inertia')
    assertLabel(label)
    return Object.freeze({ kind: 'inertia', inertia: freezeVec3(inertia), label })
}

export function createPortsIntervention({ ports, label = null }) {
    if (!Array.isArray(ports)) throw new Error('ports must be an array')
    assertLabel(label)
    return Object.freeze({ kind: 'ports', ports: Object.freeze(ports.map(portOf)), label })
}

export function createImpulseIntervention({ targetLb, label = null }) {
    assertVec3(targetLb, 'targetLb')
    assertLabel(label)
    return Object.freeze({ kind: 'impulse', targetLb: freezeVec3(targetLb), label })
}

export function applyIntervention({ knot, system, intervention }) {
    if (!intervention || (intervention.kind !== 'inertia' && intervention.kind !== 'ports' && intervention.kind !== 'impulse')) {
        throw new Error(`unknown intervention kind: ${String(intervention?.kind)}`)
    }
    const base = createKnot(knot)
    const sys = createRigidRotorSystem(system)
    const basisSampleKind = knot.sampleKind === 'knot' || knot.sampleKind === 'dense' ? knot.sampleKind : null
    if (intervention.kind === 'impulse') {
        assertVec3(intervention.targetLb, 'targetLb')
        const nextKnot = createKnot({ t: base.t, R: base.R, Lb: intervention.targetLb })
        const nextSystem = intervention.label != null
            ? createRigidRotorSystem({ inertia: sys.inertia, ports: sys.ports, label: intervention.label })
            : sys
        const deltaT = rotorEnergy(nextKnot.Lb, sys.inertia) - rotorEnergy(base.Lb, sys.inertia)
        const deltaLb = freezeVec3(sub(nextKnot.Lb, base.Lb))
        const deltaLs = freezeVec3(sub(spatialMomentum(base.R, nextKnot.Lb), spatialMomentum(base.R, base.Lb)))
        return Object.freeze({
            knot: nextKnot,
            system: nextSystem,
            basisSampleKind,
            exchange: Object.freeze({
                deltaH: deltaT,
                deltaT,
                deltaV: 0,
                deltaLb,
                deltaLs,
            }),
        })
    }
    const next = intervention.kind === 'inertia'
        ? createRigidRotorSystem({ inertia: intervention.inertia, ports: sys.ports, label: intervention.label ?? sys.label })
        : createRigidRotorSystem({ inertia: sys.inertia, ports: intervention.ports, label: intervention.label ?? sys.label })
    const deltaT = rotorEnergy(base.Lb, next.inertia) - rotorEnergy(base.Lb, sys.inertia)
    const deltaV = potentialOf(next, base.R) - potentialOf(sys, base.R)
    return Object.freeze({
        knot: base,
        system: next,
        basisSampleKind,
        exchange: Object.freeze({
            deltaH: deltaT + deltaV,
            deltaT,
            deltaV,
            deltaLb: ZERO3,
            deltaLs: ZERO3,
        }),
    })
}

function sameSystem(a, b) {
    const left = createRigidRotorSystem(a)
    const right = createRigidRotorSystem(b)
    for (let i = 0; i < 3; i++) {
        if (left.inertia[i] !== right.inertia[i]) return false
    }
    const pa = activePorts(left.ports)
    const pb = activePorts(right.ports)
    if (pa.length !== pb.length) return false
    for (let i = 0; i < pa.length; i++) {
        const x = pa[i]
        const y = pb[i]
        if (x.kind !== y.kind || x.strength !== y.strength) return false
        if (!collinear(x.sourceAxis, y.sourceAxis)) return false
        for (let j = 0; j < 3; j++) {
            if (x.spaceAxis[j] !== y.spaceAxis[j] || x.bodyAxis[j] !== y.bodyAxis[j]) return false
        }
    }
    return true
}

const quatDot4 = (a, b) => a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z

export function compatiblePhase(a, b, { rotTol = 1e-7, lbAbsTol = 1e-7, lbRelTol = 1e-6 } = {}) {
    if (!a?.R || !b?.R || !a?.Lb || !b?.Lb) return false
    const sign = quatDot4(a.R, b.R) < 0 ? -1 : 1
    const chord = Math.hypot(a.R.w - sign * b.R.w, a.R.x - sign * b.R.x, a.R.y - sign * b.R.y, a.R.z - sign * b.R.z)
    const angle = 4 * Math.asin(Math.min(1, chord / 2))
    if (!(angle <= rotTol)) return false
    const delta = Math.hypot(a.Lb[0] - b.Lb[0], a.Lb[1] - b.Lb[1], a.Lb[2] - b.Lb[2])
    return delta <= lbAbsTol + lbRelTol * Math.max(len(a.Lb), len(b.Lb))
}

export function compareIntervention({ basis, baseSystem, intervention, horizonSec, stepSec = 0.005, before = null }) {
    const sys = createRigidRotorSystem(baseSystem)
    const base = createKnot(basis)
    const applied = applyIntervention({ knot: basis, system: sys, intervention })
    const control = integrateRotorEpoch({ knot: base, system: sys, horizonSec, stepSec })
    const variant = integrateRotorEpoch({ knot: applied.knot, system: applied.system, horizonSec, stepSec })
    let beforeSuffix = null
    if (before != null) {
        if (typeof before.restrict !== 'function' || !Number.isFinite(before.t0) ||
            !Number.isFinite(before.t1) || !before.system) {
            throw new Error('before must be an epoch')
        }
        if (!sameSystem(before.system, sys)) {
            throw new Error('before epoch does not share the base system')
        }
        const endT = base.t + horizonSec
        if (!(before.t0 <= base.t + 1e-12 && before.t1 + 1e-12 >= endT)) {
            throw new Error(`before epoch does not cover [${base.t}, ${endT}]`)
        }
        if (!compatiblePhase(before.sample(base.t), base)) {
            throw new Error('before epoch phase does not match basis at cut time')
        }
        beforeSuffix = before.restrict(base.t)
    }
    return Object.freeze({
        basis: base,
        basisSampleKind: applied.basisSampleKind,
        intervention,
        exchange: applied.exchange,
        before: beforeSuffix,
        control,
        variant,
        horizonSec,
        stepSec,
    })
}

export function compareInertiaAt({ knot, baseSystem, variantInertia, horizonSec, stepSec = 0.005, variantLabel = 'variant' }) {
    const compared = compareIntervention({
        basis: knot,
        baseSystem,
        intervention: createInertiaIntervention({ inertia: variantInertia, label: variantLabel }),
        horizonSec,
        stepSec,
    })
    return Object.freeze({
        basis: compared.basis,
        horizonSec: compared.horizonSec,
        stepSec: compared.stepSec,
        control: compared.control,
        variant: compared.variant,
        deltaH: compared.exchange.deltaH,
    })
}

export const RIGID_ROTOR_MODEL = Object.freeze({
    method: 'cayley-spherical-midpoint',
    createSystem: (system) => createRigidRotorSystem(system),
    seedKnot: ({ tSec, pose, spec }) => createKnot({ t: tSec, R: pose.rotation, Lb: spec.Lb }),
    knotFromReading: ({ tSec, reading }) => ({
        t: tSec,
        R: reading.rotation,
        Lb: reading.phase.Lb,
        sampleKind: reading.phase.sampleKind,
    }),
    retimeKnot: (knot, tSec) => createKnot({ t: tSec, R: knot.R, Lb: knot.Lb }),
    integrate: ({ knot, system, horizonSec, stepSec }) => integrateRotorEpoch({ knot, system, horizonSec, stepSec }),
    applyIntervention: ({ knot, system, intervention }) => applyIntervention({ knot, system, intervention }),
})

export const MARKED_WRENCH_PRESET = Object.freeze({
    inertiaIn: Object.freeze([1.2, 2.0, 2.6]),
    inertiaOut: Object.freeze([2.4, 2.0, 3.8]),
    Lb0: Object.freeze([0.56, 8.0, 0.45]),
    R0: ID_VERSOR,
    holdAtSec: 0.37,
    compareHorizonSec: 3.13,
    stepSec: 0.005,
    markedAxis: Object.freeze([0, 1, 0]),
})
