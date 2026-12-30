import { Versor } from "./mafs/versors.js"
import { degreePhase } from "./mafs/number.js"
import { ratioNumber } from "./mafs/rational.js"
import { cloneQuat, identicalPose, SE3 } from "./se3.js"
import { cross, dot, finite3, len, scale } from "./laws/vec3.js"
import { ANGULAR_EPS } from "./rigid_precision.js"
import { cloneVec3, snapshotVec3 } from "./vec3.js"
import { angularSegments, DEFAULT_CURVE_SEGMENTS, passageSegments, pencilGrid, pencilPrefix, requireSegments, sharedSample } from "./pencil.js"

const IDENTITY_ROTATION = Object.freeze(Versor.raw(1, 0, 0, 0))
export const timedRunOf = state => state ? (state.timedRun ??= Symbol()) : null

const ZERO_VEC = Object.freeze([0, 0, 0])

function assertInterval(kind, t0, t1) {
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || !(t1 > t0)) {
        throw new RangeError(`${kind} requires finite t1 > t0 (got [${t0}, ${t1}])`)
    }
}

function freezeVec3(v) {
    if (!v) return ZERO_VEC
    return snapshotVec3(v)
}

const isVersor = (v) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    Object.getPrototypeOf(v) === Versor.prototype &&
    Number.isFinite(v.w) && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)

function clampTime(flow, t) {
    if (t <= flow.t0) return flow.t0
    if (t >= flow.t1) return flow.t1
    return t
}


const lerp3 = (a, b, u) => [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u,
    a[2] + (b[2] - a[2]) * u,
]

export function axialInterval(axial, end, start = 0) {
    if (!axial) return null
    const { axis, degrees, duration = end - start } = axial
    return Object.freeze({ axis, degrees, start, end, duration, fraction: (end - start) / duration })
}

function bindAxial(axial, span) {
    if (!axial || axial.end - axial.start === span) return axial
    const { axis, degrees, fraction = 1 } = axial
    return axialInterval({ axis, degrees, duration: span / fraction }, span)
}

export function axialCue(flow, t) {
    if (!flow.axial) return null
    const span = axialInterval(flow.axial, clampTime(flow, t), flow.t0)
    return Object.freeze({ ...span, ratio: ratioNumber(flow.ratio ?? 1) })
}
export function turnRotation(r0, omega, fraction, axial, ratio = 1) {
    if (!axial) return screwRotation(r0, omega, fraction)
    const phase = [0, 0, 0]
    phase[axial.axis] = degreePhase(axial.degrees, fraction, ratio, axial) * (Math.PI / 180)
    return screwRotation(r0, phase, 1)
}
export function screwRotation(r0, omega, tau) {
    const mag = len(omega)
    if (tau === 0 || mag < ANGULAR_EPS) return r0
    const half = 0.5 * mag * tau
    const s = Math.sin(half) / mag
    return r0.multiply(Versor.raw(Math.cos(half), omega[0] * s, omega[1] * s, omega[2] * s))
}

function screwOffset(omega, v, tau) {
    const mag = len(omega)
    if (mag < ANGULAR_EPS) return scale(v, tau)
    const k = [omega[0] / mag, omega[1] / mag, omega[2] / mag]
    const theta = mag * tau
    let a, b
    if (Math.abs(theta) < 0.01) {
        const square = theta * theta
        a = tau * theta * (1 / 2 - square * (1 / 24 - square / 720))
        b = tau * square * (1 / 6 - square * (1 / 120 - square / 5040))
    } else {
        a = (1 - Math.cos(theta)) / mag
        b = (theta - Math.sin(theta)) / mag
    }
    const kv = cross(k, v)
    const kkv = cross(k, kv)
    return [
        v[0] * tau + a * kv[0] + b * kkv[0],
        v[1] * tau + a * kv[1] + b * kkv[1],
        v[2] * tau + a * kv[2] + b * kkv[2],
    ]
}

export function screwPosition(q0, r0, omega, v, tau) {
    const [ox, oy, oz] = screwOffset(omega, v, tau)
    const [wx, wy, wz] = r0.rotateVec(ox, oy, oz)
    return [q0[0] + wx, q0[1] + wy, q0[2] + wz]
}

