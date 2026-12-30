import { fileURLToPath } from 'node:url'
import { PerspectiveCamera, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createViewSnapshot, pointProjector, worldToViewOf } from '../../../assets/js/turtling/view_snapshot.js'
import { kindleEnvelope } from '../../../assets/js/turtling/cue_light.js'
import { makeTurnLayer } from '../../../assets/js/turtling/cue_primitives.js'

const DARK_PALETTE = Object.freeze({
    light: false,
    sun: '#f5a552',
    moon: '#fce8d4',
    ack: '#fee685',
    ink: '#e5e7eb',
})

const LIGHT_PALETTE = Object.freeze({
    light: true,
    sun: '#c96f16',
    moon: '#fce8d4',
    ack: '#8a4a0c',
    ink: '#5d4e6d',
})

class MockGradient {
    constructor(kind, recorder) {
        this.kind = kind
        this._recorder = recorder
    }
    addColorStop() {
        this._recorder.gradients.colorStops++
    }
}

function hashStep(h, value) {
    let x = h ^ (Math.round(value * 10) | 0)
    x = Math.imul(x, 16777619)
    return x >>> 0
}

export function createOpPlanContext() {
    const counts = {
        beginPath: 0,
        closePath: 0,
        moveTo: 0,
        lineTo: 0,
        arc: 0,
        stroke: 0,
        fill: 0,
        setLineDash: 0,
        createLinearGradient: 0,
        createRadialGradient: 0,
        save: 0,
        restore: 0,
    }
    const strokes = {
        total: 0,
        solid: 0,
        gradient: 0,
        dashed: 0,
        roundCap: 0,
        roundJoin: 0,
        maxLineWidth: 0,
        vertices: 0,
        repeatedPathStrokes: 0,
    }
    const fills = {
        total: 0,
        solid: 0,
        gradient: 0,
        vertices: 0,
    }
    const coverage = {
        pathLengthPx: 0,
        strokeCoveragePx2: 0,
        fillCoveragePx2: 0,
    }
    const gradients = {
        linear: 0,
        radial: 0,
        colorStops: 0,
    }
    const solidStrokeBuckets = new Map()
    const seenStrokePaths = new Set()
    const state = {
        lineCap: 'butt',
        lineJoin: 'miter',
        lineWidth: 1,
        globalAlpha: 1,
        strokeStyle: '#000',
        fillStyle: '#000',
        dash: [],
    }
    const stack = []
    let pathVertices = 0
    let subpaths = []
    let currentSub = null
    let layoutHash = 2166136261

    function pathSignature() {
        let h = 2166136261
        for (let s = 0; s < subpaths.length; s++) {
            const sub = subpaths[s]
            h = hashStep(h, sub.pts.length)
            h = hashStep(h, sub.closed ? 1 : 0)
            for (let i = 0; i < sub.pts.length; i++) {
                h = hashStep(hashStep(h, sub.pts[i][0]), sub.pts[i][1])
            }
        }
        return h.toString(16)
    }

    function subpathLength() {
        let len = 0
        for (let s = 0; s < subpaths.length; s++) {
            const { pts, closed } = subpaths[s]
            for (let i = 1; i < pts.length; i++) {
                len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
            }
            if (closed && pts.length >= 2) {
                const a = pts[pts.length - 1], b = pts[0]
                len += Math.hypot(b[0] - a[0], b[1] - a[1])
            }
        }
        return len
    }

    function subpathArea() {
        let area = 0
        for (let s = 0; s < subpaths.length; s++) {
            const { pts } = subpaths[s]
            if (pts.length < 3) continue
            let sum = 0
            for (let i = 0; i < pts.length; i++) {
                const a = pts[i], b = pts[(i + 1) % pts.length]
                sum += a[0] * b[1] - b[0] * a[1]
            }
            area += Math.abs(sum) * 0.5
        }
        return area
    }

    const ctx = {
        get lineCap() { return state.lineCap },
        set lineCap(v) { state.lineCap = v },
        get lineJoin() { return state.lineJoin },
        set lineJoin(v) { state.lineJoin = v },
        get lineWidth() { return state.lineWidth },
        set lineWidth(v) { state.lineWidth = v },
        get globalAlpha() { return state.globalAlpha },
        set globalAlpha(v) { state.globalAlpha = v },
        get strokeStyle() { return state.strokeStyle },
        set strokeStyle(v) { state.strokeStyle = v },
        get fillStyle() { return state.fillStyle },
        set fillStyle(v) { state.fillStyle = v },
        save() {
            counts.save++
            stack.push({ ...state, dash: [...state.dash] })
        },
        restore() {
            counts.restore++
            const prev = stack.pop()
            if (prev) Object.assign(state, prev)
        },
        beginPath() {
            counts.beginPath()
        },
    }

    ctx.beginPath = () => {
        counts.beginPath++
        pathVertices = 0
        subpaths = []
        currentSub = null
    }
    ctx.closePath = () => {
        counts.closePath++
        if (currentSub) currentSub.closed = true
    }
    ctx.moveTo = (x, y) => {
        counts.moveTo++
        pathVertices++
        currentSub = { pts: [[x, y]], closed: false }
        subpaths.push(currentSub)
        layoutHash = hashStep(hashStep(layoutHash, x), y)
    }
    ctx.lineTo = (x, y) => {
        counts.lineTo++
        pathVertices++
        if (!currentSub) {
            currentSub = { pts: [[x, y]], closed: false }
            subpaths.push(currentSub)
        } else {
            currentSub.pts.push([x, y])
        }
        layoutHash = hashStep(hashStep(layoutHash, x), y)
    }
    ctx.arc = (x, y, r, start = 0, end = Math.PI * 2) => {
        counts.arc++
        pathVertices += 16
        if (!currentSub) {
            currentSub = { pts: [], closed: false }
            subpaths.push(currentSub)
        }
        const steps = 16
        for (let i = 0; i <= steps; i++) {
            const theta = start + (end - start) * (i / steps)
            currentSub.pts.push([x + Math.cos(theta) * r, y + Math.sin(theta) * r])
        }
        layoutHash = hashStep(hashStep(hashStep(layoutHash, x), y), r)
    }
    ctx.setLineDash = (pattern) => {
        counts.setLineDash++
        state.dash = Array.isArray(pattern) ? [...pattern] : []
    }
    ctx.createLinearGradient = () => {
        counts.createLinearGradient++
        gradients.linear++
        return new MockGradient('linear', { gradients })
    }
    ctx.createRadialGradient = () => {
        counts.createRadialGradient++
        gradients.radial++
        return new MockGradient('radial', { gradients })
    }
    ctx.stroke = () => {
        counts.stroke++
        strokes.total++
        strokes.vertices += pathVertices
        const len = subpathLength()
        coverage.pathLengthPx += len
        coverage.strokeCoveragePx2 += len * state.lineWidth
        const sig = pathSignature()
        if (seenStrokePaths.has(sig)) strokes.repeatedPathStrokes++
        else seenStrokePaths.add(sig)
        if (state.lineWidth > strokes.maxLineWidth) strokes.maxLineWidth = state.lineWidth
        if (state.dash.length > 0) strokes.dashed++
        if (state.lineCap === 'round') strokes.roundCap++
        if (state.lineJoin === 'round') strokes.roundJoin++
        if (state.strokeStyle instanceof MockGradient) {
            strokes.gradient++
        } else {
            strokes.solid++
            const key = `${state.strokeStyle}|${state.globalAlpha.toFixed(3)}|${state.lineWidth}|${state.dash.join(',')}|${state.lineCap}|${state.lineJoin}`
            solidStrokeBuckets.set(key, (solidStrokeBuckets.get(key) ?? 0) + 1)
        }
    }
    ctx.fill = () => {
        counts.fill++
        fills.total++
        fills.vertices += pathVertices
        coverage.fillCoveragePx2 += subpathArea()
        if (state.fillStyle instanceof MockGradient) fills.gradient++
        else fills.solid++
    }
    ctx.summary = (viewportArea = 0) => {
        const pathLengthPx = Math.round(coverage.pathLengthPx)
        const strokeCoveragePx2 = Math.round(coverage.strokeCoveragePx2)
        const fillCoveragePx2 = Math.round(coverage.fillCoveragePx2)
        const overlapPx2 = Math.round(coverage.strokeCoveragePx2 + coverage.fillCoveragePx2)
        return {
            counts: { ...counts },
            strokes: { ...strokes },
            fills: { ...fills },
            gradients: { ...gradients },
            coverage: {
                pathLengthPx,
                strokeCoveragePx2,
                fillCoveragePx2,
                overlapPx2,
                viewportRatio: viewportArea > 0 ? +(overlapPx2 / viewportArea).toFixed(3) : null,
            },
            totalDrawOps: strokes.total + fills.total,
            uniqueSolidStrokeBuckets: solidStrokeBuckets.size,
            solidStrokeBuckets: Object.fromEntries(solidStrokeBuckets),
            layoutHash: layoutHash.toString(16).padStart(8, '0'),
        }
    }
    return ctx
}

