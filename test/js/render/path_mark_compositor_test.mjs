// A declared path reaches the SCREEN as the binding's own mark: one keyed object in the
// declaring frame's layer, replaced in place, retracted whole, and never deposited ink.
// (D055, id:path-accepted-places)
// Run: node --test test/js/render/path_mark_compositor_test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { buildWorld, fork, IDENT } from '../laws/harness.mjs'

function fixture(t, options = {}) {
    const scheduler = buildWorld({ trace: true, capacity: 512, strokeMax: 0, breathEvery: 1000,
        clock: () => 0, admit: ({ requested }) => ({ accepted: true, transform: requested }), ...options })
    const scene = new Group()
    const compositor = createCompositor(scheduler, {
        scene, camera: { position: new Vector3(0, 0, 1000) }, materials: createMaterialCache(),
        requestRender() {}, viewOffset: () => IDENT,
    }, { focus: createFocus(scheduler), createText: () => { throw Error('no labels in this fixture') } })
    t.after(() => compositor.dispose())
    return { scheduler, scene, compositor }
}

// A layer per ambient; the lines the picture actually shows live inside them.
const lines = (scene) => scene.children.flatMap((layer) => layer.children).filter((c) => c.isLine2)
const spanOf = (line) => {
    const start = line.geometry.getAttribute('instanceStart')
    const end = line.geometry.getAttribute('instanceEnd')
    const last = line.geometry.instanceCount - 1
    return [start.getX(0), start.getY(0), end.getX(last), end.getY(last)]
}

const loop = readFileSync(new URL('../../../scripts/play/rungs/pencil-loop.plang', import.meta.url), 'utf8')
const markLines = scene => lines(scene).filter(c => c.visible && !c._inkStroke && !c._ephemeralTip)

test('the pencil reveals just the current prefix without writing any of it on a refresh', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined, traceMax: 64 })
    const host = scheduler.hotSwapChild('host', fork('host', loop))
    compositor.advance(0)
    const tip = host.children.get('R')
    const revision = scheduler.motionRevision
    const recorded = () => scheduler.readScalar('looped').value.runs
    assert.deepEqual(markLines(scene), [])
    let mesh
    for (const ms of [93, 500, 1000, 1001, 1900, 3557, 3999]) {
        compositor.seekTo(ms)
        const visible = markLines(scene)
        assert.equal(visible.length, 1, 'one trace at ' + ms)
        mesh ??= visible[0]
        assert.ok(mesh === visible[0], 'the tip has one object across frames')
        const [ax, ay, x, y] = spanOf(mesh)
        assert.deepEqual([ax, ay], [128, 54])
        const p = scheduler.poseAt(tip, ms).position
        assert.ok(Math.hypot(x - p[0], y - p[1]) < 0.00002, 'tip follows R at ' + ms)
        assert.deepEqual(recorded(), [])
        assert.equal(scheduler.motionRevision, revision)
        assert.equal(compositor.visibleInkSegments().length, 1, 'only the driver is deposited ink or a turtle tip')
    }
    compositor.seekTo(4000)
    const [run] = recorded()
    const final = markLines(scene)
    assert.equal(final.length, 1)
    assert.equal(final[0].geometry.instanceCount, run.length - 1)
    assert.deepEqual(spanOf(final[0]), [128, 54, 128, 54])
    assert.ok(scheduler.done)
    assert.deepEqual(scheduler.errors, [])
})

test('a trace survives a jump without drawing its flight or joining the next stroke', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    scheduler.hotSwapChild('host', fork('host', `let P
trace P
as P do
  speed 10
  fw 10
  jmp 10
  fw 10
end`))
    compositor.advance(0)
    const show = ms => {
        compositor.seekTo(ms)
        return markLines(scene).map(spanOf).sort((a, b) => a[0] - b[0])
    }
    assert.deepEqual(show(500), [[0, 0, 5, 0]])
    assert.deepEqual(show(1500), [[0, 0, 10, 0]])
    assert.deepEqual(show(2500), [[0, 0, 10, 0], [20, 0, 25, 0]])
    assert.deepEqual(show(3000), [[0, 0, 10, 0], [20, 0, 30, 0]])
})

test('a cut exchanges the temporary curve for the same recorded prefix; retiring it clears both', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    const host = scheduler.hotSwapChild('host', fork('host', loop))
    compositor.advance(0)
    compositor.seekTo(773)
    const segments = line => {
        const start = line.geometry.getAttribute('instanceStart')
        const end = line.geometry.getAttribute('instanceEnd')
        return Array.from({ length: line.geometry.instanceCount }, (_, i) =>
            [start.getX(i), start.getY(i), end.getX(i), end.getY(i)])
    }
    const before = segments(markLines(scene)[0])
    const handle = host.children.get('Q')
    const release = scheduler.defer(handle)
    assert.ok(scheduler.cutEpochAt(handle, 773))
    compositor.flush()
    assert.deepEqual(markLines(scene).map(segments), [before])
    release({ armed: false })
    compositor.seekTo(1450)
    const pieces = markLines(scene).map(segments)
    assert.equal(pieces.length, 2)
    const recorded = pieces.find(line => line[0][0] === 128)
    assert.deepEqual(recorded, before)
    const tail = pieces.find(line => line !== recorded)
    assert.deepEqual(tail[0].slice(0, 2), before.at(-1).slice(2))
    scheduler.removeChild('host')
    compositor.flush()
    assert.deepEqual(markLines(scene), [])
})

