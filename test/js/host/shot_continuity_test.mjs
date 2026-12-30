import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk, near } from '../laws/walk.mjs'
import { at, buildWorld, fork } from '../laws/harness.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { viewVectors } from '../../../assets/js/turtling/view.js'
import { projectPoint } from '../../../assets/js/turtling/view_snapshot.js'
import { frameWorldTransform, worldPositionAt } from '../../../assets/js/turtling/frame_tree.js'
import { dot, len, scale, sub } from '../../../assets/js/turtling/laws/vec3.js'

const rung = name => readFileSync(new URL('../../../scripts/play/rungs/'+name+'.plang', import.meta.url),'utf8')
const film = {width:800, height:600}
const eye = w => w.s.boundSubject('eye','host')

function expose(w,t) {
    w.advance(t)
    const observer = createObservation(w.s,t)
    const camera = eye(w)
    const view = observer.being(camera,film)
    assert.equal(view.status,'ready',view.reason)
    const pose = observer.pose(camera)
    const pixel = name => {
        const p = projectPoint(view,worldPositionAt(w.point(name),t))
        assert.ok(p,name+' is in frame')
        return [p.x,p.y]
    }
    return { ...viewVectors(pose.rotation), position:pose.position, pixel }
}

const pole = `let target = (0,0,0)
let camera
let camera.facing = target
let eye = camera
as camera do
  jmpto -10 0 100
  speed 10
  goto 10 0 100
end`

test('crossing either pole keeps the aim and the bank, independent of sampling and a split', () => {
    for (const source of [pole,pole.replace('-10 0 100','0 -10 -100').replace('10 0 100','0 10 -100')]) {
        const w = walk(source)
        const sparse = walk(source)
        expose(w,750)
        w.cut('camera',750)()
        let previous
        for (const t of [999,1000,1001,1500,2000]) {
            const frame = expose(w,t)
            near(frame.pixel('target'),[400,300])
            if (previous) assert.ok(dot(frame.up,previous) > 0.998)
            if (t === 1001 || t === 2000) near(frame.up,expose(sparse,t).up)
            previous = frame.up
        }
    }
})

test('a rolling head tracks a moving point; a forward step borrows aim without spending roll', () => {
    const moving = `let camera
jmpto 0 100 0
let target
let camera.facing = target
let eye = camera
as target do
  speed 10
  fw 40
end
as camera do
  turnSpeed 45
  roll 90
  fw 10
end`
    const w = walk(moving)
    const still = walk(moving.replace('roll 90','wait 2'))
    for (const t of [0,500,1000,1999,2000,3000]) {
        const a = expose(w,t), b = expose(still,t)
        near(a.pixel('target'),[400,300])
        near(a.forward,b.forward)
        near(a.position,b.position)
        assert.ok(Math.abs(dot(a.up,b.up)-Math.cos(Math.min(t,2000)*Math.PI/4000)) < 1e-8)
        if (t === 1000) w.cut('camera',t)()
    }
})

test('binding, repeating, or redirecting aim does not zero an authored bank', () => {
    const w = walk(`let camera
let eye = camera
let east = (100,0,0)
let north = (0,100,0)
as camera do
  roll 90
end
let camera.facing = east
wait 1
let camera.facing = east
wait 1
let camera.facing = north`)
    for (const t of [0,999,1000,1999]) near(expose(w,t).up,[0,-1,0])
    near(expose(w,2000).up,[1,0,0])
})

