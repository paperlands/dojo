import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { paper } from '../../../scripts/play/challenges/which-turn.mjs'
import { createClearance } from '../../../assets/js/turtling/clearance.js'
import { makeLiveWalkLampCue } from '../../../assets/js/turtling/play_cue_paint.js'
import { preparePointRead } from '../../../assets/js/turtling/laws/point_state.js'
import { worldOf } from '../laws/harness.mjs'
import { near } from '../laws/walk.mjs'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const threads = rung('crossed-threads')
const pair = (w, a, b) => w.observe([{ line: w.select(a).line, endLine: w.select(b).line }])
const beads = observer => (observer.read().anchors ?? []).map(a => a.position)

test('same four arrows, different answer: two threads cross or have one shared middle', () => {
    const loose = paper(threads), tied = paper(threads.replace('bisect c q d', 'bisect c p d'))
    const inspect = w => pair(w, 'bisect a p b', 'bisect c ')
    const free = inspect(loose), knot = inspect(tied)
    assert.equal(knot.read().spans.length, 4)
    assert.deepEqual(free.read().spans, knot.read().spans)
    assert.deepEqual(beads(free), [])
    assert.deepEqual(beads(knot), [[0,0,0]])
    for (const single of ['bisect a p b', 'let m.position', 'def cross', 'let threads =']) {
        assert.deepEqual(beads(tied.select(single)), [])
    }
    const middle = tied.point('threads').children.get('p')
    assert.equal(preparePointRead(tied.s)(middle).interaction.offered, false)
    const old = worldOf(loose.point('C'))
    for (const w of [loose,tied]) w.pull('B', 100, 85)
    near(worldOf(loose.point('C')), old)
    assert.notDeepEqual(worldOf(tied.point('C')), old)
    near(beads(knot)[0], worldOf(middle))
    assert.deepEqual(beads(free), [])
    tied.s.removeChild('host')
    assert.equal(knot.read(), null)
})

test('one observer shares its selection across paints; ambiguous provenance withdraws the joint', () => {
    const w = paper(threads.replace('bisect c q d', 'bisect c p d'))
    const knot = pair(w, 'bisect a p b', 'bisect c ')
    const { active } = w.s.laws
    let visits = 0
    w.s.laws.active = () => { visits++; return active() }
    const { provenance } = knot.read()
    for (let i = 0; i < 10; i++) knot.read({ includeSegments: i % 2 === 0 })
    assert.equal(visits, 1)
    for (let i = 0; provenance.size < provenance.capacity; i++) provenance.intern(0, 1000 + i)
    assert.equal(beads(knot).length, 1)
    provenance.intern(0, 100000)
    assert.equal(provenance.overflowed, true)
    assert.deepEqual(beads(knot), [])
})

test('the two walks share pegs; adjacent steps share a separate joint inside each walk', () => {
    const w = paper(rung('one-peg'))
    const [first, next, last, closed, open] = ['step p a q','step q b r','step r c s','let closed =','let open =']
        .map(line => w.select(line).line)
    const walks = w.observe([closed, open]), steps = w.observe([first, next])
    assert.deepEqual(beads(w.observe([first, last])), [])
    assert.deepEqual(beads(w.observe([closed, first])), [])
    assert.deepEqual(beads(w.select('def through')), [])
    for (const move of [['X',100,40], ['X',125,65], ['B',-110,30]]) {
        w.pull(...move)
        const copy = w.point('copy')
        const at = name => worldOf(copy.children.get(name))
        const joints = ['closed','open'].map(name => worldOf(copy.children.get(name).children.get('q')))
        assert.deepEqual(beads(walks), ['P','Q','R'].map(at))
        assert.deepEqual(beads(steps), joints)
        assert.equal(beads(w.observe([first,next,closed,open])).length, 5)
    }
})

const bridge = `def bridge a b c d e k do
  let p
  let p.position-a.position = b.position-p.position
  let d.position-c.position = k*(p.position-e.position)
end
jmpto -20 0
let A
jmpto 20 0
let B
jmpto 60 0
let C
jmpto 80 0
let D
jmpto -40 0
let E
jmpto 45 0
let K
jmpto 0 0
let arch = bridge A B C D E (K.x/90)`

test('a mention remains inspectable while its contribution vanishes and returns', () => {
    const w = paper(bridge)
    const both = w.observe([3,4]), spot = w.select('let d.position', 'p.position')
    for (const x of [45,0,-45,0,90]) {
        w.pull('K',x,0)
        assert.equal(beads(spot).length, 1)
        assert.equal(both.read().spans.length, 4)
        assert.equal(beads(both).length, x === 0 ? 0 : 1)
    }
    const zero = paper(bridge.replace('k*(p.position-e.position)', 'p.position-p.position'))
    assert.deepEqual(beads(zero.observe([3,4])), [])
})

test('a bead yields to a public pin at paint time without changing the question', () => {
    const w = paper(rung('the-seam'))
    const joint = pair(w, 'turn r d t','seam start t o g')
    const revision = w.s.motionRevision, clearance = createClearance()
    const lamp = makeLiveWalkLampCue({ read: () => joint.read({ includeSegments: false }), reducedMotion: true })
    const centers = []
    const paint = () => lamp.paint({ now: 0, clearance, gpuStrokesActive: true, palette: { light: false },
        projectPoint: p => p.slice(0,2), project: (a,b) => [a.slice(0,2), b.slice(0,2)],
        sink: { strokePolyline() {}, fillDisc(p, r, {paint}) { if (!paint.radial) centers.push(p) } } })
    const [x,y] = worldOf(w.point('X'))
    const prior = joint.read()
    assert.deepEqual(beads(joint), [[x,y,0]])
    clearance.reserveCircle({x,y,r:6,kind:'pin'})
    paint()
    assert.deepEqual(centers, [])
    clearance.reset()
    paint()
    assert.deepEqual(centers, [[x,y]])
    assert.equal(joint.read(), prior)
    assert.equal(w.s.motionRevision, revision)
})
