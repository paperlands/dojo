import test from 'node:test'
import assert from 'node:assert/strict'
import { walkInside, walk, near, distance } from './walk.mjs'
import { worldTransform } from '../../../assets/js/turtling/frame_tree.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { walkRunsAt } from '../../../assets/js/turtling/trace_evidence.js'
import { tracePoints } from '../../../assets/js/turtling/trace_builder.js'

const polar = (radius, degrees) => {
    const a = degrees * Math.PI / 180
    return [radius * Math.cos(a), radius * Math.sin(a), 0]
}
const direction = (t, start, sweep) => -Math.min(sweep, Math.max(0, (t-start)*0.09))
const spiral = (start, travel, sweep) => t => polar(35 + (t-travel)/100, direction(t,start,sweep))
const contains = (points, expected) => assert.ok(points.some(p => distance(p,expected) < 1e-8), `missing ${expected}`)

function experiment({ turn = 'rt 180', start = 300, travel = 300, move = 'fw 20', fixed = false } = {}) {
    const w = walkInside(`as nib${fixed ? ' me' : ''} do
  jmp 35
  wait ${travel/1000}
  speed 10
  ${move}
end
wait 0.1
let Q=(nib.x,nib.y,nib.z)
let ink=trace nib
let own=trace nib nib
let copy=trace Q
wait ${(start-100)/1000}
turnSpeed 90
${turn}`)
    w.advance(100)
    const nib = w.point('nib')
    const [paper, own] = nib.plots
    const [copy] = w.point('Q').plots
    return { ...w, nib, paper, own, copy }
}

test('the Lancer draws the spear once; both ends ride even after the last summons', () => {
    for (const repeat of [false,true]) {
        const spear = 'as spear do\n  fw 5\nend'
        const w = walk(`as rider do
  ${repeat ? '' : spear}
  loop 3 do
    jmp 10
    ${repeat ? spear : ''}
    wait 1
  end
  lt 90
  jmp 10
end`)
        const rider = w.point('rider'), tip = rider.children.get('spear')
        for (let i=0; i<3; i++) {
            w.advance(1000*i)
            near(worldTransform(tip).position,[10*(i+1),0,0])
            near(SE3.apply(worldTransform(tip),[5,0,0]),[10*(i+1)+5,0,0])
        }
        w.advance(3000)
        near(worldTransform(tip).position,[30,10,0])
        near(SE3.apply(worldTransform(tip),[5,0,0]),[30,15,0])
        assert.equal(tip.runIncarnation,repeat ? 3 : 1)
    }
})
test('page siblings are independent; only fresh parts of a rider travel with it', () => {
    const w = walk(`as rider do
  let peg
  as peg do
    fw 2
  end
  as wrist do
    jmp 3
    as spear do
      fw 5
    end
  end
  as mark world do
    fw 7
  end
  wait 1
  jmp 10
  lt 90
end
jmp 100
as friend do
  fw 1
end`)
    w.advance(1000)
    const rider = w.point('rider')
    const wrist = rider.children.get('wrist')
    near(worldTransform(wrist).position,[10,0,0])
    near(worldTransform(wrist.children.get('spear')).position,[10,3,0])
    near(worldTransform(rider.children.get('peg')).position,[0,0,0])
    near(worldTransform(rider.children.get('mark')).position,[0,0,0])
    near(worldTransform(w.point('friend')).position,[100,0,0])
})