test('two flying subjects give the same shot through a function, an intermediate point and a vector', () => {
    const layered = `jmpto 0 -40 0
let A
jmpto 0 40 0
let B
let mid = A+B
let offset = cross([0,0,1], B-A)
let camera = mid + offset
let camera.facing = mid
let eye = camera
as A do
 speed 30
 fw 90
end
as B do
 speed 25
 goto 0 115 0
end`
    const inline = layered.replace('let mid = A+B\nlet offset = cross([0,0,1], B-A)\nlet camera = mid + offset',
        'fn place(a,b) (a+b) + cross([0,0,1],b-a)\nlet camera = place(A,B)').replace('facing = mid','facing = A+B')
    assert.notEqual(layered,inline)
    const a = walk(layered), b = walk(inline)
    const first = expose(b,0)
    const marks = ['A','B'].map(first.pixel)
    for (const t of [500,1000,2000,2999,3000]) {
        const x = expose(a,t), y = expose(b,t)
        near(x.position,y.position)
        near(x.forward,y.forward)
        for (const [i,n] of ['A','B'].entries()) {
            near(x.pixel(n),marks[i])
            near(y.pixel(n),marks[i])
        }
    }
})
test('a named aim, a nested construction and a direct sightline agree without committing a sample', () => {
    const formula = 'camera + (ray(A) + ray(B))'
    const direct = `let camera
jmpto 100 30 0
let A
let B = (300,-30,0)
fn ray(p) (p-camera)/sqrt(dot(p-camera,p-camera))
let camera.facing = camera + (ray(A) + ray(B))
let eye = camera
as A do
 speed 30
 fw 90
end`
    const inline = walk(direct)
    const named = walk(direct.replace('let camera.facing = '+formula,
        'let mark = '+formula+'\nlet copy = mark + [0,0,0]\nlet camera.facing = copy'))
    const mark = named.point('copy')
    const accepted = frameWorldTransform(mark).position
    for (const t of [0,10,100,500,999,1000,2000,2999]) {
        const a = expose(inline,t), b = expose(named,t)
        near(a.forward,b.forward)
        near(a.up,b.up)
        near(a.pixel('A'),b.pixel('A'))
        near(frameWorldTransform(mark,t).position,accepted)
        const revision = named.s.motionRevision
        const at = worldPositionAt(mark,t)
        near(worldPositionAt(mark,t),at)
        if (t > 0) assert.ok(len(sub(at,accepted)) > 1e-6)
        assert.equal(named.s.motionRevision,revision)
    }
    near(expose(named,3000).forward,expose(inline,3000).forward)
    near(frameWorldTransform(mark).position,worldPositionAt(mark,3000))
})

test('mirror reciprocity survives a drawing lamp landing, with or without a retained trace', () => {
    for (const trace of [false,true]) {
        const w = walk(`jmpto 0 0 60
let lamp
jmpto 80 0 20
let viewer
let n = [0,0,1]
let glint = cast(flip(n,lamp),viewer)
let reverse = cast(flip(n,viewer),lamp)
let viewer.facing = glint
let eye = viewer
as lamp do
  speed 20
  fw 40
end`,{trace})
        for (const t of [0,500,1000,1500,1999,2000,2001]) {
            const {pixel} = expose(w,t)
            const x = 60 + Math.min(t,2000)/200
            for (const name of ['glint','reverse']) {
                near(worldPositionAt(w.point(name),t),[x,0,0],name)
                near(pixel(name),[400,300],name)
            }
        }
    }
})
test('a named sightline can disappear between endpoints and recover without a stale frame', () => {
    const w = walk(`let A
let mark = (1/(A.x-1),1,0)
let camera
let camera.facing = mark
let eye = camera
as A do
 speed 1
 fw 2
end`)
    expose(w,999)
    w.advance(1000)
    assert.equal(createObservation(w.s,1000).being(eye(w),film).reason,'no-direction')
    expose(w,1001)
})

test('an eye passes between live supports with matching pose and first derivatives at both joins', () => {
    const w = walk(rung('pass-the-eye'))
    const camera = eye(w)
    const read = t => {
        const frame = expose(w,t)
        assert.equal(eye(w),camera)
        near(frame.pixel('target'),[400,300])
        return frame
    }
    for (const [t,support,velocity] of [[1000,'cart',[10,0,0]],[3000,'crane',[0,0,20]]]) {
        const h = 0.01
        const a = read(t-h), b = read(t)
        near(b.position,worldPositionAt(w.point(support),t))
        const c = read(t+h)
        for (const key of ['position','forward','up']) {
            const left = scale(sub(b[key],a[key]),1000/h)
            const right = scale(sub(c[key],b[key]),1000/h)
            assert.ok(len(sub(left,right)) < (key === 'position' ? 0.002 : 0.00002),key)
            if (key === 'position') assert.ok(len(sub(left,velocity)) < 0.002)
        }
    }
})

test('roll and a driven placement compose through a handoff even on a sparse clock', () => {
    const base = rung('pass-the-eye')
    const free = walk(base)
    const rolling = walk(base+'\nas camera do\n  turnSpeed 30\n  roll 120\nend')
    for (const t of [500,1500,2000,2500,3500,4000,5000]) {
        const a = expose(free,t), b = expose(rolling,t)
        near(a.position,b.position)
        near(a.forward,b.forward)
        assert.ok(Math.abs(dot(a.up,b.up)-Math.cos(Math.min(t,4000)*Math.PI/6000)) < 1e-8)
        if (t === 2000) near(b.position,[-150,0,20])
    }
})