export function screwSegments(omegaRad, vDisp = ZERO_VEC) {
    const angularRate = len(omegaRad)
    if (angularRate < ANGULAR_EPS) return 1
    const acceleration = len(cross(omegaRad, vDisp))
    return passageSegments({ angularRate, acceleration })
}

const MAX_SWEEP_SEEDS = 256

export function sweepGrid(sweeps, segments = 1) {
    let angle = 0
    for (const sweep of sweeps) angle = Math.max(angle, Math.hypot(...sweep))
    if (angle > 0) {
        segments = Math.max(segments, Math.min(MAX_SWEEP_SEEDS, angularSegments(angle)))
    }
    return { segments, undersampled: angle >= Math.PI * segments }
}
export function screwVertices(start, rotation, omega, velocity, duration, segments, end) {
    const points = []
    for (let i = 1; i < segments; i++) {
        points.push(screwPosition(start, rotation, omega, velocity, duration * (i / segments)))
    }
    points.push(end)
    return points
}
export function screwExtrema(rotation, { omegaRad, vDisp }, normal = null) {
    const angle = len(omegaRad)
    if (angle < ANGULAR_EPS) return []
    const axis = omegaRad.map(x => x / angle)
    const sine = cross(axis, vDisp)
    const cosine = cross(sine, axis)
    const drift = rotation.rotateVec(...vDisp.map((x, i) => x - cosine[i]))
    const a = rotation.rotateVec(...cosine), b = rotation.rotateVec(...sine)
    const times = new Set()
    const turn = 2 * Math.PI
    for (let i = 0; i < (normal ? 1 : 3); i++) {
        const x = normal ? dot(a, normal) : a[i], y = normal ? dot(b, normal) : b[i]
        const rate = normal ? dot(drift, normal) : drift[i]
        const amplitude = Math.hypot(x, y)
        if (amplitude <= Math.abs(rate)) continue
        const phase = Math.atan2(y, x)
        const offset = Math.acos(-rate / amplitude)
        for (const root of [phase - offset, phase + offset]) {
            const first = root < 0 ? root + turn : root
            if (first > angle) continue
            times.add(first / angle)
            times.add((first + turn * Math.floor((angle - first) / turn)) / angle)
        }
    }
    return [...times]
}
export function shortestArcTwist(r0, r1) {
    const rel = Versor.raw(r0.w, -r0.x, -r0.y, -r0.z).multiply(r1).canonical()
    const sinHalf = Math.hypot(rel.x, rel.y, rel.z)
    if (sinHalf < ANGULAR_EPS) return { omegaRad: [0, 0, 0], angleDeg: 0 }
    const theta = 2 * Math.atan2(sinHalf, rel.w)
    const s = theta / sinHalf
    return {
        omegaRad: [rel.x * s, rel.y * s, rel.z * s],
        angleDeg: (theta * 180) / Math.PI,
    }
}

function curveFiniteVelocity(flow, tc) {
    const span = flow.t1 - flow.t0
    if (flow.atU) {
        const u = pencilParameter(flow, tc)
        const h = Math.cbrt(Number.EPSILON) * (flow.u1 - flow.u0)
        const lo = Math.max(flow.u0, u - h), hi = Math.min(flow.u1, u + h)
        return secant(flow.atU(lo), flow.atU(hi), span * ((hi - lo) / (flow.u1 - flow.u0)))
    }
    const h = Math.min(1e-3, span * 1e-4)
    const lo = Math.max(flow.t0, tc - h), hi = Math.min(flow.t1, tc + h)
    return secant(flow.sample(lo), flow.sample(hi), hi - lo)
}

function secant({ position: pLo }, { position: pHi }, ms) {
    const invDt = 1000 / ms
    return [
        (pHi[0] - pLo[0]) * invDt,
        (pHi[1] - pLo[1]) * invDt,
        (pHi[2] - pLo[2]) * invDt,
    ]
}