test('a nested pen keeps the square on its own sheet while the carrier walks', () => {
    const w = walk(`as carrier do
  as pen do
    trace me
    speed 10
    loop 4 do
      fw 10
      rt 90
    end
  end
  speed 5
  fw 40
end`,{trace:true})
    for (let i=1; i<=8; i++) w.advance(1000*i)
    const pen = w.point('carrier').children.get('pen')
    const [trace] = pen.plots
    const square = [[0,0,0],[10,0,0],[10,-10,0],[0,-10,0],[0,0,0]]
    assert.deepEqual(trace.builder.materializeRuns(),[square])
    assert.deepEqual(trace.read().runs,[square.map(([x,y,z]) => [40+x,y,z])])
})
test('one nib, two papers: a spiral here, a straight line there, no publication by preview', () => {
    const w = experiment()
    w.advance(1300)
    const revision = w.s.motionRevision
    const expected = spiral(300,300,180)
    for (const t of [1300,527,1300]) {
        const preview = w.paper.previewOnPaper(t)
        near(preview[0], expected(300))
        near(preview.at(-1), expected(t))
        near(w.copy.preview(t).at(-1), expected(t))
        assert.equal(w.own.preview(t).length, 2)
        for (const trace of [w.paper,w.own,w.copy]) assert.equal(trace.builder.pointCount,0)
    }
    assert.equal(w.s.motionRevision, revision)
    w.advance(2300)
    const [line] = w.paper.read().runs
    assert.ok(line.length > 20)
    near(line[0], expected(300))
    near(line.at(-1), expected(2300))
    contains(line, expected(1300))
    for (const p of line) near(p, expected(300+(Math.hypot(...p)-35)*100))
    assert.equal(w.own.builder.pointCount,2)
    const [image] = w.copy.read().runs
    contains(image, expected(1300))
    assert.equal(w.nib.runIncarnation, 1)
})

test('copying the nib into a point does not freeze the paper at the end of the trip', () => {
    for (const fixed of [false,true]) {
        const w = walkInside(`as nib${fixed ? ' me' : ''} do
  jmp 35
  wait 0.3
  speed 10
  fw 20
end
as sheet do
end
wait 0.1
let Q=(nib.x,nib.y,0)
let direct=trace nib sheet
let copy=trace Q sheet
wait 0.2
turnSpeed 90
rt 180`)
        w.advance(1300)
        const copy = [...w.point('Q').plots][0]
        const expected = t => polar(35+(t-300)/100, fixed ? (t-300)*0.09 : 0)
        near(copy.previewOnPaper(1300)[0],expected(300))
        near(copy.previewOnPaper(1300).at(-1),expected(1300))
        w.advance(2300)
        for (const target of ['nib','Q']) {
            const [trace] = w.point(target).plots
            const [line] = trace.builder.materializeRuns()
            near(line[0],expected(300))
            near(line.at(-1),expected(2300))
            for (const p of line) near(p, expected(300+(Math.hypot(...p)-35)*100))
        }
    }
})
test('the paper has its own clock; a moving sheet cannot draw for a stationary nib', () => {
    const w = walkInside(`as sheet do
end
as nib me do
  jmp 35
  wait 0.3
  speed 10
  fw 20
end
wait 0.1
let here=trace nib sheet
let still=trace nib
wait 0.2
turnSpeed 90
rt 180
rt 90`)
    w.advance(1300)
    const [moving,still] = w.point('nib').plots
    const preview = moving.previewOnPaper(1300)
    near(preview.at(-1),[0,45,0])
    near(preview[0],[35,0,0])
    w.advance(2300)
    const points = moving.builder.materializeRuns()[0]
    contains(points, [0,45,0])
    near(points.at(-1),[-55,0,0])
    assert.equal(still.builder.pointCount,2)
    const old = moving.read()
    w.advance(3300)
    assert.equal(moving.builder.pointCount,points.length)
    near(old.runs[0][0],[-35,0,0])
    near(moving.read().runs[0][0],SE3.apply(worldTransform(w.point('sheet')),[35,0,0]))
})

test('different starts, endings and tick partitions agree with the same two clocks', () => {
    for (const start of [300,800,1900]) for (const travel of [300,800]) for (const sweep of [90,180,360]) {
        const paths = []
        const at = spiral(start,travel,sweep)
        for (const fine of [false,true]) {
            const w = experiment({start,travel,turn:`rt ${sweep}`})
            if (fine) for (let t=120; t<6000; t+=93) w.advance(t)
            w.advance(6000)
            const [line] = w.paper.read().runs
            const begin = Math.min(start,travel), end = Math.max(travel+2000,start+sweep/0.09)
            const position = t => polar(35+Math.min(20,Math.max(0,(t-travel)/100)), direction(t,start,sweep))
            near(line[0],position(begin))
            near(line.at(-1),position(end))
            for (const point of line) {
                const r = Math.hypot(...point)
                if (r > 35+1e-8 && r < 55-1e-8) near(point,at(travel+100*(r-35)))
                else assert.ok(Math.abs(r-35)<1e-8 || Math.abs(r-55)<1e-8)
            }
            for (const t of [start,travel,travel+2000,start+sweep/0.09]) contains(line,position(t))
            paths.push(line)
        }
        assert.deepEqual(paths[0],paths[1])
    }
})