export function buildSpiralTurns(count = 360, step = 10) {
    const dirs = [
        [1, 0, 0],
        [0, -1, 0],
        [-1, 0, 0],
        [0, 1, 0],
    ]
    const tangents = [
        [0, 1, 0],
        [1, 0, 0],
        [0, -1, 0],
        [-1, 0, 0],
    ]
    const up = [0, 0, 1]
    let x = 0, y = 0
    const turns = []
    for (let i = 0; i < count; i++) {
        const len = i * step
        const d = dirs[i % 4]
        x += d[0] * len
        y += d[1] * len
        const next = dirs[(i + 1) % 4]
        turns.push(Object.freeze({
            seq: i + 1,
            position: Object.freeze([x, y, 0]),
            start: Object.freeze(d),
            tangent: Object.freeze(tangents[i % 4]),
            end: Object.freeze(next),
            forward: Object.freeze(next),
            up,
            angleRad: -Math.PI / 2,
            rollOnly: false,
        }))
    }
    return turns
}

export function makeOrbitView({ z = 3000, x = 0, y = 0, width = 1280, height = 900, dpr = 1, fov = 45 } = {}) {
    const cam = new PerspectiveCamera(fov, width / height, 0.1, 200000)
    cam.position.set(x, y, z)
    cam.lookAt(new Vector3(0, 0, 0))
    cam.updateMatrixWorld(true)
    cam.updateProjectionMatrix()
    return createViewSnapshot({
        status: 'ready',
        width,
        height,
        dpr,
        worldToView: worldToViewOf(cam),
        projection: cam.projectionMatrix,
    })
}

