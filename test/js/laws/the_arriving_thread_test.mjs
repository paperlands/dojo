import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import {
    difference, inner, magnitude, overTime, position, quotient, scaled, sum,
} from '../../../assets/js/turtling/quantity.js'
import { worldOf } from './harness.mjs'
import { near, walk } from './walk.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/the-arriving-thread.plang', import.meta.url), 'utf8')
const close = (a, b) => assert.ok(Number.isFinite(a) && Math.abs(a-b) < 1e-8, `${a} vs ${b}`)

function play(source = score, span = 1, rounds = 12) {
    const letters = []
    const w = walk(source, { onShout: (_, tag, value) => letters.push([tag, Number(value)]) })
    const actors = Array.from('ABCD', w.point)
    const poses = [actors.map(worldOf)]
    for (let i = 1; i <= rounds; i++) {
        w.advance(1000*i*span)
        actors.forEach((actor, j) => assert.equal(actor, w.point('ABCD'[j])))
        poses.push(actors.map(worldOf))
    }
    const histories = createObservation(w.s, 1000*rounds*span).histories(actors)
    const [a, b, c] = histories.map(h => overTime(position, h))
    const half = { observe: (time, side) => ({ time, side, value: 0.5, rate: 0 }) }
    const midpoint = overTime(scaled, overTime(sum, b, c), half)
    const ray = overTime(difference, a, midpoint)
    const gap = overTime(magnitude, ray)
    const values = tag => letters.filter(l => l[0] === tag).map(l => l[1])
    return { poses, ray, gap, mode: values('pair'), rate: values('rate'), rise: values('rise'), values }
}

function straightPassageRate(ray, gap) {
    const velocity = overTime(r => r.side !== 'at' && r.rate
        ? { time: r.time, side: r.side, value: r.rate, rate: [0, 0, 0] } : null, ray)
    return overTime(quotient, overTime(inner, ray, velocity), gap)
}

function check(w, span, switchAt, reverse = false) {
    const radial = straightPassageRate(w.ray, w.gap)
    assert.equal(w.mode.length, 12)
    let mode = 0
    w.mode.forEach((chosen, i) => {
        const t = (i+1)*span
        assert.equal(chosen, mode)
        const turn = reverse && !i ? -1 : 1
        w.poses[i].forEach(([x, y], j) => {
            const [u, v] = w.poses[i][j ^ (1+mode)]
            const [a, b] = w.poses[i+1][j]
            near([2*a-x-u, 2*b-y-v], [turn*(v-y), turn*(x-u)], 'rotated about the chosen midpoint')
        })
        const at = w.gap.observe(t, 'left')
        const speed = radial.observe(t, 'left')
        close(at.rate, w.rate[i])
        close(speed.value, at.rate)
        close(speed.rate, w.rise[i])
        const before = w.ray.observe(t - span/2)
        near(before.rate, w.ray.observe(t, 'left').rate, 'straight relative motion on this incoming segment')
        if (switchAt(speed.value, speed.rate)) mode = 1-mode
    })
}

test('the incoming rate commissions actual partners, not the secant, the outgoing rate or a two-sided rate', () => {
    const w = play()
    check(w, 1, v => v > 0)
    const d = w.gap
    assert.ok(d.observe(4).value < d.observe(3).value)
    assert.ok(d.observe(4, 'left').rate > 37)
    assert.ok(d.observe(4, 'right').rate < -4)
    assert.equal(d.observe(4).rate, null)
    assert.deepEqual(w.mode.slice(3, 5), [1, 0])
})

test('same four places at the same instant, opposite arrival rates, different partners', () => {
    const forward = play()
    const reverse = play(score.replace('fn reverse 0', 'fn reverse 1'))
    check(reverse, 1, v => v > 0, true)
    assert.deepEqual(forward.poses[1], reverse.poses[1])
    assert.ok(forward.rate[0] < 0 && reverse.rate[0] > 0)
    assert.notEqual(forward.mode[1], reverse.mode[1])
    assert.notDeepEqual(forward.poses[2], reverse.poses[2])
})

test('a rate of a rate can choose instead; stretching time divides rates by two and accelerations by four', () => {
    const byRise = play(score.replace('exchange(v,a) v>0', 'exchange(v,a) a>50'))
    check(byRise, 1, (_, a) => a > 50)
    const quick = play()
    const slow = play(score.replace('fn span 1', 'fn span 2'), 2)
    check(slow, 2, v => v > 0)
    assert.notDeepEqual(byRise.mode, quick.mode)
    assert.deepEqual(quick.mode, slow.mode)
    quick.rate.forEach((v, i) => {
        close(v, 2*slow.rate[i])
        close(quick.rise[i], 4*slow.rise[i])
    })
})

test('a host that visits only the end can still read every earlier turn without steering it', () => {
    const baseline = play()
    const w = walk(score, { capacity: 1 })
    const actors = Array.from('ABCD', w.point)
    for (let i = 0; i < 256 && !w.s.isSettledThrough(12000); i++) {
        w.s.tick(12000)
        for (const frame of w.s.registry.values()) frame.channel.drain()
    }
    assert.deepEqual(w.s.errors, [])
    assert.ok(w.s.isSettledThrough(12000))
    const histories = createObservation(w.s, 12000).histories(actors)
    for (let t = 1; t <= 12; t++) {
        histories.forEach((h, j) => near(h.observe(t, 'left').position, baseline.poses[t][j], 'same passage'))
    }
    assert.deepEqual(actors.map(worldOf), baseline.poses.at(-1))
})

test('the reader can be silent or ineffectual; removing ink and removing permission are different', () => {
    const bare = score.replace(/color silver[\s\S]*?fn previous/, 'fn previous')
    const watched = play()
    assert.deepEqual(play(bare).poses, watched.poses)
    const stillReading = play(bare.replace('exchange(v,a) v>0', 'exchange(v,a) 0'))
    assert.deepEqual(stillReading.rate.slice(0, 2), watched.rate.slice(0, 2))
    assert.notDeepEqual(stillReading.poses[3], watched.poses[3])
    const live = play(bare.replaceAll('fn previous ray', 'fn previous() ray'))
    assert.deepEqual(live.poses, stillReading.poses)
    assert.ok(live.rate.every(v => v === 0))
    assert.ok(stillReading.rate.some(v => v !== 0))
})

test('a vanished thread stops this policy without inventing a radial direction', () => {
    const contact = play(score.replaceAll('[-100,20,0]', '[-110,115,0]').replaceAll('[-50,-40,0]', '[-60,55,0]'), 1, 1)
    assert.equal(contact.gap.observe(1, 'left').value, 0)
    assert.ok(contact.gap.observe(1, 'left').rate < 0)
    assert.deepEqual(contact.values('contact'), [1])
    assert.deepEqual(contact.rate, [])
    assert.deepEqual(contact.mode, [0])
})
