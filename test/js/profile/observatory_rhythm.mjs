import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { PerspectiveCamera } from '../../../assets/js/utils/three-entry.js'
import { createViewPlug } from '../../../assets/js/turtling/plugs/view_plug.js'
import { createViewSnapshot, worldToViewOf } from '../../../assets/js/turtling/view_snapshot.js'
import { createPointerPlug } from '../../../assets/js/turtling/plugs/pointer_plug.js'
import { experience } from '../../../assets/js/turtling/profile/world_flow.js'
import { inventory } from '../../../assets/js/turtling/profile/observatory_model.js'
import { journeyLines } from '../../../assets/js/turtling/profile/journey.js'
import { at, worldOf } from '../laws/harness.mjs'
import { drawing } from './force_journey.mjs'

const triangle = [[2, 0], [2, 2], [0, 0]]

function pointerPlug(scheduler) {
    const canvas = new EventTarget()
    let callback
    const plug = createPointerPlug()({
        canvas, scheduler,
        arena: { on: (target, name, fn) => target.addEventListener(name, fn), add() {} },
        mountAmbient(name, descriptor) {
            const installed = scheduler.ambients.mount(name, descriptor)
            return { update: installed.update, isObserved: () => scheduler.ambients.isObserved(name) }
        },
        view: () => ({
            rayAt: (x, y) => ({ origin: [x, y, 10], direction: [0, 0, -1] }),
            facing: () => [0, 0, -1],
        }),
    })
    function move(point) {
        const event = point ? Object.assign(new Event('pointermove'), { clientX: point[0], clientY: point[1] }) : new Event('blur')
        const { requestAnimationFrame, cancelAnimationFrame } = globalThis
        globalThis.requestAnimationFrame = fn => { callback = fn; return 1 }
        globalThis.cancelAnimationFrame = () => { callback = null }
        try { canvas.dispatchEvent(event) }
        finally {
            if (requestAnimationFrame) globalThis.requestAnimationFrame = requestAnimationFrame
            else delete globalThis.requestAnimationFrame
            if (cancelAnimationFrame) globalThis.cancelAnimationFrame = cancelAnimationFrame
            else delete globalThis.cancelAnimationFrame
        }
    }
    move([0, 0])
    assert.ok(plug.state.present)
    return {
        move,
        read() { return plug.state },
        resolve() {
            const invoke = callback
            callback = null
            invoke?.()
        },
    }
}

function lines(scene) {
    const strokes = []
    scene.traverse(({ geometry }) => {
        const end = geometry?.attributes?.instanceEnd
        if (!end) return
        const start = geometry.attributes.instanceStart
        const points = [[start.getX(0), start.getY(0)]]
        for (let i = 0; i < geometry.instanceCount; i++) points.push([end.getX(i), end.getY(i)])
        if (points.length > 1) strokes.push(points)
    })
    return strokes
}

export function rhythm({
    source = 'pointer', samples = -1, ticks = 0, draws = 0,
    path = triangle, record = true, inspect = null, retire = false,
} = {}) {
    const driver = source === 'pointer' ? 'pointer' : 'A'
    const score = `let A\nlet P=(${driver}.x,${driver}.y,0)\nlet ink=trace P\nlet V=[80,P.x,0]\nwait 2`
    const { turtle, scheduler, actor, view, scene, trace, dispose } = drawing(score, { record })
    try {
        const plug = source === 'pointer' && pointerPlug(scheduler)
        assert.ok(view.seekTo(500))
        const a = actor.children.get('A'), p = actor.children.get('P')
        const [plot] = p.plots
        const input = experience(scheduler)
        const first = trace && trace.read().total
        const cuts = []
        function cut(phase) {
            const ink = actor.sheet.marks.get(plot.markKey)
            cuts.push({ phase, point: worldOf(p).slice(0, 2), pending: plot.pending?.path.steps ?? null,
                sheet: ink.runs.map(run => run.map(([x, y]) => [x, y])), scene: lines(scene) })
        }
        if (source === 'drag') input?.capture(a)
        for (const [i, point] of path.entries()) {
            const last = i === path.length - 1
            if (plug) {
                plug.move(point)
                if (inspect === 'plug') plug.read()
                if (inspect === 'observatory') {
                    inventory(turtle)
                    journeyLines(trace.read().events, 'rhythm')
                }
                if (last || samples & 1 << i) plug.resolve()
            } else {
                const drag = source === 'drag'
                const move = () => scheduler.requestMotion(a, at(...point), scheduler.motionRevision, null, drag ? { drag } : null)
                assert.equal((input && drag ? input.motion(move) : move()).kind, 'accept')
            }
            cut('input')
            if (last || ticks & 1 << i) {
                scheduler.tick(500)
                cut('tick')
            }
            if (last || draws & 1 << i) {
                view.syncScene()
                cut('draw')
            }
        }
        if (source === 'drag') input?.release(false, false, false)
        assert.deepEqual(scheduler.errors, [])
        assert.ok(scheduler.isSettledThrough(500))
        const final = cuts.at(-1)
        const vector = final.scene.find(run => run.at(-1)[0] === 80)
        assert.deepEqual(vector.at(-1), [80, final.point[0]])
        assert.deepEqual(final.scene.filter(run => run !== vector), final.sheet.filter(run => run.length > 1))
        if (retire) {
            scheduler.removeChild('main')
            view.flush()
            assert.deepEqual(lines(scene), [])
        }
        if (!trace) return { cuts, final }
        const capture = trace.read()
        assert.deepEqual(capture.gaps, [])
        const events = capture.events.filter(e => e.seq > first)
        const count = (stage, status) => events.filter(e => e.stage === stage && (!status || e.status === status)).length
        const work = { moves: count(plug ? 'pointer-move' : 'request'), resolved: count(plug ? 'pointer' : 'reply'),
            batches: count('react'), queued: count('queue'), deposits: count('deposit'), updates: count('reconcile', 'update') }
        return { cuts, final, events, work }
    } finally { dispose() }
}