test('the two anchors hold their marks and both sightlines clear the rising rail by five', () => {
    const w = walk(rung('clear-the-rail'))
    const start = expose(w,0)
    const anchors = ['A','B'].map(start.pixel)
    for (let t = 0; t <= 4000; t += 25) {
        const {position,pixel} = expose(w,t)
        const bar = worldPositionAt(w.point('rail'),t)
        for (const [i,name] of ['A','B'].entries()) {
            near(pixel(name),anchors[i])
            const line = sub(worldPositionAt(w.point(name),t),position)
            const u = (bar[0]-position[0])/line[0]
            assert.ok(u > 0 && u < 1)
            assert.ok(Math.abs(position[1]+u*line[1]) < 90)
            assert.ok(Math.abs(position[2]+u*line[2]-bar[2]-5) < 1e-8)
        }
    }
})

test('an inward mount travels the whole great circle and keeps its own trace after the cut', () => {
    const w = walk(rung('walk-the-sky'))
    const camera = eye(w)
    const [trail] = camera.plots
    const expected = a => [50*Math.cos(a), 0, -50*Math.sin(a)]
    for (let t = 1000; t <= 5000; t += 10) {
        w.advance(t)
        const pose = createObservation(w.s,t).pose(camera)
        const { forward, up } = viewVectors(pose.rotation)
        const a = Math.PI*(t-1000)/2000
        near(pose.position,expected(a))
        near(forward,scale(pose.position,-1/50))
        near(up,[Math.sin(a),0,Math.cos(a)])
        if (t > 1000 && t < 5000) near(trail.previewOnPaper(t).at(-1),pose.position)
    }
    assert.equal(eye(w),w.point('seat'))
    const [ring] = w.s.readScalar('orbit').value.runs
    assert.ok(ring.length > 48)
    near(ring[0],expected(0))
    near(ring.at(-1),ring[0])
    near(ring[(ring.length-1)/2],expected(Math.PI))
})

test('one cue draws the handoff seen through three independent walkers', () => {
    const separate = walk(rung('pass-the-eye'))
    const shared = walk(rung('one-cue'))
    const camera = eye(shared)
    const [trail] = camera.plots
    for (let t = 0; t <= 5000; t += 50) {
        const a = expose(separate,t)
        shared.advance(t)
        const pose = createObservation(shared.s,t).pose(camera)
        const { forward, up } = viewVectors(pose.rotation)
        near(a.position,pose.position)
        near(a.forward,forward)
        near(a.up,up)
        if (t && ![1000,3000,5000].includes(t)) near(trail.previewOnPaper(t).at(-1),pose.position)
    }
    const runs = shared.s.readScalar('trail').value.runs
    assert.equal(runs.length,1)
    const [line] = runs
    near(line[0],[-200,-50,0])
    near(line.at(-1),[-120,50,100])
    assert.ok(line.some(p => len(sub(p,[-150,0,20])) < 1e-8))
    assert.ok(line.every(p => len(sub(p,[-120,50,0])) > 1))
    const sparse = walk(rung('one-cue'))
    sparse.advance(5000)
    assert.deepEqual(sparse.s.readScalar('trail').value.runs,runs)
})

function handScore(source) {
    const s = buildWorld({clock:()=>0,capacity:512})
    const pointer = s.ambients.mount('pointer',{spatial:true})
    const host = s.hotSwapChild('host',fork('host',source))
    function sample(t,point) {
        if (point !== undefined) pointer.update(point)
        for (let i = 0; i < 32; i++) {
            s.tick(t)
            if (s.isSettledThrough(t)) break
        }
        assert.ok(s.isSettledThrough(t))
        assert.deepEqual(s.errors,[])
        return createObservation(s,t)
    }
    return {s,host,sample}
}

