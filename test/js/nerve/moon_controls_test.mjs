import { test } from 'node:test'
import assert from 'node:assert/strict'
import { controlsOf, moonControlsOf } from '../../../assets/js/nerve/controls.js'

const base = (over = {}) => ({
    key: 'A:1',
    ms: 1200,
    phase: 'running',
    caught: false,
    can: { hold: true, resume: false, replay: true },
    pause() { return true },
    replay() { return true },
    ...over,
})

test('without a moon the controls keep the minimal vocabulary', () => {
    assert.deepEqual(controlsOf(base()), {
        toggle: { verb: 'Pause', method: 'pause', permission: 'hold', key: 'A:1' },
        restart: { verb: 'Restart from beginning', method: 'replay', permission: 'replay', key: 'A:1' },
        name: 'Pause',
    })
    assert.deepEqual(moonControlsOf(base()), {
        comparing: false, dirty: false, hasMoon: false, hoverMs: null,
        revert: null, clearReference: null,
    })
})

test('restart routes through rewind when offered and keeps its calm verb even with a standing moon', () => {
    const shown = controlsOf(base({
        moon: { count: 2, comparing: false, hoverMs: null },
        rewind() { return true },
    }))
    assert.equal(shown.toggle.verb, 'Pause')
    assert.equal(shown.restart.verb, 'Restart from beginning')
    assert.equal(shown.restart.method, 'rewind')
})

test('a paused dirty edit keeps Play and offers only revert (never admit or clearReference)', () => {
    const reading = base({
        phase: 'paused',
        dirty: true,
        can: { hold: false, resume: true, replay: true },
        resume() { return true },
        rewind() { return true },
        revert() { return true },
        clearBaseline() { return true },
        moon: { count: 3, comparing: true, hoverMs: null },
    })
    const shown = controlsOf(reading)
    assert.equal(shown.name, 'Play')
    assert.equal(shown.toggle.verb, 'Play')
    assert.equal(shown.toggle.method, 'resume')
    assert.equal(shown.restart.verb, 'Restart from beginning')
    assert.equal(shown.restart.method, 'rewind')

    const moon = moonControlsOf(reading)
    assert.equal(moon.comparing, true)
    assert.equal(moon.dirty, true)
    assert.equal(moon.hasMoon, true)
    assert.equal(moon.revert.verb, 'Revert to baseline')
    assert.equal(moon.revert.method, 'revert')
    assert.equal(moon.clearReference, null, 'a dirty edit offers revert, not clearReference')
})

test('a frozen pause with no resume lease lets Play fall back to rewind', () => {
    const reading = base({
        phase: 'paused',
        authority: 'frozen',
        can: { hold: false, resume: false, replay: true },
        rewind() { return true },
    })
    const shown = controlsOf(reading)
    assert.equal(shown.name, 'Play')
    assert.equal(shown.toggle.method, 'rewind')
    assert.equal(shown.toggle.permission, 'replay')
})

test('clearReference is offered only when paused, clean, and carrying a reference', () => {
    const pausedClean = base({
        phase: 'paused',
        dirty: false,
        baseline: { t0Ms: 0, t1Ms: 2000 },
        moon: { count: 1, comparing: false, hoverMs: 520 },
        clearBaseline() { return true },
        revert() { return true },
    })
    const moon = moonControlsOf(pausedClean)
    assert.equal(moon.hoverMs, 520)
    assert.equal(moon.revert, null)
    assert.equal(moon.clearReference.verb, 'Clear reference')
    assert.equal(moon.clearReference.method, 'clearBaseline')

    const runningWithMoon = base({
        phase: 'running',
        dirty: false,
        moon: { count: 1, comparing: false, hoverMs: null },
        clearBaseline() { return true },
    })
    assert.equal(moonControlsOf(runningWithMoon).clearReference, null, 'clearReference stays hidden while running')
    assert.equal(moonControlsOf(base({ phase: 'paused', moon: { count: 0, comparing: false } })).clearReference, null)
})

