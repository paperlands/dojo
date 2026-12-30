import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { frameWorldTransform, takeSync } from '../../../assets/js/turtling/scheduler.js'
import { walk, near } from './walk.mjs'

const paper = readFileSync(new URL('../../../scripts/play/rungs/find-the-nib.plang', import.meta.url),'utf8')

function marks(w,t) {
    w.advance(t)
    const projected = w.s.projectDisplayAt(t).get(w.host)
    const changes = [...takeSync(w.host), ...(projected?.values() ?? [])]
    return new Map(changes.filter(m => m.type === 'pathmark').map(m => [m.name, m.runs]))
}

test('a carried pin, a moving bar and its blend agree throughout the turn, not just on arrival', () => {
    const w = walk(paper, { breathEvery:0 })
    const a = w.point('armA'), b = w.point('armB')
    const nib = a.children.get('rider').children.get('link').children.get('nib')
    w.move('dial',-40,-120)
    const initial = marks(w,0)
    const revision = w.s.motionRevision
    for (const t of [500,1000,1375,3000,5000,7999,8000]) {
        const events = marks(w,t)
        const visible = t < 8000 ? events : new Map([...w.host.sheet.marks.values()].map(m => [m.name,m.runs]))
        const [p,q] = visible.get('bar')[0]
        near(p,frameWorldTransform(a.children.get('pin'),t).position)
        near(q,frameWorldTransform(b.children.get('pin'),t).position)
        const [left,right] = visible.get('marker')[0]
        near(left.map((v,i) => (v+right[i])/2),frameWorldTransform(nib,t).position)
        if (t < 8000) {
            assert.deepEqual([...events.keys()].sort(),['bar','marker'])
            assert.equal(w.s.motionRevision,revision)
        } else {
            assert.equal(events.has('bar'), false)
            assert.deepEqual(visible.get('bar'),initial.get('bar'))
        }
    }
    const [wheel,floor] = [...nib.plots].map(trace => trace.read().runs[0])
    assert.ok(wheel.length>100 && floor.length>100)
    for (const [x,y] of wheel) assert.ok(Math.abs(Math.hypot(x-67.5,y)-15)<1e-7)
    assert.ok(floor.some(([x]) => x < -40))
})

test('the moving placement of a stationary child matters even when its own head is at rest', () => {
    const w = walk(`as wheel do
  as pin do
    jmp 30
  end
  let spoke = path((0,0),pin.position)
  turnSpeed 90
  lt 90
end`)
    const wheel = w.point('wheel')
    w.advance(0)
    w.advance(500)
    assert.ok(!wheel.children.get('pin').inFlight)
    const mark = [...w.s.projectDisplayAt().get(wheel).values()].find(m => m.name === 'spoke')
    near(mark.runs[0][1],[30/Math.sqrt(2),30/Math.sqrt(2),0])
})

test('a moving point redraws a path through a scalar without publishing a derived position', () => {
    const w = walk(`let A
let d = A.x
let B = (d,10)
let ink = path((0,0),(d,10))
as A do
  speed 50
  fw 50
end`)
    marks(w,0)
    for (const t of [250,500,750]) {
        near(marks(w,t).get('ink')[0][1],[t/20,10,0])
        near(frameWorldTransform(w.point('B'),t).position,[0,10,0])
    }
    near(marks(w,1000).get('ink')[0][1],[50,10,0])
})
