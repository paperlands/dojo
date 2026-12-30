import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/which-blue.plang', import.meta.url), 'utf8')
const later = `
as other do
  let A = (-99,-20)
  let Blue = (-88,75)
  let pair = (old.x,seen.x)
  let local = (A.x,Blue.x)
end`

test('the old member and the old gauge survive a change in what the gauge measures', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', source + later))
    s.tick(0)
    const A = s.boundSubject('old', 'host'), blue = s.boundSubject('seen', 'host')
    assert.notEqual(A, blue)
    assert.equal(host.children.has('D'), false)
    assert.deepEqual([worldOf(A)[0], worldOf(blue)[0]], [80, 80])
    drive(s)
    const D = host.children.get('D'), other = host.children.get('other')
    assert.equal(host.children.get('A'), A)
    assert.equal(host.children.get('Blue'), blue)
    assert.deepEqual(worldOf(other.children.get('local')), [-99, -88, 0])
    const check = (a, d) => {
        assert.deepEqual(worldOf(other.children.get('pair')), [a, a + d, 0])
        const tips = ['first', 'ring', 'whole', 'difference'].map(key => s.readScalar(key).value.runs[0].at(-1)[0])
        assert.deepEqual(tips, [a, d, a + d, a - d])
    }
    const move = (frame, x) => {
        assert.equal(s.requestMotion(frame, at(x, worldOf(frame)[1]), s.motionRevision, 'world').kind, 'accept')
        drive(s)
    }
    check(80, 0)
    move(D, 20)
    check(80, 20)
    move(A, 60)
    check(60, 20)
    move(D, 60)
    check(60, 60)
    move(A, 20)
    check(20, 60)
    assert.deepEqual(s.errors, [])
})

test('a new question after retirement refuses the old binding even when a fresh meeting gives the same answer', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const meet = () => s.hotSwapChild('host', fork('host', 'jmpto 80 -20\nlet A'), { fresh: true })
    const host = meet()
    s.hotSwapChild('reader', fork('reader', `let kept = A
wait 1
let then = kept.x
let again = A
let now = again.x`))
    s.tick(0)
    const original = host.children.get('A')
    assert.equal(s.boundSubject('kept', 'reader'), original)
    const fresh = meet()
    s.tick(0)
    drive(s)
    const namesake = fresh.children.get('A')
    assert.notEqual(namesake, original)
    assert.equal(s.boundSubject('again', 'reader'), namesake)
    assert.deepEqual(s.readScalar('then', 'reader'), { kind: 'unsupported', message: 'retired subject: A' })
    assert.deepEqual(s.readScalar('now', 'reader'), { kind: 'value', value: 80 })
    assert.equal(s.requestMotion(namesake, at(30, -20), s.motionRevision, 'world').kind, 'accept')
    drive(s)
    assert.equal(s.readScalar('then', 'reader').kind, 'unsupported')
    assert.equal(s.readScalar('now', 'reader').value, 30)
})
