import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { distance, walk, near } from './walk.mjs'
import { frameWorldTransform } from '../../../assets/js/turtling/frame_tree.js'

function wheel({ wait = 0, turn = 360, paced = true, copy = true, child = '' } = {}) {
    const w = walk(`as wheel do
  as nib do
    jmp 10
    ${wait ? 'wait '+wait : ''}
    ${child}
  end
  wait 0.2
  trace nib world
  trace nib nib
  ${copy ? 'let tip = (nib.x,nib.y,0)\n  trace tip world' : ''}
  wait 0.3
  ${paced ? 'turnSpeed 90' : ''}
  lt ${turn}
end`)
    w.advance(200)
    const axle = w.point('wheel')
    const nib = axle.children.get('nib')
    const [ground, own] = nib.plots
    const image = copy && [...axle.children.get('tip').plots][0]
    return { ...w, nib, ground, own, image }
}

test('three papers: one straight walk, a spiral on the cart, a different track on the floor', () => {
    const source = readFileSync(new URL('../../../scripts/play/rungs/three-papers.plang', import.meta.url),'utf8')
    const w = walk(source)
    const wheel = w.point('cart').children.get('wheel')
    const nib = wheel.children.get('nib')
    const [ground,cart] = nib.plots
    w.advance(2000)
    near(ground.previewOnPaper(2000).at(-1),[-60,35,0])
    near(cart.previewOnPaper(2000).at(-1),[0,35,0])
    w.advance(5000)
    const [blue] = ground.read().runs, [gold] = cart.read().runs
    near(blue[0],[-80,0,0])
    near(gold[0],[80,0,0])
    near(blue.at(-1),[140,0,0])
    near(gold.at(-1),[140,0,0])
    w.advance(7000)
    const [trail] = ground.read().runs, [moved] = cart.read().runs
    assert.deepEqual(trail.slice(0,blue.length),blue)
    near(trail.at(-1),[180,0,0])
    assert.equal(moved.length,gold.length)
    for (const [i,[x,y,z]] of gold.entries()) near(moved[i],[x+40,y,z])
    w.s.removeChild('host')
    assert.equal(wheel.carriedPlots.size,0)
    assert.equal(ground.plots.size,0)
})

test('the second dancer walks the first dancer’s observed curve without inheriting its joints', () => {
    const source = readFileSync(new URL('../../../scripts/play/rungs/ribbon.plang', import.meta.url),'utf8')
    const w = walk(source)
    w.advance(5000)
    const [track] = w.s.readScalar('track').value.runs
    near(track[0],[90,0,0])
    near(track.at(-1),track[0])
    for (const sign of [-1,1]) {
        assert.ok(track.some(([x,y]) => Math.hypot(x+45,y-sign*45*Math.sqrt(3))<1e-8))
    }
    for (let t=5500;t<=12000;t+=100) {
        w.advance(t)
        const tip = frameWorldTransform(w.point('friend'),t).position
        assert.ok(track.some((p,i) => {
            if (!i) return false
            const q = track[i-1]
            return Math.abs(distance(p,tip)+distance(q,tip)-distance(p,q))<1e-7
        }))
    }
    assert.ok(w.s.done)
    near(frameWorldTransform(w.point('friend')).position,[90,0,0])
})

test('an idle tip and its coordinate reading make the same arc, waiting or finished', () => {
    for (const turn of [180,360]) for (const paced of [true,false]) for (const wait of [0,1,6]) {
        const w = wheel({turn, paced, wait})
        w.advance(1500)
        if (paced) {
            near(frameWorldTransform(w.nib,1500).position,[0,10,0])
            for (const trace of [w.ground,w.image]) {
                near(trace.previewOnPaper(1500).at(-1),[0,10,0])
                assert.equal(trace.builder.pointCount,0)
            }
        }
        w.advance(6500)
        for (const trace of [w.ground,w.image]) {
            const runs = trace.read().runs
            assert.equal(runs.length,1)
            const [arc] = runs
            assert.ok(arc.length >= 24)
            near(arc[0],[10,0,0])
            near(arc.at(-1),[turn === 180 ? -10 : 10,0,0])
            assert.ok(arc.some(p => p[1] > 9.99))
            for (const p of arc) assert.ok(Math.abs(Math.hypot(...p)-10) < 1e-8)
        }
        assert.deepEqual(w.own.read().runs,[])
    }
})

