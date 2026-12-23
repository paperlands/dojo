import { Matrix4, Quaternion, Vector3 } from '../utils/three-entry.js'
import { SE3 } from './se3.js'
import { createViewSnapshot, unprojectRay, isParallelProjection } from './view_snapshot.js'
import { isLiveBeing, liveIn } from './frame.js'
import { worldHeadAt, worldPositionAt } from './frame_tree.js'
import { dot, finite3, unit } from './laws/vec3.js'

const TURTLE_TO_CAMERA = new Quaternion(0.5, -0.5, -0.5, 0.5)
const TURTLE_TO_GLASS = TURTLE_TO_CAMERA.clone().multiply(new Quaternion(0, 1, 0, 0))

function oriented({ w, x, y, z }, basis) {
    return new Quaternion(x, y, z, w).multiply(basis)
}

function metadata({ frame, time, dpr }) {
    return {
        frame: typeof frame === 'string' || Number.isFinite(frame) ? frame : null,
        time: Number.isFinite(time) ? time : null, dpr,
    }
}

const unavailable = (reason, opts) => createViewSnapshot({ ...metadata(opts), status: 'unavailable', reason })
const positive = n => Number.isFinite(n) && n > 0

function paperError(pose, { halfWidth, halfHeight, width, height }, near, far) {
    if (!SE3.isValid(pose)) return 'invalid-window-inputs'
    if (!positive(halfWidth) || !positive(halfHeight)) return 'invalid-window-size'
    if (!positive(width) || !positive(height)) return 'invalid-viewport'
    if (!Number.isFinite(near) || !Number.isFinite(far) || far <= near) return 'invalid-depth-range'
    return null
}

function snapshot(rotation, position, projection, opts) {
    const { w, x, y, z } = rotation
    const worldToView = new Matrix4().makeRotationFromQuaternion(new Quaternion(x,y,z,w))
        .setPosition(...position).invert()
    const det = projection.determinant()
    if (!det || !Number.isFinite(det)) return unavailable('invalid-projection', opts)
    return createViewSnapshot({
        ...metadata(opts), status: 'ready', width: opts.width, height: opts.height, worldToView, projection,
    })
}
export function mirrorMatrix(origin, normal) {
    if (!finite3(origin)) return null
    const n = unit(normal, 0)
    if (!n) return null
    const [nx, ny, nz] = n
    const d = dot(origin, n)
    if (!Number.isFinite(d)) return null
    const m = new Matrix4().set(
        1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * nz, 2 * d * nx,
        -2 * ny * nx, 1 - 2 * ny * ny, -2 * ny * nz, 2 * d * ny,
        -2 * nz * nx, -2 * nz * ny, 1 - 2 * nz * nz, 2 * d * nz,
        0, 0, 0, 1,
    )
    return m.elements.every(Number.isFinite) ? m : null
}

export function reflectPoint(point, origin, normal) {
    const reflection = mirrorMatrix(origin, normal)
    if (!reflection || !finite3(point)) return null
    const image = new Vector3(...point).applyMatrix4(reflection).toArray()
    return finite3(image) ? image : null
}

export function windowView(pinhole, paper, opts = {}) {
    const { halfWidth: w, halfHeight: h, near = 1, far = 4000 } = opts
    const error = paperError(paper, opts, near, far)
    if (error) return unavailable(error, opts)
    if (!finite3(pinhole)) return unavailable('invalid-window-inputs', opts)
    if (near <= 0) return unavailable('invalid-depth-range', opts)
    const local = SE3.unapply(paper, pinhole)
    if (!finite3(local)) return unavailable('invalid-window-inputs', opts)
    const [x, y, z] = local
    if (z <= near) return unavailable('pinhole-not-in-front-of-window', opts)
    const k = near / z
    const projection = new Matrix4().makePerspective(
        (-w-x)*k, (w-x)*k, (h-y)*k, (-h-y)*k, near, far)
    return snapshot(paper.rotation, pinhole, projection, opts)
}

export function beingView(pose, opts = {}) {
    if (!SE3.isValid(pose)) return unavailable('invalid-being-pose', opts)
    const {
        width, height, fov = 60, focal = null, halfWidth = null, halfHeight = null,
        shiftX = 0, shiftY = 0, near = 1, far = 4000,
    } = opts
    if (!positive(width) || !positive(height)) return unavailable('invalid-viewport', opts)
    if (!positive(near) || !Number.isFinite(far) || far <= near) return unavailable('invalid-depth-range', opts)
    if (!Number.isFinite(shiftX) || !Number.isFinite(shiftY)) return unavailable('invalid-window-inputs', opts)
    const customWindow = halfWidth != null || halfHeight != null
    const standoff = focal ?? (customWindow ? 500 : Math.max(100, near * 2))
    if (!positive(standoff)) return unavailable('invalid-window-inputs', opts)
    let w = halfWidth
    let h = halfHeight
    if (!customWindow) {
        if (!Number.isFinite(fov) || fov <= 0 || fov >= 180) return unavailable('invalid-fov', opts)
        h = standoff * Math.tan((fov * Math.PI) / 360)
        w = h * (width / height)
    }
    const camQ = oriented(pose.rotation, TURTLE_TO_CAMERA)
    const right = new Vector3(1, 0, 0).applyQuaternion(camQ)
    const up = new Vector3(0, 1, 0).applyQuaternion(camQ)
    const forward = new Vector3(0, 0, -1).applyQuaternion(camQ)
    const [px, py, pz] = pose.position
    const paper = {
        position: [
            px + standoff * forward.x + shiftX * right.x + shiftY * up.x,
            py + standoff * forward.y + shiftX * right.y + shiftY * up.y,
            pz + standoff * forward.z + shiftX * right.z + shiftY * up.z,
        ],
        rotation: { w: camQ.w, x: camQ.x, y: camQ.y, z: camQ.z },
    }
    return windowView(pose.position, paper, { ...opts, halfWidth: w, halfHeight: h, near, far })
}

