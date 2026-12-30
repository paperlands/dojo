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
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { SE3, AXIS_Z } from '../../../assets/js/turtling/se3.js'
import { distance, near } from '../laws/walk.mjs'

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
const segments = ({ geometry }) => {
    const a = geometry.getAttribute('instanceStart'), b = geometry.getAttribute('instanceEnd')
    return Array.from({ length: geometry.instanceCount }, (_, i) => [a.getX(i), a.getY(i), b.getX(i), b.getY(i)])
}

test('one finished lance rides the live head while the oath stays at departure', t => {
    const { scheduler, compositor } = fixture(t, { admit: undefined })
    const source = readFileSync(new URL('../../../scripts/play/rungs/the-lancers-triangle.plang', import.meta.url), 'utf8')
    const host = scheduler.hotSwapChild('host', fork('host', source))
    compositor.advance(0)
    const rider = host.children.get('rider')
    const spear = rider.children.get('spear')
    assert.equal(spear.done, true)
    for (const ms of [0,500,2999,3001,4500,7500,9000,10000]) {
        compositor.seekTo(ms)
        const pose = frameWorldTransform(rider, ms)
        const offset = pose.rotation.rotateVec(40,0,0)
        const tip = pose.position.map((x,i) => x + offset[i])
        const ink = compositor.visibleInkSegments()
        const lance = ink.filter(([a,b]) => Math.abs(distance(a,b) - 40) < 1e-8)
        assert.equal(lance.length, 1)
        near(lance[0][0], pose.position)
        near(lance[0][1], tip)
        near(frameWorldTransform(spear,ms).position, tip)
        const layer = compositor.probeLayers().find(l => l.id === spear.id)
        near(layer.group.pos, pose.position)
        assert.equal(layer.trailRuns, 1)
        assert.equal(spear.runIncarnation, 1)
        assert.ok(ink.some(([a,b]) => distance(a,[0,0,100]) < 1e-8 && distance(b,[45,0,100]) < 1e-8))
    }
    near(frameWorldTransform(spear).position, [0,-40,100])
    assert.ok(scheduler.done)
    assert.deepEqual(scheduler.errors, [])
})
test('the wrist carries the tangent through three turns while the other arm reaches inward', t => {
    const { scheduler, compositor } = fixture(t, { admit: undefined })
    const score = readFileSync(new URL('../../../scripts/play/rungs/the-lancers-heart.plang', import.meta.url), 'utf8')
    const host = scheduler.hotSwapChild('host', fork('host', score))
    compositor.advance(0)
    const rider = host.children.get('rider')
    const spear = rider.children.get('wrist').children.get('spear')
    const needle = rider.children.get('arm').children.get('needle')
    const [tip] = needle.plots
    const R = 200/Math.PI
    for (const ms of [0,1250,2250,3000,3500,4000,5250,6500,7250,8500,10000]) {
        compositor.seekTo(ms)
        const p = frameWorldTransform(rider, ms).position
        const reach = 15 + Math.max(0, Math.min(30, (ms-1000)/200))
        const end = p.map(x => x*(1-reach/R))
        near(frameWorldTransform(needle, ms).position, end)
        const ink = compositor.visibleInkSegments()
        const contains = (a,b) => ink.some(([x,y]) => distance(a,x)<1e-5 && distance(b,y)<1e-5)
        assert.ok(contains([R,0,0],[R,0,-30]))
        assert.ok(contains(p,p.map(x => x*(1-15/R))), 'first stroke at '+ms)
        assert.ok(contains(p,frameWorldTransform(spear,ms).position))
        if (ms > 1000 && ms < 7000) near(tip.previewOnPaper(ms).at(-1), end)
    }
    near(frameWorldTransform(spear).position,[R,-24,0])
    const [line] = tip.read().runs
    near(line[0],[R-15,0,0])
    near(line.at(-1),[R-45,0,0])
    assert.deepEqual(scheduler.errors, [])
})
test('one gold segment stands still through the linked corner, a hold, and its remaining sweep', t => {
    const { scheduler, compositor } = fixture(t, { admit: undefined })
    const source = readFileSync(new URL('../../../scripts/play/rungs/the-lancers-wrist.plang', import.meta.url), 'utf8')
    const host = scheduler.hotSwapChild('host', fork('host', source))
    compositor.advance(0)
    const rider = host.children.get('rider')
    const wrist = rider.children.get('wrist')
    const gold = (ms, base, tip) => {
        compositor.seekTo(ms)
        const lines = compositor.visibleInkSegments().filter(([a,b]) => Math.abs(distance(a,b)-35) < 1e-8)
        assert.equal(lines.length, 1)
        near(lines[0][0], base)
        near(lines[0][1], tip)
    }
    const R = 180/Math.PI
    gold(1327, [R,0,0], [R,0,-35])
    const release = scheduler.defer(wrist)
    assert.ok(scheduler.cutEpochAt(wrist,1327))
    gold(2327, [R,0,0], [R,0,-35])
    release({ armed: true })
    gold(2700, [R,0,0], [R,0,-35])
    gold(7100, [0,0,R], [0,-35,R])
    assert.deepEqual(scheduler.errors, [])
})
test('the rider sheet receives the first child stroke before the rider begins walking', t => {
    for (const sheet of ['me','rider']) {
        const { scheduler, compositor } = fixture(t, { admit: undefined, capacity: 1 })
        const page = readFileSync(new URL('../../../scripts/play/rungs/the-lancers-triangle.plang', import.meta.url), 'utf8')
        scheduler.hotSwapChild('host', fork('host', page.replace('oath world','oath '+sheet)))
        compositor.advance(0)
        compositor.seekTo(9000)
        const ink = compositor.visibleInkSegments()
        assert.equal(ink.filter(([a,b]) => distance(a,[0,0,100]) < 1e-8 && distance(b,[45,0,100]) < 1e-8).length,1)
        assert.deepEqual(scheduler.errors,[])
    }
})

