import test from 'node:test'
import assert from 'node:assert/strict'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { relationship, intersectSections, guideSection } from '../../../assets/js/turtling/laws/section.js'
import { SE3, AXIS_X, AXIS_Y, AXIS_Z } from '../../../assets/js/turtling/se3.js'
import { circle, line, plane, point, ray, sphere } from '../../../assets/js/turtling/laws/meet.js'

const source = `fn lean(p,q) ((q.x - p.x)/(p.z - q.z))
fn across(p,q) (p.x + p.z*lean(p,q))
def beneath p a b do
  let across(p,a) = across(p,b)
end`
const beneath = relationship(source)
const O = [0,0,0], X = [1,0,0], Y = [0,1,0], Z = [0,0,1]
const rail = ray(O, Z), positiveDepth = { nonzero: ['z'] }
const dancer = [81,36,60], mark = [90,0,0], p = [0,0,600]
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-7, `${a} != ${b}`)

test('the detached study retains both sides instead of dispatching a runtime law', () => {
    const ordinary = parseProgram(source).at(-1).children[0]
    assert.equal(ordinary.type, 'Law')
    assert.equal(ordinary.value, 'equation')
    assert.equal(parseProgram(source, { equations: true }).at(-1).children[0].type, 'Equation')
    assert.throws(() => relationship('def bad a do\n fw 2\nend'), /measurement/)
    assert.throws(() => relationship('def bad a do\n let foo(a) = 0\nend'))
})

test('a change of scale cannot widen the accepted diagonal', () => {
    for (const k of ['1', '1/1000000000', '-1000000']) {
        const section = relationship(`def diagonal p do\n let ${k}*(p.y-p.x)=0\nend`).section([null])
        assert.equal(section.check([0,1,0]), false)
        assert.equal(section.check([0,1e-7,0]), true)
    }
})
test('the same authored equality asks for a viewpoint, an actor or a mark', () => {
    const pin = beneath.section([null,dancer,mark], positiveDepth)
    const person = beneath.section([p,null,mark])
    const bead = beneath.section([p,dancer,null])
    for (const [section, freedom, expected] of [[pin,rail,p], [person,line([0,36,60],X),dancer], [bead,line(O,X),mark]]) {
        const choice = intersectSections([section], [freedom])
        assert.equal(choice.kind, 'point')
        choice.at.forEach((x,i) => close(x, expected[i]))
        assert.equal(section.check(expected), true)
    }
    assert.equal(beneath.section([null,null,mark]).kind, 'unresolved')
})

test('a change of track alone can give no answer, one, two or a family', () => {
    const section = beneath.section([null,dancer,mark], positiveDepth)
    const on = track => intersectSections([section], [track])
    assert.equal(on(circle(O,Y,10)).kind, 'empty')
    assert.equal(on(rail).kind, 'point')
    const both = on(circle([0,0,420],Y,100))
    assert.equal(both.kind, 'points')
    assert.equal(both.at.length, 2)
    for (const [x,y,z] of both.at) {
        close(y,0)
        close(Math.hypot(x,z-420),100)
        close(x + z*(81-x)/(z-60),90)
    }
    const family = on(sphere(p,100))
    assert.equal(family.kind, 'family')
    assert.equal(family.support.kind, 'circle')
})

test('the same mechanism makes a perpendicular bisector and composes it with a second', () => {
    const bisect = relationship(`fn sq(x) (x*x)
fn span(a,b) (sq(a.x-b.x) + sq(a.y-b.y) + sq(a.z-b.z))
def balance a b m do
  let span(m,a) = span(m,b)
end`)
    const b = [6,0,0]
    const first = bisect.section([O,b,null])
    const second = bisect.section([O,[0,8,0],null])
    b[0] = 20
    assert.equal(first.check([3,4,0]), true)
    assert.equal(first.check([10,0,0]), false)
    for (const rows of [[first,second],[second,first]]) {
        const center = intersectSections(rows, [plane(O,Z)])
        assert.equal(center.kind, 'point')
        close(center.at[0],3)
        close(center.at[1],4)
        close(center.at[2],0)
    }
})

