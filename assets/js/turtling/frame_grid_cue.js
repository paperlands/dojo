import { admitStrokes } from './cue_surface.js'
import { dot, finite3, sub } from './laws/vec3.js'
import { cloneQuat, SE3 } from './se3.js'
import { isParallelProjection, segmentProjector } from './view_snapshot.js'

const FEASIBLE_EPS = 1e-9
const PARALLEL_DET_EPS = 1e-12
const EDGE_ON_EPS = 1e-7
const MAX_SAFE_INDEX = 2 ** 50
const EMPTY = Object.freeze([])

function emptyResult(status, anchor = null, fineStep = null, coarseStep = null, blend = null) {
    return Object.freeze({ status, anchor, fineStep, coarseStep, blend, octaves: EMPTY })
}

function mul4(p, v) {
    const out = new Array(16)
    for (let c = 0; c < 4; c++) {
        const c4 = c * 4
        const v0 = v[c4], v1 = v[c4 + 1], v2 = v[c4 + 2], v3 = v[c4 + 3]
        for (let r = 0; r < 4; r++) {
            out[c4 + r] = p[r] * v0 + p[4 + r] * v1 + p[8 + r] * v2 + p[12 + r] * v3
        }
    }
    return out
}

function clipPoint(m, p) {
    const x = p[0], y = p[1], z = p[2]
    return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
        m[3] * x + m[7] * y + m[11] * z + m[15],
    ]
}

function clipDir(m, d) {
    const x = d[0], y = d[1], z = d[2]
    return [
        m[0] * x + m[4] * y + m[8] * z,
        m[1] * x + m[5] * y + m[9] * z,
        m[2] * x + m[6] * y + m[10] * z,
        m[3] * x + m[7] * y + m[11] * z,
    ]
}

function screenJacobian(c0, cu, cv, width, height, u, v) {
    const cx = c0[0] + u * cu[0] + v * cv[0]
    const cy = c0[1] + u * cu[1] + v * cv[1]
    const cw = c0[3] + u * cu[3] + v * cv[3]
    if (!(cw > 0) || !Number.isFinite(cw)) return null
    const invW2 = 1 / (cw * cw)
    const hw = width * 0.5
    const hh = height * 0.5
    const dux = hw * (cu[0] * cw - cx * cu[3]) * invW2
    const duy = -hh * (cu[1] * cw - cy * cu[3]) * invW2
    const dvx = hw * (cv[0] * cw - cx * cv[3]) * invW2
    const dvy = -hh * (cv[1] * cw - cy * cv[3]) * invW2
    const pxU = Math.hypot(dux, duy)
    const pxV = Math.hypot(dvx, dvy)
    const area = Math.abs(dux * dvy - duy * dvx)
    if (!Number.isFinite(pxU) || !Number.isFinite(pxV) || !Number.isFinite(area)) return null
    return { pxU, pxV, area }
}

function validAxes(axes) {
    if (!Array.isArray(axes) || axes.length !== 2) return false
    const [a, b] = axes
    return (a === 0 || a === 1 || a === 2) && (b === 0 || b === 1 || b === 2) && a !== b
}

export function octaveSpacing(idealSpacing, base = 10) {
    if (!Number.isFinite(idealSpacing) || !(idealSpacing > 0)) return null
    if (!Number.isInteger(base) || base < 2) return null
    const rawLevel = Math.log(idealSpacing) / Math.log(base)
    if (!Number.isFinite(rawLevel)) return null
    const level = Math.floor(rawLevel)
    const frac = Math.max(0, Math.min(1, rawLevel - level))
    const fineStep = base ** level
    const coarseStep = base ** (level + 1)
    if (!Number.isFinite(fineStep) || !(fineStep > 0) || !Number.isFinite(coarseStep) || !(coarseStep > 0)) return null
    return Object.freeze({
        level,
        frac,
        fineStep,
        coarseStep,
        fineAlpha: 1 - frac,
        coarseAlpha: 1,
    })
}

function isPrecisionAdequate(coord, step, axisAt) {
    const ratio = coord / step
    if (!Number.isFinite(ratio) || Math.abs(ratio) > MAX_SAFE_INDEX) return false
    const idx = Math.round(ratio)
    const c0 = idx * step
    const c1 = (idx + 1) * step
    if (!(c1 > c0) || !Number.isFinite(c0) || !Number.isFinite(c1)) return false
    const p0 = axisAt(c0), p1 = axisAt(c1)
    if (!finite3(p0) || !finite3(p1)) return false
    const d = sub(p1, p0)
    return d[0] * d[0] + d[1] * d[1] + d[2] * d[2] > 0
}