test('two traces have independent live marks and release them with their bindings', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    scheduler.hotSwapChild('host', fork('host', `let paper
let P
let a = trace P paper
trace P paper
as P do
  speed 10
  fw 10
end
wait 0.5
let a = 0`))
    compositor.advance(0)
    compositor.seekTo(250)
    assert.deepEqual(markLines(scene).map(spanOf), [[0, 0, 2.5, 0], [0, 0, 2.5, 0]])
    compositor.seekTo(750)
    assert.deepEqual(markLines(scene).map(spanOf), [[0, 0, 7.5, 0]])
    compositor.seekTo(1000)
    assert.deepEqual(markLines(scene).map(spanOf), [[0, 0, 10, 0]])
    assert.deepEqual(scheduler.errors, [])
})

test('an anonymous pencil observes a mounted hand after the play has settled and retires with its paper', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    const p = scheduler.ambients.mount('pointer', { spatial: true })
    scheduler.hotSwapChild('host', fork('host', 'trace pointer'))
    compositor.advance(0)
    assert.equal(scheduler.done, true)
    for (const [i,x] of [1,2,null,4,5].entries()) {
        p.update(x === null ? false : { ...IDENT, position: [x,0,0] })
        compositor.advance(16 * (i + 1))
    }
    assert.deepEqual(markLines(scene).map(spanOf), [[1,0,2,0],[4,0,5,0]])
    scheduler.removeChild('host')
    compositor.flush()
    assert.equal(p.frame.plots.size, 0)
    assert.deepEqual(markLines(scene), [])
})

