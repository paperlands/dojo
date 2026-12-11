import { Versor } from "./mafs/versors.js"
import { finite3 } from "./laws/vec3.js"

const IDENTITY_ROTATION = Object.freeze(Versor.raw(1, 0, 0, 0))
const ZERO_VEC = Object.freeze([0, 0, 0])
const DEFAULT_CURVE_SEGMENTS = 24

function assertInterval(kind, t0, t1) {
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || !(t1 > t0)) {
        throw new RangeError(`${kind} requires finite t1 > t0 (got [${t0}, ${t1}])`)
    }
}

function freezeVec3(v) {
    if (!v) return ZERO_VEC
    return Object.isFrozen(v) ? v : Object.freeze([v[0], v[1], v[2]])
}

const isVersor = (v) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    Object.getPrototypeOf(v) === Versor.prototype &&
    Number.isFinite(v.w) && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)

function clampTime(flow, t) {
    if (t <= flow.t0) return flow.t0
    if (t >= flow.t1) return flow.t1
    return t
}

const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
]

const lerp3 = (a, b, u) => [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u,
    a[2] + (b[2] - a[2]) * u,
]

export function screwRotation(r0, omega, tau) {
    const mag = Math.hypot(omega[0], omega[1], omega[2])
    if (tau === 0 || mag < 1e-12) return r0
    const half = 0.5 * mag * tau
    const s = Math.sin(half) / mag
    return r0.multiply(Versor.raw(Math.cos(half), omega[0] * s, omega[1] * s, omega[2] * s))
}