test('one carried point cannot land at a mixture of two different times', () => {
    for (const [start,travel,sweep] of [[300,300,90],[300,300,270],[300,800,180],[800,300,180]]) {
        const w = experiment({ start, travel, turn: `rt ${sweep}` })
        const first = Math.min(start+sweep/0.09, travel+2000)
        w.advance(first)
        near(w.s.inspectPlacement(w.point('Q')).accepted, [35,0,0])
        assert.deepEqual(w.copy.read().runs, [])
        w.advance(5000)
        const runs = w.copy.read().runs
        near(w.s.inspectPlacement(w.point('Q')).accepted, polar(55,-sweep))
        if (start !== travel || sweep > 180) assert.ok(runs.every(r => r.length === 1))
        else contains(runs.flat(), [0,-45,0])
        contains(runs.flat(), polar(55,-sweep))
    }
})

test('a split cuts both clocks without doubling a visit or losing either side of the spiral', () => {
    for (const t of [300,513,1300,2167]) {
        const w = experiment()
        w.advance(t)
        const release = w.cut('nib',t)
        release({ armed:false })
        w.advance(t+1)
        w.advance(2300)
        const at = spiral(300,300,180)
        for (const plot of [w.paper,w.copy]) {
            const runs = plot.read().runs
            assert.equal(runs.length,1)
            contains(runs[0], at(t))
            near(runs[0].at(-1), at(2300))
            for (const p of runs[0]) near(p, at(300+(Math.hypot(...p)-35)*100))
        }
    }
})
test('a straight source cannot alias away the clock that carries it', () => {
    const w = experiment({ turn:'turnSpeed 8640\nrt 17280' })
    w.advance(2300)
    for (const trace of [w.paper,w.copy]) {
        const [line] = trace.read().runs
        let sweep = 0
        for (let i = 1; i < line.length; i++) {
            const [x,y] = line[i-1], [a,b] = line[i]
            sweep += Math.atan2(x*b-y*a,x*a+y*b)
        }
        assert.ok(Math.abs(sweep + 96*Math.PI) < 1e-8, String(sweep))
    }
})
test('a full rotation between every probe cannot authorize a straight line', () => {
    const w = experiment({ turn:'turnSpeed 92160\nrt 184320' })
    w.advance(1300)
    for (const trace of [w.copy, w.paper]) assert.equal(trace.previewOnPaper(1300),null)
    w.advance(2300)
    for (const trace of [w.copy, w.paper]) assert.ok(trace.read().runs.every(r => r.length === 1))
    near(w.s.inspectPlacement(w.point('Q')).accepted,[55,0,0])
})
test('a dwell on either side of a reversal separates the two angular rates', () => {
    const w = experiment({ turn: 'rt 90\nwait 0.25\nlt 67.5' })
    w.advance(2300)
    const [line] = w.paper.read().runs
    for (const point of [[35,0,0],[0,-45,0],[0,-47.5,0],polar(55,-22.5)]) contains(line,point)
})

test('an open walk agrees with the trace; only observation includes the intervening ride', () => {
    for (const move of ['fw 20','fw 10\nwait 1\nfw 10']) {
        const w = walkInside(`as nib do
  jmp 35
  wait 0.3
  speed 10
  ${move}
end
wait 0.1
let ink=trace nib
wait 0.2
turnSpeed 90
rt 180`, { trace: true })
        w.advance(800)
        const nib = w.point('nib')
        const [paper] = nib.plots
        const open = walkRunsAt(nib,nib.batch,800)
        assert.deepEqual(open,[paper.previewOnPaper(800)])
        const before = w.s.readAcceptedTrace(['host','axle','nib'])
        assert.equal(before.pointCount,1)
        w.advance(3400)
        const closed = w.s.readAcceptedTrace(['host','axle','nib'])
        const runs = []
        for (const { pt, cont } of tracePoints(closed)) {
            if (!cont) runs.push([])
            runs.at(-1).push(pt)
        }
        if (move === 'fw 20') assert.deepEqual(runs,paper.read().runs)
        else {
            assert.equal(runs.length,2)
            assert.equal(paper.read().runs.length,1)
            contains(paper.read().runs[0], polar(45,-135))
        }
        assert.equal(before.pointCount,1)
    }
})
test('equal opposite translations leave a stationary world point, not a reversed stroke', () => {
    const w = walkInside(`as nib do
  jmp 35
  wait 0.3
  speed 10
  fw 20
end
wait 0.1
let ink=trace nib
wait 0.2
speed 10
fw -20`, { trace:true })
    w.advance(1300)
    const nib = w.point('nib')
    assert.deepEqual(walkRunsAt(nib,nib.batch,1300),[[[35,0,0]]])
    w.advance(2300)
    assert.deepEqual([...nib.plots][0].read().runs, [])
    assert.deepEqual(nib.actorState.traceBuilder.materializeRuns(),[[[35,0,0]]])
})