test('the live trace and its landed meshes show two strokes, never the carrier jump', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    const page = readFileSync(new URL('../../../scripts/play/rungs/missing-bridge.plang', import.meta.url), 'utf8')
    scheduler.hotSwapChild('host', fork('host', page))
    compositor.advance(0)
    for (const ms of [3000,4500]) {
        compositor.seekTo(ms)
        const strokes = markLines(scene).flatMap(segments)
        assert.deepEqual(strokes, [[-120,-40,0,-40],[0,40,ms === 3000 ? 30 : 120,40]])
    }
})

test('two papers: the nib carries a line while the other paper keeps the spiral', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined, traceMax: 512 })
    const source = readFileSync(new URL('../../../scripts/play/rungs/two-papers.plang', import.meta.url), 'utf8')
    const host = scheduler.hotSwapChild('host', fork('host', source))
    compositor.advance(0)
    for (const ms of [1500,2000,3100,5000,7250,8999]) {
        compositor.seekTo(ms)
        const [line] = markLines(scene)
        const [a,b,x,y] = spanOf(line)
        near([a,b,0],[35,0,0])
        const nib = frameWorldTransform(host.children.get('wheel').children.get('nib'),ms)
        assert.ok(distance([x,y,0],nib.position) < 1e-5)
        assert.deepEqual(scheduler.readScalar('spiral').value.runs,[])
    }
    compositor.seekTo(9000)
    const [run] = scheduler.readScalar('spiral').value.runs
    assert.ok(run.length > 90)
    let winding = 0
    for (let i = 1; i < run.length; i++) {
        const [x,y] = run[i-1], [a,b] = run[i]
        winding += Math.atan2(x*b-y*a,x*a+y*b)
    }
    assert.ok(Math.abs(winding + 4*Math.PI) < 1e-8)
    compositor.seekTo(11000)
    const [continued] = scheduler.readScalar('spiral').value.runs
    assert.deepEqual(continued.slice(0,run.length),run)
    near(continued.at(-1),[0,115,0])
    assert.ok(continued.length > run.length)
    assert.deepEqual(spanOf(markLines(scene)[0]),[35,0,0,115])
    const [ink] = compositor.visibleInkSegments()
    near(ink[0],[0,35,0])
    near(ink[1],[0,115,0])
    assert.deepEqual(scheduler.errors,[])
})
test('inline construction has no mark; naming it mounts one path in the rotated chart', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    const origin = SE3.rotateLocal({ rotation:IDENT.rotation, position:[10,30,0] },AXIS_Z,90)
    const host = scheduler.hotSwapChild('host',fork('host',`let H
fn level(t) (t,H.y)
let X = intersect(path(level,0..20),path((10,-50),(10,50)))
let ink = path(level,0..20)`,origin))
    compositor.advance(0)
    assert.deepEqual(scheduler.errors,[])
    assert.equal(markLines(scene).length,1)
    near(spanOf(markLines(scene)[0]),[0,10,0,-10])
    near(frameWorldTransform(host.children.get('X')).position,[10,30,0])
    assert.deepEqual(scheduler.readScalar('ink').value.runs,[[[0,30,0],[20,30,0]]])
})
test('independent scores coexist; a hand revises just one mark', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    const host = scheduler.hotSwapChild('host',fork('host',`let hand
fn bass(t) (t,20)
fn alto(t) (t,40)
fn solo(t) (t,hand.x)
let beats = 0..60
let low = path(bass,beats)
let high = path(alto,beats)
let score = path(solo,beats)`))
    compositor.advance(0)
    const heights = () => markLines(scene).map(l=>spanOf(l)[1]).sort((a,b)=>a-b)
    assert.deepEqual(heights(),[0,20,40])
    const pose = { rotation:IDENT.rotation, position:[30,0,0] }
    assert.equal(scheduler.requestMotion(host.children.get('hand'),pose,scheduler.motionRevision).kind,'accept')
    compositor.advance(1)
    assert.deepEqual(heights(),[20,30,40])
    scheduler.removeChild('host')
    compositor.advance(2)
    assert.deepEqual(heights(),[])
})
test('a sweep uses the requested receiving chart, and retracts only while its bound has no value', t => {
    const { scheduler, scene, compositor } = fixture(t, { admit: undefined })
    const host = scheduler.hotSwapChild('host',fork('host',`let hand
jmpto 30 0
let sheet
jmpto 5 0
as player sheet do
  fn bar(t) (t,7)
  let ink = path(bar,0..(20/(1-hand.x)))
end`))
    compositor.advance(0)
    assert.deepEqual(scheduler.errors,[])
    const sheet = host.children.get('sheet')
    assert.equal(sheet.papers.size,1)
    assert.deepEqual(markLines(scene).map(spanOf),[[-30,7,-10,7]])
    const play = (x,t) => {
        const pose = { rotation:IDENT.rotation, position:[x,0,0] }
        assert.equal(scheduler.requestMotion(host.children.get('hand'),pose,scheduler.motionRevision).kind,'accept')
        compositor.advance(t)
    }
    play(1,1)
    assert.deepEqual(markLines(scene),[])
    assert.equal(sheet.papers.size,1)
    play(0,2)
    assert.deepEqual(markLines(scene).map(spanOf),[[-30,7,-10,7]])
})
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
        const edges = () => markLines(scene).flatMap(segments)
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