function curvePoseAt(flow, t) {
    const tc = clampTime(flow, t)
    const s = flow.sample(tc)
    return {
        rotation: s.rotation ?? flow.r0,
        position: tc === flow.t0 ? flow.q0 : tc === flow.t1 ? flow.q1 : s.position,
    }
}

function curveStateAt(flow, t) {
    const tc = clampTime(flow, t)
    const s = flow.sample(tc)
    return {
        position: tc === flow.t0 ? flow.q0 : tc === flow.t1 ? flow.q1 : s.position,
        rotation: s.rotation ?? flow.r0,
        velocity: s.velocity ?? curveFiniteVelocity(flow, tc),
        angularVelocity: s.angularVelocity ?? ZERO_VEC,
        phase: s.phase ?? (flow.group?.phaseAt ? flow.group.phaseAt(tc) : null),
        t: tc,
    }
}

const fractionAt = (flow, t) => (t - flow.t0) / (flow.t1 - flow.t0)

const localFraction = (flow, u) => (u - flow.u0) / (flow.u1 - flow.u0)
const timeAt = (flow, u) => flow.t0 + (u - flow.u0) * ((flow.t1 - flow.t0) / (flow.u1 - flow.u0))

export function visitFlowInterior(flow, lo, hi, visit) {
    for (const u of interiorParameters(flow, lo, hi)) visit(timeAt(flow, u), flowPoseAtU(flow, u))
}

function* interiorParameters(flow, lo, hi, segments = flow.segments ?? DEFAULT_CURVE_SEGMENTS) {
    if (flow.kind === "linear") return
    const steps = Math.max(2, segments)
    const at = t => pencilParameter(flow, t) * steps
    const eps = 32 * Number.EPSILON * steps
    const last = at(hi) - eps
    for (let i = Math.floor(at(lo) + eps) + 1; i < last; i++) {
        yield i / steps
    }
}

export function* flowKnots(flow, lo = flow.t0, hi = flow.t1, segments) {
    yield lo
    if (hi <= lo) return
    for (const u of interiorParameters(flow, lo, hi, segments)) {
        yield timeAt(flow, u)
    }
    yield hi
}

function driverStateAt(flow, t) {
    const tc = clampTime(flow, t)
    const { position, rotation } = flowPoseAt(flow, tc)
    return {
        position, rotation,
        velocity: flow.v ?? Object.freeze(rotation.rotateVec(...flow.vBody)),
        angularVelocity: flow.omegaBody ?? ZERO_VEC,
        phase: flow.group?.phaseAt ? flow.group.phaseAt(tc) : null,
        t: tc,
    }
}

function timed(spec, geometry) {
    return Object.freeze({
        ...geometry,
        t0: spec.t0, t1: spec.t1,
        u0: spec.u0 ?? 0, u1: spec.u1 ?? 1,
        interval: spec.interval ?? null,
        walk: Array.isArray(spec.walk) ? freezeVec3(spec.walk) : spec.walk ?? null,
        sample: geometry.kind === "curve" || spec.pureSampler ? spec.sample : undefined,
        pureSampler: spec.pureSampler === true,
        atU: spec.atU,
        draw: Boolean(spec.draw ?? true),
        pass: spec.pass === true,
        strand: spec.strand ?? 0,
        timedRun: spec.timedRun,
        color: spec.color ?? "silver",
        thickness: spec.thickness ?? 2,
        headSize: spec.headSize ?? 10,
        frameTarget: spec.frameTarget ?? null,
        frameTransform: spec.frameTransform ?? null,
        owner: spec.owner ?? null,
        target: spec.target ?? null,
        tag: spec.tag ?? 0,
        trace: spec.trace ?? null,
        group: spec.group ?? null,
    })
}

