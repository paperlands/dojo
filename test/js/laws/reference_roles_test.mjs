import test from 'node:test'
import assert from 'node:assert/strict'
import { walk } from './walk.mjs'
import { worldOf } from './harness.mjs'

const drawing = `let A
as dart do
  fw 4
  jmp 1
  fw 2
end
let alias = dart`

test('a shadowing flip receives both beings before its body chooses their roles', () => {
    const w = walk(`fn flip(a,p) (-p)-(-a)
${drawing}
let step = flip(A,alias)`)
    for (const [x,y] of [[9,5],[3,1]]) {
        w.move('A',x,y)
        w.advance(0)
        assert.deepEqual(w.s.readScalar('step').value,[x-7,y,0])
    }
})

test('equal coordinates do not make a signed displacement a place', () => {
    const w = walk(`let A
let friend
let step = A+(-friend)
let pin = A+(-friend.position)
let back = friend+step`)
    w.move('A',9,5)
    for (const [x,y] of [[7,2],[9,5],[-1,6]]) {
        w.move('friend',x,y)
        w.advance(0)
        const expected = [9-x,5-y,0]
        assert.equal(w.point('step'),undefined)
        assert.deepEqual(w.s.readScalar('step').value,expected)
        assert.deepEqual(worldOf(w.point('pin')),expected)
        assert.deepEqual(worldOf(w.point('back')),[9,5,0])
    }
})

test('the same alias supplies the tip and the broken trail in one action', () => {
    const w = walk(`${drawing}
let image = act(alias,alias)
let opposite = flip(alias,A)`,{trace:true})
    w.move('A',9,5)
    w.advance(0)
    assert.deepEqual(worldOf(w.point('opposite')),[5,-5,0])
    assert.deepEqual(w.s.readScalar('image').value.runs,[[[14,0,0],[10,0,0]],[[9,0,0],[7,0,0]]])
})

test('inverse reads the same live point directly, by name and through a parameter', () => {
    const w = walk(`fn via(f,p) f(p)
let A
let inv = inverse
let direct = inverse(A)
let named = inv(A)
let passed = via(inverse,A)`)
    for (const [x,y] of [[9,5],[3,1]]) {
        w.move('A',x,y)
        w.advance(0)
        for (const name of ['direct','named','passed'])
            assert.deepEqual(worldOf(w.point(name)),[x,y,0],name)
    }
})

test('a user inverse and its lifted negative keep the drawing as a being', () => {
    const w = walk(`fn inverse(p) -p
fn via(f,p) f(p)
${drawing}
let undo = -inverse
let step = A+inverse(alias)
let passed = A+via(inverse,alias)
let middle = A+undo(alias)`)
    w.move('A',9,5)
    w.advance(0)
    for (const name of ['step','passed']) assert.deepEqual(w.s.readScalar(name).value,[2,5,0],name)
    assert.deepEqual(worldOf(w.point('middle')),[8,2.5,0])
})

test('rebinding pilot changes a fresh reading but not the reference already reversed', () => {
    const w = walk(`let A=(3,0)
let B=(-3,0)
let pivot
let pilot=A
let away=-pilot
let inv=inverse
as holder do
  let seen = inv(pilot)
  let current = pivot+(pivot+(-pilot))
  let held = pivot+(pivot+away)
end
wait 1
let pilot=B`)
    const place = name => worldOf(w.point('holder').children.get(name))
    for (const [time,x] of [[0,3],[1000,-3]]) {
        w.advance(time)
        assert.deepEqual(place('seen'),[x,0,0])
        assert.deepEqual(place('current'),[-x,0,0])
        assert.deepEqual(place('held'),[-3,0,0])
    }
})
