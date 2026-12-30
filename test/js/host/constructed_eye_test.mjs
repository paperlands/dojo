import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk } from '../laws/walk.mjs'
import { worldOf } from '../laws/harness.mjs'
import { SE3, AXIS_X, AXIS_Y, AXIS_Z } from '../../../assets/js/turtling/se3.js'
import { eyeCameraPose } from '../../../assets/js/turtling/view.js'
import { beingView, windowView, parallelView, reflectView, createObservation } from '../../../assets/js/turtling/optics.js'
import { projectPoint, unprojectRay } from '../../../assets/js/turtling/view_snapshot.js'
import { dot, sub, cross, len } from '../../../assets/js/turtling/laws/vec3.js'

const screen = { width: 800, height: 600 }
const lens = { ...screen, halfWidth: 80, halfHeight: 60, focal: 100, shiftX: 0.125, shiftY: -4.25 }
const rig = readFileSync(new URL('../../../scripts/play/rungs/constructed-eye.plang', import.meta.url), 'utf8')

function samePixel(view, p, other, q) {
    const a = projectPoint(view,p), b = projectPoint(other,q)
    assert.ok(a && b, 'both points must be visible')
    assert.ok(Math.hypot(a.x-b.x,a.y-b.y) < 1e-7)
    const ray = unprojectRay(view,a.x,a.y)
    assert.ok(len(cross(sub(p,ray.origin),ray.direction)) < 1e-7)
    return a
}

test('a movable point mirror rigs the eye; every cast visit stays on the paper and in the same pixel', () => {
    const w = walk(rig,{trace:true})
    const at = name => worldOf(w.point(name))
    const pins = w.s.readPlace(['host'],'path').value.runs
    const eye = w.s.boundSubject('eye','host')
    assert.equal(eye,w.point('camera'))
    const check = () => {
        const view = createObservation(w.s,0).being(eye,screen)
        assert.equal(view.status,'ready')
        const picture = w.s.readScalar('picture','host').value.runs
        assert.deepEqual(picture.map(r => r.length), pins.map(r => r.length))
        const normal = sub(at('subject'),at('camera'))
        const paper = at('paper')
        pins.forEach((run,i) => run.forEach((p,j) => {
            const q = picture[i][j]
            assert.ok(Math.abs(dot(normal,sub(q,paper))) < 1e-7)
            samePixel(view,p,view,q)
        }))
        const center = projectPoint(view,at('subject'))
        assert.ok(Math.hypot(center.x-400,center.y-300) < 1e-7)
        return projectPoint(view,pins[0][2]).x
    }
    const first = check()
    w.move('handle',90,0)
    w.advance(0)
    assert.ok(Math.abs(check()-first) > 10)
    w.move('handle',0,90)
    w.advance(0)
    check()
    assert.deepEqual(w.s.errors,[])
})

test('a halfway paper and a fixed frame give a dolly zoom without a zoom command', () => {
    const w = walk(`jmpto -200 0 0
let camera
let subject = (0,0,0)
let paper = camera + subject
let edge = path((0,30,0),(200,30,0))
let picture = cast(camera,edge,paper,subject-camera)`,{trace:true})
    const points = name => w.s.readScalar(name,'host').value.runs[0]
    const offsets = () => {
        const paper = eyeCameraPose({ ...SE3.identity(), position: worldOf(w.point('paper')) })
        const view = windowView(worldOf(w.point('camera')),paper,screenWithFrame)
        return points('edge').map((p,i) => Math.abs(samePixel(view,p,view,points('picture')[i]).x - 400))
    }
    const screenWithFrame = { ...screen, halfWidth:100, halfHeight:75 }
    assert.deepEqual(offsets(),[60,30])
    w.move('camera',-200,0)
    w.advance(0)
    assert.deepEqual(offsets(),[60,40])
})
test('moving the rig cannot round away lens shift or collapse the aperture onto the eye', () => {
    const reference = beingView(SE3.identity(),lens)
    assert.ok(Math.abs(reference.projection[8]-lens.shiftX/lens.halfWidth) < 1e-12)
    for (const x of [2**52, 2**60, -(2**60)]) {
        const view = beingView(SE3.translateLocal(SE3.identity(),x,x,x),lens)
        assert.equal(view.status,'ready')
        assert.deepEqual(view.projection,reference.projection)
    }
})

test('a shifted lens and a real framed rectangle agree through turns and rolls', () => {
    for (const angle of [0,31,90,179,270]) {
        const turn = SE3.rotateLocal(SE3.rotateLocal(SE3.identity(),AXIS_Z,angle),AXIS_Y,17)
        const pose = SE3.rotateLocal(turn,AXIS_X,angle/2)
        const eye = eyeCameraPose(pose)
        const paper = SE3.translateLocal(eye,lens.shiftX,lens.shiftY,-lens.focal)
        const a = beingView(pose,lens), b = windowView(eye.position,paper,lens)
        for (const x of [-60,0,60]) for (const y of [-40,0,40]) {
            const p = SE3.apply(paper,[x,y,0])
            samePixel(a,p,b,p)
        }
    }
})

test('a parallel view agrees with cast, and a reflected view with flip', () => {
    const w = walk(`let edge = path((20,10,15),(-12,6,-8))
let shade = cast([2,-1,-4],edge)
let tiny = flip([1e-200,2e-200,3e-200],edge,(4,5,6))
let huge = flip([1e200,2e200,3e200],edge,(4,5,6))`,{trace:true})
    const points = name => w.s.readScalar(name,'host').value.runs[0]
    const view = parallelView(SE3.identity(),{...lens,shearX:0.5,shearY:-0.25})
    const mirror = reflectView(view,[4,5,6],[1,2,3])
    points('edge').forEach((p,i) => {
        samePixel(view,p,view,points('shade')[i])
        for (const name of ['tiny','huge']) samePixel(mirror,p,view,points(name)[i])
    })
})