const KINDS = {
    linear: {
        create(spec) {
            assertInterval("LinearFlow", spec.t0, spec.t1)
            const q0 = freezeVec3(spec.q0), q1 = freezeVec3(spec.q1)
            const rotation = spec.rotation ?? IDENTITY_ROTATION
            const dt = (spec.t1 - spec.t0) / 1000
            return timed(spec, {
                kind: "linear", q0, q1, rotation, r0: rotation, r1: rotation,
                advance: spec.advance ?? null,
                v: Object.freeze(q1.map((x, i) => (x - q0[i]) / dt)),
                omega: ZERO_VEC,
            })
        },

        velocityAt: flow => flow.v,
        omegaAt: () => ZERO_VEC,
        stateAt: driverStateAt,

    },

    screw: {
        create(spec) {
            assertInterval("ScrewFlow", spec.t0, spec.t1)
            const q0 = freezeVec3(spec.q0)
            const r0 = spec.r0 ?? spec.rotation ?? IDENTITY_ROTATION
            const span = spec.t1 - spec.t0
            const dt = span / 1000
            const omegaRad = freezeVec3(spec.omegaRad ?? (spec.omegaBody ?? spec.omega ?? ZERO_VEC).map(x => x * dt))
            const vDisp = freezeVec3(spec.vDisp ?? (spec.vBody ?? spec.v ?? ZERO_VEC).map(x => x * dt))
            const { ratio } = spec
            const axial = bindAxial(spec.axial, span)
            const r1 = spec.r1 ?? turnRotation(r0, omegaRad, 1, axial, ratio)
            const q1 = spec.q1 ?? screwPosition(q0, r0, omegaRad, vDisp, 1)
            return timed(spec, {
                kind: "screw", q0, q1: freezeVec3(q1), r0, r1, rotation: r1,
                axial, ratio, omegaRad, vDisp,
                omegaBody: freezeVec3(spec.omegaRad ? omegaRad.map(x => x / dt) : spec.omegaBody ?? spec.omega),
                vBody: freezeVec3(spec.vDisp ? vDisp.map(x => x / dt) : spec.vBody ?? spec.v),
                segments: spec.segments ?? requireSegments(screwSegments(omegaRad, vDisp)),
            })
        },

        velocityAt: (flow, t) => Object.freeze(flowRotationAt(flow, t).rotateVec(...flow.vBody)),
        omegaAt: flow => flow.omegaBody,
        stateAt: driverStateAt,
    },

    curve: {
        create(spec) {
            assertInterval("CurveFlow", spec.t0, spec.t1)
            if (typeof spec.sample !== "function") throw new TypeError("CurveFlow requires a sample(t) function")
            const s0 = spec.sample(spec.t0), s1 = spec.sample(spec.t1)
            const r0 = s0.rotation ?? IDENTITY_ROTATION, r1 = s1.rotation ?? r0
            return timed(spec, {
                kind: "curve", r0, r1, rotation: r1,
                q0: freezeVec3(s0.position), q1: freezeVec3(s1.position),
                suspendOwner: spec.suspendOwner !== false,
                plotPath: spec.plotPath === true,
                v0: s0.velocity ? freezeVec3(s0.velocity) : null,
                v1: s1.velocity ? freezeVec3(s1.velocity) : null,
                omega: s0.angularVelocity ? freezeVec3(s0.angularVelocity) : ZERO_VEC,
                segments: spec.bounds
                    ? Math.max(spec.segments ?? 0, requireSegments(passageSegments(spec.bounds)))
                    : spec.segments ?? DEFAULT_CURVE_SEGMENTS,
            })
        },

        velocityAt(flow, t) {
            const tc = clampTime(flow, t)
            return flow.sample(tc).velocity ?? curveFiniteVelocity(flow, tc)
        },

        omegaAt: (flow, t) => flow.sample(clampTime(flow, t)).angularVelocity ?? ZERO_VEC,
        stateAt: curveStateAt,
    },
}

export function linearContinuation(remainder, pose) {
    if (remainder.advance != null && !identicalPose(pose, { position: remainder.from, rotation: remainder.cutRotation })) {
        return SE3.translateLocal(pose, remainder.advance, 0, 0)
    }
    return { position: remainder.to, rotation: pose.rotation }
}

export function createLinearFlow(spec) {
    return KINDS.linear.create(spec)
}

export function createScrewFlow(spec) {
    return KINDS.screw.create(spec)
}

export function createCurveFlow(spec) {
    return KINDS.curve.create(spec)
}