function emitAxisLines(raw, center, lo, hi, step, stride, projectLine) {
    for (let offset = 0; center + offset <= hi || center - offset >= lo; offset++) {
        emit(center + offset)
        if (offset) emit(center - offset)
    }

    function emit(index) {
        if (index < lo || index > hi || (stride && index % stride === 0)) return
        const seg = projectLine(index * step)
        if (seg) raw.push(seg)
    }
}

function halfSpaces(c0, cu, cv, includeFar) {
    const specs = [
        [0, 1], [0, -1],
        [1, 1], [1, -1],
        [2, 1],
    ]
    if (includeFar) specs.push([2, -1])
    const lines = []
    for (let k = 0; k < specs.length; k++) {
        const [i, s] = specs[k]
        const a = cu[3] + s * cu[i]
        const b = cv[3] + s * cv[i]
        const d = c0[3] + s * c0[i]
        const norm = Math.hypot(a, b)
        const refScale = Math.max(
            Math.abs(c0[3]), Math.abs(c0[i]),
            Math.hypot(cu[3], cv[3]), Math.hypot(cu[i], cv[i]),
            Number.MIN_VALUE,
        )
        lines.push({ a, b, d, norm, refScale })
    }
    return lines
}

function satisfiesAll(lines, c0, cu, cv, u, v) {
    const cw = c0[3] + u * cu[3] + v * cv[3]
    const wScale = Math.abs(c0[3]) + Math.abs(u * cu[3]) + Math.abs(v * cv[3])
    if (!Number.isFinite(cw) || !(cw > 1e-12 * Math.max(Number.MIN_VALUE, wScale))) return false
    for (let k = 0; k < lines.length; k++) {
        const l = lines[k]
        const val = l.a * u + l.b * v + l.d
        const scale = Math.abs(l.a * u) + Math.abs(l.b * v) + Math.abs(l.d) + l.refScale
        if (!Number.isFinite(val) || val < -FEASIBLE_EPS * scale) return false
    }
    return true
}

function solve2(a1, b1, d1, a2, b2, d2) {
    const n1 = Math.hypot(a1, b1)
    const n2 = Math.hypot(a2, b2)
    if (!(n1 > 0) || !(n2 > 0)) return null
    const det = a1 * b2 - a2 * b1
    if (!Number.isFinite(det) || Math.abs(det) <= PARALLEL_DET_EPS * n1 * n2) return null
    const u = (b1 * d2 - b2 * d1) / det
    const v = (d1 * a2 - d2 * a1) / det
    return Number.isFinite(u) && Number.isFinite(v) ? [u, v] : null
}

function feasibleVertices(lines, c0, cu, cv) {
    for (let k = 0; k < lines.length; k++) {
        const l = lines[k]
        if (l.norm === 0 && l.d < -FEASIBLE_EPS * l.refScale) return []
    }
    const raw = []
    for (let j = 0; j < lines.length; j++) {
        const lj = lines[j]
        if (lj.norm === 0) continue
        for (let k = j + 1; k < lines.length; k++) {
            const lk = lines[k]
            if (lk.norm === 0) continue
            const pt = solve2(lj.a, lj.b, lj.d, lk.a, lk.b, lk.d)
            if (!pt) continue
            if (!satisfiesAll(lines, c0, cu, cv, pt[0], pt[1])) continue
            const cw = c0[3] + pt[0] * cu[3] + pt[1] * cv[3]
            const nx = (c0[0] + pt[0] * cu[0] + pt[1] * cv[0]) / cw
            const ny = (c0[1] + pt[0] * cu[1] + pt[1] * cv[1]) / cw
            if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue
            raw.push({ u: pt[0], v: pt[1], nx, ny })
        }
    }
    const unique = []
    for (let i = 0; i < raw.length; i++) {
        const p = raw[i]
        let dup = false
        for (let j = 0; j < unique.length; j++) {
            const q = unique[j]
            if (Math.hypot(p.nx - q.nx, p.ny - q.ny) <= 1e-9) {
                dup = true
                break
            }
        }
        if (!dup) unique.push(p)
    }
    return unique
}

function uvAtNdc(c0, cu, cv, nx, ny) {
    return solve2(
        cu[0] - nx * cu[3], cv[0] - nx * cv[3], c0[0] - nx * c0[3],
        cu[1] - ny * cu[3], cv[1] - ny * cv[3], c0[1] - ny * c0[3],
    )
}