test('a moving lens has a live pencil prefix but no stroke of its own', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    scheduler.hotSwapChild('host', fork('host', `let ink = trace eye
as eye do
  speed 12
  fw 12
end`))
    compositor.advance(0)
    compositor.seekTo(500)
    const [tip] = markLines(scene)
    assert.equal(tip.geometry.getAttribute('instanceEnd').getZ(0), -6)
    assert.deepEqual(scheduler.readScalar('ink').value.runs, [])
    compositor.seekTo(1000)
    assert.equal(markLines(scene)[0].geometry.getAttribute('instanceEnd').getZ(0), -12)
    assert.equal(lines(scene).some(l => l._inkStroke), false)
})
test('a discrete coordinate shows each visited value at the transition, without adding a vertex to memory', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    scheduler.hotSwapChild('host', fork('host', `let M
let Q = (0,round(M.x),0)
let ink = trace Q
as M do
  speed 12
  fw 12
end`))
    const dots = () => markLines(scene).flatMap(({ geometry }) => {
        const start = geometry.getAttribute('instanceStart'), end = geometry.getAttribute('instanceEnd')
        return Array.from({ length: geometry.instanceCount }, (_, i) => {
            assert.equal(start.getY(i), end.getY(i))
            return start.getY(i)
        })
    })
    compositor.advance(0)
    compositor.seekTo(125)
    assert.deepEqual(dots(), [0,1,2])
    assert.deepEqual(scheduler.readScalar('ink').value.runs, [])
    compositor.seekTo(1000)
    assert.deepEqual(dots(), Array.from({length: 13}, (_, i) => i))
    assert.equal(scheduler.readScalar('ink').value.runs.flat().length, 13)
})
test('a gap in a reading stays open under the live tip, at a cut, and after landing', t => {
    for (const [pole, cut] of [[6, 500], [6.095, 507.95]]) {
        const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
        const host = scheduler.hotSwapChild('host', fork('host', `let M
let Q = (M.x,1/(M.x-${pole}),0)
let plotted = trace Q
as M do
  speed 12
  fw 12
end`))
        const edges = () => markLines(scene).flatMap(({ geometry }) => {
            const a = geometry.getAttribute('instanceStart'), b = geometry.getAttribute('instanceEnd')
            return Array.from({ length: geometry.instanceCount }, (_, i) =>
                [a.getX(i), a.getY(i), b.getX(i), b.getY(i)])
        })
        const check = () => {
            const lines = edges()
            assert.ok(lines.length > 1)
            assert.ok(lines.every(([,y,,v]) => y * v > 0), 'no edge crosses the pole')
            return lines
        }
        compositor.advance(0)
        compositor.seekTo(cut)
        const before = check()
        assert.deepEqual(scheduler.readScalar('plotted').value.runs, [])
        const m = host.children.get('M')
        const release = scheduler.defer(m)
        assert.ok(scheduler.cutEpochAt(m, cut))
        compositor.flush()
        assert.deepEqual(check(), before)
        release({ armed: false })
        compositor.seekTo(750)
        assert.ok(check().some(([,y]) => y > 0))
        compositor.seekTo(1001)
        check()
        assert.equal(scheduler.readScalar('plotted').value.runs.length, 2)
        assert.deepEqual(scheduler.errors, [])
    }
})
test('a borrowed coordinate draws a live prefix without publishing an intermediate placement', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    const host = scheduler.hotSwapChild('host', fork('host', `let M
let Q = (M.x,M.x^2,0)
let plotted = trace Q
as M do
  speed 12
  fw 12
end`))
    compositor.advance(0)
    const q = host.children.get('Q')
    const before = scheduler.motionRevision
    for (const ms of [250, 500, 750]) {
        compositor.seekTo(ms)
        const x = ms * 12 / 1000
        assert.deepEqual(markLines(scene).map(spanOf), [[0, 0, x, x * x]])
        assert.deepEqual(q.transform.deref().position, [0, 0, 0])
        assert.deepEqual(scheduler.readScalar('plotted').value.runs, [])
        assert.equal(scheduler.motionRevision, before)
    }
    compositor.seekTo(1000)
    assert.deepEqual(markLines(scene).map(spanOf), [[0, 0, 12, 144]])
    assert.deepEqual(q.transform.deref().position, [12, 144, 0])
})
test('a declared path is one keyed mark: visible, replaced in place, removed whole', (t) => {
    const { scheduler, scene, compositor } = fixture(t)
    const host = scheduler.hotSwapChild('H', fork('H', 'let rail = path((-6, 0, 0), (6, 0, 0))'))
    compositor.advance(0)
    assert.deepEqual(scheduler.errors, [])
    const first = lines(scene)
    assert.equal(first.length, 1, 'the declared segment is on screen')
    assert.deepEqual(spanOf(first[0]), [-6, 0, 6, 0])
    assert.deepEqual([...host.children.keys()], [], 'no walker was seated for a value')

    // The SAME frame re-declares the name: one object, newest shape, replaced in place.
    const same = fixture(t)
    same.scheduler.hotSwapChild('H', fork('H', [
        'let rail = path((-6, 0, 0), (6, 0, 0))',
        'let rail = path((-2, 3, 0), (2, 3, 0))',
    ].join('\n')))
    same.compositor.advance(0)
    const replaced = lines(same.scene)
    assert.equal(replaced.length, 1, 'a redefinition leaves only its latest mark')
    assert.deepEqual(spanOf(replaced[0]), [-2, 3, 2, 3], 'and the newest shape')

    // A re-seated frame is a new binding: exactly one mark, never two.
    scheduler.hotSwapChild('H', fork('H', 'let rail = path((-2, 3, 0), (2, 3, 0))'))
    compositor.advance(100)
    const second = lines(scene)
    assert.equal(second.length, 1, 'one mark across the re-seat')
    assert.deepEqual(spanOf(second[0]), [-2, 3, 2, 3])

    // The name stops naming a path: the mark leaves.
    scheduler.hotSwapChild('H', fork('H', 'let rail = 5'))
    compositor.advance(200)
    assert.deepEqual(lines(scene), [], 'the mark left with the binding')
})

test('a mark and a turtle\'s ink are separate: removing one leaves the other', (t) => {
    const { scheduler, scene, compositor } = fixture(t)
    scheduler.hotSwapChild('H', fork('H', 'let rail = path((-6, 0, 0), (6, 0, 0))'))
    scheduler.hotSwapChild('P', fork('P', 'fw 10'))
    compositor.advance(0)
    const inkBefore = lines(scene).length
    assert.ok(inkBefore >= 2, 'the mark and the stroke are both drawn')

    // Only the declaration's name goes; the turtle's stroke is untouched.
    scheduler.hotSwapChild('H', fork('H', 'let rail = 5'))
    compositor.advance(100)
    assert.equal(lines(scene).length, inkBefore - 1, 'exactly one object left, the mark')
})

test('disjoint runs draw as separate polylines, never one bridged line', (t) => {
    const { scheduler, scene, compositor } = fixture(t)
    scheduler.hotSwapChild('H', fork('H', [
        'as pen do', '  path (0, 0, 0) (4, 0, 0)', '  path (0, 2, 0) (4, 2, 0)', 'end',
        'let guide = pen.path',
    ].join('\n')))
    compositor.advance(0)
    assert.deepEqual(scheduler.errors, [])
    const drawn = lines(scene)
    // The pen's own ink plus the mark's two runs: three polylines, no bridge.
    const spans = drawn.map(spanOf)
    assert.ok(spans.some(([x0, y0, x1, y1]) => x0 === 0 && y0 === 0 && x1 === 4 && y1 === 0))
    assert.ok(spans.some(([x0, y0, x1, y1]) => x0 === 0 && y0 === 2 && x1 === 4 && y1 === 2))
    assert.ok(!spans.some(([x0, y0, x1, y1]) => y0 === 0 && y1 === 2),
        'no polyline joins the two runs')
})