const pivotFlows = new WeakSet()
export const hasFixedPivot = flow => pivotFlows.has(flow)
export function createEpochFlow({
    epoch,
    pivot = ZERO_VEC,
    t0,
    t1,
    target = null,
    owner = null,
    draw = false,
    color,
    thickness,
    headSize,
    tag,
    trace,
    frameTarget,
    frameTransform,
    segments,
} = {}) {
    if (!epoch || typeof epoch.sample !== "function" ||
        !Number.isFinite(epoch.t0) || !Number.isFinite(epoch.t1)) {
        throw new TypeError("createEpochFlow requires an epoch with sample(t), t0 and t1")
    }
    if (!Array.isArray(pivot) || pivot.length !== 3 || !Array.from(pivot).every(Number.isFinite)) {
        throw new TypeError("createEpochFlow pivot must be a finite 3-vector")
    }
    const start = t0 ?? epoch.t0 * 1000
    const end = t1 ?? epoch.t1 * 1000
    if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) {
        throw new RangeError(`createEpochFlow requires finite t1 > t0 (got [${start}, ${end}])`)
    }
    const spanSec = epoch.t1 - epoch.t0
    if (Math.abs((end - start) - spanSec * 1000) > 1e-6) {
        throw new RangeError(`createEpochFlow interval [${start}, ${end}] ms does not match epoch [${epoch.t0}, ${epoch.t1}] s`)
    }
    const at = freezeVec3(pivot)
    const origin = epoch.t0
    const sample = (tMs) => {
        const r = epoch.sample(origin + (tMs - start) / 1000)
        return { position: at, rotation: r.R, velocity: ZERO_VEC, angularVelocity: r.omega, phase: r }
    }
    const flow = createCurveFlow({
        t0: start,
        t1: end,
        sample,
        target,
        owner,
        draw,
        color,
        thickness,
        headSize,
        tag,
        trace,
        frameTarget,
        frameTransform,
        segments,
        pureSampler: true,
        suspendOwner: false,
    })
    pivotFlows.add(flow)
    return flow
}

const parameter = (u0, fraction) => u0 + (1 - u0) * fraction


export function turnPassage(destination, from, sweep, component, axial) {
    const turns = [[destination.id, from, sweep, 1]]
    for (const { frame, ratio } of component)
        turns.push([frame.id, frame.transform.deref(), [0, 0, sweep[2] * ratioNumber(ratio)], ratio])
    const sampleAtU = u => new Map(turns.map(([id, pose, angle, ratio]) => [id, {
        position: pose.position, rotation: turnRotation(pose.rotation, angle, u, axial, ratio),
    }]))
    return { kind: 'path', space: 'local', sampleAtU, ...sweepGrid(turns.map(turn => turn[2])) }
}
export function paceMotion(step, binding, styleOf) {
    const { t0, t1, owner, target } = binding
    const { coupledFlow: path, segments, color } = step
    const driver = { ...step, ...binding, kind: step.kind ?? "linear", q0: step.from, q1: step.to, u0: path?.u0 ?? step.u0 }
    if (!path) return [KINDS[driver.kind].create(driver)]
    if (path.turns) {
        const members = [driver]
        for (const { frame, ratio } of path.turns) {
            const { position, rotation } = frame.transform.deref()
            members.push({
                kind: 'screw', target: frame, q0: position, r0: rotation, vDisp: ZERO_VEC,
                axial: step.axial, ratio, segments: 1,
                omegaRad: [0, 0, step.omegaRad[2] * ratioNumber(ratio)], u0: driver.u0, draw: false,
                ...styleOf(frame, color),
            })
        }
        return createCoupledFlow({ t0, t1, owner, members }).members
    }

    const sampleAtU = sharedSample(path.sampleAtU)
    const u0 = path.u0 ?? 0
    const project = id => {
        const atU = u => sampleAtU(u).get(id)
        return { atU, pureSampler: true, sample: t => atU(t <= t0 ? u0 : t >= t1 ? 1 : parameter(u0, (t - t0) / (t1 - t0))) }
    }
    const projection = project(target.id)
    const start = projection.atU(u0), end = projection.atU(1)
    const members = [{
        ...driver, ...projection,
        q0: start.position, q1: end.position, r0: start.rotation, r1: end.rotation,
    }]
    for (const { frame } of path.component) {
        members.push({
            kind: "curve", ...project(frame.id),
            target: frame, segments, u0: path.u0, plotPath: path.plotPath, draw: false,
            ...styleOf(frame, color),
        })
    }
    return createCoupledFlow({ t0, t1, owner, members, sampleAtU }).members
}