test('a trace alone observes the actual turn, even without a point equation', () => {
    for (const paced of [true,false]) {
        const w = wheel({copy:false, paced})
        w.advance(4500)
        const [circle] = w.ground.read().runs
        assert.ok(circle?.some(p => p[0] < -9.99))
        near(circle[0],circle.at(-1))
    }
})

test('one pencil can rest, extend, and rest again within one turn', () => {
    const w = wheel({wait:1.5, child:'speed 10\n    fw 10', copy:false})
    w.advance(4500)
    const [line,...more] = w.ground.read().runs
    assert.equal(more.length,0)
    near(line[0],[10,0,0])
    near(line.at(-1),[20,0,0])
    for (const [x,y] of [[0,10],[-20,0],[0,-20]]) assert.ok(line.some(([a,b]) => Math.hypot(x-a,y-b)<1e-8))
    assert.deepEqual(w.own.builder.materializeRuns(),[[[10,0,0],[20,0,0]]])
})

test('a step or jump during a turn starts at the current bearing, never the old one', () => {
    for (const child of ['fw 10','jmp 10']) {
        const w = wheel({wait:1.5,turn:180,child,copy:false})
        w.advance(2500)
        const runs = w.ground.read().runs
        assert.equal(runs.length, child === 'fw 10' ? 1 : 2)
        const points = runs.flat()
        near(points[0],[10,0,0])
        near(points.at(-1),[-20,0,0])
        const middle = points.filter(p => Math.abs(p[0])<1e-8)
        assert.equal(middle.length,2)
        near(middle[0],[0,10,0])
        near(middle[1],[0,20,0])
    }
})

test('a turning joint has a moving centre but its counterturned child keeps a fixed bearing', () => {
    for (const pace of ['', 'turnSpeed 90']) {
        const w = walk(`as wheel do
  as hand do
    jmp 15
    as finger do
      jmp 10
    end
  end
  wait 0.1
  trace hand world
  trace finger world
  let hand.turn = -my.turn
  ${pace}
  lt 360
end`)
        w.advance(4100)
        const hand = w.point('wheel').children.get('hand')
        for (const [part, offset] of [[hand,0],[hand.children.get('finger'),10]]) {
            const [trace] = part.plots
            const [circle] = trace.read().runs
            assert.ok(circle?.length >= 48)
            for (const [x,y] of circle) assert.ok(Math.abs(Math.hypot(x-offset,y)-15)<1e-8)
        }
    }
})

test('a late observer takes only the remaining arc; a split does not repeat it', () => {
    for (const cut of [false,true]) {
        const w = walk(`as wheel do
  as nib do
    jmp 10
  end
  turnSpeed 90
  lt 360
end
wait 1
trace nib world`)
        w.advance(2000)
        if (cut) w.cut('wheel',2000)({armed:false})
        w.advance(4100)
        const [trace] = w.point('wheel').children.get('nib').plots
        const [arc,...more] = trace.read().runs
        assert.equal(more.length,0)
        near(arc[0],[0,10,0])
        near(arc.at(-1),[10,0,0])
        for (const [x,y] of arc) assert.ok(x < 1e-8 || y < 1e-8)
        assert.equal(arc.filter(([x]) => x < -9.99999).length,1)
    }
})

test('jumps do not draw, and a subsequent arc carries both position and bearing', () => {
    for (const pace of ['', 'speed 10']) {
        const w = walk(`as wheel do
  as nib do
    jmp 10
    trace me world
  end
  ${pace}
  jmp 20
  arc (20/pi) 180
end`)
        w.advance(4500)
        const [trace] = w.point('wheel').children.get('nib').plots
        const [arc] = trace.read().runs
        near(arc[0],[30,0,0])
        near(arc.at(-1),[10,40/Math.PI,0])
        assert.ok(arc.length >= 24)
    }
})