test('the hand steers a mounted eye without steering the dancer or its two pencils', () => {
    const w = handScore(rung('stage-and-hand'))
    w.sample(0,null)
    assert.equal(eye(w),null)
    w.sample(0,at(0,70))
    const camera = eye(w)
    const [world,steps] = camera.plots
    for (const t of [1250,2000,2500,3900]) {
        const mark = t === 2000 ? null : at(t/100,70)
        const view = w.sample(t,mark)
        const local = [20+(t-1000)/100,0,30]
        near(steps.previewOnPaper(t).at(-1),local)
        const position = worldPositionAt(camera,t)
        near(world.previewOnPaper(t).at(-1),position)
        const pose = view.pose(camera)
        const d = sub(mark?.position ?? [12.5,70,0],position)
        near(viewVectors(pose.rotation).forward,scale(d,1/len(d)))
    }
    w.sample(4000,at(0,70))
    assert.equal(eye(w),w.host.children.get('seat'))
    assert.ok(world.read().runs[0].length > 10)
    assert.equal(steps.read().runs[0].length,2)
})

test('a stationary eye can draw its gaze; absence breaks the stroke, not the next look', () => {
    const {s,host,sample} = handScore(rung('drawing-a-look'))
    sample(0,null)
    const camera = host.children.get('camera')
    for (const p of [at(0),at(60),null,at(60,60),at(-60,60)]) {
        const view = sample(0,p)
        const pose = view.pose(camera)
        if (!p) assert.equal(pose,null)
        else {
            near(pose.position,[0,0,90])
            const aim = worldPositionAt(host.children.get('gaze'),0)
            near(sub(aim,pose.position),scale(viewVectors(pose.rotation).forward,40))
        }
    }
    const runs = s.readScalar('look').value.runs
    assert.equal(runs.length,2)
    for (const p of runs.flat()) assert.ok(Math.abs(len(sub(p,[0,0,90]))-40) < 1e-8)
})

test('the Owl follows every step without leaving the post; the fourth corner appears in its eye', () => {
    const score = rung('the-lancers-heart')
    const w = walk(score+'\nlet tracks = trace eye world')
    const rider = w.point('rider')
    const spear = rider.children.get('wrist').children.get('spear')
    const oath = rider.children.get('oath')
    const R = 200/Math.PI
    for (const t of [0,1500,3000,3500,4000,5500,6000,6500,7000,8500,9000,9500,10000]) {
        const { position, pixel } = expose(w,t)
        near(position,[200,0,100])
        near(pixel('rider'),[400,300])
        const camera = createObservation(w.s,t).being(eye(w),film)
        const onScreen = f => projectPoint(camera,worldPositionAt(f,t))
        const red = onScreen(oath), gold = onScreen(spear)
        assert.ok(red && gold)
        near(worldPositionAt(oath,t),[R,0,-30])
        if (t === 0) {
            near([gold.x,red.x],[400,400])
            assert.ok(red.y > gold.y && gold.y > 300)
        }
        if (t >= 9000) {
            near([red.x,gold.y],[400,300])
            assert.ok(red.y > 300 && gold.x < 400)
        }
    }
    assert.deepEqual(w.s.readScalar('tracks').value.runs,[])
    const [memory] = w.s.readScalar('memory').value.runs
    near(memory[0],[R,0,-24])
    near(memory.at(-1),[R,-24,0])
    const steered = walk(score.replace('let wrist.turn = -my.turn',''))
    steered.advance(10000)
    near(worldPositionAt(steered.point('rider'),10000),[R,0,0])
    near(steered.s.readScalar('memory').value.runs.at(-1).at(-1),[R,0,-24])
})