test('a recipe can call another twice, remapping the same unknown into different slots', () => {
    const center = relationship(`fn sq(x) (x*x)
fn span(a,b) (sq(a.x-b.x) + sq(a.y-b.y))
def halfway a b m do
  let span(m,a) = span(m,b)
end
def around a b c m do
  halfway a b m
  halfway a c m
end`)
    const section = center.section([O, [6,0,0], [0,8,0], null])
    assert.equal(section.sets.length, 2)
    const answer = intersectSections([section], [plane(O,Z)])
    assert.equal(answer.kind, 'point')
    close(answer.at[0], 3)
    close(answer.at[1], 4)
    assert.ok(section.check(answer.at))
    assert.equal(section.check([3,0,0]), false)
    const inverse = center.section([O,[6,0,0],null,[3,4,0]])
    const circleCut = intersectSections([inverse], [plane(O,Z)])
    assert.equal(circleCut.kind, 'family')
    assert.equal(circleCut.support.shape, 'ellipse')
    assert.ok(circleCut.check([0,8,0]))
    assert.ok(!circleCut.check([3,4,0]))
})

test('a line of possible answers still needs both the track and the original guards', () => {
    const equal = relationship(`fn ratio(a) (a.x/a.x)
def defined a do
  let ratio(a) = 1
end`)
    const answer = intersectSections([equal.section([null])], [line(O,X)])
    assert.equal(answer.kind, 'family')
    assert.equal(answer.check(O), false)
    assert.equal(answer.check([2,3,0]), false)
    assert.equal(answer.check([2,0,0]), true)
})

test('an authored conjunction binds scalars too; it never guesses an output', () => {
    const stripe = relationship(`fn slant(a,k) (a.y - k*a.x)
fn height(a) a.z
def stripes a b k do
  let slant(a,k) = slant(b,k)
  let height(a) = 2
end`)
    const at = stripe.section([null,[3,4,1],2])
    const hit = intersectSections([at],[plane(O,X)])
    assert.equal(hit.kind,'point')
    close(hit.at[1],-2)
    close(hit.at[2],2)
    assert.equal(at.check([0,-2,3]),false)
})

test('cancelling a known denominator does not admit its poles', () => {
    const pole = relationship(`fn read(a) (1/(1/a.z))
def zero a do
  let read(a) = 0
end`).section([null])
    assert.equal(pole.check(O), false)
    assert.equal(intersectSections([pole], [line(O,Z)]).kind, 'unresolved')
    const noGuard = beneath.section([null,dancer,mark])
    assert.equal(noGuard.sets[0].kind, 'plane')
    assert.equal(noGuard.check(O), false)
    const guarded = beneath.section([null,dancer,mark], positiveDepth)
    assert.equal(guarded.check(O), false)
    assert.equal(guarded.check([81,0,60]), false)
    assert.equal(intersectSections([guarded],[point([81,0,60])]).kind,'unresolved')
    close(intersectSections([noGuard],[rail]).at[2], 600)
})

const sizeLaw = lhs => relationship(`fn h(p,q) ((p.z*q.y - p.y*q.z)/(p.z - q.z))
fn size(p,a,b) (h(p,b) - h(p,a))
def fit p a b want do
  let ${lhs} = want
end`)

test('named and inline differences cancel equal depth factors without author factoring', () => {
    for (const lhs of ['size(p,a,b)', 'h(p,b) - h(p,a)', '(h(p,b) - h(p,a))']) {
        const rule = sizeLaw(lhs)
        const s = rule.section([null,[81,0,60],dancer,40])
        assert.equal(s.sets[0].kind, 'plane')
        assert.equal(s.check([0,0,60]),false)
        close(intersectSections([s],[rail]).at[2], 600)
        const lean = rule.section([null,[81,0,60],[81,36,55],40])
        assert.equal(lean.sets[0].kind, 'quadratic')
        const shot = intersectSections([lean],[rail])
        assert.equal(shot.kind, 'point')
        close(shot.at[2],550)
        assert.equal(lean.check([0,0,60]),false)
    }
})