function screwOffset(omega, v, tau) {
    const mag = Math.hypot(omega[0], omega[1], omega[2])
    if (mag < 1e-12) return [v[0] * tau, v[1] * tau, v[2] * tau]
    const k = [omega[0] / mag, omega[1] / mag, omega[2] / mag]
    const theta = mag * tau
    const a = (1 - Math.cos(theta)) / mag
    const b = (theta - Math.sin(theta)) / mag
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

export function shortestArcTwist(r0, r1) {
    const rel = Versor.raw(r0.w, -r0.x, -r0.y, -r0.z).multiply(r1).canonical()
    const sinHalf = Math.hypot(rel.x, rel.y, rel.z)
    if (sinHalf < 1e-12) return { omegaRad: [0, 0, 0], angleDeg: 0 }
    const theta = 2 * Math.atan2(sinHalf, rel.w)
    const s = theta / sinHalf
    return {
        omegaRad: [rel.x * s, rel.y * s, rel.z * s],
        angleDeg: (theta * 180) / Math.PI,
    }
}

function curveFiniteVelocity(flow, tc) {
    const h = Math.min(1e-3, (flow.t1 - flow.t0) * 1e-4)
    const tLo = Math.max(flow.t0, tc - h)
    const tHi = Math.min(flow.t1, tc + h)
    const pLo = flow.sample(tLo).position
    const pHi = flow.sample(tHi).position
    const invDt = 1000 / (tHi - tLo)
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

function curvePolyline(flow, tEnd, segments) {
    const tc = clampTime(flow, tEnd)
    if (tc <= flow.t0) return [flow.q0]
    const frac = (tc - flow.t0) / (flow.t1 - flow.t0)
    const steps = Math.max(2, Math.ceil(segments * frac))
    const pts = [flow.q0]
    for (let i = 1; i < steps; i++) pts.push(flowPositionAt(flow, flow.t0 + (tc - flow.t0) * (i / steps)))
    pts.push(flowPositionAt(flow, tc))
    return pts
}

function screwStateAt(flow, t) {
    const tc = clampTime(flow, t)
    const tau = (tc - flow.t0) / 1000
    return {
        position: flowPositionAt(flow, tc),
        rotation: flowRotationAt(flow, tc),
        velocity: flowVelocityAt(flow, tc),
        angularVelocity: flow.omegaBody,
        phase: flow.group?.phaseAt ? flow.group.phaseAt(tc) : null,
        t: tc,
    }
}

function linearStateAt(flow, t) {
    const tc = clampTime(flow, t)
    return {
        position: flowPositionAt(flow, tc),
        rotation: flow.rotation,
        velocity: flow.v,
        angularVelocity: ZERO_VEC,
        phase: flow.group?.phaseAt ? flow.group.phaseAt(tc) : null,
        t: tc,
    }
}

const KINDS = {
    linear: {
        create(spec) {
            assertInterval("LinearFlow", spec.t0, spec.t1)
            const start = freezeVec3(spec.q0)
            const end = freezeVec3(spec.q1)
            const dtSec = (spec.t1 - spec.t0) / 1000
            return Object.freeze({
                kind: "linear",
                q0: start,
                q1: end,
                v: Object.freeze([
                    (end[0] - start[0]) / dtSec,
                    (end[1] - start[1]) / dtSec,
                    (end[2] - start[2]) / dtSec,
                ]),
                rotation: spec.rotation ?? IDENTITY_ROTATION,
                r0: spec.rotation ?? IDENTITY_ROTATION,
                r1: spec.rotation ?? IDENTITY_ROTATION,
                omega: ZERO_VEC,
                t0: spec.t0,
                t1: spec.t1,
                draw: Boolean(spec.draw ?? true),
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
        },

        positionAt(flow, t) {
            const tc = clampTime(flow, t)
            if (tc <= flow.t0) return flow.q0
            if (tc >= flow.t1) return flow.q1
            return lerp3(flow.q0, flow.q1, (tc - flow.t0) / (flow.t1 - flow.t0))
        },

        rotationAt(flow) {
            return flow.rotation
        },

        velocityAt(flow) {
            return flow.v
        },

        omegaAt() {
            return ZERO_VEC
        },

        poseAt(flow, t) {
            return { rotation: flow.rotation, position: flowPositionAt(flow, t) }
        },

        stateAt: linearStateAt,

        polyline(flow, tEnd) {
            const tc = clampTime(flow, tEnd)
            if (tc <= flow.t0) return [flow.q0]
            return [flow.q0, flowPositionAt(flow, tc)]
        },

        split(flow, knot, state) {
            return {
                closed: this.create({ ...flow, group: null, q0: flow.q0, q1: knot, t0: flow.t0, t1: state.t }),
                remainder: this.create({ ...flow, group: null, q0: knot, q1: flow.q1, t0: state.t, t1: flow.t1 }),
            }
        },
    },

    screw: {
        create(spec) {
            assertInterval("ScrewFlow", spec.t0, spec.t1)
            const q0 = freezeVec3(spec.q0)
            const r0 = spec.r0 ?? spec.rotation ?? IDENTITY_ROTATION
            const omegaBody = freezeVec3(spec.omegaBody ?? spec.omega)
            const vBody = freezeVec3(spec.vBody ?? spec.v)
            const dtSec = (spec.t1 - spec.t0) / 1000
            const r1 = spec.r1 ?? screwRotation(r0, omegaBody, dtSec)
            const q1 = spec.q1 ?? screwPosition(q0, r0, omegaBody, vBody, dtSec)
            return Object.freeze({
                kind: "screw",
                q0,
                q1: freezeVec3(q1),
                r0,
                r1,
                rotation: r1,
                omegaBody,
                vBody,
                t0: spec.t0,
                t1: spec.t1,
                segments: spec.segments ?? DEFAULT_CURVE_SEGMENTS,
                draw: Boolean(spec.draw ?? true),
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
        },

        positionAt(flow, t) {
            const tc = clampTime(flow, t)
            if (tc <= flow.t0) return flow.q0
            if (tc >= flow.t1) return flow.q1
            return screwPosition(flow.q0, flow.r0, flow.omegaBody, flow.vBody, (tc - flow.t0) / 1000)
        },

        rotationAt(flow, t) {
            const tc = clampTime(flow, t)
            if (tc <= flow.t0) return flow.r0
            if (tc >= flow.t1) return flow.r1
            return screwRotation(flow.r0, flow.omegaBody, (tc - flow.t0) / 1000)
        },

        velocityAt(flow, t) {
            const tc = clampTime(flow, t)
            const rotation = flowRotationAt(flow, tc)
            return Object.freeze(rotation.rotateVec(flow.vBody[0], flow.vBody[1], flow.vBody[2]))
        },

        omegaAt(flow) {
            return flow.omegaBody
        },

        poseAt(flow, t) {
            const tc = clampTime(flow, t)
            return { rotation: flowRotationAt(flow, tc), position: flowPositionAt(flow, tc) }
        },

        stateAt: screwStateAt,

        polyline(flow, tEnd, segments) {
            return curvePolyline(flow, tEnd, segments)
        },

        split(flow, knot, state) {
            return {
                closed: this.create({ ...flow, group: null, q0: flow.q0, r0: flow.r0, q1: knot, r1: state.rotation, t0: flow.t0, t1: state.t }),
                remainder: this.create({ ...flow, group: null, q0: knot, r0: state.rotation, q1: flow.q1, r1: flow.r1, t0: state.t, t1: flow.t1 }),
            }
        },
    },

    curve: {
        create(spec) {
            assertInterval("CurveFlow", spec.t0, spec.t1)
            if (typeof spec.sample !== "function") {
                throw new TypeError("CurveFlow requires a sample(t) function")
            }
            const s0 = spec.sample(spec.t0)
            const s1 = spec.sample(spec.t1)
            const q0 = freezeVec3(s0.position)
            const q1 = freezeVec3(s1.position)
            const r0 = s0.rotation ?? IDENTITY_ROTATION
            const r1 = s1.rotation ?? r0
            return Object.freeze({
                kind: "curve",
                pureSampler: spec.pureSampler === true,
                suspendOwner: spec.suspendOwner !== false,
                sample: spec.sample,
                q0,
                q1,
                r0,
                r1,
                rotation: r1,
                v0: s0.velocity ? freezeVec3(s0.velocity) : null,
                v1: s1.velocity ? freezeVec3(s1.velocity) : null,
                omega: s0.angularVelocity ? freezeVec3(s0.angularVelocity) : ZERO_VEC,
                segments: spec.segments ?? DEFAULT_CURVE_SEGMENTS,
                t0: spec.t0,
                t1: spec.t1,
                draw: Boolean(spec.draw ?? true),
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
        },

        positionAt(flow, t) {
            if (t <= flow.t0) return flow.q0
            if (t >= flow.t1) return flow.q1
            return flow.sample(t).position
        },

        rotationAt(flow, t) {
            if (t <= flow.t0) return flow.r0
            if (t >= flow.t1) return flow.r1
            return flow.sample(t).rotation ?? flow.r0
        },

        velocityAt(flow, t) {
            const tc = clampTime(flow, t)
            const s = flow.sample(tc)
            return s.velocity ?? curveFiniteVelocity(flow, tc)
        },

        omegaAt(flow, t) {
            return flow.sample(clampTime(flow, t)).angularVelocity ?? ZERO_VEC
        },

        poseAt: curvePoseAt,
        stateAt: curveStateAt,
        polyline: curvePolyline,

        split(flow, knot, state) {
            return {
                closed: this.create({ ...flow, group: null, t0: flow.t0, t1: state.t }),
                remainder: this.create({ ...flow, group: null, t0: state.t, t1: flow.t1 }),
            }
        },
    },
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
    return createCurveFlow({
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
}

function attachGroup(member, group) {
    return KINDS[member.kind].create({ ...member, group })
}

export function createCoupledFlow({ t0, t1, members, owner = null, phaseAt = null }) {
    assertInterval("CoupledFlow", t0, t1)
    if (!Array.isArray(members) || members.length === 0) {
        throw new RangeError("CoupledFlow requires at least one member flow")
    }
    const group = { kind: "coupled", t0, t1, owner, phaseAt, members: null }
    const bound = members.map((spec) => {
        const flow = attachGroup({
            ...spec,
            t0: spec.t0 ?? t0,
            t1: spec.t1 ?? t1,
            owner: spec.owner ?? owner,
        }, group)
        if (flow.t0 !== t0 || flow.t1 !== t1) {
            throw new RangeError(`CoupledFlow member interval [${flow.t0}, ${flow.t1}] must match group [${t0}, ${t1}]`)
        }
        return flow
    })
    group.members = Object.freeze(bound)
    return Object.freeze(group)
}

export function flowPositionAt(flow, t) {
    if (t <= flow.t0) return flow.q0
    if (t >= flow.t1) return flow.q1
    return KINDS[flow.kind].positionAt(flow, t)
}

export function flowRotationAt(flow, t) {
    if (t <= flow.t0) return flow.r0 ?? flow.rotation
    if (t >= flow.t1) return flow.r1 ?? flow.rotation
    return KINDS[flow.kind].rotationAt(flow, t)
}

export function flowPoseAt(flow, t) {
    return KINDS[flow.kind].poseAt(flow, t)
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
            else if (finite3(value)) parts.push([key, freezeVec3([...value])])
            else if (isVersor(value)) parts.push([key, Object.freeze(Versor.raw(value.w, value.x, value.y, value.z))])
            else if (key === "sampleKind" && (value === "knot" || value === "dense")) parts.push([key, value])
            else return null
        }
        ownedPhase = Object.freeze(Object.fromEntries(parts))
    }
    return Object.freeze({
        position: freezeVec3([...position]),
        rotation: Object.freeze(Versor.raw(w, x, y, z)),
        velocity: freezeVec3([...velocity]),
        angularVelocity: freezeVec3([...angularVelocity]),
        phase: ownedPhase,
        t: landed,
    })
}

export function flowPolyline(flow, tEnd = flow.t1, segments = flow.segments ?? DEFAULT_CURVE_SEGMENTS) {
    return KINDS[flow.kind].polyline(flow, tEnd, segments)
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
    const halves = KINDS[flow.kind].split(flow, knot, state)
    return { knot, rotation: state.rotation, velocity: state.velocity, state, closed: halves.closed, remainder: halves.remainder }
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