export function createCoupledFlow({ t0, t1, members, owner = null, phaseAt = null, sampleAtU = null }) {
    assertInterval("CoupledFlow", t0, t1)
    if (!Array.isArray(members) || members.length === 0) {
        throw new RangeError("CoupledFlow requires at least one member flow")
    }
    const group = { kind: "coupled", t0, t1, owner, phaseAt, sampleAtU, members: null }
    const bound = members.map((spec) => {
        const flow = KINDS[spec.kind].create({
            ...spec, group,
            t0: spec.t0 ?? t0,
            t1: spec.t1 ?? t1,
            owner: spec.owner ?? owner,
        })
        if (flow.t0 !== t0 || flow.t1 !== t1) {
            throw new RangeError(`CoupledFlow member interval [${flow.t0}, ${flow.t1}] must match group [${t0}, ${t1}]`)
        }
        return flow
    })
    group.members = Object.freeze(bound)
    return Object.freeze(group)
}

export function fullSweep(flow) {
    const span = flow.u1 - flow.u0
    return span === 1 ? flow.omegaRad : flow.omegaRad.map(x => x / span)
}

export function flightPassage(members) {
    const [driver] = members
    const sampleAtU = driver.group?.sampleAtU ?? (u => new Map(members.map(m => [m.target.id, flowPoseAtU(m, u)])))
    if (driver.kind !== 'screw' || driver.draw || driver.pass) return { sampleAtU, segments: driver.segments }
    const sweeps = members.filter(m => m.kind === 'screw').map(fullSweep)
    return { sampleAtU, ...sweepGrid(sweeps, driver.segments) }
}

function flowPoseAtU(flow, u) {
    if (u === flow.u0) return { position: flow.q0, rotation: flow.r0 }
    if (u === flow.u1) return { position: flow.q1, rotation: flow.r1 }
    if (flow.atU) return flow.atU(u)
    if (flow.sample) return flowPoseAt(flow, timeAt(flow, u))
    const fraction = localFraction(flow, u)
    const rotation = flow.kind === 'linear' ? flow.rotation
        : turnRotation(flow.r0, flow.omegaRad, fraction, flow.axial, flow.ratio)
    return { position: positionAtFraction(flow, fraction), rotation }
}

export function flowPositionAt(flow, t) {
    if (t <= flow.t0) return flow.q0
    if (t >= flow.t1) return flow.q1
    if (flow.sample) return flow.sample(t).position
    return positionAtFraction(flow, fractionAt(flow, t))
}

function positionAtFraction(flow, fraction) {
    if (flow.kind === "linear") return lerp3(flow.q0, flow.q1, fraction)
    return screwPosition(flow.q0, flow.r0, flow.omegaRad, flow.vDisp, fraction)
}

export function connectedPassage(flow) {
    const driver = flow.group?.members[0] ?? flow
    return driver.draw || driver.pass || (flow.plotPath && turnsInPlace(driver))
}
export function turnsInPlace(flow) {
    return flow.kind === 'screw' && flow.vDisp.every(x => x === 0)
}

export function turnSweepAt(flow, t) {
    if (!turnsInPlace(flow) || t <= flow.t0) return null
    const fraction = fractionAt(flow, clampTime(flow, t))
    return flow.omegaRad.map(x => x * fraction)
}
export function flowRotationAt(flow, t) {
    if (t <= flow.t0) return flow.r0 ?? flow.rotation
    if (t >= flow.t1) return flow.r1 ?? flow.rotation
    if (flow.sample) return flow.sample(t).rotation ?? flow.r0
    if (flow.kind === "linear") return flow.rotation
    if (flow.axial) return turnRotation(flow.r0, flow.omegaRad, 1, axialInterval(flow.axial, t, flow.t0), flow.ratio)
    return screwRotation(flow.r0, flow.omegaRad, fractionAt(flow, t))
}