test('two-shot gap on the floor is a conic; the rail hits twice, one behind the dancer', () => {
    const gap = relationship(`fn h(p,q) ((p.z*q.x - p.x*q.z)/(p.z - q.z))
def apart p a b do
  let h(p,b) - h(p,a) = 30
end`).section([null,dancer,[180,0,-300]])
    const family = intersectSections([gap],[plane(O,Y)])
    assert.equal(family.support.shape,'hyperbola')
    const shots = intersectSections([gap],[rail])
    assert.equal(shots.kind,'points')
    const [low, high] = shots.at.sort((a,b) => a[2] - b[2])
    close(low[2],300/23)
    close(high[2],600)
    for (const at of shots.at) {
        assert.ok(family.check(at))
        close(180*at[2]/(at[2]+300) - 81*at[2]/(at[2]-60),30)
    }
    assert.equal(intersectSections([gap],[circle(O,Y,300)]).kind,'unresolved')
})

test('an oriented and translated measuring frame carries the predicate, not the track', () => {
    for (const degrees of [0,15,45,90,118]) {
        const frame = SE3.rotateLocal(SE3.rotateLocal(SE3.rotateLocal(
            SE3.translateLocal(SE3.identity(), 123,-48,61), AXIS_Y,45), AXIS_X,17), AXIS_Z,degrees)
        const world = q => SE3.apply(frame,q)
        const eye = world(p)
        const section = beneath.section([null,world(dancer),world(mark)], { frame, nonzero:['z'] })
        const track = ray(world(O), frame.rotation.rotateVec(...Z))
        frame.position[0] += 1000
        const hit = intersectSections([section],[track])
        assert.equal(hit.kind,'point')
        hit.at.forEach((x,i) => close(x,eye[i]))
        assert.ok(section.check(eye))
    }
    assert.equal(beneath.section([null,dancer,mark], { frame:{} }).kind, 'unresolved')
})

test('a sphere is reusable by meet; guidance selects, never changes, the obligation', () => {
    const orbit = relationship(`fn sq(t) (t*t)
fn span(p,q) (sq(p.x-q.x) + sq(p.y-q.y) + sq(p.z-q.z))
def orbit p q r do
  let span(p,q) = r*r
end`)
    const s = orbit.section([null,[1,2,3],5])
    assert.equal(s.sets[0].kind,'sphere')
    const equator = intersectSections([s],[plane([0,0,3],Z)])
    assert.equal(equator.support.kind,'circle')
    assert.deepEqual(guideSection(equator,[8,2,10]).at,[6,2,3])
    assert.equal(guideSection(equator,[1,2,10]).kind,'unresolved')
    const pair = intersectSections([s],[line([1,2,3],Y)])
    assert.deepEqual(guideSection(pair,[1,-6,3]).at,[1,-3,3])
    assert.deepEqual(guideSection(pair,[1,8,3]).at,[1,7,3])
    assert.equal(guideSection(pair,[1,2,3]).kind,'unresolved')
    assert.equal(intersectSections([orbit.section([null,O,0])]).kind, 'point')
})

test('a real cubic is refused; a lost pole is never recovered by guiding', () => {
    const cubic = relationship('fn cube(p) (p.z*p.z*p.z)\ndef bad p do\n let cube(p) = 27\nend')
    assert.equal(cubic.section([null]).kind, 'unresolved')
    const punctured = relationship('fn unit(p) (p.z/p.z)\ndef law p do\n let unit(p) = 1\nend')
    assert.equal(guideSection(intersectSections([punctured.section([null])],[rail]),O).kind,'unresolved')
})
