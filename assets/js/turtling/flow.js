export function createLinearFlow({
    q0,
    q1,
    rotation,
    t0,
    t1,
    draw = true,
    color = "silver",
    thickness = 2,
    headSize = 10,
    frameTarget = null,
    frameTransform = null,
    owner = null,
    target = null,
    trace = null,
}) {
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || !(t1 > t0)) {
        throw new RangeError(`LinearFlow requires finite t1 > t0 (got [${t0}, ${t1}])`)
    }
    const start = Object.isFrozen(q0) ? q0 : Object.freeze([q0[0], q0[1], q0[2]])
    const end = Object.isFrozen(q1) ? q1 : Object.freeze([q1[0], q1[1], q1[2]])
    const dtSec = (t1 - t0) / 1000
    const v = Object.freeze([
        (end[0] - start[0]) / dtSec,
        (end[1] - start[1]) / dtSec,
        (end[2] - start[2]) / dtSec,
    ])
    return Object.freeze({
        kind: "linear",
        q0: start,
        q1: end,
        v,
        rotation,
        t0,
        t1,
        draw: Boolean(draw),
        color,
        thickness,
        headSize,
        frameTarget,
        frameTransform,
        owner,
        target,
        trace,
    })
}

export function flowPositionAt(flow, t) {
    if (t <= flow.t0) return flow.q0
    if (t >= flow.t1) return flow.q1
    const u = (t - flow.t0) / (flow.t1 - flow.t0)
    return [
        flow.q0[0] + (flow.q1[0] - flow.q0[0]) * u,
        flow.q0[1] + (flow.q1[1] - flow.q0[1]) * u,
        flow.q0[2] + (flow.q1[2] - flow.q0[2]) * u,
    ]
}

export function flowPoseAt(flow, t) {
    return {
        rotation: flow.rotation,
        position: flowPositionAt(flow, t),
    }
}

export function flowVelocity(flow) {
    return flow.v
}

export function splitFlow(flow, tSplit) {
    if (tSplit <= flow.t0) {
        return { knot: flow.q0, closed: null, remainder: flow }
    }
    if (tSplit >= flow.t1) {
        return { knot: flow.q1, closed: flow, remainder: null }
    }
    const knot = Object.freeze(flowPositionAt(flow, tSplit))
    const closed = createLinearFlow({
        ...flow,
        q0: flow.q0,
        q1: knot,
        t0: flow.t0,
        t1: tSplit,
    })
    const remainder = createLinearFlow({
        ...flow,
        q0: knot,
        q1: flow.q1,
        t0: tSplit,
        t1: flow.t1,
    })
    return { knot, closed, remainder }
}