function isEmptyEdgeOn(view, origin, normal, cu, cv) {
    if (isParallelProjection(view)) {
        const nU = Math.hypot(cu[0], cu[1])
        const nV = Math.hypot(cv[0], cv[1])
        const area = Math.abs(cu[0] * cv[1] - cu[1] * cv[0])
        return !(nU > 1e-12) || !(nV > 1e-12) || area <= EDGE_ON_EPS * nU * nV
    }
    const v = view.worldToView
    const ov = [
        v[0] * origin[0] + v[4] * origin[1] + v[8] * origin[2] + v[12],
        v[1] * origin[0] + v[5] * origin[1] + v[9] * origin[2] + v[13],
        v[2] * origin[0] + v[6] * origin[1] + v[10] * origin[2] + v[14],
    ]
    const nv = [
        v[0] * normal[0] + v[4] * normal[1] + v[8] * normal[2],
        v[1] * normal[0] + v[5] * normal[1] + v[9] * normal[2],
        v[2] * normal[0] + v[6] * normal[1] + v[10] * normal[2],
    ]
    const nLen = Math.hypot(nv[0], nv[1], nv[2])
    return nLen > 0 && Math.abs(dot(ov, nv)) / nLen <= EDGE_ON_EPS
}

export function projectFrameGrid(framePose, view, opts = {}) {
    const {
        planeAxes = [0, 1],
        base = 10,
        targetCellPx = 48,
        maxLinesPerAxis = 64,
    } = opts

    if (!SE3.isValid(framePose) || view?.status !== 'ready') return emptyResult('unavailable')
    if (!(view.width > 0) || !(view.height > 0)) return emptyResult('unavailable')
    if (!validAxes(planeAxes)) return emptyResult('unavailable')
    if (!Number.isInteger(base) || base < 2) return emptyResult('unavailable')
    if (!Number.isFinite(targetCellPx) || !(targetCellPx > 0)) return emptyResult('unavailable')
    if (!Number.isInteger(maxLinesPerAxis) || maxLinesPerAxis < 1) return emptyResult('unavailable')

    const rot = cloneQuat(framePose.rotation)
    const basis = [rot.rotateVec(1, 0, 0), rot.rotateVec(0, 1, 0), rot.rotateVec(0, 0, 1)]
    const uAxis = basis[planeAxes[0]]
    const vAxis = basis[planeAxes[1]]
    const normal = basis[3 - planeAxes[0] - planeAxes[1]]
    const origin = framePose.position

    const at = (u, v) => [
        origin[0] + u * uAxis[0] + v * vAxis[0],
        origin[1] + u * uAxis[1] + v * vAxis[1],
        origin[2] + u * uAxis[2] + v * vAxis[2],
    ]

    const m = mul4(view.projection, view.worldToView)
    const c0 = clipPoint(m, origin)
    const cu = clipDir(m, uAxis)
    const cv = clipDir(m, vAxis)
    if (!c0.every(Number.isFinite) || !cu.every(Number.isFinite) || !cv.every(Number.isFinite)) {
        return emptyResult('unavailable')
    }

    const frustum = halfSpaces(c0, cu, cv, true)
    const verts = feasibleVertices(frustum, c0, cu, cv)

    if (verts.length < 3) {
        if (isEmptyEdgeOn(view, origin, normal, cu, cv)) return emptyResult('edge-on')
        const centerUV = uvAtNdc(c0, cu, cv, 0, 0)
        const centerInFrustum = centerUV !== null && satisfiesAll(frustum, c0, cu, cv, centerUV[0], centerUV[1])
        const exhaustedVert = verts.some(p => Math.abs(p.u) > MAX_SAFE_INDEX || Math.abs(p.v) > MAX_SAFE_INDEX)
        const exhaustedCenter = centerInFrustum && (Math.abs(centerUV[0]) > MAX_SAFE_INDEX || Math.abs(centerUV[1]) > MAX_SAFE_INDEX)
        if (exhaustedVert || exhaustedCenter) return emptyResult('precision-exhausted')
        const forwardHalfSpaces = halfSpaces(c0, cu, cv, false)
        const forwardVerts = feasibleVertices(forwardHalfSpaces, c0, cu, cv)
        const hasForward = forwardVerts.length > 0 || (
            centerUV !== null && satisfiesAll(forwardHalfSpaces, c0, cu, cv, centerUV[0], centerUV[1])
        )
        return emptyResult(hasForward ? 'offscreen' : 'behind-camera')
    }

    let anchorUV = uvAtNdc(c0, cu, cv, 0, 0)
    if (!anchorUV || !satisfiesAll(frustum, c0, cu, cv, anchorUV[0], anchorUV[1])) {
        let sumNx = 0, sumNy = 0, sumU = 0, sumV = 0
        for (let i = 0; i < verts.length; i++) {
            sumNx += verts[i].nx
            sumNy += verts[i].ny
            sumU += verts[i].u
            sumV += verts[i].v
        }
        const n = verts.length
        const midUV = uvAtNdc(c0, cu, cv, sumNx / n, sumNy / n)
        anchorUV = midUV && satisfiesAll(frustum, c0, cu, cv, midUV[0], midUV[1])
            ? midUV
            : [sumU / n, sumV / n]
    }

    const anchorU = anchorUV[0], anchorV = anchorUV[1]
    const jac = screenJacobian(c0, cu, cv, view.width, view.height, anchorU, anchorV)
    if (!jac || !(jac.pxU > 0) || !(jac.pxV > 0) || jac.area <= EDGE_ON_EPS * jac.pxU * jac.pxV) {
        return emptyResult('edge-on')
    }

    const pxPerUnit = Math.max(jac.pxU, jac.pxV)
    const spacing = octaveSpacing(targetCellPx / pxPerUnit, base)
    const anchor = Object.freeze([anchorU, anchorV])
    if (!spacing) return emptyResult('precision-exhausted', anchor)

    const { fineStep, coarseStep, frac, fineAlpha, coarseAlpha } = spacing
    const uFineOk = isPrecisionAdequate(anchorU, fineStep, u => at(u, anchorV))
    const vFineOk = isPrecisionAdequate(anchorV, fineStep, v => at(anchorU, v))
    const uCoarseOk = isPrecisionAdequate(anchorU, coarseStep, u => at(u, anchorV))
    const vCoarseOk = isPrecisionAdequate(anchorV, coarseStep, v => at(anchorU, v))
    if (!uFineOk || !vFineOk || !uCoarseOk || !vCoarseOk) {
        return emptyResult('precision-exhausted', anchor, fineStep, coarseStep, frac)
    }

    let uMin = anchorU, uMax = anchorU, vMin = anchorV, vMax = anchorV
    for (let i = 0; i < verts.length; i++) {
        const p = verts[i]
        if (p.u < uMin) uMin = p.u
        if (p.u > uMax) uMax = p.u
        if (p.v < vMin) vMin = p.v
        if (p.v > vMax) vMax = p.v
    }

    const uPad = Math.max(coarseStep * 0.25, (uMax - uMin) * 1e-4)
    const vPad = Math.max(coarseStep * 0.25, (vMax - vMin) * 1e-4)
    const uLo = uMin - uPad
    const uHi = uMax + uPad
    const vLo = vMin - vPad
    const vHi = vMax + vPad

    const projSeg = segmentProjector(view)
    const projectULine = u => projSeg(at(u, vLo), at(u, vHi))
    const projectVLine = v => projSeg(at(uLo, v), at(uHi, v))

    const fineRaw = [], coarseRaw = []
    const left = Math.floor((maxLinesPerAxis - 1) / 2), right = Math.floor(maxLinesPerAxis / 2)

    function axis(anchor, lo, hi, project) {
        const fine = Math.round(anchor / fineStep), coarse = Math.round(anchor / coarseStep)
        const lower = Math.max(fine - left, Math.floor(lo / fineStep))
        const upper = Math.min(fine + right, Math.ceil(hi / fineStep))
        emitAxisLines(fineRaw, fine, lower, upper, fineStep, base, project)

        const offset = fine - coarse * base
        const reach = n => (offset + n) / base * (1 - frac) + n * frac
        const start = Math.max(coarse + Math.ceil(reach(-left - 0.5)), Math.floor(lo / coarseStep))
        const end = Math.min(coarse + Math.floor(reach(right + 0.5)), Math.ceil(hi / coarseStep))
        emitAxisLines(coarseRaw, coarse, start, end, coarseStep, 0, project)
    }

    axis(anchorU, uLo, uHi, projectULine)
    axis(anchorV, vLo, vHi, projectVLine)

    const octaves = Object.freeze([
        Object.freeze({ kind: 'fine', step: fineStep, alpha: fineAlpha, strokes: Object.freeze(admitStrokes(fineRaw)) }),
        Object.freeze({ kind: 'coarse', step: coarseStep, alpha: coarseAlpha, strokes: Object.freeze(admitStrokes(coarseRaw)) }),
    ])

    return Object.freeze({
        status: 'ready',
        anchor,
        fineStep,
        coarseStep,
        blend: frac,
        octaves,
    })
}