export function parallelView(paper, opts = {}) {
    const { halfWidth: w, halfHeight: h, near = -600, far = 600, shearX = 0, shearY = 0 } = opts
    const error = paperError(paper, opts, near, far)
    if (error) return unavailable(error, opts)
    if (!Number.isFinite(shearX) || !Number.isFinite(shearY)) return unavailable('invalid-shear', opts)
    const projection = new Matrix4().makeOrthographic(-w, w, h, -h, near, far)
    projection.multiply(new Matrix4().makeShear(0, 0, 0, 0, shearX, shearY))
    return snapshot(paper.rotation, paper.position, projection, opts)
}

export function reflectView(view, origin, normal) {
    if (view?.status !== 'ready') return unavailable(view?.reason ?? 'invalid-view', view ?? {})
    const reflection = mirrorMatrix(origin, normal)
    if (!reflection) return unavailable('invalid-mirror-plane', view)
    return createViewSnapshot({
        ...metadata(view), status: 'ready', width: view.width, height: view.height,
        worldToView: new Matrix4().fromArray(view.worldToView).multiply(reflection),
        projection: view.projection,
    })
}

export function sightGeometry(view, { depth = 120 } = {}) {
    if (view?.status !== 'ready' || !positive(depth)) return null
    const w = view.width
    const h = view.height
    const c = unprojectRay(view, w / 2, h / 2)
    const rays = [
        unprojectRay(view, 0, 0),
        unprojectRay(view, w, 0),
        unprojectRay(view, w, h),
        unprojectRay(view, 0, h),
    ]
    if (!c || rays.some(r => !r)) return null
    const parallel = isParallelProjection(view)
    const m = view.worldToView
    const axis = unit([-m[2], -m[6], -m[10]], 0) ?? c.direction
    const corners = rays.map(ray => {
        const scale = parallel ? depth : depth / Math.max(1e-6, dot(ray.direction, axis))
        return Object.freeze([
            ray.origin[0] + ray.direction[0] * scale,
            ray.origin[1] + ray.direction[1] * scale,
            ray.origin[2] + ray.direction[2] * scale,
        ])
    })
    const center = Object.freeze([
        c.origin[0] + c.direction[0] * (parallel ? depth : depth / Math.max(1e-6, dot(c.direction, axis))),
        c.origin[1] + c.direction[1] * (parallel ? depth : depth / Math.max(1e-6, dot(c.direction, axis))),
        c.origin[2] + c.direction[2] * (parallel ? depth : depth / Math.max(1e-6, dot(c.direction, axis))),
    ])
    return Object.freeze({
        parallel,
        pinhole: parallel ? null : Object.freeze([...c.origin]),
        origins: parallel ? Object.freeze(rays.map(r => Object.freeze([...r.origin]))) : null,
        center,
        forward: Object.freeze([...c.direction]),
        corners: Object.freeze(corners),
    })
}

function checkInstant(scheduler, time) {
    if (!scheduler || typeof scheduler.isSettledThrough !== 'function' || !scheduler.registry) {
        return 'invalid-scheduler'
    }
    if (!Number.isFinite(time) || time !== scheduler.lastTickTime) return 'unmatched-instant'
    if (!scheduler.isSettledThrough(time)) return 'unsettled-instant'
    return null
}

function checkBeing(scheduler, being) {
    if (being == null) return 'unresolved-being'
    const registry = scheduler.registry
    if (!isLiveBeing(being, registry)) return 'retired-being'
    let root = null
    for (let node = being; node; node = node.parent) {
        root = node
        if (node.parent && !liveIn(registry, node)) return 'retired-ancestor'
        if (node.error || node.unresolved) return 'faulted-being'
        if (node.executionTruncated || node.batch?.truncated || node.actorState?.truncated) {
            return 'truncated-being'
        }
    }
    if (scheduler.root && root !== scheduler.root) return 'detached-being'
    return null
}

export function createObservation(scheduler, time) {
    function fault(...beings) {
        const error = checkInstant(scheduler, time)
        if (error) return error
        for (const being of beings) {
            const reason = checkBeing(scheduler, being)
            if (reason) return reason
        }
        return null
    }
    function directed(being, opts, project) {
        const reason = fault(being)
        const pose = !reason && worldHeadAt(being, time)
        return pose ? project(pose, { ...opts, time }) : unavailable(reason ?? 'no-direction', { ...opts, time })
    }
    return Object.freeze({
        time,
        pose(being) {
            if (fault(being)) return null
            const pose = worldHeadAt(being, time)
            return SE3.isValid(pose) ? SE3.clone(pose) : null
        },
        being(being, opts = {}) {
            return directed(being, opts, beingView)
        },
        window(pinhole, paper, opts = {}) {
            const reason = fault(pinhole)
            if (reason) return unavailable(reason, { ...opts, time })
            return directed(paper, opts, (pose, view) => {
                const glass = view.facePinhole
                    ? { position: pose.position, rotation: oriented(pose.rotation, TURTLE_TO_GLASS) }
                    : pose
                return windowView(worldPositionAt(pinhole, time), glass, view)
            })
        },
        parallel(paper, opts = {}) {
            return directed(paper, opts, parallelView)
        },
    })
}
