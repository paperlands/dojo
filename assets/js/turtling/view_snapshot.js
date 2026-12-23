import { Matrix4, Quaternion, Vector3 } from '../utils/three-entry.js'
import { snapshotFact } from './observation.js'

const CLIP_EPSILON = 1e-9
const finite3 = (v) => Array.isArray(v) && v.length >= 3
    && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])

const elementsOf = (matrix) => {
    const source = Array.isArray(matrix) ? matrix : matrix?.elements
    if (!source || source.length !== 16) return null
    const copy = Array.from(source)
    return copy.every(Number.isFinite) ? copy : null
}

function reframeMatrix(reframe) {
    if (!reframe) return null
    const r = reframe.rotation, p = reframe.position
    if (!r || !finite3(p)) return null
    const [x, y, z, w] = [r.x, r.y, r.z, r.w]
    if (![x, y, z, w].every(Number.isFinite)) return null
    return new Matrix4().compose(
        new Vector3(p[0], p[1], p[2]),
        new Quaternion(x, y, z, w),
        new Vector3(1, 1, 1),
    )
}

export function worldToViewOf(camera, reframe = null) {
    const world = camera?.matrixWorld
    if (!elementsOf(world)) return null
    const determinant = world.determinant()
    if (!Number.isFinite(determinant) || determinant === 0) return null
    const view = new Matrix4().copy(world).invert()
    const local = reframeMatrix(reframe)
    if (reframe && !local) return null
    if (local) view.multiply(local)
    return view
}

export function createViewSnapshot({
    status, reason = null, frame = null, time = null,
    width = 0, height = 0, dpr = 1, worldToView = null, projection = null,
} = {}) {
    const matrix = elementsOf(worldToView), lens = elementsOf(projection)
    const measured = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
    const ready = status === 'ready' && measured && matrix && lens
    return snapshotFact({
        kind: 'view',
        status: ready ? 'ready' : (status === 'ready' ? 'unavailable' : status ?? 'unavailable'),
        reason: reason ?? (status === 'ready' && !ready ? 'invalid-view' : null),
        frame, time,
        width: ready ? width : 0,
        height: ready ? height : 0,
        dpr: Number.isFinite(dpr) && dpr > 0 ? dpr : 1,
        worldToView: ready ? matrix : null,
        projection: ready ? lens : null,
    })
}

function combined(view) {
    if (!view || view.status !== 'ready') return null
    if (!view.worldToView || !view.projection) return null
    return new Matrix4()
        .fromArray(view.projection)
        .multiply(new Matrix4().fromArray(view.worldToView))
}

export function sameViewProjection(a, b) {
    if (a === b) return true
    if (!a || !b || a.status !== b.status) return false
    if (a.width !== b.width || a.height !== b.height || a.dpr !== b.dpr) return false
    const left = a.worldToView, right = b.worldToView
    const lens = a.projection, other = b.projection
    if (!left || !right || !lens || !other) return false
    for (let i = 0; i < 16; i++) if (left[i] !== right[i] || lens[i] !== other[i]) return false
    return true
}

function pointInView(m, width, height, world, clip = true) {
    const e = m.elements
    const x = world[0], y = world[1], z = world[2]
    const w = e[3] * x + e[7] * y + e[11] * z + e[15]
    if (!(w > 0)) return null
    const iw = 1 / w
    const px = (e[0] * x + e[4] * y + e[8] * z + e[12]) * iw
    const py = (e[1] * x + e[5] * y + e[9] * z + e[13]) * iw
    const pz = (e[2] * x + e[6] * y + e[10] * z + e[14]) * iw
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) return null
    if (!clip) return { x: (px + 1) * width / 2, y: (1 - py) * height / 2 }
    const limit = 1 + CLIP_EPSILON
    if (Math.abs(px) > limit || Math.abs(py) > limit || Math.abs(pz) > limit) return null
    return {
        x: (Math.max(-1, Math.min(1, px)) * 0.5 + 0.5) * width,
        y: (0.5 - Math.max(-1, Math.min(1, py)) * 0.5) * height,
    }
}

export function projectedSpan(view, a, b) {
    const matrix = combined(view)
    if (!matrix || !finite3(a) || !finite3(b)) return null
    const p = pointInView(matrix, view.width, view.height, a, false)
    const q = pointInView(matrix, view.width, view.height, b, false)
    return p && q ? Math.hypot(q.x - p.x, q.y - p.y) : null
}
export function projectPoint(view, world) {
    if (!finite3(world) || !(view?.width > 0) || !(view?.height > 0)) return null
    const matrix = combined(view)
    return matrix ? pointInView(matrix, view.width, view.height, world) : null
}

export function pointProjector(view) {
    if (!(view?.width > 0) || !(view?.height > 0)) return () => null
    const matrix = combined(view)
    if (!matrix) return () => null
    const { width, height } = view
    return world => finite3(world) ? pointInView(matrix, width, height, world) : null
}