test('an earlier linked axle supplies its rotation to a later nib, not a second past walk', () => {
    const w = walk(`as motor do
  wait 0.3
  turnSpeed 90
  rt 90
end
as wheel do
  as nib do
    jmp 35
    wait 0.3
    speed 10
    fw 20
  end
  wait 0.1
  let ink=trace nib
end
let wheel.turn=motor.turn`)
    w.advance(2300)
    const wheel = w.point('wheel')
    const [pencil] = wheel.children.get('nib').plots
    const [points] = pencil.read().runs
    near(points[0],[35,0,0])
    contains(points,[0,-45,0])
    near(points.at(-1),[0,-55,0])
    assert.equal(wheel._flowHistory[0].basisOnly,true)
})

test('cutting only the carrier or the reader withholds the mixed-time position', () => {
    for (const who of ['host','Q']) {
        const w = experiment()
        w.advance(1300)
        const subject = who === 'host' ? w.host : w.point(who)
        const release = w.s.defer(subject)
        const cut = w.s.cutEpochAt(subject,1300)
        assert.deepEqual(cut.map(c => c.frame.name), ['axle'])
        w.advance(1300)
        near(w.s.inspectPlacement(w.point('Q')).accepted,[35,0,0])
        assert.deepEqual(w.copy.read().runs,[])
        release({ armed:false })
        w.advance(2300)
        const [run] = w.copy.read().runs
        contains(run,[0,-45,0])
        near(run.at(-1),[-55,0,0])
    }
})
test('a lifted nib and an uncarried nib do not acquire the parent’s ink', () => {
    const lifted = experiment({move:'jmp 20'})
    lifted.advance(2300)
    assert.deepEqual(lifted.paper.read().runs, [])
    const turned = experiment({move:'rt 90'})
    turned.advance(2300)
    contains(turned.paper.read().runs[0],[0,-35,0])
    const w = experiment({fixed:true})
    w.advance(2300)
    assert.deepEqual(w.paper.read().runs, [[[35,0,0],[55,0,0]]])
})

test('trace composes with me, parent, and world from inside a riding child', () => {
    const w = walk(`as disc do
  as nib do
    jmp 35
    let on_disc = trace me parent
    let on_world = trace me world
    let on_self = trace me me
    wait 0.3
    speed 10
    fw 20
  end
  wait 0.3
  turnSpeed 90
  rt 180
end`)
    w.advance(2300)
    const nib = w.point('disc').children.get('nib')
    const [onDisc, onWorld, onSelf] = nib.plots
    const expected = spiral(300, 300, 180)
    const [discLine] = onDisc.read().runs
    const [worldLine] = onWorld.read().runs
    const [selfLine] = onSelf.read().runs
    assert.ok(discLine.length > 20)
    assert.ok(worldLine.length > 20)
    near(discLine[0], expected(300))
    near(discLine.at(-1), expected(2300))
    near(worldLine.at(-1), expected(2300))
    assert.equal(selfLine.length, 2)
    near(selfLine[0], [-35, 0, 0])
    near(selfLine[1], [-55, 0, 0])
    const [sheetLine] = onSelf.builder.materializeRuns()
    near(sheetLine[0], [35, 0, 0])
    near(sheetLine[1], [55, 0, 0])
})