export function poseSource(flow) {
    const { kind, t0, t1, u0, u1, segments, q0, q1, r0, r1 } = flow
    const { omegaRad, vDisp, axial, ratio, v, vBody, omegaBody } = flow
    const rotation = Object.freeze(cloneQuat(r0))
    return Object.freeze({
        kind, t0, t1, u0, u1, segments, q0, q1, rotation, r0: rotation, r1: Object.freeze(cloneQuat(r1)),
        omegaRad, vDisp, axial, ratio, v, vBody, omegaBody,
        sample: flow.sample, atU: flow.atU, pureSampler: flow.pureSampler,
    })
}

export function flowPoseAt(flow, t) {
    if (flow.sample) return curvePoseAt(flow, t)
    return { rotation: flowRotationAt(flow, t), position: flowPositionAt(flow, t) }
}

export function flowVelocityAt(flow, t) {
    return KINDS[flow.kind].velocityAt(flow, t)
}

export function flowVelocity(flow, t = flow.t0) {
    return flow.kind === "linear" ? flow.v : flowVelocityAt(flow, t)
}

export function flowAngularVelocityAt(flow, t) {
    return KINDS[flow.kind].omegaAt(flow, t)
}

export function flowStateAt(flow, t) {
    return KINDS[flow.kind].stateAt(flow, t)
}

export function readFlowState(flow, t) {
    if (!Number.isFinite(t)) return null
    const { position, rotation, velocity, angularVelocity, phase, t: landed } = flowStateAt(flow, t)
    if (![position, velocity, angularVelocity].every(finite3) || !rotation) return null
    const { w, x, y, z } = rotation
    if (![w, x, y, z].every(Number.isFinite)) return null

    let ownedPhase = null
    if (Number.isFinite(phase)) {
        ownedPhase = phase
    } else if (phase != null) {
        if (typeof phase !== "object") return null
        const prototype = Object.getPrototypeOf(phase)
        if (prototype !== null && prototype !== Object.prototype) return null
        const parts = []
        for (const key of Reflect.ownKeys(phase)) {
            const value = Object.getOwnPropertyDescriptor(phase, key).value
            if (typeof key !== "string") return null
            if (Number.isFinite(value)) parts.push([key, value])
            else if (finite3(value)) parts.push([key, cloneVec3(value)])
            else if (isVersor(value)) parts.push([key, Object.freeze(Versor.raw(value.w, value.x, value.y, value.z))])
            else if (key === "sampleKind" && (value === "knot" || value === "dense")) parts.push([key, value])
            else return null
        }
        ownedPhase = Object.freeze(Object.fromEntries(parts))
    }
    return Object.freeze({
        position: cloneVec3(position),
        rotation: Object.freeze(Versor.raw(w, x, y, z)),
        velocity: cloneVec3(velocity),
        angularVelocity: cloneVec3(angularVelocity),
        phase: ownedPhase,
        t: landed,
    })
}

export function flowPassage(flow, tEnd, pose, grid) {
    if (tEnd <= flow.t0) return null
    pose ??= flowPoseAt(flow, tEnd)
    let points = grid
    return {
        flow, tEnd, pose,
        get points() {
            return points ??= flowPolyline(flow, tEnd, undefined, pose.position)
        },
    }
}

export function flowPolyline(flow, tEnd = flow.t1, segments, knot) {
    if (flow.plotPath && flow.group?.sampleAtU && segments == null) return flowPolylines([flow], tEnd).get(flow)
    const end = clampTime(flow, tEnd)
    const points = [flow.q0]
    if (end > flow.t0) {
        for (const u of interiorParameters(flow, flow.t0, end, segments)) {
            const point = flow.atU ? flow.atU(u).position
                : flow.sample ? flowPositionAt(flow, timeAt(flow, u)) : positionAtFraction(flow, localFraction(flow, u))
            points.push(point)
        }
        points.push(knot ?? flowPositionAt(flow, end))
    }
    return points
}

export function pencilParameter(flow, t) {
    if (t <= flow.t0) return flow.u0
    if (t >= flow.t1) return flow.u1
    return flow.u0 + (flow.u1 - flow.u0) * fractionAt(flow, t)
}

