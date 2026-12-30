import { SE3, AXIS_Y } from './se3.js'
import { eyeCameraPose } from './view.js'
import { servicedAt } from './play_time.js'
import { cameraSnapshot, unavailableView as unavailable, unprojectRay, isParallelProjection } from './view_snapshot.js'
import { isLiveBeing, liveIn } from './frame.js'
import { worldHeadAt, worldPositionAt } from './frame_tree.js'
import { presentMotion } from './motion_reading.js'
import { worldFlow } from './profile/world_flow.js'
import { sharedPlacements } from './laws/reading_plan.js'
import { motionHistory } from './epoch.js'
import { add, dot, finite3, planeReflection, scale, unit } from './laws/vec3.js'

export { mirrorMatrix, reflectView } from './view_snapshot.js'
const positive = n => Number.isFinite(n) && n > 0

function paperError({ halfWidth, halfHeight, width, height }, near, far) {
    if (!positive(width) || !positive(height)) return 'invalid-viewport'
    if (!Number.isFinite(near) || !Number.isFinite(far) || far <= near) return 'invalid-depth-range'
    if (!positive(halfWidth) || !positive(halfHeight)) return 'invalid-window-size'
    return null
}


export function reflectPoint(point, origin, normal) {
    if (!finite3(point) || !finite3(origin)) return null
    const image = planeReflection(normal)?.(point,origin)
    return finite3(image) ? image : null
}

function perspective(camera, localEye, opts) {
    const { halfWidth: w, halfHeight: h, near = 1, far = 4000 } = opts
    const error = paperError(opts, near, far)
    if (error) return unavailable(error, opts)
    if (near <= 0) return unavailable('invalid-depth-range', opts)
    if (!finite3(localEye)) return unavailable('invalid-window-inputs', opts)
    const [x,y,z] = localEye
    if (z <= near) return unavailable('pinhole-not-in-front-of-window', opts)
    const k = near / z
    return cameraSnapshot(camera, opts, [(-w-x)*k, (w-x)*k, (h-y)*k, (-h-y)*k, near, far])
}

export function windowView(pinhole, paper, opts = {}) {
    if (!SE3.isValid(paper) || !finite3(pinhole)) return unavailable('invalid-window-inputs', opts)
    return perspective({ rotation: paper.rotation, position: pinhole }, SE3.unapply(paper,pinhole), opts)
}

export function beingView(pose, opts = {}) {
    if (!SE3.isValid(pose)) return unavailable('invalid-being-pose', opts)
    const { width, height, fov = 60, focal, shiftX = 0, shiftY = 0, near = 1 } = opts
    let { halfWidth, halfHeight } = opts
    if (!Number.isFinite(shiftX) || !Number.isFinite(shiftY)) return unavailable('invalid-window-inputs', opts)
    const customWindow = halfWidth != null || halfHeight != null
    const standoff = focal ?? (customWindow ? 500 : Math.max(100, near * 2))
    if (!positive(standoff)) return unavailable('invalid-window-inputs', opts)
    if (!customWindow) {
        if (!Number.isFinite(fov) || fov <= 0 || fov >= 180) return unavailable('invalid-fov', opts)
        halfHeight = standoff * Math.tan((fov * Math.PI) / 360)
        halfWidth = halfHeight * (width / height)
    }
    return perspective(eyeCameraPose(pose), [-shiftX, -shiftY, standoff], { ...opts, halfWidth, halfHeight })
}

export function parallelView(paper, opts = {}) {
    const { halfWidth: w, halfHeight: h, near = -600, far = 600, shearX = 0, shearY = 0 } = opts
    if (!SE3.isValid(paper)) return unavailable('invalid-window-inputs', opts)
    const error = paperError(opts, near, far)
    if (error) return unavailable(error, opts)
    if (!Number.isFinite(shearX) || !Number.isFinite(shearY)) return unavailable('invalid-shear', opts)
    return cameraSnapshot(paper, opts, [-w, w, h, -h, near, far], [shearX, shearY])
}