test('riding the needle keeps the heart ahead without changing either journey', () => {
    const page = rung('the-lancers-heart')
    const outside = walk(page)
    const inside = walk(page.replace('let eye = owl','let eye = needle'))
    const R = 200/Math.PI
    for (const t of [0,1250,2500,3400,4500,6600,8000,10000]) {
        outside.advance(t)
        const { position, forward } = expose(inside,t)
        const rider = worldPositionAt(outside.point('rider'),t)
        near(forward,scale(rider,-1/R))
        near(position,scale(rider,1-(15+Math.min(30,Math.max(0,t-1000)/200))/R))
    }
    for (const name of ['reach','memory']) {
        assert.deepEqual(inside.s.readScalar(name).value.runs,outside.s.readScalar(name).value.runs)
    }
})
test('one sister remembers a turn, the other follows; a walking tip keeps both papers', () => {
    const source = rung('two-sisters')
    const here = 'let sister.facing = star'
    const later = source.replace(here,'').replace('as star do', here+'\nas star do')
    for (const page of [source, later, source.replace(here,'let beacon = (star.x,star.y,0)\nlet sister.facing = beacon')]) {
        const w = walk(page+'\nlet eye = lance')
        const camera = eye(w)
        const [world, local] = camera.plots
        const oath = w.point('witness').children.get('oath')
        for (const t of [0,1100,1750,2500,3500,4999,5000]) {
            w.advance(t)
            const time = Math.max(0,(t-1000)/1000)
            const direction = [20*time,60,0]
            const u = scale(direction,1/len(direction))
            const reach = 25+5*time
            const instant = createObservation(w.s,t)
            const pose = instant.pose(camera)
            near(pose.position,scale(u,reach))
            near(viewVectors(pose.rotation).forward,u)
            near(instant.pose(oath).position,[0,32,0])
            if (t > 1000 && t < 5000) {
                near(world.previewOnPaper(t).at(-1),pose.position)
                near(local.previewOnPaper(t).at(-1),[reach,0,0])
            }
        }
        const [line] = world.read().runs
        assert.ok(line.length > 4)
        for (const p of line) {
            const time = (len(p)-25)/5
            assert.ok(Math.abs(p[0]*60-p[1]*20*time) < 1e-7)
        }
        near(line.at(-1),[36,27,0])
        assert.equal(local.read().runs[0].length,2)
    }
})

test('a hand can move a finished lance by moving only its mark; no direction gives no view', () => {
    const w = walk(`let base
let star
as star do
  jmp 50
end
as base do
  as lance do
    fw 10
  end
end
let eye = lance
let orbit = trace eye world
let base.facing = star`)
    const view = () => createObservation(w.s,0).pose(eye(w))
    near(view().position,[10,0,0])
    for (const [x,y] of [[0,50],[-50,0],[0,0],[0,-50],[50,0]]) {
        const result = w.s.requestMotion(w.point('star'),at(x,y),w.s.motionRevision,null,{drag:true})
        assert.equal(result.kind,'accept')
        w.advance(0)
        if (x || y) near(view().position,[x/5,y/5,0])
        else assert.equal(view(),null)
    }
    const runs = w.s.readScalar('orbit').value.runs
    assert.equal(runs.length,2)
    for (const p of runs.flat()) assert.ok(Math.abs(len(p)-10) < 1e-8)
})

test('moving the mark between commands cuts the walking tip at the hand instant', () => {
    const w = handScore(`let base
let base.facing = pointer
as base do
  as tip do
    jmp 10
    wait 1
    speed 10
    fw 40
  end
end
let eye = tip
let orbit = trace eye world`)
    w.sample(0,at(0,50))
    w.sample(1000)
    w.sample(2000)
    near(w.sample(2000,at(50,0)).pose(eye(w)).position,[20,0,0])
    w.sample(3000)
    assert.equal(w.sample(3000,null).pose(eye(w)),null)
    assert.equal([...eye(w).plots][0].previewOnPaper(3500),null)
    w.sample(4000)
    near(w.sample(4000,at(0,-50)).pose(eye(w)).position,[0,-40,0])
    w.sample(5000)
    const runs = w.s.readScalar('orbit').value.runs
    assert.equal(runs.length,2)
    const [first,second] = runs
    near(first[0],[0,10,0])
    near(first.at(-1),[30,0,0])
    assert.ok(first.some(p => len(sub(p,[0,20,0])) < 1e-8))
    assert.ok(first.some(p => len(sub(p,[20,0,0])) < 1e-8))
    near(second[0],[0,-40,0])
    near(second.at(-1),[0,-50,0])
})

test('redirecting the parent changes the remaining walk, never the earlier drawing', () => {
    const score = rung('two-sisters')+'\nwait 3\nlet sister.facing = (0,-60,0)'
    for (const samples of [[5000],[1750,2999,3000,4000,5000]]) {
        const w = walk(score)
        for (const t of samples) w.advance(t)
        const runs = w.s.readScalar('tip').value.runs
        assert.equal(runs.length,2)
        const [before,after] = runs
        near(before[0],[0,25,0])
        near(before.at(-1),scale([40,60,0],35/Math.hypot(40,60)))
        near(after[0],[0,-35,0])
        near(after.at(-1),[0,-45,0])
    }
})
