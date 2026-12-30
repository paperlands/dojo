import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createReceiptClock, createWitnessClock } from '../../../assets/js/hooks/shell/witness-clock.js'

const witness = {
    truncated: false, filtered: 0, sightings: [{ atMs: 100 }],
    experiment: { kind: 'detached', standalone: true, ageMs: null, extent: 'finished', source: 'src' },
}
const stateWith = extra => ({
    phase: 'active', following: true, watching: false, glance: false, followKey: 'a',
    witness, selectedSighting: { atMs: 100 }, ...extra,
})
const running = extra => ({
    key: 'a', phase: 'running', tMs: 150, authorized: true, alone: true,
    caughtUp: true, admittedSource: 'src', ...extra,
})

test('clock detaches a subscription bound while resetting', () => {
    const callbacks = new Set()
    let reads = 0
    let clock
    clock = createWitnessClock({
        turtle: {
            onPass(fn) {
                callbacks.add(fn)
                clock.reset()
                return () => callbacks.delete(fn)
            },
        },
        readPlay: () => { reads += 1; return running() },
        stateOf: () => stateWith(),
        onPlay() {},
    })
    clock.sample(() => {})
    assert.equal(callbacks.size, 0)
    assert.equal(reads, 1)
})

test('cut belongs only to a selected keyed reading and survives only a same-instant step', () => {
    let state = stateWith()
    let play = running()
    const clock = createWitnessClock({
        readPlay: () => play,
        stateOf: () => state,
        onPlay() {},
    })
    clock.sample(() => {})
    const cut = clock.cut()
    assert.equal(cut?.tMs, 150)
    for (const change of [
        { selectedSighting: { atMs: 250 } },
        { selectedSighting: null },
        { followKey: null },
    ]) {
        state = stateWith(change)
        clock.sample(() => {})
        assert.equal(clock.cut(), null, JSON.stringify(Object.keys(change)))
    }
    state = stateWith()
    clock.sample(() => {})
    const kept = clock.cut()
    assert.ok(kept)
    state = stateWith({ visitIndex: 1 })
    clock.sync()
    assert.equal(clock.cut(), kept, 'same-instant direct step retains the selected cut')
    state = stateWith({ selectedSighting: null })
    clock.sync()
    assert.equal(clock.cut(), null, 'losing selection prunes the cut')
})

test('lag holds only a selected same-key cut not in the future', () => {
    let state = stateWith({ watching: true })
    let play = running()
    const clock = createWitnessClock({
        readPlay: () => play,
        stateOf: () => state,
        onPlay() {},
    })
    clock.sample(() => {})
    assert.equal(clock.cut()?.tMs, 150)
    play = running({ caughtUp: false, tMs: 170 })
    clock.sample(() => {})
    assert.equal(clock.cut()?.tMs, 150)
    play = running({ caughtUp: false, tMs: 120 })
    clock.sample(() => {})
    assert.equal(clock.cut(), null, 'a rewind earlier than the cut drops the future age')
    play = running({ tMs: 150 })
    state = stateWith({ watching: true })
    clock.sample(() => {})
    assert.equal(clock.cut()?.tMs, 150)
    state = stateWith({ watching: true, selectedSighting: null })
    play = running({ caughtUp: false, tMs: 170 })
    clock.sample(() => {})
    assert.equal(clock.cut(), null, 'a held pending reading has no receipt')
})

test('receipt time survives a trial change but not withdrawal, even with the same owner and identity', () => {
    const owner = {}, pending = new Map(), paints = []
    let id = 0, now = 0
    const light = createReceiptClock({
        stateOf: () => owner, now: () => now,
        frames: {
            requestAnimationFrame(fn) { pending.set(++id, fn); return id },
            cancelAnimationFrame(frame) { pending.delete(frame) },
        },
        viewOf: () => ({ dom: { style: { setProperty(_, age) { paints.push(age) }, removeProperty() {} } } }),
    })
    const receive = () => light.receive(owner, null, { identity: 'same' })
    const old = receive()
    light.paint()
    const [delayed] = pending.values()
    now = 50
    assert.equal(receive().age(), 50)
    light.reset()
    const next = receive()
    light.paint()
    assert.equal(old.age(), null)
    assert.equal(next.age(), 0)
    delayed()
    assert.deepEqual(paints, ['0', '0'])
    assert.equal(pending.size, 1)
    light.reset()
    assert.equal(pending.size, 0)
})

test('suppression retires a playback receiver even if the cut has not moved', () => {
    const owner = { following: true, followKey: 'p', witness: {} }
    const light = createReceiptClock({ stateOf: () => owner, readCut: () => ({ key: 'p', witness: owner.witness, tMs: 305 }) })
    const receiver = light.receive(owner, { atMs: 300 })
    assert.equal(receiver.age(), 5)
    light.reset()
    assert.equal(receiver.age(), null)
})
