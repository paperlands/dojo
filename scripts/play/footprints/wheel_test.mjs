import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { wheel, steps, drawing } from './wheel.mjs'
import { trial, inspect } from './fork.mjs'

const source = readFileSync(new URL('../rungs/footprints-wheel.plang', import.meta.url), 'utf8')
const samples = [...wheel(source)]
const draw = rise => drawing(source, samples, rise)
const near = (a,b,tol = 1e-8) => assert.ok(Math.abs(a-b) < tol, `${a} ≠ ${b}`)
const same = (a,b,tol) => a.forEach((n,i) => near(n,b[i],tol))
const distance = (a,b) => Math.hypot(...a.map((x,i) => x-b[i]))

test('a half-turn reaches the fixed fork’s ghost; the two routes share length but not lift', () => {
    const fork = trial(6,15)
    const ghost = inspect(fork,0,0).map(g => g.reading.position)
    assert.equal(samples.length, steps+1)
    for (const s of samples) {
        const { step, k, q, r, p, gauge } = s
        const a = 2*Math.PI*step/steps
        same(p, [3 + 15*Math.cos(a),24 + 15*Math.sin(a),0])
        same(q, [p[0],24,0])
        same(r, [3,p[1],0])
        same(k, [3 - 3*Math.cos(a),0,0])
        near(distance(q,r), 15)
        same(gauge, [18*Math.cos(a),distance(q,k),0])
        same(gauge, samples[steps-step].gauge)
        if (step) {
            for (const key of ['p','k','q','r']) assert.ok(distance(s[key], samples[step-1][key]) < 1.31)
        }
        if (step % (steps/2) === 0) {
            const target = step === steps/2 ? ghost : fork.accepted
            target.forEach((point,i) => same(point,[k,q,r][i]))
        } else {
            assert.ok(distance(q,k) < 30 && r[1] !== 24)
        }
    }
    same(samples[steps/4].gauge, [0,24,0])
    same(samples[steps/4].r, [3,39,0])
    same(samples[3*steps/4].r, [3,9,0])
})

test('a new pen reads the same turn; replaying the displayed source agrees to export precision', () => {
    const before = structuredClone(samples)
    for (const rise of ['lift + span/4','5*(reach - 27)','0.6*lift + 0.4*2*area/15']) {
        const { program, points } = draw(rise)
        for (const { step, tip } of wheel(program)) same(tip, points[step], 1e-6)
    }
    assert.deepEqual(samples,before)
})

test('the pen doubles back under length, but signed area distinguishes the visits', () => {
    const length = draw('5*(reach - 27)')
    const area = draw('2*area/15')
    for (let x = -18; x <= 18; x++) {
        same(length.drop(x,true).stop, length.drop(x,false).stop)
        const top = area.drop(x,true).stop, bottom = area.drop(x,false).stop
        near(top[0], x)
        near(top[1], -bottom[1])
        if (x !== 0 && Math.abs(x) < 18) assert.ok(top[1] > 0)
        else near(top[1],0)
    }
})

test('picking a mark keeps distinct visits, including departure and return', () => {
    const area = draw('2*area/15')
    assert.deepEqual(area.visits(0,0), [steps/4,3*steps/4])
    assert.deepEqual(area.visits(18,0), [0,steps])
    assert.deepEqual(area.visits(22,22), [])
    assert.deepEqual(area.visits(...area.points[8]), [8])
    const length = draw('5*(reach - 27)')
    assert.deepEqual(length.visits(...length.points[8]), [8,steps-8])
})
test('a second loop is born on the left; half area brings the two walks together at −9', () => {
    const one = draw('0.67*lift + 0.33*2*area/15')
    const two = draw('0.6*lift + 0.4*2*area/15')
    const half = draw('0.5*lift + 0.5*2*area/15')
    assert.ok(one.points[steps/2-1][1] > 0)
    assert.ok(two.points[steps/2-1][1] < 0)
    for (const direction of [true,false]) same(half.drop(-9,direction).stop, [-9,0,0])
})

test('the walker stops on the exported chord, not on the smooth ellipse', () => {
    const ellipse = draw('lift')
    const i = ellipse.points.findIndex(([x]) => x < 5)
    const [x0,y0] = ellipse.points[i-1], [x1,y1] = ellipse.points[i]
    const chord = y0 + (5-x0)/(x1-x0)*(y1-y0)
    const ideal = 15*Math.sqrt(1-(5/18)**2)
    assert.ok(ideal-chord > .001)
    same(ellipse.drop(5,true).stop, [5,chord,0])
    same(ellipse.drop(5,false).stop, [5,-chord,0])
})

test('no missing step, invalid reading or off-page walk silently invents ink', () => {
    assert.throws(() => drawing(source,samples.slice(1),'lift'), /full turn/)
    assert.throws(() => drawing(source,samples.toReversed(),'lift'), /in order/)
    for (const bad of ['lift +', 'random', 'lift\nfw 1', '1/0', 'area', 'lift/(span - 18)']) {
        assert.throws(() => draw(bad))
    }
    assert.throws(() => draw('lift').drop(19,true), RangeError)
})
