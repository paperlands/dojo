import { SE3 } from "../se3.js"
import { finite3 } from "./vec3.js"
import { exposed } from "./batch.js"
import { OUTCOME } from "./outcome.js"
import { HIT_RADIUS } from "./feel.js"
import { pointProjector, segmentProjector, unprojectRay } from "../view_snapshot.js"

export function facingPlane(point, facing) {
    return { origin: [...point], normal: [...facing] }
}

export const GRAZE = 1e-3

export function touchPlane(ray, plane) {
    const [ox, oy, oz] = ray.origin
    const [dx, dy, dz] = ray.direction
    const [px, py, pz] = plane.origin
    const [nx, ny, nz] = plane.normal
    const rayLength = Math.hypot(dx, dy, dz)
    const normalLength = Math.hypot(nx, ny, nz)
    if (rayLength === 0 || normalLength === 0) return null
    const along = dx * nx + dy * ny + dz * nz
    if (Math.abs(along) / (rayLength * normalLength) < GRAZE) return null
    const t = ((px - ox) * nx + (py - oy) * ny + (pz - oz) * nz) / along
    if (t <= 0) return null
    return [ox + dx * t, oy + dy * t, oz + dz * t]
}

export function birthLocal(worldPoint, worldTransform) {
    const there = { rotation: SE3.identity().rotation, position: [...worldPoint] }
    return [...SE3.compose(SE3.invert(worldTransform), there).position]
}

export function requestedPose(accepted, localPoint) {
    return { rotation: accepted.rotation, position: [...localPoint] }
}

export function knownPose(accepted) {
    const position = accepted?.position
    return finite3(position)
}

export function eligibility({ frame, registered, accepted }) {
    if (!frame || !registered) return { ok: false, reason: OUTCOME.obsolete }
    if (!exposed(frame)) return { ok: false, reason: OUTCOME.unresolved }
    if (!knownPose(accepted)) return { ok: false, reason: OUTCOME.unsupported }
    return { ok: true, reason: null }
}

export const CLIENT_SPACE = 'client'

export function viewMapping(reframe, stage) {
    const toWorld = reframe ? SE3.invert(reframe) : null
    let cachedRect
    const readRect = () => {
        if (cachedRect === undefined && stage.contentRect) cachedRect = stage.contentRect()
        return cachedRect
    }
    return {
        project: (world) => {
            const target = reframe ? SE3.apply(reframe, world) : world
            const rect = readRect()
            return rect !== undefined ? stage.project(target, rect) : stage.project(target)
        },
        rayAt: (x, y) => {
            const rect = readRect()
            const ray = rect !== undefined ? stage.unproject(x, y, rect) : stage.unproject(x, y)
            if (!ray || !toWorld) return ray
            const d = toWorld.rotation.rotateVec(ray.direction[0], ray.direction[1], ray.direction[2])
            return { origin: SE3.apply(toWorld, ray.origin), direction: d }
        },
        facing: () => {
            const f = stage.facing()
            if (!toWorld) return f
            return toWorld.rotation.rotateVec(f[0], f[1], f[2])
        },
        eye: () => {
            const p = stage.camera.position
            const c = [p.x, p.y, p.z]
            return toWorld ? SE3.apply(toWorld, c) : c
        },
    }
}

export function snapshotViewMapping(view, stage) {
    let project, segment
    let cachedRect
    const readRect = () => {
        if (cachedRect === undefined && stage?.contentRect) cachedRect = stage.contentRect()
        return cachedRect
    }
    const offset = () => {
        const rect = readRect()
        return {
            left: Number.isFinite(rect?.left) ? rect.left : 0,
            top: Number.isFinite(rect?.top) ? rect.top : 0,
        }
    }
    const centerRay = () => view?.status === 'ready'
        ? unprojectRay(view, view.width / 2, view.height / 2)
        : null
    return {
        project: (world) => {
            if (view?.status !== 'ready') return null
            project ??= pointProjector(view)
            const pt = project(world)
            if (!pt) return null
            const { left, top } = offset()
            return { x: pt.x + left, y: pt.y + top }
        },
        projectSegment: (from, to) => {
            segment ??= segmentProjector(view, offset())
            return segment(from, to)
        },
        rayAt: (x, y) => {
            if (view?.status !== 'ready') return null
            const { left, top } = offset()
            return unprojectRay(view, x - left, y - top)
        },
        facing: () => centerRay()?.direction ?? [0, 0, -1],
        eye: () => centerRay()?.origin ?? [0, 0, 0],
    }
}

export function hitTest(pointer, projected, radius = HIT_RADIUS) {
    return Math.hypot(pointer.x - projected.x, pointer.y - projected.y) <= radius
}