export function segmentProjector(view) {
    const matrix = combined(view)
    if (!matrix || !(view.width > 0) || !(view.height > 0)) return () => null
    const m = matrix.elements
    const clip = p => [0, 1, 2, 3].map(i => m[i] * p[0] + m[i + 4] * p[1] + m[i + 8] * p[2] + m[i + 12])
    return (from, to) => {
        if (!finite3(from) || !finite3(to)) return null
        const a = clip(from), b = clip(to)
        if (!a.every(Number.isFinite) || !b.every(Number.isFinite)) return null
        let lo = 0, hi = 1
        for (let i = 0; i < 3; i++) for (const sign of [-1, 1]) {
            const p = a[3] + sign * a[i], q = b[3] + sign * b[i]
            if (p < 0 && q < 0) return null
            if (p < 0) lo = Math.max(lo, p / (p - q))
            if (q < 0) hi = Math.min(hi, p / (p - q))
        }
        if (lo >= hi) return null
        const pixel = t => {
            const [x, y, , w] = a.map((v, i) => (1 - t) * v + t * b[i])
            return w > 0 ? [view.width * (1 + x / w) / 2, view.height * (1 - y / w) / 2] : null
        }
        const start = pixel(lo), end = pixel(hi)
        return start && end ? [start, end] : null
    }
}

const hasPinholeAtViewOrigin = p => p[12] === 0 && p[13] === 0 && p[15] === 0

export function isParallelProjection(view) {
    const p = view?.projection
    if (!p || p.length !== 16) return false
    return p[3] === 0 && p[7] === 0 && p[11] === 0 && p[15] !== 0
}

export function unprojectRay(view, x, y) {
    if (!view || view.status !== 'ready' || !(view.width > 0) || !(view.height > 0)) return null
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    if (x < 0 || x > view.width || y < 0 || y > view.height) return null
    const m = combined(view)
    if (!m) return null
    const determinant = m.determinant()
    if (!Number.isFinite(determinant) || determinant === 0) return null
    const inverse = m.invert()
    const nx = (x / view.width) * 2 - 1
    const ny = 1 - (y / view.height) * 2
    const near = new Vector3(nx, ny, -1).applyMatrix4(inverse)
    const far = new Vector3(nx, ny, 1).applyMatrix4(inverse)
    if (![near.x, near.y, near.z, far.x, far.y, far.z].every(Number.isFinite)) return null
    const direction = new Vector3().subVectors(far, near)
    if (!Number.isFinite(direction.lengthSq()) || direction.lengthSq() === 0) return null
    direction.normalize()

    let origin
    if (hasPinholeAtViewOrigin(view.projection)) {
        const eye = new Vector3(0, 0, 0).applyMatrix4(
            new Matrix4().fromArray(view.worldToView).invert())
        if (![eye.x, eye.y, eye.z].every(Number.isFinite)) return null
        origin = [eye.x, eye.y, eye.z]
    } else {
        origin = [near.x, near.y, near.z]
    }
    return {
        origin,
        direction: [direction.x, direction.y, direction.z],
    }
}

export function applyViewToCamera(view, camera) {
    if (!view || view.status !== 'ready' || !camera) return null
    if (!view.worldToView || !view.projection) return null
    return configureCamera(camera, new Matrix4().fromArray(view.worldToView),
        new Matrix4().fromArray(view.projection), isParallelProjection(view))
}

export function reframeCamera(source, reframe, camera) {
    source.updateMatrixWorld()
    const matrix = worldToViewOf(source, reframe)
    return matrix && configureCamera(camera, matrix, source.projectionMatrix, source.isOrthographicCamera === true)
}

function configureCamera(camera, worldToView, projection, parallel) {
    const wDet = worldToView.determinant()
    if (!Number.isFinite(wDet) || wDet === 0) return null
    const pDet = projection.determinant()
    if (!Number.isFinite(pDet) || pDet === 0) return null
    const world = worldToView.clone().invert()
    const projInv = projection.clone().invert()
    if (!world.elements.every(Number.isFinite) || !projInv.elements.every(Number.isFinite)) return null
    camera.matrixAutoUpdate = false
    camera.matrixWorldAutoUpdate = false
    camera.matrixWorldNeedsUpdate = false
    camera.matrixWorldInverse.copy(worldToView)
    camera.matrixWorld.copy(world)
    camera.matrix.copy(world)
    camera.projectionMatrix.copy(projection)
    camera.projectionMatrixInverse.copy(projInv)
    if (camera.position && camera.quaternion && camera.scale) {
        world.decompose(camera.position, camera.quaternion, camera.scale)
    }
    camera.isOrthographicCamera = parallel
    camera.isPerspectiveCamera = !parallel
    return camera
}


export function renderViewPass(renderer, scene, view, {
    camera, materials = null, surface = null, renderTarget, clear = true,
} = {}) {
    if (!renderer || !scene || !applyViewToCamera(view, camera)) return false
    const hasTarget = renderTarget !== undefined
    const prevTarget = hasTarget ? renderer.getRenderTarget?.() ?? null : null
    const prevAutoClear = renderer.autoClear
    const restoreW = surface?.width, restoreH = surface?.height
    const resizeMaterials = Boolean(
        materials?.updateResolution
        && view.width > 0 && view.height > 0
        && restoreW > 0 && restoreH > 0
        && (view.width !== restoreW || view.height !== restoreH)
    )
    try {
        if (resizeMaterials) materials.updateResolution(view.width, view.height)
        if (hasTarget) renderer.setRenderTarget(renderTarget)
        renderer.autoClear = Boolean(clear)
        renderer.render(scene, camera)
    } finally {
        renderer.autoClear = prevAutoClear
        if (hasTarget) renderer.setRenderTarget?.(prevTarget)
        if (resizeMaterials) materials.updateResolution(restoreW, restoreH)
    }
    return true
}