function cameraAt(z, frame) {
    const camera = new PerspectiveCamera(90, 4 / 3, 0.1, 10000)
    camera.position.z = z
    camera.updateMatrixWorld()
    return createViewSnapshot({ status: 'ready', width: 800, height: 600, dpr: 1, frame,
        worldToView: worldToViewOf(camera), projection: camera.projectionMatrix })
}

export function optics(ticks, record = true) {
    const score = `let A=(0,0,0)
let B=(100,0,0)
let P=(view.span(A.position,B.position),0,0)
let Q=(30000/view.z,0,0)
let measured=trace P
let computed=trace Q
wait 2`
    const { scheduler, actor, view, scene, trace, dispose } = drawing(score, { record })
    try {
        let notify, previous = cameraAt(300, 0)
        createViewPlug()({
            scheduler, mountAmbient: scheduler.ambients.mount, viewSnapshot: () => previous,
            onViewFrame: fn => { notify = fn }, arena: { add() {} },
        })
        view.seekTo(500)
        const points = ['P', 'Q'].map(name => actor.children.get(name))
        const cursor = trace && trace.read().total
        const readings = []
        for (const [i, z] of [150, 100, 300].entries()) {
            const next = cameraAt(z, i + 1)
            experience(scheduler)?.view(i + 1, null, false, previous, next, trace.read().total, 'desk', false)
            notify({ view: next })
            previous = next
            if (i === 2 || ticks & 1 << i) scheduler.tick(500)
            readings.push(points.map(p => Math.round(worldOf(p)[0])))
        }
        view.syncScene()
        assert.deepEqual(scheduler.errors, [])
        assert.ok(scheduler.isSettledThrough(500))
        const paths = points.map(p => {
            const [plot] = p.plots
            return actor.sheet.marks.get(plot.markKey).runs.map(run => run.map(([x]) => Math.round(x)))
        })
        const geometry = lines(scene).map(run => run.map(([x]) => Math.round(x)))
        assert.deepEqual(geometry.sort(), paths.flat().sort())
        const result = { readings, paths }
        if (!trace) return { result }
        const capture = trace.read()
        assert.deepEqual(capture.gaps, [])
        return { result, events: capture.events.filter(e => e.seq > cursor), targets: points.map(p => 'f' + p.id) }
    } finally { dispose() }
}
export function sweep() {
    const rows = [], masks = [0, 1, 2, 3]
    for (const source of ['pointer', 'drag', 'pose']) {
        for (const samples of source === 'pointer' ? masks : [3]) {
            for (const ticks of masks) for (const draws of masks) {
                const clock = { source, samples, ticks, draws }
                const { cuts, final, work } = rhythm(clock)
                assert.deepEqual(rhythm({ ...clock, record: false }).cuts, cuts)
                rows.push({ ...clock, ...work, ink: final.sheet, point: final.point })
            }
        }
    }
    return rows
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const rows = sweep()
    if (process.argv.includes('--json')) console.log(JSON.stringify(rows))
    else {
        console.log(rows.length, 'schedules · each repeated without the Observatory')
        console.table(rows.filter(r => r.draws === 0 && [0, 3].includes(r.ticks)).map(({ ink, point, ...row }) => ({
            ...row, ink: ink.flat().map(p => p.join(',')).join(' → ') || '∅',
        })))
        for (const ticks of [0, 1, 2, 3]) {
            const [span, depth] = optics(ticks).result.paths
            console.log('ticks', ticks, '· span', span.flat(), '· from depth', depth.flat())
        }
    }
}