function pencilLines(members, tEnd, curve, grid) {
    const { group, segments, t0, u0 } = curve
    const lines = new Map()
    const end = pencilParameter(curve, tEnd)
    if (!grid) {
        const columns = members.filter(m => m.plotPath || m.segments > 1)
            .map(m => ({ frame: m.target, fixedGrid: !m.plotPath }))
        grid = pencilGrid(group.sampleAtU, columns, segments > 1 ? segments : 0, u0, end)
    }
    for (const member of members) {
        const line = [member.q0]
        if (tEnd > t0) {
            const column = grid.get(member.target), last = flowPositionAt(member, tEnd)
            if (column) pencilPrefix(column, end, last, line)
            else line.push(last)
        }
        lines.set(member, line)
    }
    return lines
}

export function flowPolylines(members, tEnd, grid) {
    const curve = members.find(member => member.plotPath && member.group?.sampleAtU)
    if (curve) return pencilLines(members, tEnd, curve, grid)
    const rows = new Map(), lines = new Map()
    for (const member of members) {
        if (!member.sample || member.atU) {
            lines.set(member, flowPolyline(member, tEnd))
            continue
        }
        lines.set(member, [])
        for (const t of flowKnots(member, member.t0, tEnd)) {
            if (!rows.has(t)) rows.set(t, [])
            rows.get(t).push(member)
        }
    }
    for (const t of [...rows.keys()].sort((a, b) => a - b)) {
        for (const member of rows.get(t)) lines.get(member).push(flowPositionAt(member, t))
    }
    return lines
}

export function splitFlow(flow, tSplit) {
    if (tSplit <= flow.t0) {
        const state = flowStateAt(flow, flow.t0)
        return { knot: flow.q0, rotation: state.rotation, velocity: state.velocity, state, closed: null, remainder: flow }
    }
    if (tSplit >= flow.t1) {
        const state = flowStateAt(flow, flow.t1)
        return { knot: flow.q1, rotation: state.rotation, velocity: state.velocity, state, closed: flow, remainder: null }
    }
    const state = flowStateAt(flow, tSplit)
    const knot = freezeVec3(state.position)
    const fraction = fractionAt(flow, state.t)
    const cut = pencilParameter(flow, state.t)
    const part = amount => ({
        omegaRad: flow.omegaRad?.map(x => x * amount),
        vDisp: flow.vDisp?.map(x => x * amount),
        advance: flow.advance == null ? null : flow.advance * amount,
        walk: typeof flow.walk === 'number' ? flow.walk * amount : flow.walk,
    })
    const create = KINDS[flow.kind].create
    const closed = create({ ...flow, group: null, q1: knot, r1: state.rotation,
        axial: axialInterval(flow.axial, state.t, flow.t0),
        t1: state.t, u1: cut, ...part(fraction) })
    const remainder = create({ ...flow, group: null, q0: knot, r0: state.rotation,
        axial: axialInterval(flow.axial, flow.t1, state.t),
        t0: state.t, u0: cut, ...part(1 - fraction) })
    return { knot, rotation: state.rotation, velocity: state.velocity, state, closed, remainder }
}

export function splitCoupledFlow(group, tSplit) {
    if (tSplit <= group.t0) {
        const splits = group.members.map((m) => splitFlow(m, group.t0))
        return { closed: null, remainder: group, splits }
    }
    if (tSplit >= group.t1) {
        const splits = group.members.map((m) => splitFlow(m, group.t1))
        return { closed: group, remainder: null, splits }
    }
    const splits = group.members.map((m) => splitFlow(m, tSplit))
    const closed = createCoupledFlow({
        t0: group.t0,
        t1: tSplit,
        owner: group.owner,
        phaseAt: group.phaseAt,
        members: splits.map((s) => s.closed),
    })
    const remainder = createCoupledFlow({
        t0: tSplit,
        t1: group.t1,
        owner: group.owner,
        phaseAt: group.phaseAt,
        members: splits.map((s) => s.remainder),
    })
    return { closed, remainder, splits }
}
