import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk } from '../../../test/js/laws/walk.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { projectPoint } from '../../../assets/js/turtling/view_snapshot.js'
import { worldPositionAt } from '../../../assets/js/turtling/frame_tree.js'
import { viewVectors } from '../../../assets/js/turtling/view.js'
import { dot } from '../../../assets/js/turtling/laws/vec3.js'

const film = { width: 800, height: 600, fov: 60 }
const shot = (source, times, measure) => {
    const w = walk(source)
    return times.map(t => {
        w.advance(t)
        const observer = createObservation(w.s,t)
        const camera = w.s.boundSubject('eye','host')
        const view = observer.being(camera,film)
        assert.equal(view.status,'ready')
        const pixel = name => projectPoint(view,worldPositionAt(w.point(name),t))
        return measure(pixel,observer.pose(camera))
    })
}

const crane = `as track do
  as jib do
    as boom do
      as head do
        turnSpeed 45
        roll 90
      end
      speed 20
      fw 40
    end
    turnSpeed 15
    dive 30
  end
  speed 10
  fw 20
end
let eye = head`
const poses = score => shot(score,[0,500,1000,1500,2000],(_,p) => p)
const rolling = poses(crane)
const level = poses(crane.replace('turnSpeed 45','turnSpeed 15').replace('roll 90','dive -30'))
for (const [i,pose] of rolling.entries()) {
    const t = i/2, pitch = t*Math.PI/12
    assert.ok(Math.abs(pose.position[0]-10*t-20*t*Math.cos(pitch)) < 1e-8)
    assert.ok(Math.abs(pose.position[2]+20*t*Math.sin(pitch)) < 1e-8)
    assert.deepEqual(level[i].position,pose.position)
    assert.ok(viewVectors(level[i].rotation).up[2] > 1-1e-10)
}
assert.ok(viewVectors(rolling.at(-1).rotation).up[1] < -1+1e-10)
console.log('Tracking base + pitched jib + telescoping boom, rolling or level:',rolling.at(-1).position)
const body = `as body do
  as camera do
    jmpto 20 0 5
    rt 180
  end
  speed 50
  arc 50 180
end
let eye = camera`
const mounted = shot(body,[0,500,1000,1500,2000],pixel => pixel('body'))
const drift = Math.max(...mounted.map(p => Math.hypot(p.x-mounted[0].x,p.y-mounted[0].y)))
assert.ok(drift < 1e-7)
console.log('Turning body, mounted camera: anchor drift (px)',drift)

const overhead = `let target = (0,0,0)
let camera
let camera.facing = target
let eye = camera
as camera do
  jmpto -10 0 100
  speed 10
  goto 10 0 100
end`
const up = (_,pose) => viewVectors(pose.rotation).up
const [before,after] = shot(overhead,[999,1001],(pixel,pose) => {
    const target = pixel('target')
    assert.ok(Math.hypot(target.x-400,target.y-300) < 1e-7)
    return up(pixel,pose)
})
assert.ok(dot(before,after) > 0.999999)
console.log('Overhead, subject centered: change in screen up (degrees)',
    Math.acos(Math.max(-1,Math.min(1,dot(before,after))))*180/Math.PI)

const bank = `let target = (100,0,0)
let camera
let camera.facing = target
let eye = camera
as camera do
 turnSpeed 45
 roll 90
end`
const free = bank.replace('let camera.facing = target','')
const freeUp = shot(free,[0,500,1000,1500,2000],up)
const lockedUp = shot(bank,[0,500,1000,1500,2000],up)
for (const [i,v] of lockedUp.entries()) assert.ok(dot(v,freeUp[i]) > 1-1e-10)
console.log('Free and aimed roll agree:',lockedUp.at(-1))

const dialogue = `let camera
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
const aim = 'camera + (ray(A) + ray(B))'
const frames = [0,1000,2000,3000]
function pair(source) {
    return shot(source,frames,pixel => ['A','B'].map(n => pixel(n).x))
}
const mid = pair(dialogue.replace(aim,'A+B'))
const live = pair(dialogue)
const named = pair(dialogue.replace('let camera.facing = '+aim,'let mark = '+aim+'\nlet camera.facing = mark'))
assert.ok(named.every((p,i) => p.every((x,j) => Math.abs(x-live[i][j]) < 1e-7)))
const error = ([a,b]) => (a+b)/2-film.width/2
assert.ok(live.every(p => Math.abs(error(p)) < 1e-7))
console.table(frames.map((t,i) => ({ms:t,midpointError:error(mid[i]),bisectorError:error(live[i]),
    namedMarkError:error(named[i]),span:live[i][1]-live[i][0]})))

const two = readFileSync(new URL('../rungs/two-shot.plang',import.meta.url),'utf8')
const stage = walk(two)
function marks() {
    const view = createObservation(stage.s,0).being(stage.s.boundSubject('eye','host'),film)
    return ['A','B'].map(n => projectPoint(view,worldPositionAt(stage.point(n),0)).x)
}
const initial = marks()
for (const [x,y] of [[80,0],[80,80],[200,20]]) {
    stage.move('B',x,y)
    stage.advance(0)
    assert.ok(marks().every((v,i) => Math.abs(v-initial[i]) < 1e-7))
}
console.log('Two-shot after three drags: x (px)',marks())
const travel = two+'\nas A do\n  speed 30\n  fw 90\nend'
const movingMarks = pair(travel)
assert.ok(movingMarks.every(p => p.every((x,i) => Math.abs(x-initial[i]) < 1e-7)))
console.log('Same rig with A in flight, x (px)',movingMarks)