export function sightGeometry(view, { depth = 120 } = {}) {
    if (view?.status !== 'ready' || !positive(depth)) return null
    const { width: w, height: h } = view
    const c = unprojectRay(view, w/2, h/2)
    const rays = [[0,0], [w,0], [w,h], [0,h]].map(([x,y]) => unprojectRay(view,x,y))
    if (!c || rays.some(r => !r)) return null
    const parallel = isParallelProjection(view)
    const m = view.worldToView
    const axis = unit([-m[2], -m[6], -m[10]], 0) ?? c.direction
    const onPaper = ({origin, direction}) => {
        const distance = parallel ? depth : depth / Math.max(1e-6, dot(direction, axis))
        return Object.freeze(add(origin, scale(direction, distance)))
    }
    return Object.freeze({
        parallel,
        pinhole: parallel ? null : Object.freeze(c.origin),
        origins: parallel ? Object.freeze(rays.map(r => Object.freeze(r.origin))) : null,
        center: onPaper(c),
        forward: Object.freeze(c.direction),
        corners: Object.freeze(rays.map(onPaper)),
    })
}

function checkInstant(scheduler, time, display, view) {
    if (!scheduler || typeof scheduler.isSettledThrough !== 'function' || !scheduler.registry) {
        return 'invalid-scheduler'
    }
    if (!Number.isFinite(time)) return 'unmatched-instant'
    if (view) {
        return display.scheduler === scheduler && view.at === time && display.observation === view
            ? null : 'unmatched-instant'
    }
    if (time !== servicedAt(scheduler)) return 'unmatched-instant'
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

export function createObservation(scheduler, time, display = null) {
    const view = time === servicedAt(scheduler) ? null : display?.observation
    function fault(beings) {
        const error = checkInstant(scheduler, time, display, view)
        if (error) return error
        for (const being of beings) {
            const reason = checkBeing(scheduler, being)
            if (reason) return reason
        }
        return null
    }
    function readTogether(beings, read) {
        const trace = worldFlow(scheduler?.root)
        if (!trace) return readBatch(beings, read)
        return trace.observe(beings, time, read === presentMotion ? 'motion' : 'history',
            fail => readBatch(beings, read, trace, fail))
    }
    function readBatch(beings, read, trace, fail) {
        const error = fault(beings)
        if (error) {
            fail?.(error)
            return null
        }
        const { motionRevision, spatialRevision, displayRevision } = scheduler
        const version = scheduler.laws?.version
        const current = () => scheduler.motionRevision === motionRevision && scheduler.spatialRevision === spatialRevision &&
            scheduler.displayRevision === displayRevision && scheduler.laws?.version === version
        const states = beings.length > 1 ? new Map() : null
        const positions = states && read === presentMotion ? sharedPlacements(beings, time, scheduler, trace) : null
        const readings = []
        for (const being of beings) {
            const state = states?.get(being) ?? read(being, time, positions, trace)
            states?.set(being, state)
            if (!state || !current()) {
                fail?.(state ? 'changed' : 'unavailable', being.id)
                return null
            }
            readings.push(state)
        }
        const failure = fault(beings) || (!current() && 'changed')
        if (failure) fail?.(failure)
        return failure ? null : Object.freeze(readings)
    }
    function directed(being, opts, project, inputs = [being]) {
        const reason = fault(inputs)
        const pose = !reason && worldHeadAt(being, time)
        return pose ? project(pose, { ...opts, time }) : unavailable(reason ?? 'no-direction', { ...opts, time })
    }
    return Object.freeze({
        time,
        motions(subjects) {
            return readTogether(Array.from(subjects), presentMotion)
        },
        motion(being) {
            return readTogether([being], presentMotion)?.[0] ?? null
        },
        histories(subjects) {
            return time === servicedAt(scheduler) ? readTogether(Array.from(subjects), motionHistory) : null
        },
        history(being) {
            if (time !== servicedAt(scheduler)) return null
            return readTogether([being], motionHistory)?.[0] ?? null
        },
        pose(being) {
            if (fault([being])) return null
            const pose = worldHeadAt(being, time)
            return SE3.isValid(pose) ? SE3.clone(pose) : null
        },
        being(being, opts = {}) {
            return directed(being, opts, beingView)
        },
        window(pinhole, paper, opts = {}) {
            return directed(paper, opts, (pose, view) => {
                const glass = view.facePinhole ? SE3.rotateLocal(eyeCameraPose(pose), AXIS_Y, 180) : pose
                return windowView(worldPositionAt(pinhole, time), glass, view)
            }, [pinhole, paper])
        },
        parallel(paper, opts = {}) {
            return directed(paper, opts, parallelView)
        },
    })
}