export function measureTurnLayerOpPlan({ turns, view, palette = DARK_PALETTE, now = 300 } = {}) {
    const layer = makeTurnLayer({ turns, envelope: kindleEnvelope(0, { reducedMotion: true }) })
    const rawProject = pointProjector(view)
    let projections = 0
    let visibleHits = 0
    const projectPoint = (world) => {
        projections++
        const pt = rawProject(world)
        if (!pt) return null
        visibleHits++
        return [pt.x, pt.y]
    }
    const ctx = createOpPlanContext()
    layer.paint({
        projectPoint,
        drawCtx: () => ctx,
        now,
        palette,
        view,
        overlay: { left: 0, top: 0 },
    })
    const summary = ctx.summary((view?.width ?? 0) * (view?.height ?? 0))
    return {
        candidates: turns.length,
        projections,
        visibleHits,
        ...summary,
    }
}

export function runDefaultSuite() {
    const turns = buildSpiralTurns(360, 10)
    const fixtures = [
        ['spiral-orbit-dark', { z: 3000 }, DARK_PALETTE],
        ['spiral-orbit-light', { z: 3000 }, LIGHT_PALETTE],
        ['spiral-wide-dark', { z: 7000 }, DARK_PALETTE],
        ['spiral-close-dark', { z: 1200 }, DARK_PALETTE],
    ]
    return fixtures.map(([name, viewOpts, palette]) => {
        const res = measureTurnLayerOpPlan({ turns, view: makeOrbitView(viewOpts), palette })
        return {
            fixture: name,
            candidates: res.candidates,
            projections: res.projections,
            drawOps: res.totalDrawOps,
            strokes: res.strokes.total,
            solidStrokes: res.strokes.solid,
            gradStrokes: res.strokes.gradient,
            repeatedStrokes: res.strokes.repeatedPathStrokes,
            solidBuckets: res.uniqueSolidStrokeBuckets,
            fills: res.fills.total,
            gradients: res.gradients.linear + res.gradients.radial,
            dashed: res.strokes.dashed,
            roundCap: res.strokes.roundCap,
            vertices: res.strokes.vertices + res.fills.vertices,
            pathLengthPx: res.coverage.pathLengthPx,
            strokePx2: res.coverage.strokeCoveragePx2,
            fillPx2: res.coverage.fillCoveragePx2,
            viewportRatio: res.coverage.viewportRatio,
            layoutHash: res.layoutHash,
        }
    })
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const rows = runDefaultSuite()
    if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 2))
    else console.table(rows)
}
