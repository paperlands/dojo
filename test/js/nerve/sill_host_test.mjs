// TWO MOUNTS, ONE HOST. When a successor takes the element, the predecessor's
// teardown and its ASYNC completion are both stale writes: they must leave the host
// exactly as the successor left it. Ownership is the test the instrument already has
// — are these still my nodes? (id:outer-sill-lifetime)
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { mountSill } from '../../../assets/js/nerve/sill.js'
import { startHandTrace } from '../../../assets/js/turtling/profile/hand_trace.js'
import { createVisitComparison } from '../../../assets/js/editor/visit-comparison.js'
import { CLOSED, openAt, radians } from '../../../assets/js/nerve/ring.js'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { followPlay, termInspection } from '../../../assets/js/editor/term-focus.js'
import { walkOf } from '../../../assets/js/editor/parameter-passage.js'

// The smallest host that answers what mountSill asks of one. `innerHTML = …` builds
// fresh nodes, exactly as a real re-mount would, which is how ownership changes hands.
class Host {
    constructor() {
        this.hidden = false
        this.dataset = {}
        this._classes = new Set()
        this._attrs = new Map()
        this._listeners = new Map()
        this._nodes = null
        this.classList = {
            add: (...c) => c.forEach((x) => this._classes.add(x)),
            remove: (...c) => c.forEach((x) => this._classes.delete(x)),
            contains: (c) => this._classes.has(c),
            toggle: (c, on) => (on ? this._classes.add(c) : this._classes.delete(c)),
        }
        this.setAttribute = (k, v) => this._attrs.set(k, v)
        this.removeAttribute = (k) => this._attrs.delete(k)
        this.hasAttribute = (k) => this._attrs.has(k)
        this.addEventListener = (n, fn) => {
            if (!this._listeners.has(n)) this._listeners.set(n, [])
            this._listeners.get(n).push(fn)
        }
        this.removeEventListener = (n, fn) => {
            const fns = this._listeners.get(n)
            if (fns) this._listeners.set(n, fns.filter((f) => f !== fn))
        }
        this.innerHTML = ''
        this.replaceChildren = () => { this._nodes = null }
        this.contains = (node) => node === this._nodes?.['.sill-winder']
        this.querySelector = (sel) => this._nodes?.[sel] ?? null
        this.querySelectorAll = (sel) => this._lists?.[sel] ?? []
    }
    get innerHTML() { return this._html ?? '' }
    set innerHTML(html) {
        this._html = html
        const node = () => {
            const listeners = new Map()
            const attrs = new Map()
            let transform = ''
            const n = {
                textContent: '', disabled: false, hidden: false, _classes: new Set(),
                _attrs: attrs, _transformWrites: 0,
                style: {
                    get transform() { return transform },
                    set transform(v) { transform = v; n._transformWrites++ },
                },
                setAttribute(k, v) { attrs.set(k, v) },
                getAttribute(k) { return attrs.get(k) ?? null },
                removeAttribute(k) { attrs.delete(k) },
                toggleAttribute(k, on) { if (on) attrs.set(k, ''); else attrs.delete(k) },
                getAnimations() { return [] },
                getBoundingClientRect() { return { left: 0, width: 176, top: 0, height: 28 } },
                setPointerCapture() {},
                releasePointerCapture() {},
                addEventListener(name, fn) {
                    if (!listeners.has(name)) listeners.set(name, [])
                    listeners.get(name).push(fn)
                },
                removeEventListener(name, fn) {
                    const fns = listeners.get(name)
                    if (fns) listeners.set(name, fns.filter((f) => f !== fn))
                },
                dispatch(name, evt = {}) { for (const fn of listeners.get(name) ?? []) fn({ type: name, ...evt }) },
                click() { for (const fn of listeners.get('click') ?? []) fn({ type: 'click' }) },
            }
            return n
        }
        const winder = node(), dial = node(), band = node(), coronaMask = node(), wave = node()
        const coronaTurn = node(), faceTurn = node(), time = node(), unit = node()
        const railWrap = node(), rail = node(), railTicksMajor = node(), railTicksMinor = node()
        const railBaseline = node(), railTrack = node(), railRest = node()
        const railHover = node(), railSelection = node(), railEnd = node()
        const railValue = node(), before = node(), join = node(), now = node()
        Object.defineProperty(railValue, 'textContent', { get: () => before.textContent + join.textContent + now.textContent })
        const revert = node(), clearRef = node()
        unit.textContent = 's'
        this._nodes = {
            '.sill-winder': winder, '.sill-dial': dial, '.sill-band': band,
            '.sill-corona-mask': coronaMask, '.sill-wave': wave,
            '.sill-time span': time, '.sill-time small': unit,
            '.sill-rail-wrap': railWrap, '.sill-rail': rail,
            '.sill-rail-ticks-major': railTicksMajor, '.sill-rail-ticks-minor': railTicksMinor,
            '.sill-rail-baseline': railBaseline, '.sill-rail-track': railTrack, '.sill-rail-rest': railRest,
            '.sill-rail-hover': railHover, '.sill-rail-selection': railSelection, '.sill-rail-end': railEnd,
            '.sill-rail-origin': node(), '.sill-rail-values': node(), '.sill-rail-breath': node(), '.sill-rail-siblings': node(), '.sill-rail-memory': node(),
            '.sill-rail-series': node(),
            '.sill-difference': node(), '.sill-difference-hit': node(), '.sill-difference title': node(),
            '.sill-rail-value': railValue, '.sill-rail-prior': node(), '.sill-rail-sample': node(),
            '.sill-rail-probe': node(),
            '.sill-rail-before': before, '.sill-rail-join': join, '.sill-rail-now': now, '.sill-rail-thread': node(),
            '.sill-revert': revert, '.sill-clear-ref': clearRef,
        }
        this._lists = { '.sill-turn': [coronaTurn, faceTurn] }
    }
}

const reading = () => ({
    ms: 1200, phase: 'running', caught: false,
    can: { hold: true, resume: false, replay: true },
    pause: () => true, resume: () => true, replay: () => true,
})

test('a dead sill does not mutate the host its successor took', () => {
    const host = new Host()
    const first = mountSill(host, { read: () => null })     // stages its sunset
    assert.equal(host.classList.contains('is-leaving'), false, 'a fresh mount is not leaving')

    const second = mountSill(host, { read: () => null })    // successor takes the host
    second.paint()                                          // successor stages ITS sunset
    assert.equal(host.classList.contains('is-leaving'), true)

    first.destroy()                                         // predecessor releases late
    assert.equal(host.classList.contains('is-leaving'), true, 'the successor keeps its own state')
    assert.equal(host.hasAttribute('inert'), true, 'and its own inert')
    assert.equal(host.hidden, false, 'and its own visibility')
})

test('a predecessor sunset cannot hide the successor that replaced it', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    const first = mountSill(host, { read: () => null })
    first.paint()                                           // stages a 700ms sunset
    assert.equal(host.classList.contains('is-leaving'), true)

    const second = mountSill(host, { read: reading })       // successor, and it is LIVE
    second.paint()
    assert.equal(host.hidden, false, 'the successor depicts a play')
    assert.equal(host.classList.contains('is-leaving'), false, 'and is not leaving')

    t.mock.timers.tick(800)                                 // the predecessor's sunset completes
    assert.equal(host.hidden, false, 'a stale completion does not hide the successor')
    assert.equal(host.classList.contains('is-leaving'), false, 'nor does it start one')
})

test('a passive reading disables the hand and never acknowledges a click', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    // What the Outer sends until command admission lands: a depiction, explicit all-false
    // abilities, and NO intents. (id:outer-sill)
    const passive = () => ({
        ms: 2400, phase: 'running', caught: false,
        can: { hold: false, resume: false, replay: false },
    })
    const sill = mountSill(host, { read: passive })
    sill.paint()

    const winder = host.querySelector('.sill-winder')
    const dial = host.querySelector('.sill-dial')
    assert.equal(dial.disabled, true, 'the arc cannot hold')
    assert.equal(winder.disabled, true, 'the winder cannot restart')

    dial.click()
    winder.click()
    t.mock.timers.tick(50)
    assert.equal(host.classList.contains('is-rewinding'), false, 'a passive sill acknowledges nothing')
    assert.equal(host.hidden, false, 'and keeps depicting')
})

test('a replaced host rejects the old paint and the old acknowledgement', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    const paused = () => ({ ms: 100, phase: 'paused', caught: false, can: { hold: false, resume: true, replay: false } })
    const running = () => ({ ms: 900, phase: 'running', caught: false, can: { hold: true, resume: false, replay: true } })

    const first = mountSill(host, { read: paused })
    const staleWinder = host.querySelector('.sill-winder')   // the predecessor's own button
    first.paint()
    assert.equal(host.classList.contains('is-paused'), true)

    const second = mountSill(host, { read: running })      // successor takes the host
    second.paint()
    assert.equal(host.classList.contains('is-running'), true)

    first.paint()                                          // the old organ keeps ticking
    assert.equal(host.classList.contains('is-running'), true, 'a stale paint cannot relabel the successor')

    staleWinder.click()                                    // …and its handler must not fire gold
    t.mock.timers.tick(60)
    assert.equal(host.classList.contains('is-rewinding'), false, 'a stale acknowledgement paints nothing')
})

test('a click runs the verb it painted, never its opposite', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    const calls = { pause: 0, resume: 0, replay: 0 }
    let phase = 'running'
    const read = () => ({
        ms: 400, caught: false, phase,
        can: phase === 'running'
            ? { hold: true, resume: false, replay: true }
            : { hold: false, resume: true, replay: true },
        pause: () => { calls.pause++; return true },
        resume: () => { calls.resume++; return true },
        replay: () => { calls.replay++; return true },
    })
    const sill = mountSill(host, { read })
    sill.paint()

    const dial = host.querySelector('.sill-dial')
    phase = 'paused'                 // the world moved under the pointer, no repaint yet
    dial.click()

    assert.equal(calls.resume, 0, 'a painted Pause must never run Resume')
    assert.equal(calls.pause, 0, 'nor run itself from a stale reading')
    assert.equal(dial.disabled, false, 'the click only repaints the offer that stands now')
})

test('a reading that omits its grant enables nothing', () => {
    const host = new Host()
    let called = 0
    const sill = mountSill(host, {
        read: () => ({
            ms: 10, phase: 'running', caught: false,
            pause: () => { called++; return true },
            replay: () => { called++; return true },
        }),
    })
    sill.paint()

    assert.equal(host.querySelector('.sill-dial').disabled, true, 'no grant, no hold')
    assert.equal(host.querySelector('.sill-winder').disabled, true, 'no grant, no restart')
    host.querySelector('.sill-dial').click()
    host.querySelector('.sill-winder').click()
    assert.equal(called, 0, 'an absent fact is not a permission')
})

test('a refused restart paints no acknowledgement', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    const refused = () => ({
        ms: 300, phase: 'finished', caught: false,
        can: { hold: false, resume: false, replay: true },
        replay: () => false,
    })
    const sill = mountSill(host, { read: refused })
    sill.paint()
    host.querySelector('.sill-winder').click()
    assert.equal(host.classList.contains('is-rewinding'), false, 'a refusal is not a beat')
})

test('a held glow does not outlive its reading', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    let current = {
        ms: 300, phase: 'finished', caught: false,
        can: { hold: false, resume: false, replay: true },
        replay: () => true,
    }
    const sill = mountSill(host, { read: () => current })
    sill.paint()
    host.querySelector('.sill-winder').click()
    assert.equal(host.classList.contains('is-rewinding'), true, 'the accepted rewind is lit')

    current = null                   // a different play arrives inside the beat
    sill.paint()
    assert.equal(host.classList.contains('is-rewinding'), false, 'the next play does not inherit its glow')
})

// A replay can end the play it restarts. The instrument must not don the glow
// on its way out, and nothing may inherit it. (id:outer-sill-lifetime)
test('an accepted replay that dies with its reading paints no glow', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    let current = {
        ms: 300, phase: 'finished', caught: false,
        can: { hold: false, resume: false, replay: true },
        replay: () => { current = null; return true },     // accepted, then gone
    }
    const sill = mountSill(host, { read: () => current })
    sill.paint()
    host.querySelector('.sill-winder').click()

    assert.equal(host.classList.contains('is-rewinding'), false, 'a dead reading earns no acknowledgement')
    assert.equal(host.hidden, false, 'and the sunset is still the only exit')
})

// The play's identity, not the verb's name: a successor offering the same
// Pause is not the Pause the hand saw. (id:outer-sill-lifetime)
test('a same-named verb on another play is not the painted verb', () => {
    const host = new Host()
    const calls = { first: 0, second: 0 }
    let key = 'A:1'
    const read = () => ({
        key, ms: 400, phase: 'running', caught: false,
        can: { hold: true, resume: false, replay: true },
        pause: () => { calls[key === 'A:1' ? 'first' : 'second']++; return true },
        replay: () => true,
    })
    const sill = mountSill(host, { read })
    sill.paint()

    key = 'B:1'                          // the same phase, the same verb, a new play
    host.querySelector('.sill-dial').click()

    assert.equal(calls.first, 0, 'the old play is never asked again')
    assert.equal(calls.second, 0, 'and the new one is not asked for a verb painted on the old')
    assert.equal(host.querySelector('.sill-dial').disabled, false, 'the repaint offers the new play')
})

test('an instant the reader never supplied is not painted', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    const sill = mountSill(host, {
        read: () => ({ ms: undefined, phase: 'running', caught: false, can: {} }),
    })
    sill.paint()
    sill.paint()

    assert.equal(host.querySelector('.sill-time span').textContent, '', 'no instant is invented, not even zero')
    assert.equal(host.classList.contains('is-leaving'), true, 'the instrument says nothing instead')
})

// A caller may hold a reused host. The successor owns its presentation: an
// inherited glow or exit is not its state, and the predecessor's deadlines
// cannot end the successor's beat. (id:outer-sill-lifetime)
test('a successor takes presentation it owns', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    const beat = () => ({
        ms: 300, phase: 'finished', caught: false,
        can: { hold: false, resume: false, replay: true },
        replay: () => true,
    })
    const first = mountSill(host, { read: beat })
    first.paint()
    host.querySelector('.sill-winder').click()
    assert.equal(host.classList.contains('is-rewinding'), true, 'the predecessor earns its beat')

    t.mock.timers.tick(300)
    const second = mountSill(host, { read: beat })
    assert.equal(host.classList.contains('is-rewinding'), false, 'the successor inherits no glow')
    second.paint()
    host.querySelector('.sill-winder').click()
    assert.equal(host.classList.contains('is-rewinding'), true, 'and earns its own')

    t.mock.timers.tick(300)                 // t=600: the predecessor's deadline comes due
    assert.equal(host.classList.contains('is-rewinding'), true, "an old timer cannot end a successor's beat")

    t.mock.timers.tick(400)                 // t=1000: the successor's own deadline does
    assert.equal(host.classList.contains('is-rewinding'), false, 'a beat still ends when its own time is up')
})

test('a successor is not left mid-exit by an inherited sunset', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    const first = mountSill(host, { read: () => null })
    first.paint()                                            // stages a sunset
    assert.equal(host.classList.contains('is-leaving'), true)

    const second = mountSill(host, { read: () => null })
    assert.equal(host.classList.contains('is-leaving'), false, 'the successor starts standing')
    assert.equal(host.hasAttribute('inert'), false, 'and reachable')
})

// Two accepted rewinds inside one beat must RESTART the named one-shot, not
// merely extend a class that is already present. (id:nav-core-sill)
test('a second accepted rewind restarts the acknowledgement', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    const finished = () => ({
        ms: 300, phase: 'finished', caught: false,
        can: { hold: false, resume: false, replay: true },
        replay: () => true,
    })
    const sill = mountSill(host, { read: finished })
    sill.paint()

    const winder = host.querySelector('.sill-winder')
    const wave = host.querySelector('.sill-wave')
    let restarts = 0
    let waveRestarts = 0
    host.getAnimations = () => []                       // the named path is available
    winder.getAnimations = () => [{
        animationName: 'sill-rewind',
        cancel() { restarts++ },
        play() {},
    }]
    wave.getAnimations = () => [{
        animationName: 'sill-ack',
        cancel() { waveRestarts++ },
        play() {},
    }]

    winder.click()
    t.mock.timers.tick(300)
    winder.click()                                      // inside the first beat

    assert.equal(restarts, 2, 'each accepted rewind restarts its own winder animation')
    assert.equal(waveRestarts, 2, 'and restarts the chord riding the band')
})

// The beat belongs to the winder's gesture, not to the replay method: the dial's
// phase-dependent replay is a different affordance and paints no gold.
test('the winder acknowledges a restart; the dial does not', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const host = new Host()
    const finished = () => ({
        ms: 300, phase: 'finished', caught: false,
        can: { hold: false, resume: false, replay: true },
        replay: () => true,
    })
    const sill = mountSill(host, { read: finished })
    sill.paint()
    host.querySelector('.sill-dial').click()
    assert.equal(host.classList.contains('is-rewinding'), false, "the dial's replay is not the winder's gesture")
    host.querySelector('.sill-winder').click()
    assert.equal(host.classList.contains('is-rewinding'), true, 'the winder is')
})

const degOf = (node) => Number(node.style.transform.match(/rotate\((-?[\d.]+)deg\)/)?.[1])

test('elapsed time turns both band and corona in lockstep and skips redundant writes', () => {
    const host = new Host()
    let ms = 0
    const sill = mountSill(host, {
        read: () => ({ key: 'A:1', ms, phase: 'running', caught: false, can: {} }),
    })
    sill.paint()
    const [coronaTurn, faceTurn] = host.querySelectorAll('.sill-turn')
    assert.equal(coronaTurn.style.transform, 'rotate(99deg)')
    assert.equal(faceTurn.style.transform, 'rotate(99deg)')

    sill.paint()                                        // same instant: zero redundant writes
    assert.equal(coronaTurn._transformWrites, 1)
    assert.equal(faceTurn._transformWrites, 1)

    ms = 1300                                           // quarter lap = +90°
    sill.paint()
    assert.equal(degOf(coronaTurn), 189)
    assert.equal(degOf(faceTurn), 189)
    assert.equal(coronaTurn._transformWrites, 2)
    assert.equal(faceTurn._transformWrites, 2)
})

test('settlement closes both contours and glides the head to the nearest zenith', () => {
    const host = new Host()
    let current = { key: 'A:1', ms: 3000, phase: 'running', caught: false, can: {} }
    const sill = mountSill(host, { read: () => current })
    sill.paint()
    const [coronaTurn, faceTurn] = host.querySelectorAll('.sill-turn')
    const before = degOf(faceTurn)                      // ~306.69°

    current = { key: 'A:1', ms: 3000, phase: 'finished', caught: false, can: {} }
    sill.paint()
    assert.equal(degOf(faceTurn), 360, 'glides forward to nearest zenith (360°)')
    assert.equal(degOf(coronaTurn), 360, 'corona shares the zenith settle')
    assert.ok(Math.abs(degOf(faceTurn) - before) < 60)
    assert.equal(
        host.querySelector('.sill-band').getAttribute('d'),
        host.querySelector('.sill-corona-mask').getAttribute('d'),
        'band and corona mask share the closed contour',
    )

    const writes = faceTurn._transformWrites
    sill.paint()                                        // idle repaints after settle write nothing
    assert.equal(faceTurn._transformWrites, writes)
})

// A compositor frame loop the test drives by hand: the closure is a WALK, so its
// intermediate shapes are facts a browser would show and Node would otherwise skip.
const contours = d => d.match(/M/g).length
function clockwork() {
    const perf = Object.getOwnPropertyDescriptor(globalThis, 'performance')
    const raf = globalThis.requestAnimationFrame
    const caf = globalThis.cancelAnimationFrame
    const frames = []
    let now = 0
    Object.defineProperty(globalThis, 'performance', { configurable: true, writable: true, value: { now: () => now } })
    globalThis.requestAnimationFrame = (fn) => frames.push(fn)
    globalThis.cancelAnimationFrame = () => { frames.length = 0 }
    return {
        frames,
        at(t) { now = t },
        tick() { frames.shift()?.() },
        restore() {
            if (perf) Object.defineProperty(globalThis, 'performance', perf)
            if (raf === undefined) delete globalThis.requestAnimationFrame
            else globalThis.requestAnimationFrame = raf
            if (caf === undefined) delete globalThis.cancelAnimationFrame
            else globalThis.cancelAnimationFrame = caf
        },
    }
}

// The turn is a 300ms glide retargeted every tick, so the dial's last TARGET stands ahead
// of the light the eye actually sees. The brush is the light's, not the clock's.
// (id:nav-core-sill)
test('the brush rides the light, never its last target', () => {
    const prior = globalThis.getComputedStyle
    const light = 175, pointed = 189        // the dial asked for 189°; the light is still at 175°
    const rad = light * Math.PI / 180
    const cos = Math.cos(rad), sin = Math.sin(rad)
    globalThis.getComputedStyle = () => ({ transform: `matrix(${cos}, ${sin}, ${-sin}, ${cos}, 0, 0)` })
    try {
        const host = new Host()
        const sill = mountSill(host, {
            read: () => ({ key: 'A:1', ms: 1300, phase: 'running', caught: false, can: {} }),
        })
        sill.paint()
        const band = host.querySelector('.sill-band').getAttribute('d')
        assert.equal(band, openAt(radians(light)), 'built where the light stands')
        assert.notEqual(band, openAt(radians(pointed)), 'not where the dial last pointed')
    } finally {
        if (prior === undefined) delete globalThis.getComputedStyle
        else globalThis.getComputedStyle = prior
    }
})

test('the day ends by walking the aperture shut, never by switching the face', () => {
    const clock = clockwork()
    try {
        const host = new Host()
        let current = { key: 'A:1', ms: 0, phase: 'running', caught: false, can: {} }
        const sill = mountSill(host, { read: () => current })
        sill.paint()
        const band = host.querySelector('.sill-band')
        assert.equal(contours(band.getAttribute('d')), 1, 'a live play leaves an aperture')

        current = { key: 'A:1', ms: 0, phase: 'finished', caught: false, can: {} }
        sill.paint()
        assert.equal(clock.frames.length, 1, 'the closure asks for a frame')
        assert.equal(contours(band.getAttribute('d')), 1, 'and begins on the band that was already there')

        clock.at(310)
        clock.tick()
        assert.equal(contours(band.getAttribute('d')), 1, 'halfway the band is still one contour')
        assert.notEqual(band.getAttribute('d'), CLOSED, 'and not yet the ring')

        clock.at(700)
        clock.tick()
        assert.equal(band.getAttribute('d'), CLOSED, 'the seal lands on the shipped ring')
        assert.equal(
            host.querySelector('.sill-corona-mask').getAttribute('d'),
            CLOSED,
            'the haze wears the same silhouette',
        )
        assert.equal(clock.frames.length, 0, 'and the walk stops asking for frames')
    } finally {
        clock.restore()
    }
})

test('a rewind breathes the aperture open; a sill that arrives finished closes nothing', () => {
    const clock = clockwork()
    try {
        const host = new Host()
        let current = { key: 'A:1', ms: 0, phase: 'finished', caught: false, can: {} }
        const sill = mountSill(host, { read: () => current })
        sill.paint()
        const band = host.querySelector('.sill-band')
        assert.equal(band.getAttribute('d'), CLOSED, 'a finished play wears the ring')
        assert.equal(clock.frames.length, 0, 'and the instrument did not act out a closing it never saw')

        current = { key: 'A:2', ms: 0, phase: 'running', caught: false, can: {} }
        sill.paint()
        assert.equal(clock.frames.length, 1, 'the rewind breathes rather than cuts')

        clock.at(400)
        clock.tick()
        assert.equal(contours(band.getAttribute('d')), 1, 'and lands on the open band')
        assert.equal(clock.frames.length, 0, 'in less than the day took to shut it')
    } finally {
        clock.restore()
    }
})

test('a rewind after multiple laps unwraps within half a turn instead of whipping back', () => {
    const host = new Host()
    let current = { key: 'A:1', ms: 0, phase: 'running', caught: false, can: {} }
    const sill = mountSill(host, { read: () => current })
    for (let t = 0; t <= 26000; t += 2600) {            // 5 full laps -> 1899°
        current = { key: 'A:1', ms: t, phase: 'running', caught: false, can: {} }
        sill.paint()
    }
    const [, faceTurn] = host.querySelectorAll('.sill-turn')
    const atEnd = degOf(faceTurn)
    assert.equal(atEnd, 1899)

    // Rewind to 0ms (new incarnation): stays at 1899° (0° whip), then advances smoothly.
    current = { key: 'A:2', ms: 0, phase: 'running', caught: false, can: {} }
    sill.paint()
    assert.ok(Math.abs(degOf(faceTurn) - atEnd) <= 180, 'rewind never spins backward across laps')

    current = { key: 'A:2', ms: 1300, phase: 'running', caught: false, can: {} }
    sill.paint()
    assert.equal(degOf(faceTurn), 1989, 'continuous advance resumes from the unwrapped lap')
})

test('reduced motion holds the dial calm without per-tick rotation writes', () => {
    const prior = globalThis.matchMedia
    globalThis.matchMedia = () => ({ matches: true })
    try {
        const host = new Host()
        let current = { key: 'A:1', ms: 0, phase: 'running', caught: false, can: {} }
        const sill = mountSill(host, { read: () => current })
        sill.paint()
        const [, faceTurn] = host.querySelectorAll('.sill-turn')
        assert.equal(degOf(faceTurn), 99)

        current = { key: 'A:1', ms: 2400, phase: 'running', caught: false, can: {} }
        sill.paint()
        assert.equal(faceTurn._transformWrites, 1, 'no rotation writes while running under reduced motion')

        current = { key: 'A:1', ms: 2400, phase: 'finished', caught: false, can: {} }
        sill.paint()
        assert.equal(degOf(faceTurn), 0, 'finished rests calmly at zenith')
    } finally {
        if (prior === undefined) delete globalThis.matchMedia
        else globalThis.matchMedia = prior
    }
})

test('readings past a minute format as m:ss.t and drop the seconds suffix', () => {
    const host = new Host()
    let ms = 4200
    const sill = mountSill(host, {
        read: () => ({ key: 'A:1', ms, phase: 'running', caught: false, can: {} }),
    })
    sill.paint()
    assert.equal(host.querySelector('.sill-time span').textContent, '4.2')
    assert.equal(host.querySelector('.sill-time small').textContent, 's')

    ms = 62400
    sill.paint()
    assert.equal(host.querySelector('.sill-time span').textContent, '1:02.4')
    assert.equal(host.querySelector('.sill-time small').textContent, '')
})


test('a sideways pull on the playing dial takes one pause and scrubs either way; release never toggles play', () => {
    const host = new Host(), seeks = []
    let pauses = 0, resumes = 0
    const current = {
        key: 'A:1', authorized: true, alone: true, phase: 'running', ms: 2000, tMs: 2000,
        can: { hold: true, replay: true }, canScrub: false,
        pause() {
            pauses++
            Object.assign(current, { phase: 'paused', originMs: 2000, pinMs: 2000,
                canScrub: true, can: { resume: true, replay: true } })
            return true
        },
        resume() { resumes++; return true },
        scrubTo(ms) { seeks.push(ms); current.ms = current.tMs = current.pinMs = ms; return true },
    }
    const sill = mountSill(host, { read: () => current })
    sill.paint()
    const dial = host.querySelector('.sill-dial')
    const send = (event, clientX) => dial.dispatch(event, { clientX, pointerId: 7, pointerType: 'touch' })
    send('pointerdown', 50)
    send('pointermove', 53)
    assert.equal(pauses, 0)
    send('pointermove', 70)
    assert.equal(pauses, 1)
    assert.ok(seeks[0] < 2000)
    send('pointermove', 30)
    assert.ok(seeks[1] > 2000)
    send('pointerup', 30)
    dial.dispatch('click', { detail: 1 })
    assert.equal(resumes, 0)
    assert.equal(pauses, 1)
    assert.equal(host.querySelector('.sill-rail-wrap').hidden, false)
    send('pointerdown', 50)
    send('pointerup', 50)
    dial.dispatch('click', { detail: 1 })
    assert.equal(resumes, 1)
    sill.destroy()
})

test('a dial drag cannot take another play, a grabbed hand, a late frontier or a foreign lease', () => {
    for (const patch of [{ key: 'other' }, { handGrabbing: true }, { caughtUp: false }, { can: {} }, { authorized: false }]) {
        const host = new Host()
        const current = {
            key: 'A:1', authorized: true, alone: true, phase: 'running', ms: 2000, tMs: 2000,
            can: { hold: true }, pause: () => assert.fail('stale drag took the play'),
        }
        const sill = mountSill(host, { read: () => current })
        sill.paint()
        const dial = host.querySelector('.sill-dial')
        dial.dispatch('pointerdown', { pointerId: 1, clientX: 80 })
        Object.assign(current, patch)
        dial.dispatch('pointermove', { pointerId: 1, clientX: 60 })
        dial.dispatch('pointerup', { pointerId: 1, clientX: 60 })
        dial.dispatch('click', { detail: 1 })
        sill.destroy()
    }
})
test('the sundial rail unfurls only on paused and stays hidden on running and finished', () => {
    const host = new Host()
    let current = {
        ms: 1200, tMs: 1200, phase: 'running', caught: false, key: 'A:1',
        can: { hold: true, resume: false, replay: true },
        canScrub: false,
        pause() { return true }, replay() { return true },
    }
    const sill = mountSill(host, { read: () => current })
    sill.paint()
    assert.equal(host.classList.contains('has-rail'), false)
    assert.equal(host.querySelector('.sill-rail-wrap').hidden, true)

    current = {
        ...current,
        phase: 'paused', canScrub: true,
        baseline: { t0Ms: 0, t1Ms: 2400 },
        can: { hold: false, resume: true, replay: true },
        resume() { return true }, scrubTo() { return true },
    }
    sill.paint()
    assert.equal(host.classList.contains('has-rail'), true)
    assert.equal(host.querySelector('.sill-rail-wrap').hidden, false)
    assert.equal(host.querySelector('.sill-rail-baseline').getAttribute('x2'), '114.4')
    assert.ok(host.querySelector('.sill-rail-ticks-major').getAttribute('d').length > 0)

    current = { ...current, phase: 'finished', canScrub: false }
    sill.paint()
    assert.equal(host.classList.contains('has-rail'), false)
    assert.equal(host.querySelector('.sill-rail-wrap').hidden, true)
})

test('the pause magnet takes clicks and drags but never swallows precise key steps', () => {
    const host = new Host()
    const stops = []
    const r = {
        ms: 500, pinMs: 500, phase: 'paused', key: 'walk', canScrub: true, originMs: 1000.25,
        endMs: 2000, baseline: { t0Ms: 0, t1Ms: 600 },
        scrubTo(value) { stops.push(value); r.pinMs = r.ms = value; return true },
        goToOrigin() { return r.scrubTo(r.originMs) },
    }
    const sill = mountSill(host, { read: () => r })
    sill.paint()
    const rail = host.querySelector('.sill-rail'), mark = host.querySelector('.sill-rail-origin')
    const pointer = (name, x) => rail.dispatch(name, { pointerId: 7, clientX: x })
    assert.equal(mark.getAttribute('x1'), '110.01')
    pointer('pointerdown', 112)
    pointer('pointerup', 112)
    assert.deepEqual(stops, [1000.25])
    assert.equal(mark.getAttribute('hidden'), '')
    rail.dispatch('keydown', { key: 'ArrowLeft' })
    assert.equal(stops.at(-1), 800)
    pointer('pointerdown', 88)
    pointer('pointermove', 80)
    assert.equal(stops.at(-1), 1000.25)
    pointer('pointermove', 79)
    pointer('pointermove', 78)
    assert.equal(stops.length, 3)
    pointer('pointermove', 75)
    assert.ok(stops.at(-1) > r.originMs, 'small moves accumulate through the snap zone')
    pointer('pointerup', 75)
    rail.dispatch('keydown', { key: 'Enter' })
    assert.equal(stops.at(-1), r.originMs)
    sill.destroy()
})
test('comparison at the fixed index: thread, reunion, unfinished spelling, then no residue', () => {
    const host = new Host(), field = createWitnessField()
    const values = [50, 25, 0], ghost = [0, 25, 50]
    let series = { values, ghost, preview: true }
    const visits = { read: () => field.state, comparison: () => series, stepVisit: field.stepVisit }
    const sill = mountSill(host, { read: () => null, visits })
    const part = name => host.querySelector('.sill-rail-' + name)
    const term = { from: 11, to: 12, text: 'x' }
    field.showSeries({ term, line: 1, caller: { input: 'x', domain: [0, 1, 2] }, values }, 1)
    sill.paint()
    assert.equal(part('value').textContent, '0 ⇢ 50')
    assert.equal(part('thread').getAttribute('y1'), part('prior').getAttribute('cy'))
    assert.equal(part('thread').getAttribute('y2'), part('sample').getAttribute('cy'))
    assert.notEqual(part('thread').getAttribute('hidden'), '')
    field.stepVisit(1)
    sill.paint()
    assert.equal(part('value').textContent, '25 = 25')
    assert.equal(part('prior').getAttribute('cy'), part('sample').getAttribute('cy'))
    assert.equal(part('thread').getAttribute('hidden'), '')
    field.stepVisit(1)
    series = { values: [null, null, null], ghost, holding: true }
    sill.paint()
    assert.equal(part('value').textContent, '50 → …')
    assert.equal(part('sample').getAttribute('hidden'), '')
    assert.notEqual(part('prior').getAttribute('hidden'), '')
    assert.match(host.querySelector('.sill-rail').getAttribute('aria-valuetext'), /waiting/)
    series = { values, ghost }
    sill.paint()
    assert.equal(part('value').textContent, '50 → 0')
    assert.notEqual(part('thread').getAttribute('hidden'), '')
    field.clear()
    sill.paint()
    assert.equal(part('thread').getAttribute('hidden'), '')
    assert.equal(part('value').textContent, '')
    sill.destroy()
})
test('a marked split reads the first unequal visit and returns without touching time or reviving stale comparisons', () => {
    const host = new Host()
    const field = createWitnessField()
    const comparison = createVisitComparison()
    const visits = { read: () => field.state, comparison: comparison.read, stepVisit: field.stepVisit }
    const play = {
        ms: 50, tMs: 50, phase: 'paused', key: 'one', canScrub: true,
        scrubTo() { assert.fail('the difference is a visit, not a time') },
    }
    const sill = mountSill(host, { read: () => play, visits })
    const now = 'loop 6 do\n  fw mod(count, 4)\nend'
    const old = now.replace(', 4', ', 3')
    const from = now.indexOf('mod')
    const term = { from, to: now.lastIndexOf(')') + 1, text: 'mod(count, 4)' }
    field.inspectSource(now, 2, { term, evalOpts: termInspection })
    comparison.select(field.state, now)
    comparison.reference(old)
    sill.paint()
    const rail = host.querySelector('.sill-rail')
    const split = host.querySelector('.sill-difference')
    const target = host.querySelector('.sill-difference-hit')
    const jump = () => rail.dispatch('keydown', { key: 'Enter', shiftKey: true })
    const tap = { pointerId: 1, clientX: 114, clientY: 10, target }
    assert.match(rail.getAttribute('aria-description'), /First difference at visit 4/)
    assert.match(rail.getAttribute('aria-keyshortcuts'), /Shift\+Enter/)
    rail.dispatch('pointerdown', tap)
    rail.dispatch('pointerup', tap)
    assert.equal(field.state.visitIndex, 3)
    assert.equal(host.querySelector('.sill-rail-value').textContent, '0 → 3')
    assert.equal(split.getAttribute('data-return'), '')
    assert.match(rail.getAttribute('aria-description'), /Return to visit 1/)
    jump()
    assert.equal(field.state.visitIndex, 0)
    rail.dispatch('keydown', { key: 'End' })
    jump()
    assert.equal(field.state.visitIndex, 3)
    jump()
    assert.equal(field.state.visitIndex, 5)
    rail.dispatch('pointerdown', tap)
    comparison.reference(now.replace(', 4', ', 2'))
    sill.paint()
    rail.dispatch('pointerup', tap)
    assert.equal(field.state.visitIndex, 5)
    assert.match(rail.getAttribute('aria-description'), /First difference at visit 3/)
    comparison.reference(null)
    sill.paint()
    assert.equal(split.getAttribute('hidden'), '')
    jump()
    assert.equal(field.state.visitIndex, 5)
    assert.equal(play.tMs, 50)
    sill.destroy()
})
test('visits borrow neither the pause magnet nor its clock, and retiring the old curve repaints the same visit', () => {
    const host = new Host()
    const field = createWitnessField()
    const comparison = createVisitComparison()
    const visits = { read: () => field.state, comparison: comparison.read, stepVisit: field.stepVisit, clear: field.clear }
    const r = {
        ms: 5, phase: 'paused', key: 'one', originMs: 2, canScrub: true,
        scrubTo() { assert.fail('a visit cannot seek time') },
        goToOrigin() { assert.fail('a visit cannot touch the time magnet') },
    }
    const sill = mountSill(host, { read: () => r, visits })
    const source = 'loop 5 do\n fw count*2\nend'
    const from = source.indexOf('count')
    const term = { from, to: from + 7, text: 'count*2' }
    field.inspectSource(source, 2, { term, evalOpts: termInspection })
    comparison.select(field.state, source)
    comparison.reference(source.replace('*2', '*3'))
    sill.paint()
    const rail = host.querySelector('.sill-rail'), mark = host.querySelector('.sill-rail-origin')
    const memory = host.querySelector('.sill-rail-memory')
    const series = host.querySelector('.sill-rail-series')
    const curve = memory.getAttribute('d'), position = series.getAttribute('transform')
    assert.equal(mark.getAttribute('hidden'), '')
    rail.dispatch('keydown', { key: 'ArrowRight' })
    assert.equal(host.querySelector('.sill-rail-value').textContent, '3 → 2')
    assert.ok(memory.getAttribute('d').startsWith('M'))
    assert.equal(memory.getAttribute('d'), curve, 'stepping does not redraw the function')
    assert.notEqual(series.getAttribute('transform'), position)
    comparison.reference(null)
    sill.paint()
    assert.equal(memory.getAttribute('d'), '')
    assert.equal(host.querySelector('.sill-rail-value').textContent, '2')
    field.clear()
    sill.paint()
    assert.equal(rail.getAttribute('aria-label'), 'Scrub time')
    assert.ok(Number(mark.getAttribute('x1')) < 88)
    sill.destroy()
})
test('one lunar ruler reads the selected expression and then returns to the untouched time axis', () => {
    const host = new Host(), seeks = []
    const reading = {
        ms: 1000, tMs: 1000, phase: 'paused', key: 'A:1', canScrub: true,
        scrubTo(ms) { seeks.push(ms); return true },
    }
    const field = createWitnessField()
    const visits = { read: () => field.state, stepVisit: field.stepVisit, clear: field.clear }
    const sill = mountSill(host, { read: () => reading, visits })
    const source = 'loop 5 do\n  fw count*2\nend'
    const from = source.indexOf('count')
    const term = { from, to: from + 5, text: 'count' }
    field.inspectSource(source, 2, { term, evalOpts: termInspection })
    sill.paint()
    const rail = host.querySelector('.sill-rail')
    assert.equal(rail.getAttribute('aria-label'), 'Inspect count')
    rail.dispatch('keydown', { key: 'ArrowRight' })
    assert.equal(field.state.visitIndex, 1)
    assert.equal(rail.getAttribute('aria-valuenow'), '2')
    assert.match(rail.getAttribute('aria-valuetext'), /value 1$/)
    rail.dispatch('pointerdown', { pointerId: 1, clientX: 88 })
    rail.dispatch('pointermove', { pointerId: 1, clientX: 44 })
    assert.equal(field.state.visitIndex, 3)
    field.clear()
    sill.paint()
    rail.dispatch('pointerup', { pointerId: 1, clientX: 44 })
    assert.equal(host.querySelector('.sill-rail'), rail)
    assert.equal(rail.getAttribute('aria-label'), 'Scrub time')
    assert.equal(rail.getAttribute('aria-valuenow'), '1')
    assert.deepEqual(seeks, [])
    rail.dispatch('keydown', { key: 'ArrowLeft' })
    assert.deepEqual(seeks, [900])
    sill.destroy()
})
test('the detached profile has no current value until a visit is chosen', () => {
    const source = 'loop 5 do\n  fw count\nend'
    const host = new Host(), field = createWitnessField()
    const { result } = field.inspectSource(source, 2, { evalOpts: termInspection })
    const from = source.indexOf('count')
    const term = { from, to: from + 5, text: 'count' }
    field.clear()
    field.attend(result.witness, 2, from, 1, term)
    field.watch(term)
    const visits = { read: () => field.state, stepVisit: field.stepVisit }
    const sill = mountSill(host, { read: () => null, visits })
    sill.paint()
    const value = host.querySelector('.sill-rail-value')
    assert.equal(field.observe().kind, 'overview')
    assert.equal(value.textContent, '')
    host.querySelector('.sill-rail').dispatch('keydown', { key: 'ArrowRight' })
    assert.equal(value.textContent, '0')
    sill.destroy()
})
test('moving only the cursor patches the reading without indexing or writing another curve', t => {
    const host = new Host()
    const field = createWitnessField({ onStateChange: () => sill.paint() })
    const visits = { read: () => field.state, stepVisit: field.stepVisit, clear: field.clear }
    const sill = mountSill(host, { read: () => null, visits })
    t.after(() => { field.dispose(); sill.destroy() })
    field.inspectSource('loop 3 do\n fw count\nend', 2, { evalOpts: termInspection })
    const trace = startHandTrace(null)
    t.after(trace.stop)
    field.stepVisit(1)
    const { rows: [step] } = trace.read()
    assert.equal(step.kind, 'stepVisit')
    assert.ok(step.railMs >= 0)
    assert.equal(step.svgChars, 0)
    assert.equal(step.indexed, 0)
})
test('an untimed stop has a step and no time ruler; a question still brings its visit graph', () => {
    const host = new Host(), field = createWitnessField()
    const visits = { read: () => field.state, stepVisit: field.stepVisit }
    const play = { key: 'A', ms: 0, phase: 'paused', caught: true, can: {}, step: 2, timed: false }
    const sill = mountSill(host, { read: () => play, visits })
    const rail = host.querySelector('.sill-rail-wrap')
    sill.paint()
    assert.equal(host.querySelector('.sill-time span').textContent, 'Step 2')
    assert.equal(host.querySelector('.sill-time small').textContent, '')
    assert.equal(rail.hidden, true)
    field.inspectSource('loop 3 do\n fw count\nend', 2, { evalOpts: termInspection })
    sill.paint()
    assert.equal(rail.hidden, false)
    host.querySelector('.sill-rail').dispatch('keydown', { key: 'End' })
    assert.equal(field.state.visitIndex, 2)
    field.clear()
    Object.assign(play, { timed: true, endMs: 100 })
    sill.paint()
    assert.equal(rail.hidden, false)
    assert.equal(host.querySelector('.sill-time span').textContent, '0.00')
    assert.equal(host.querySelector('.sill-time small').textContent, 's')
    sill.destroy()
})
test('an instantaneous loop can use the ruler without fabricating a play or clock', () => {
    const host = new Host(), field = createWitnessField()
    const visits = { read: () => field.state, stepVisit: field.stepVisit, clear: field.clear }
    const sill = mountSill(host, { read: () => null, visits })
    field.inspectSource('loop 3 do\n fw count\nend', 2, { evalOpts: termInspection })
    sill.paint()
    assert.equal(host.hidden, false)
    assert.equal(host.classList.contains('visits-only'), true)
    assert.equal(host.querySelector('.sill-dial').disabled, true)
    host.querySelector('.sill-rail').dispatch('keydown', { key: 'End' })
    assert.equal(field.state.visitIndex, 2)
    field.clear()
    sill.paint()
    assert.equal(host.hidden, true)
    sill.destroy()
})
test('pointer drag and keyboard arrows on the unfurled rail drive scrubTo', () => {
    const host = new Host()
    const scrubbed = []
    const reading = {
        ms: 1000, tMs: 1000, pinMs: 1000, phase: 'paused', caught: false, key: 'A:1',
        can: { hold: false, resume: true, replay: true },
        canScrub: true, handGrabbing: false,
        baseline: { t0Ms: 0, t1Ms: 2000 },
        scrubTo(ms) { scrubbed.push(ms); reading.ms = ms; reading.tMs = ms; reading.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const sill = mountSill(host, { read: () => reading })
    sill.paint()

    const rail = host.querySelector('.sill-rail')
    const ticks = host.querySelector('.sill-rail-ticks-major')
    const initial = ticks.getAttribute('d')
    rail.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 90, preventDefault() {} })
    assert.equal(rail.getAttribute('data-rail-contact'), '', 'touch lights the contact before time moves')
    assert.equal(rail.getAttribute('data-rail-pointer-focus'), '')
    assert.deepEqual(scrubbed, [], 'taking hold does not jump the time')
    rail.dispatch('pointermove', { pointerId: 1, clientX: 68 })
    assert.deepEqual(scrubbed, [1500], 'pulling the ruler left brings later time under the marker')
    assert.notEqual(ticks.getAttribute('d'), initial)
    rail.dispatch('pointermove', { pointerId: 1, clientX: 79 })
    assert.deepEqual(scrubbed, [1500, 1250])
    rail.dispatch('pointerup', { pointerId: 1, clientX: 79 })

    rail.dispatch('keydown', { key: 'ArrowLeft' })
    rail.dispatch('keydown', { key: 'ArrowUp', shiftKey: true })
    rail.dispatch('keydown', { key: 'Home' })
    assert.deepEqual(scrubbed, [1500, 1250, 1050, 2050, 0])
    assert.equal(rail.getAttribute('data-rail-contact'), null)
    assert.equal(rail.getAttribute('data-rail-pointer-focus'), null, 'keyboard restores its own focus affordance')

    rail.dispatch('pointerdown', { button: 0, pointerId: 2, clientX: 132 })
    rail.dispatch('pointerup', { pointerId: 2, clientX: 132 })
    assert.equal(scrubbed.at(-1), 1000, 'a tap brings that mark to the center')
    rail.dispatch('wheel', { deltaX: 22, deltaY: 2 })
    assert.equal(scrubbed.at(-1), 1500)
    rail.dispatch('wheel', { deltaX: 2, deltaY: 20, preventDefault() { assert.fail('vertical scroll is not captured') } })
    assert.equal(scrubbed.length, 7)
})

test('a short drag retains its scale even when a much longer end becomes known', () => {
    const host = new Host()
    const view = {
        ms: 400, tMs: 400, pinMs: 400, phase: 'paused', key: 'A', canScrub: true,
        scrubTo(ms) { view.tMs = view.pinMs = ms; view.endMs = 120_000; return true },
    }
    const sill = mountSill(host, { read: () => view })
    sill.paint()
    const rail = host.querySelector('.sill-rail')
    const time = host.querySelector('.sill-time span')
    assert.equal(time.textContent, '0.40')
    rail.dispatch('pointerdown', { pointerId: 1, clientX: 88 })
    rail.dispatch('pointermove', { pointerId: 1, clientX: 66 })
    assert.equal(view.pinMs, 500)
    assert.equal(time.textContent, '0.50')
    rail.dispatch('pointermove', { pointerId: 1, clientX: 44 })
    assert.equal(view.pinMs, 600, 'same drag distance still moves by the same amount of time')
    rail.dispatch('pointerup', { pointerId: 1, clientX: 44 })
    assert.equal(view.pinMs, 600, 'regrading the ruler does not move the selected time')
    assert.equal(time.textContent, '0.6')
    rail.dispatch('keydown', { key: 'ArrowRight' })
    assert.equal(view.pinMs, 10_600, 'the arrow key moves by one minor interval on the new scale')
    sill.destroy()
})

test('holding a single drag at either edge rolls time until release or loss of authority', (t) => {
    const frames = new Map()
    let id = 0
    globalThis.requestAnimationFrame = (fn) => { frames.set(++id, fn); return id }
    globalThis.cancelAnimationFrame = (frame) => frames.delete(frame)
    t.after(() => {
        delete globalThis.requestAnimationFrame
        delete globalThis.cancelAnimationFrame
    })
    const frame = (now) => {
        const queued = [...frames.values()]
        frames.clear()
        queued.forEach(fn => fn(now))
    }
    const host = new Host()
    const view = {
        ms: 1000, pinMs: 1000, tMs: 1000, phase: 'paused', key: 'A', canScrub: true,
        scrubTo(ms) { view.pinMs = view.tMs = ms; view.key += 'A'; return true },
    }
    const sill = mountSill(host, { read: () => view })
    sill.paint()
    const rail = host.querySelector('.sill-rail')
    const pointer = (type, clientX) => rail.dispatch(type, { pointerId: 1, clientX })
    pointer('pointerdown', 88)
    pointer('pointermove', 0)
    const pulled = view.pinMs
    frame(0); frame(33); frame(66)
    assert.ok(view.pinMs > pulled + 300, 'further time rolls in with no more pointer movement')
    pointer('pointerup', 0)
    assert.equal(frames.size, 0)
    const forward = view.pinMs

    pointer('pointerdown', 156)
    pointer('pointermove', 176)
    const rewound = view.pinMs
    assert.ok(rewound < forward)
    frame(100); frame(133)
    assert.ok(view.pinMs < rewound, 'the other edge rolls the ruler backward')
    const beforeReplacement = view.pinMs
    view.key = 'successor'
    sill.paint()
    frame(166)
    assert.equal(view.pinMs, beforeReplacement, 'a queued frame cannot steer a replacement')
    assert.equal(frames.size, 0)
    sill.destroy()
})

test('the measured finish stops a drag and leaves no live track to the right', () => {
    const host = new Host()
    const end = 100_000 / 24
    const calls = []
    const view = {
        ms: 4000, tMs: 4000, pinMs: 4000, endMs: end, phase: 'paused', key: 'A', canScrub: true,
        scrubTo(ms) { calls.push(ms); view.pinMs = view.tMs = ms; return true },
    }
    const sill = mountSill(host, { read: () => view })
    sill.paint()
    const rail = host.querySelector('.sill-rail')
    rail.dispatch('pointerdown', { pointerId: 1, clientX: 88 })
    rail.dispatch('pointermove', { pointerId: 1, clientX: 0 })
    assert.deepEqual(calls, [end])
    assert.equal(host.querySelector('.sill-rail-track').getAttribute('x2'), '88')
    assert.equal(rail.getAttribute('aria-valuemax'), String(end / 1000))
    rail.dispatch('pointermove', { pointerId: 1, clientX: 0 })
    assert.deepEqual(calls, [end])
    rail.dispatch('pointermove', { pointerId: 1, clientX: 10 })
    assert.ok(view.pinMs < end, 'reversing direction leaves the end immediately')
    rail.dispatch('pointerup', { pointerId: 1, clientX: 10 })
    rail.dispatch('keydown', { key: 'End' })
    assert.equal(view.pinMs, end)
    rail.dispatch('keydown', { key: 'ArrowRight' })
    assert.equal(calls.length, 3, 'the keyboard also stops at the finish')
    sill.destroy()
})

test('a stolen pointer capture releases the rail drag', () => {
    const host = new Host()
    const scrubbed = []
    const reading = {
        ms: 1000, tMs: 1000, pinMs: 1000, endMs: 1000, phase: 'paused', caught: false, key: 'A:1',
        can: { hold: false, resume: true, replay: true },
        canScrub: true, handGrabbing: false,
        baseline: { t0Ms: 0, t1Ms: 2000 },
        scrubTo(ms) { scrubbed.push(ms); return true },
        resume() { return true }, replay() { return true },
    }
    const sill = mountSill(host, { read: () => reading })
    sill.paint()
    const rail = host.querySelector('.sill-rail')

    rail.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 88 })
    rail.dispatch('pointermove', { pointerId: 1, clientX: 70 })
    assert.equal(scrubbed.length, 1)
    rail.dispatch('lostpointercapture', { pointerId: 1 })
    assert.equal(rail.getAttribute('data-rail-contact'), null, 'lost capture also extinguishes contact')
    rail.dispatch('pointermove', { pointerId: 1, clientX: 140 })
    assert.equal(scrubbed.length, 1, 'a stolen capture ends the drag; a stray move cannot scrub')
})

test('the rail distinguishes a selected time beyond playback end and dims for the hand', () => {
    const host = new Host()
    const scrubbed = []
    const reading = {
        ms: 500, tMs: 500, pinMs: 1800, endMs: 500, phase: 'paused', caught: false, key: 'A:1',
        can: { hold: false, resume: true, replay: true },
        canScrub: true, handGrabbing: false,
        scrubTo(ms) { scrubbed.push(ms); return true },
        resume() { return true }, replay() { return true },
    }
    const sill = mountSill(host, { read: () => reading })
    sill.paint()
    const rail = host.querySelector('.sill-rail')
    assert.equal(rail.getAttribute('data-beyond-end'), '')
    assert.equal(rail.getAttribute('aria-valuetext'), '1.8 seconds; playback ends at 0.5 seconds')
    assert.equal(host.querySelector('.sill-rail-rest').getAttribute('x1'), '30.8')
    assert.equal(host.querySelector('.sill-rail-end').getAttribute('x'), '30.8')
    assert.equal(host.querySelector('.sill-rail-selection').textContent, '1.8s')
    assert.equal(host.querySelector('.sill-time span').textContent, '0.5')

    reading.handGrabbing = true
    sill.paint()
    assert.equal(host.classList.contains('is-hand-grabbing'), true)
    assert.equal(host.querySelector('.sill-rail').getAttribute('aria-disabled'), 'true')
    rail.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 80 })
    rail.dispatch('pointermove', { pointerId: 1, clientX: 120 })
    rail.dispatch('pointerup', { pointerId: 1, clientX: 120 })
    assert.deepEqual(scrubbed, [], 'rail refuses scrubbing while Thoth Hand grabs a pin')
})

test('the sill paints a dirty pause with calm Play verb and lets revert act', () => {
    const host = new Host()
    const calls = []
    const reading = {
        ms: 1200, tMs: 1200, phase: 'paused', caught: false, key: 'A:1', dirty: true,
        can: { hold: false, resume: true, replay: true },
        moon: { count: 2, comparing: true, hoverMs: null },
        revert() { calls.push('revert'); return true },
        clearBaseline() { calls.push('clear'); return true },
        resume() { return true }, rewind() { return true },
    }
    const sill = mountSill(host, { read: () => reading })
    sill.paint()

    assert.equal(host.classList.contains('is-comparing'), true)
    assert.equal(host.classList.contains('is-dirty'), true)
    assert.equal(host.classList.contains('has-moon'), true)
    assert.equal(host.querySelector('.sill-revert').hidden, false)
    assert.equal(host.querySelector('.sill-clear-ref').hidden, true)
    assert.equal(host.querySelector('.sill-dial').getAttribute('aria-label'), 'Play')

    host.querySelector('.sill-revert').click()
    assert.deepEqual(calls, ['revert'])
})

test('the bead reads lunar time and a stale rail action repaints instead of acting', () => {
    const host = new Host()
    const calls = []
    const reading = {
        ms: 1200, tMs: 1200, phase: 'paused', caught: false, key: 'A:1', dirty: true,
        can: { hold: false, resume: true, replay: true },
        moon: { count: 2, comparing: true, hoverMs: 520 },
        revert() { calls.push('revert'); return true },
        resume() { return true }, replay() { return true },
    }
    const sill = mountSill(host, { read: () => reading })
    sill.paint()
    assert.equal(host.classList.contains('is-bead'), true)
    assert.equal(host.querySelector('.sill-time span').textContent, '0.5', 'the bead shows lunar seconds, not program ms')

    reading.key = 'A:2'
    host.querySelector('.sill-revert').click()
    assert.deepEqual(calls, [], 'a press for a key the paint never saw only repaints')

    host.querySelector('.sill-revert').click()
    assert.deepEqual(calls, ['revert'], 'the next press acts on the fresh paint')
})

test('a clean paused moon offers clearReference and hides it while running', () => {
    const host = new Host()
    const calls = []
    const reading = {
        ms: 1200, tMs: 1200, phase: 'paused', caught: false, key: 'A:1', dirty: false,
        can: { hold: false, resume: true, replay: true },
        baseline: { t0Ms: 0, t1Ms: 2000 },
        moon: { count: 1, comparing: false, hoverMs: null },
        clearBaseline() { calls.push('clearBaseline'); return true },
        pause() { return true }, resume() { return true }, replay() { return true },
    }
    const sill = mountSill(host, { read: () => reading })
    sill.paint()
    assert.equal(host.classList.contains('is-comparing'), false)
    assert.equal(host.classList.contains('has-moon'), true)
    assert.equal(host.querySelector('.sill-revert').hidden, true)
    assert.equal(host.querySelector('.sill-clear-ref').hidden, false)
    host.querySelector('.sill-clear-ref').click()
    assert.deepEqual(calls, ['clearBaseline'])

    reading.phase = 'running'
    sill.paint()
    assert.equal(host.querySelector('.sill-clear-ref').hidden, true)
})

test('the watch rides time without a second ruler, future ink or a seek on release', () => {
    const source = 'loop 4 do\n fw count*2\n wait 1\nend'
    const from = source.indexOf('count')
    const term = { from, to: from + 7, text: 'count*2' }
    const field = createWitnessField()
    field.inspectSource(source, 2, { term, evalOpts: termInspection })
    field.follow(1)
    const host = new Host()
    const play = {
        key: 'A:1', phase: 'paused', ms: 1000, tMs: 1000, endMs: 4000, can: {},
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        scrubTo() { assert.fail('watch changed time') },
    }
    const sill = mountSill(host, { read: () => play, visits: { read: () => field.state } })
    const rail = host.querySelector('.sill-rail')
    const values = host.querySelector('.sill-rail-values')
    sill.paint()
    assert.equal(rail.getAttribute('aria-label'), 'Scrub time')
    assert.equal(values.getAttribute('d') ?? '', '')
    field.watch(term)
    sill.paint()
    assert.equal(rail.getAttribute('aria-label'), 'Scrub time')
    assert.equal(values.getAttribute('d').match(/[ML]/g).length, 2)
    Object.assign(play, { phase: 'running', canScrub: false, ms: 2150, tMs: 2150 })
    field.follow(2)
    sill.paint()
    assert.equal(rail.getAttribute('aria-disabled'), 'true')
    assert.equal(values.getAttribute('d').match(/[ML]/g).length, 3)
    field.watch(term)
    sill.paint()
    assert.equal(values.getAttribute('d'), '')
    sill.destroy()
})
test('one rail carries a held binding from visits into time; the visit keys never seek the stage', () => {
    const source = 'def arc len do\n fw len\n wait 0.1\nend\narc 80\narc 40'
    const field = createWitnessField()
    const { result } = field.inspectSource(source, 2, { evalOpts: termInspection })
    field.clear()
    field.attend(result.witness, 1, source.indexOf('len'), 1)
    const play = {
        key: 'arc', phase: 'paused', authorized: true, caughtUp: true, canScrub: true,
        ms: 0, tMs: 0, endMs: 200, admittedSource: source, can: { resume: true },
        scrubTo() { assert.fail('brushing a visit must not take the clock') },
    }
    const host = new Host()
    const visits = { read: () => field.state, stepVisit: d => field.stepVisit(d), clear: () => field.clear() }
    const sill = mountSill(host, { read: () => play, visits })
    const rail = host.querySelector('.sill-rail')
    const answer = () => host.querySelector('.sill-rail-now').textContent
    sill.paint()
    assert.equal(rail.getAttribute('aria-label'), 'Scrub time')
    field.watch(field.state.term)
    sill.paint()
    assert.equal(rail.getAttribute('aria-label'), 'Inspect len')
    assert.equal(answer(), '')
    assert.equal(rail.getAttribute('aria-valuetext'), 'All 2 visits. Step to inspect one.')
    assert.equal(field.state.selectedSighting, null)
    rail.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
    sill.paint()
    assert.equal(answer(), '80')
    assert.equal(field.state.selectedSighting.line, 5)
    rail.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
    sill.paint()
    assert.equal(answer(), '40')
    assert.equal(field.state.selectedSighting.line, 6)
    Object.assign(play, { phase: 'running', canScrub: false, ms: 50, tMs: 50 })
    field.follow(0, play)
    sill.paint()
    assert.equal(host.querySelector('.sill-rail'), rail)
    assert.equal(rail.getAttribute('aria-label'), 'Scrub time')
    assert.equal(answer(), '80')
    rail.dispatch('keydown', { key: 'Escape', preventDefault() {} })
    assert.equal(field.state.phase, 'idle')
    sill.destroy()
})
function movingWatch() {
    const source = 'loop 4 do\n fw count*2\n wait 1/3\nend'
    const from = source.indexOf('count')
    const term = { from, to: from + 7, text: 'count*2' }
    const field = createWitnessField()
    field.inspectSource(source, 2, { term, evalOpts: termInspection })
    field.follow(2)
    field.watch(term)
    const host = new Host(), calls = []
    const play = {
        key: 'A:1', phase: 'running', ms: 850, tMs: 850, can: { hold: true },
        authorized: true, canScrub: false, caughtUp: true, admittedSource: source,
        pause() {
            calls.push('pause')
            Object.assign(play, { phase: 'paused', originMs: play.tMs, canScrub: true })
            sill.paint()
            return true
        },
        scrubTo(t) {
            calls.push(t)
            Object.assign(play, { ms: t, tMs: t })
            field.follow(field.state.visits.findLastIndex(row => row.atMs <= t))
            sill.paint()
            return true
        },
    }
    const sill = mountSill(host, { read: () => play, visits: {
        read: () => field.state, comparison: s => ({ values: s.values, ghost: [1, 3, 5, 7] }),
    } })
    sill.paint()
    const rail = host.querySelector('.sill-rail')
    const point = (type, clientX, pointerType = 'mouse') => rail.dispatch(type, { pointerId: 1, clientX, pointerType })
    return { play, host, sill, rail, field, calls, point }
}

test('brush a moving comparison without displacing the live answer; catch with one drag', () => {
    const { host, rail, field, calls, point, sill } = movingWatch()
    const value = () => ['before', 'now'].map(k => host.querySelector('.sill-rail-' + k).textContent)
    assert.equal(rail.getAttribute('aria-disabled'), 'false')
    assert.deepEqual(value(), ['5', '4'])
    point('pointermove', 44)
    assert.deepEqual(value(), ['3', '2'])
    assert.equal(host.querySelector('.sill-rail-probe').getAttribute('hidden'), null)
    assert.equal(field.state.visitIndex, 2)
    point('pointermove', 132)
    assert.deepEqual(value(), ['5', '4'])
    assert.equal(host.querySelector('.sill-rail-probe').getAttribute('hidden'), '')
    point('pointerleave', 132)
    rail.dispatch('keydown', { key: 'Tab' })
    rail.dispatch('wheel', { deltaY: 15 })
    assert.deepEqual(calls, [])
    point('pointerdown', 88)
    assert.deepEqual(calls, ['pause'])
    point('pointermove', 110)
    point('pointerup', 110)
    assert.deepEqual(calls, ['pause', 600])
    assert.equal(field.state.watching, true)
    assert.deepEqual(value(), ['3', '2'])
    sill.destroy()
})

test('a cancelled touch leaves time alone, a tap or horizontal sweep takes it', () => {
    for (const drag of [true, false]) {
        const { point, calls, sill } = movingWatch()
        point('pointerdown', 88, 'touch')
        point('pointercancel', 88, 'touch')
        assert.deepEqual(calls, [])
        point('pointerdown', drag ? 88 : 66, 'touch')
        if (drag) point('pointermove', 110, 'touch')
        point('pointerup', drag ? 110 : 66, 'touch')
        assert.deepEqual(calls, ['pause', 600])
        sill.destroy()
    }
})

test('live keys land on exact fractional encounters; wheel and Enter can take the same hold', () => {
    for (const gesture of ['keys', 'wheel', 'enter']) {
        const { rail, calls, field, sill } = movingWatch()
        if (gesture === 'keys') {
            rail.dispatch('keydown', { key: 'ArrowLeft' })
            rail.dispatch('keydown', { key: 'ArrowRight' })
            assert.deepEqual(calls, ['pause', field.state.visits[1].atMs, field.state.visits[2].atMs])
            assert.equal(field.state.visitIndex, 2)
        } else if (gesture === 'wheel') {
            rail.dispatch('wheel', { deltaX: -22 })
            assert.deepEqual(calls, ['pause', 600])
        } else {
            rail.dispatch('keydown', { key: 'Enter' })
            assert.deepEqual(calls, ['pause'])
        }
        sill.destroy()
    }
})

test('a late frame can still be caught by its confirmed trace, never brushed beyond it', () => {
    const { host, rail, field, play, point, calls, sill } = movingWatch()
    field.follow(1, play)
    play.caughtUp = false
    sill.paint()
    assert.equal(rail.getAttribute('aria-disabled'), 'false')
    point('pointermove', 84)
    assert.equal(host.querySelector('.sill-rail-probe').getAttribute('hidden'), '')
    assert.equal(host.querySelector('.sill-rail-now').textContent, '2')
    point('pointermove', 44)
    assert.equal(host.querySelector('.sill-rail-probe').getAttribute('hidden'), null)
    assert.deepEqual(calls, [])
    point('pointerdown', 88)
    point('pointerup', 88)
    assert.deepEqual(calls, ['pause'])
    sill.destroy()
})
test('a painted trace cannot capture a successor, unearned frame, foreign hand or withdrawn permission', () => {
    for (const patch of [{ key: 'B:1' }, { can: {} }, { authorized: false }, { alone: false },
        { caughtUp: false }, { handGrabbing: true }, { admittedSource: 'fw 9' }, { moon: { comparing: true } }]) {
        const { play, point, calls, sill } = movingWatch()
        Object.assign(play, patch)
        point('pointerdown', 66)
        point('pointerup', 66)
        assert.deepEqual(calls, [])
        sill.destroy()
    }
    const { play, point, calls, rail, sill } = movingWatch()
    const pause = play.pause
    play.pause = () => { pause(); play.key = 'B:1'; return true }
    point('pointerdown', 66)
    point('pointerup', 66)
    assert.deepEqual(calls, ['pause'])
    assert.equal(rail.getAttribute('data-rail-contact'), null)
    sill.destroy()
})
test('the pause magnet brings the reading home without moving the drawing; Escape restores time', () => {
    const source = 'loop 4 do\n fw count*2\n wait 1\nend'
    const from = source.indexOf('count*2')
    const field = createWitnessField()
    field.inspectSource(source, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 1, evalOpts: termInspection })
    field.stepVisit(3)

    const host = new Host()
    const seeks = []
    const play = {
        key: 'A:1', ms: 1000, tMs: 1000, pinMs: 1000, originMs: 1000, endMs: 4000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { seeks.push(ms); play.ms = play.tMs = play.pinMs = ms; return true },
        goToOrigin() { seeks.push(play.originMs); play.ms = play.tMs = play.pinMs = play.originMs; return true },
        resume() { return true }, replay() { return true },
    }
    const visits = {
        read: () => field.state,
        stepVisit: (d) => field.stepVisit(d),
        clear: () => { field.clear(); sill.paint() },
    }
    const sill = mountSill(host, {
        read: () => play,
        visits,
    })
    sill.paint()

    const rail = host.querySelector('.sill-rail')
    const origin = host.querySelector('.sill-rail-origin')

    const label = host.querySelector('.sill-rail-selection')
    assert.equal(label.textContent, '4/4 · 3s')
    assert.equal(host.querySelector('.sill-seek-visit'), null)
    assert.equal(host.querySelector('.sill-rail-mode'), null)
    assert.equal(origin.getAttribute('hidden'), null, 'pause pin projects onto Visits ruler when away from center')
    assert.equal(host.querySelector('.sill-at-pin'), null, 'At pause button removed in favor of magnet')
    assert.equal(host.querySelector('.sill-step-prev'), null, 'stepper buttons removed in favor of drag')

    // Tap within 3px of pause pin snaps directly to pinAt (visit index 1) and hides origin notch at center
    const originX = Number(origin.getAttribute('x1'))
    rail.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: originX + 2, preventDefault() {} })
    rail.dispatch('pointerup', { pointerId: 1, clientX: originX + 2 })
    assert.equal(field.state.visitIndex, 1, 'tap near pause pin snaps directly to pause visit')
    assert.equal(origin.getAttribute('hidden'), '', 'origin notch hides when centered on pause visit')
    assert.deepEqual(seeks, [], 'Visits magnet tap never implicitly drives playback time')

    assert.equal(label.textContent, '2/4 · 1s')
    rail.dispatch('keydown', { key: 'Escape', preventDefault() {} })
    assert.equal(rail.getAttribute('aria-label'), 'Scrub time')
    assert.equal(label.textContent, '')
    sill.destroy()
})

test('tap the encounter below the value or press Enter to seek once, without rounding', () => {
    const source = 'fn x 0\nloop 360 do\n  fw 50sin[x]\n  rt 30\n  fn x x+1\n  wait 1/24\nend'
    const field = createWitnessField()
    field.inspectSource(source, 2, { docRevision: 1, evalOpts: termInspection })
    const host = new Host()
    const seeks = []
    const play = {
        key: 'S:1', ms: 3750, tMs: 3750, pinMs: null, originMs: 3750, endMs: 15000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { seeks.push(ms); play.ms = play.tMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const visits = { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() }
    const sill = mountSill(host, { read: () => play, visits })
    sill.paint()

    const rail = host.querySelector('.sill-rail')
    const label = host.querySelector('.sill-rail-selection')

    // Visits scrubbing is purely observational: moving to pass 2 (index 1, fractional atMs = 1000/24) never calls scrubTo
    rail.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
    assert.equal(field.state.visitIndex, 1)
    assert.deepEqual(seeks, [], 'ordinary Visits scrubbing never drives playback time')
    assert.equal(label.textContent, '2/360 · 0.042s')
    assert.equal(label.getAttribute('data-seekable'), '')
    assert.match(rail.getAttribute('aria-description'), /pass/)
    assert.equal(rail.getAttribute('aria-keyshortcuts'), 'Enter')

    const pass2Ms = field.state.selectedSighting.atMs
    assert.ok(Math.abs(pass2Ms - 1000 / 24) < 1e-12 && pass2Ms !== Math.round(pass2Ms))
    const tap = { pointerId: 3, clientX: 89, clientY: 22, button: 0, preventDefault() {} }
    rail.dispatch('pointerdown', tap)
    rail.dispatch('pointercancel', tap)
    rail.dispatch('pointerdown', tap)
    rail.dispatch('pointerup', { ...tap, clientX: 104 })
    assert.deepEqual(seeks, [], 'a slipped release is not a tap')
    rail.dispatch('pointerdown', tap)
    rail.dispatch('pointerup', { ...tap, clientY: 5 })
    assert.deepEqual(seeks, [])
    rail.dispatch('pointerdown', tap)
    rail.dispatch('pointerup', tap)
    assert.deepEqual(seeks, [pass2Ms], 'Seek passes full-precision fractional atMs without rounding')
    assert.equal(play.phase, 'paused', 'remains paused after Seek')
    assert.equal(field.state.visitIndex, 1, 'visit bookmark preserved after Seek')
    assert.equal(label.getAttribute('data-seekable'), null)
    assert.equal(label.textContent, '2/360 · 0.042s')
    rail.dispatch('pointerdown', tap)
    rail.dispatch('pointerup', tap)
    assert.deepEqual(seeks, [pass2Ms])
    assert.equal(field.state.visitIndex, 1, 'a second tap at rest cannot jump to an adjacent visit')
    assert.equal(rail.getAttribute('aria-keyshortcuts'), null)

    // Move to body line (fw 50sin[x], line 3) at pass 31 (index 30, atMs = 1250): label uses "visit" and Enter seeks
    field.focusLine(3)
    field.stepVisit(29)
    sill.paint()
    assert.equal(field.state.visitIndex, 30)
    assert.equal(label.getAttribute('data-seekable'), '')
    assert.match(rail.getAttribute('aria-description'), /visit/)

    // Modified Enter / composing Enter must be refused
    rail.dispatch('keydown', { key: 'Enter', ctrlKey: true, preventDefault() {} })
    rail.dispatch('keydown', { key: 'Enter', altKey: true, preventDefault() {} })
    rail.dispatch('keydown', { key: 'Enter', metaKey: true, preventDefault() {} })
    rail.dispatch('keydown', { key: 'Enter', shiftKey: true, preventDefault() {} })
    rail.dispatch('keydown', { key: 'Enter', isComposing: true, preventDefault() {} })
    assert.equal(seeks.length, 1, 'modified or composing Enter never seeks')

    rail.dispatch('keydown', { key: 'Enter', preventDefault() {} })
    assert.deepEqual(seeks, [pass2Ms, 1250], 'unmodified Enter on focused Visits rail seeks once to selected visit')
    assert.equal(label.getAttribute('data-seekable'), null)
    sill.destroy()
})

test('Visits magnet catches within 3px on dense 360-visit series, escapes cleanly past 3px, and never magnetizes keyboard or wheel', () => {
    const source = 'fn x 0\nloop 360 do\n  fw 50sin[x]\n  rt 30\n  fn x x+1\n  wait 1/24\nend'
    const field = createWitnessField()
    field.inspectSource(source, 3, { docRevision: 1, evalOpts: termInspection })
    // Pause at 3750ms -> pass/visit 91 (index 90). Start viewing index 80.
    field.stepVisit(80)

    const host = new Host()
    const seeks = []
    const play = {
        key: 'M:1', ms: 3750, tMs: 3750, pinMs: null, originMs: 3750, endMs: 15000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { seeks.push(ms); play.ms = play.tMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const visits = { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() }
    const sill = mountSill(host, { read: () => play, visits })
    sill.paint()

    const rail = host.querySelector('.sill-rail')
    // unit = 200 / 44 = 4.54545... visits/px; 3 * unit = 13.636 visits.
    // Drag from clientX=100 to clientX=96 (dx=+4px -> raw=98.18, within 13.636 of 90 -> snaps to 90!).
    rail.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 100, preventDefault() {} })
    rail.dispatch('pointermove', { pointerId: 1, clientX: 96 })
    assert.equal(field.state.visitIndex, 90, 'dense drag catches pause-pin magnet at index 90')

    // Continue dragging +1px (clientX=95 -> raw=102.72, |102.72-90|=12.72 <= 13.636 -> still held at 90)
    rail.dispatch('pointermove', { pointerId: 1, clientX: 95 })
    assert.equal(field.state.visitIndex, 90, 'magnet holds within 3px while raw accumulator advances')

    // Drag +1px more (clientX=94 -> raw=107.27, |107.27-90|=17.27 > 13.636 -> escapes cleanly to 107!)
    rail.dispatch('pointermove', { pointerId: 1, clientX: 94 })
    assert.equal(field.state.visitIndex, 107, 'raw unsnapped float accumulator escapes magnet smoothly past 3px')
    rail.dispatch('pointerup', { pointerId: 1, clientX: 94 })
    assert.deepEqual(seeks, [], 'Visits magnet drag never drives playback time')

    // Keyboard ArrowRight from 89 moves to 90 -> 91 cleanly (never magnetized)
    field.stepVisit(89 - field.state.visitIndex)
    sill.paint()
    rail.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
    assert.equal(field.state.visitIndex, 90)
    rail.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
    assert.equal(field.state.visitIndex, 91, 'ArrowRight escapes pinAt 90 in a single step without magnet lock')

    // Wheel near pinAt 90 (at 89, deltaX = -1px -> raw = 84.45 -> 84, NOT pulled to 90!)
    field.stepVisit(89 - field.state.visitIndex)
    sill.paint()
    rail.dispatch('wheel', { deltaX: -1, deltaY: 0, deltaMode: 0, preventDefault() {} })
    assert.equal(field.state.visitIndex, 84, 'wheel is never magnetized to pinAt')
    sill.destroy()
})

test('renderer invariant: exiting Visits through hidden/running never leaves a zombie sparkline on the Time ruler', () => {
    const source = 'fn x 0\nloop 60 do\n  fw 50sin[x]\n  rt 30\n  fn x x+1\n  wait 1/24\nend'
    const field = createWitnessField()
    field.inspectSource(source, 3, { docRevision: 1, evalOpts: termInspection })

    const makePlay = () => ({
        key: 'Z:1', ms: 1000, tMs: 1000, pinMs: 1000, originMs: 1000, endMs: 2500,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { this.ms = this.tMs = this.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    })

    // Patched host: paused Visits -> running + witness cleared (hidden rail) -> paused Time
    const patched = new Host()
    const play = makePlay()
    const sill = mountSill(patched, {
        read: () => play,
        visits: { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() },
    })
    sill.paint()
    assert.ok(patched.querySelector('.sill-rail-values').getAttribute('d').length > 0, 'Visits paints sparkline')
    assert.equal(patched.querySelector('.sill-rail').getAttribute('data-visits'), '')

    // Resume + clear witness (the exact sequence that previously left the zombie sparkline!)
    play.phase = 'running'
    field.clear()
    sill.paint()
    assert.equal(patched.querySelector('.sill-rail-wrap').hidden, true)
    assert.equal(patched.querySelector('.sill-rail-values').getAttribute('d'), '', 'hidden clears sparkline path')
    assert.equal(patched.querySelector('.sill-rail-breath').getAttribute('d'), '', 'hidden clears breath path')
    assert.equal(patched.querySelector('.sill-rail-series').getAttribute('transform'), null, 'hidden clears series transform')
    assert.equal(patched.querySelector('.sill-rail').getAttribute('data-visits'), null, 'hidden clears data-visits')

    // Next pause in Time mode: must match a fresh Time-mode host identically
    play.phase = 'paused'
    play.ms = play.tMs = play.pinMs = play.originMs = 1500
    sill.paint()

    const fresh = new Host()
    const freshPlay = makePlay()
    freshPlay.ms = freshPlay.tMs = freshPlay.pinMs = freshPlay.originMs = 1500
    const freshSill = mountSill(fresh, { read: () => freshPlay })
    freshSill.paint()

    assert.equal(patched.querySelector('.sill-rail-values').getAttribute('d'), fresh.querySelector('.sill-rail-values').getAttribute('d'))
    assert.equal(patched.querySelector('.sill-rail-siblings').getAttribute('d'), fresh.querySelector('.sill-rail-siblings').getAttribute('d'))
    assert.equal(patched.querySelector('.sill-rail-breath').getAttribute('d'), fresh.querySelector('.sill-rail-breath').getAttribute('d'))
    assert.equal(patched.querySelector('.sill-rail-memory').getAttribute('d'), fresh.querySelector('.sill-rail-memory').getAttribute('d'))
    assert.equal(patched.querySelector('.sill-rail-series').getAttribute('transform'), fresh.querySelector('.sill-rail-series').getAttribute('transform'))
    assert.equal(patched.querySelector('.sill-rail').getAttribute('data-visits'), fresh.querySelector('.sill-rail').getAttribute('data-visits'))
    assert.equal(patched.querySelector('.sill-rail-prior').getAttribute('hidden'), fresh.querySelector('.sill-rail-prior').getAttribute('hidden'))
    assert.equal(patched.querySelector('.sill-rail-sample').getAttribute('hidden'), fresh.querySelector('.sill-rail-sample').getAttribute('hidden'))
    assert.equal(patched.querySelector('.sill-rail-selection').textContent, fresh.querySelector('.sill-rail-selection').textContent)
    assert.equal(patched.querySelector('.sill-rail-value').textContent, fresh.querySelector('.sill-rail-value').textContent)
    sill.destroy()
    freshSill.destroy()
})

test('resume preserves the visit; the timestamp returns on pause', () => {
    const source = 'loop 4 do\n fw count*2\n wait 1\nend'
    const from = source.indexOf('count*2')
    const field = createWitnessField()
    field.inspectSource(source, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 1, evalOpts: termInspection })
    field.stepVisit(2) // visit 3/4

    const host = new Host()
    const play = {
        key: 'P:1', ms: 1000, tMs: 1000, pinMs: 1000, originMs: 1000, endMs: 4000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { play.ms = play.tMs = play.pinMs = ms; return true },
        pause() { play.phase = 'paused'; play.can = { hold: false, resume: true, replay: true }; return true },
        resume() { play.phase = 'running'; play.can = { hold: true, resume: false, replay: true }; return true },
        replay() { play.phase = 'running'; play.ms = play.tMs = 0; return true },
    }
    const sill = mountSill(host, {
        read: () => play,
        visits: { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() },
    })
    sill.paint()

    const rail = host.querySelector('.sill-rail')
    const railWrap = host.querySelector('.sill-rail-wrap')
    const label = host.querySelector('.sill-rail-selection')
    assert.match(label.textContent, / · /)
    assert.equal(rail.getAttribute('aria-label'), 'Inspect count*2')
    host.querySelector('.sill-dial').click() // resume
    assert.equal(play.phase, 'running')
    assert.equal(field.state.phase, 'active', 'unpausing never destroys active witness')
    assert.equal(railWrap.hidden, false, 'Visits ruler stays visible while running')
    assert.equal(rail.getAttribute('aria-label'), 'Inspect count*2')
    assert.doesNotMatch(label.textContent, / · /)

    // Advance time & re-pause
    play.ms = play.tMs = play.pinMs = play.originMs = 2000
    host.querySelector('.sill-dial').click() // pause
    assert.equal(play.phase, 'paused')
    assert.equal(rail.getAttribute('aria-label'), 'Inspect count*2')
    assert.match(label.textContent, / · /)
    sill.destroy()
})

test('guards fail closed under lag (!caughtUp), revoked authority, no-paint gap, preview clock separation, and finite end', () => {
    const source = 'loop 4 do\n  fw 10\n  wait 1\nend'
    const field = createWitnessField()
    field.inspectSource(source, 1, { docRevision: 1, evalOpts: termInspection })
    field.stepVisit(2) // visit 3 (atMs = 2000)

    const host = new Host()
    const seeks = []
    const play = {
        key: 'G:1', ms: 1000, tMs: 1000, pinMs: null, originMs: 1000, endMs: 4000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { seeks.push(ms); play.ms = play.tMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const visits = { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() }
    const sill = mountSill(host, {
        read: () => play,
        visits,
    })
    sill.paint()

    const rail = host.querySelector('.sill-rail')
    const label = host.querySelector('.sill-rail-selection')
    assert.equal(label.textContent, '3/4 · 2s')
    play.admittedSource = 'loop 4 do\n  fw 10\n  wait 2\nend'
    rail.dispatch('keydown', { key: 'Enter', preventDefault() {} })
    assert.deepEqual(seeks, [], 'stale Seek after source change refuses cleanly')
    assert.equal(label.textContent, '3/4')
    play.admittedSource = source
    sill.paint()

    play.caughtUp = false
    sill.paint()
    assert.equal(label.textContent, '3/4')

    play.caughtUp = true
    play.canScrub = false
    sill.paint()
    assert.equal(label.textContent, '3/4')
    play.canScrub = true
    sill.paint()
    assert.equal(label.textContent, '3/4 · 2s')
    sill.destroy()

    const source2 = 'loop 4 do\n fw count*2\n wait 1\nend'
    const from = source2.indexOf('count*2')
    const field1 = createWitnessField()
    field1.inspectSource(source2, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 1, evalOpts: termInspection })
    const host1 = new Host()
    const seeks1 = []
    const play1 = {
        key: 'NP:1', ms: 1000, tMs: 1000, pinMs: 1000, originMs: 1000, endMs: 4000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source2,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { seeks1.push(ms); play1.ms = play1.tMs = play1.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const sill1 = mountSill(host1, {
        read: () => play1,
        visits: { read: () => field1.state, stepVisit: (d) => field1.stepVisit(d), clear: () => field1.clear() },
    })
    sill1.paint()
    const rail1 = host1.querySelector('.sill-rail')
    rail1.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 88, clientY: 22, preventDefault() {} })
    field1.clear()
    rail1.dispatch('pointerup', { pointerId: 1, clientX: 88, clientY: 22 })
    assert.deepEqual(seeks1, [], 'pointerup after visits.clear() with no intervening paint must not seek')
    sill1.destroy()

    // Numeric preview (d -> 2) suppresses Seek, Enter, and Visits magnet
    const prevSource = 'fn d 1\nloop 4 do\n fw count*d\n wait d\nend'
    const termFrom = prevSource.indexOf('count*d')
    const field2 = createWitnessField()
    field2.inspectSource(prevSource, 3, { term: { from: termFrom, to: termFrom + 7, text: 'count*d' }, docRevision: 1, evalOpts: termInspection })
    field2.stepVisit(2)
    let previewing = false
    const host2 = new Host()
    const seeks2 = []
    const play2 = {
        key: 'PV:1', ms: 1000, tMs: 1000, pinMs: null, originMs: 1000, endMs: 4000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: prevSource,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { seeks2.push(ms); play2.ms = play2.tMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const sill2 = mountSill(host2, {
        read: () => play2,
        visits: {
            read: () => field2.state,
            stepVisit: (d) => field2.stepVisit(d),
            clear: () => field2.clear(),
            comparison: (state) => previewing
                ? { values: state.values.map(v => v * 2), ghost: state.values, preview: true }
                : state,
        },
    })
    sill2.paint()
    const rail2 = host2.querySelector('.sill-rail')
    assert.equal(rail2.getAttribute('aria-keyshortcuts'), 'Enter')
    assert.equal(host2.querySelector('.sill-rail-origin').getAttribute('hidden'), null, 'magnet visible before preview')
    previewing = true
    sill2.paint()
    assert.equal(rail2.getAttribute('aria-keyshortcuts'), null)
    assert.equal(host2.querySelector('.sill-rail-origin').getAttribute('hidden'), '', 'preview suppresses Visits magnet')
    rail2.dispatch('keydown', { key: 'Enter', preventDefault() {} })
    assert.deepEqual(seeks2, [], 'Enter during preview never seeks on another clock')
    sill2.destroy()

    // Finite known current end suppresses Seek beyond railEndMs
    const field3 = createWitnessField()
    field3.inspectSource(source2, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 1, evalOpts: termInspection })
    field3.stepVisit(2) // visit 3/4 at atMs = 2000
    const host3 = new Host()
    const seeks3 = []
    const play3 = {
        key: 'END:1', ms: 1000, tMs: 1000, pinMs: 1000, originMs: 3000, endMs: 1000, railEndMs: 1000, baselineEndMs: 4000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source2,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { seeks3.push(ms); return true },
        resume() { return true }, replay() { return true },
    }
    const sill3 = mountSill(host3, {
        read: () => play3,
        visits: { read: () => field3.state, stepVisit: (d) => field3.stepVisit(d), clear: () => field3.clear() },
    })
    sill3.paint()
    assert.equal(host3.querySelector('.sill-rail').getAttribute('aria-keyshortcuts'), null)
    host3.querySelector('.sill-rail').dispatch('keydown', { key: 'Enter', preventDefault() {} })
    assert.deepEqual(seeks3, [], 'Enter does not seek beyond finite known end')
    sill3.destroy()
})

test('stale Visits pointer contact cancels on magnet, phase, authority, lag, moon, or key shifts', () => {
    const source = 'loop 360 do\n fw count*2\n wait 1/24\nend'
    const from = source.indexOf('count*2')
    const basePlay = () => ({
        key: 'D:1', ms: 2800, tMs: 2800, pinMs: null, originMs: 2800, endMs: 15000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        moon: { comparing: false },
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { this.ms = this.tMs = ms; return true },
        resume() { return true }, replay() { return true },
    })

    const cases = [
        { name: 'tMs shift + paint', mutate: (p) => { p.ms = p.tMs = 3150 }, paint: true },
        { name: 'tMs shift without paint', mutate: (p) => { p.ms = p.tMs = 3150 }, paint: false },
        { name: 'phase -> running + paint', mutate: (p) => { p.phase = p.incarnationPhase = 'running' }, paint: true },
        { name: 'phase -> running without paint', mutate: (p) => { p.phase = p.incarnationPhase = 'running' }, paint: false },
        { name: 'revoke canScrub + paint', mutate: (p) => { p.canScrub = false }, paint: true },
        { name: 'revoke authorized without paint', mutate: (p) => { p.authorized = false }, paint: false },
        { name: 'caughtUp false + paint', mutate: (p) => { p.caughtUp = false }, paint: true },
        { name: 'moon comparing + paint', mutate: (p) => { p.moon = { comparing: true } }, paint: true },
        { name: 'play.key change + paint', mutate: (p) => { p.key = 'D:2' }, paint: true },
    ]

    for (const c of cases) {
        const field = createWitnessField()
        field.inspectSource(source, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 1, evalOpts: termInspection })
        const host = new Host()
        const play = basePlay()
        const sill = mountSill(host, {
            read: () => play,
            visits: { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() },
        })
        sill.paint()
        const rail = host.querySelector('.sill-rail')
        const released = []
        rail.releasePointerCapture = (id) => released.push(id)

        rail.dispatch('pointerdown', { button: 0, pointerId: 11, clientX: 103, preventDefault() {} })
        assert.equal(rail.getAttribute('data-rail-contact'), '', `${c.name}: contact active after pointerdown`)
        assert.equal(field.state.visitIndex, 0)

        c.mutate(play)
        if (c.paint) {
            sill.paint()
            assert.equal(rail.getAttribute('data-rail-contact'), null, `${c.name}: paint clears stale contact`)
            assert.deepEqual(released, [11], `${c.name}: paint releases pointer capture`)
        }
        rail.dispatch('pointerup', { pointerId: 11, clientX: 103 })
        assert.equal(field.state.visitIndex, 0, `${c.name}: pointerup leaks zero visit jumps`)
        assert.equal(rail.getAttribute('data-rail-contact'), null, `${c.name}: contact cleared after pointerup`)
        sill.destroy()
    }

    // Time-mode drag stays unbroken when its own scrubTo renews play.key
    const hostT = new Host()
    const seeks = []
    let keyGen = 0
    const playT = {
        key: 'T:0', ms: 1000, tMs: 1000, pinMs: 1000, originMs: 1000, endMs: 4000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { seeks.push(ms); playT.key = `T:${++keyGen}`; playT.ms = playT.tMs = playT.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const sillT = mountSill(hostT, { read: () => playT })
    sillT.paint()
    const railT = hostT.querySelector('.sill-rail')
    railT.dispatch('pointerdown', { button: 0, pointerId: 3, clientX: 88, preventDefault() {} })
    railT.dispatch('pointermove', { pointerId: 3, clientX: 66 })
    railT.dispatch('pointermove', { pointerId: 3, clientX: 44 })
    railT.dispatch('pointerup', { pointerId: 3, clientX: 44 })
    assert.ok(seeks.length >= 2, 'Time-mode drag stays continuous across its own key renewals')
    sillT.destroy()
})


test('hidden rail clears Visits and Time ARIA/focus attributes to match a freshly mounted hidden rail', () => {
    const source = 'loop 4 do\n fw count*2\n wait 1\nend'
    const from = source.indexOf('count*2')
    const field = createWitnessField()
    field.inspectSource(source, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 1, evalOpts: termInspection })
    const host = new Host()
    const freshHost = new Host()
    const play = {
        key: 'HY:1', ms: 1000, tMs: 1000, pinMs: 1000, originMs: 1000, endMs: 4000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { play.ms = play.tMs = play.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const sill = mountSill(host, {
        read: () => play,
        visits: { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() },
    })
    const freshSill = mountSill(freshHost, {
        read: () => ({ ...play, phase: 'running', incarnationPhase: 'running', canScrub: false }),
    })
    sill.paint()
    freshSill.paint()
    const rail = host.querySelector('.sill-rail')
    const freshRail = freshHost.querySelector('.sill-rail')

    // Touch Visits rail so pointer-focus and Visits ARIA attrs are populated
    rail.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 88, preventDefault() {} })
    rail.dispatch('pointerup', { pointerId: 1, clientX: 88 })
    assert.equal(rail.getAttribute('data-rail-pointer-focus'), '')
    assert.equal(rail.getAttribute('aria-label'), 'Inspect count*2')

    field.clear()
    play.phase = play.incarnationPhase = 'running'
    play.canScrub = false
    sill.paint()
    assert.equal(host.querySelector('.sill-rail-wrap').hidden, true)

    assert.equal(rail.getAttribute('aria-label'), 'Scrub time')
    assert.equal(rail.getAttribute('aria-valuemin'), '0')
    assert.equal(rail.getAttribute('aria-valuenow'), '0')
    for (const attr of [
        'data-visits', 'data-beyond-end', 'data-rail-pointer-focus',
        'aria-valuemax', 'aria-valuetext', 'aria-disabled', 'aria-keyshortcuts', 'aria-description',
    ]) {
        assert.equal(rail.getAttribute(attr), freshRail.getAttribute(attr), `hidden rail ${attr} matches fresh hidden rail`)
    }
    sill.destroy()
    freshSill.destroy()
})

test('backward Time drag survives synchronous repaint + key change inside scrubTo and still cancels on failed seek or invariant loss', () => {
    const source = 'loop 360 do\n fw count*2\n wait 1/24\nend'
    const from = source.indexOf('count*2')

    const runDrag = ({ syncPaint, failSecond = false, shiftOrigin = false }) => {
        const field = createWitnessField()
        field.inspectSource(source, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 1, evalOpts: termInspection })
        const host = new Host()
        const calls = []
        let sill = null
        const play = {
            key: 'B:1', ms: 2800, tMs: 2800, pinMs: 2800, originMs: 2800, endMs: 4000,
            phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: false,
            authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
            can: { hold: false, resume: true, replay: true },
            scrubTo(t) {
                calls.push(t)
                play.key += 'a'
                if (failSecond && calls.length === 1) {
                    if (syncPaint) sill.paint()
                    return false
                }
                play.tMs = play.ms = play.pinMs = t
                if (shiftOrigin) play.originMs = t
                if (syncPaint) sill.paint()
                return true
            },
            resume() { return true }, replay() { return true },
        }
        sill = mountSill(host, {
            read: () => play,
            visits: { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() },
        })
        sill.paint()
        field.clear()
        sill.paint()
        const rail = host.querySelector('.sill-rail')
        const released = []
        rail.releasePointerCapture = (id) => released.push(id)

        rail.dispatch('pointerdown', { button: 0, pointerId: 5, clientX: 88, preventDefault() {} })
        rail.dispatch('pointermove', { pointerId: 5, clientX: 108 })
        const contactAfterFirst = rail.getAttribute('data-rail-contact')
        rail.dispatch('pointermove', { pointerId: 5, clientX: 128 })
        rail.dispatch('pointerup', { pointerId: 5, clientX: 128 })
        sill.destroy()
        return { calls, released, contactAfterFirst }
    }

    const withSync = runDrag({ syncPaint: true })
    const withoutSync = runDrag({ syncPaint: false })
    assert.equal(withSync.contactAfterFirst, '', 'sync repaint inside own Time scrubTo keeps pointer contact alive')
    assert.deepEqual(withSync.calls, withoutSync.calls, 'sync repaint produces identical backward Time drag seeks')
    assert.equal(withSync.calls.length, 2, 'both backward pointermoves emit seeks')
    assert.deepEqual(withSync.released, [5], 'capture released once at pointerup')

    const failed = runDrag({ syncPaint: true, failSecond: true })
    assert.equal(failed.contactAfterFirst, null, 'failed seek with key mutation cancels drag immediately')
    assert.equal(failed.calls.length, 1, 'cancelled drag emits no further seeks on subsequent pointermove')

    const shiftedOrigin = runDrag({ syncPaint: true, shiftOrigin: true })
    assert.equal(shiftedOrigin.contactAfterFirst, null, 'originMs shift during sync repaint still cancels drag')
    assert.equal(shiftedOrigin.calls.length, 1, 'shifted-origin drag does not continue')
})

test('rail Escape yields under handGrabbing or moonlight comparison and delegates to onEscape when provided', () => {
    const source = 'loop 4 do\n fw count*2\n wait 1\nend'
    const from = source.indexOf('count*2')
    const field = createWitnessField()
    field.inspectSource(source, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 1, evalOpts: termInspection })
    const host = new Host()
    const play = {
        key: 'E:1', ms: 1000, tMs: 1000, pinMs: 1000, originMs: 1000, endMs: 4000,
        phase: 'paused', incarnationPhase: 'paused', caught: false, handGrabbing: true,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        moon: { comparing: false },
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { play.ms = play.tMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const sill = mountSill(host, {
        read: () => play,
        visits: { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() },
    })
    sill.paint()
    const rail = host.querySelector('.sill-rail')

    let prevented = false
    rail.dispatch('keydown', { key: 'Escape', preventDefault() { prevented = true } })
    assert.equal(prevented, false, 'Escape does not preventDefault while handGrabbing')
    assert.equal(field.state.phase, 'active', 'Escape does not clear question while handGrabbing')

    play.handGrabbing = false
    play.moon = { comparing: true }
    sill.paint()
    rail.dispatch('keydown', { key: 'Escape', preventDefault() { prevented = true } })
    assert.equal(prevented, false, 'Escape does not preventDefault while moonlight comparing')
    assert.equal(field.state.phase, 'active', 'Escape does not clear question while moonlight comparing')
    sill.destroy()

    // With onEscape coordinator (production clearing.handleEscape path): higher-priority owner handles Escape without clearing question
    let delegated = 0
    let onEscapeReturn = true
    play.moon = { comparing: false }
    const host2 = new Host()
    const sill2 = mountSill(host2, {
        read: () => play,
        visits: { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() },
        onEscape: () => { delegated++; return onEscapeReturn },
    })
    sill2.paint()
    prevented = false
    host2.querySelector('.sill-rail').dispatch('keydown', { key: 'Escape', preventDefault() { prevented = true } })
    assert.equal(delegated, 1)
    assert.equal(prevented, true, 'handled onEscape prevents default')
    assert.equal(field.state.phase, 'active', 'sill does not bypass onEscape to clear question directly')

    onEscapeReturn = false
    prevented = false
    host2.querySelector('.sill-rail').dispatch('keydown', { key: 'Escape', preventDefault() { prevented = true } })
    assert.equal(delegated, 2)
    assert.equal(prevented, false, 'unhandled onEscape leaves default unprevented')
    assert.equal(field.state.phase, 'active')
    sill2.destroy()
})

test('concurrent actors partition Sill curves by owner and show local age tau for late-born actors', () => {
    const source = [
        'def grow len do',
        '  when len >= 20 do',
        '    fw len',
        '    wait 0.1',
        '    grow len * 0.6',
        '  end',
        'end',
        'as stem1 do',
        '  grow 40',
        'end',
        'wait 0.15',
        'as stem2 do',
        '  grow 40',
        'end',
    ].join('\n')
    const from = source.indexOf('fw len') + 3
    const term = { from, to: from + 3, text: 'len' }

    const field = createWitnessField()
    field.inspectSource(source, 3, { term, evalOpts: termInspection })
    assert.equal(field.state.phase, 'active')
    assert.equal(field.state.visits.length, 4, 'two overlapping actors each visit twice')
    assert.ok(field.state.visits.some((v) => v.owner?.name === 'stem1' && v.owner?.birthMs === 0))
    assert.ok(field.state.visits.some((v) => v.owner?.name === 'stem2' && v.owner?.birthMs === 150))

    const endMs = Math.max(...field.state.visits.map((v) => v.atMs)) + 100
    const play = {
        key: 'C2:1', phase: 'paused', ms: 0, tMs: 0, pinMs: 0, originMs: 0, endMs,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { play.ms = play.tMs = play.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const host = new Host()
    const sill = mountSill(host, {
        read: () => play,
        visits: { read: () => field.state, stepVisit: (d) => field.stepVisit(d), clear: () => field.clear() },
    })

    // Focus visit 0 (stem1, t=0, birthMs=0): warm path has 1 subpath (stem1), sibling path has 1 subpath (stem2)
    sill.paint()
    const dWarm1 = host.querySelector('.sill-rail-values').getAttribute('d')
    const dCool1 = host.querySelector('.sill-rail-siblings').getAttribute('d')
    assert.equal((dWarm1.match(/M/g) ?? []).length, 1, 'focused actor is one continuous curve without zigzag')
    assert.equal((dCool1.match(/M/g) ?? []).length, 1, 'sibling actor sits on quiet curve')
    assert.notEqual(dWarm1, dCool1)
    assert.equal(host.querySelector('.sill-rail-selection').textContent, 'stem1 · 1/4 · 0s')
    assert.ok(!host.querySelector('.sill-rail-selection').textContent.includes('τ'), 't=0 actor omits tau')

    // Step to a stem2 visit (t=250ms, birthMs=150ms => tau=0.1s)
    const stem2Second = field.state.visits.findIndex((v) => v.owner?.name === 'stem2' && v.atMs === 250)
    assert.ok(stem2Second > 0)
    field.stepVisit(stem2Second - field.state.visitIndex)
    sill.paint()
    const dWarm2 = host.querySelector('.sill-rail-values').getAttribute('d')
    const dCool2 = host.querySelector('.sill-rail-siblings').getAttribute('d')
    assert.equal(dWarm2, dCool1, 'switching actor swaps warm and sibling curves cleanly')
    assert.equal(dCool2, dWarm1)
    assert.equal(host.querySelector('.sill-rail-selection').textContent, `stem2 · ${stem2Second + 1}/4 · 0.25s · τ 0.1s`)
    assert.match(host.querySelector('.sill-rail').getAttribute('aria-valuetext'), /stem2.*age 0\.1s/)

    // Time-following trace at t=150ms (stem2 just born, stem1 already visited at 0 and 100ms):
    // must clip both curves to <= 150ms (no future points at 250ms leaked)
    const stem2First = field.state.visits.findIndex((v) => v.owner?.name === 'stem2' && v.atMs === 150)
    assert.ok(stem2First > 0)
    play.ms = play.tMs = play.pinMs = 150
    field.follow(stem2First)
    field.watch(term)
    sill.paint()
    const tWarm = host.querySelector('.sill-rail-values').getAttribute('d')
    const tCool = host.querySelector('.sill-rail-siblings').getAttribute('d')
    assert.equal((tWarm.match(/[ML]/g) ?? []).length, 1, 'stem2 has only its t=150ms point, not future t=250ms')
    assert.ok(tWarm.endsWith('h0'), 'singleton owner path emits zero-length stroke so round linecap renders a bead')
    assert.equal((tCool.match(/[ML]/g) ?? []).length, 2, 'stem1 sibling has its two <= 150ms points')
    assert.equal(host.querySelector('.sill-rail-selection').textContent, 'stem2 · τ 0s')
    assert.equal(host.querySelector('.sill-rail-selection').getAttribute('hidden'), null)

    // Clearing witness clears .sill-rail-siblings cleanly
    field.clear()
    sill.paint()
    assert.equal(host.querySelector('.sill-rail-siblings').getAttribute('d'), '')
    sill.destroy()
})

test('relaunched loop actors get incarnation birthMs and Time-trace hover carries probed actor identity', () => {
    const loopSource = [
        'def grow len do',
        '  when len >= 20 do',
        '    fw len',
        '    wait 0.1',
        '    grow len * 0.6',
        '  end',
        'end',
        'loop 2 do',
        '  as stem do',
        '    grow 40',
        '  end',
        '  wait 0.5',
        'end',
    ].join('\n')
    const lFrom = loopSource.indexOf('fw len') + 3
    const lTerm = { from: lFrom, to: lFrom + 3, text: 'len' }
    const lField = createWitnessField()
    lField.inspectSource(loopSource, 3, { term: lTerm, evalOpts: termInspection })
    const secondRun = lField.state.visits.filter((v) => v.atMs >= 500)
    assert.equal(secondRun.length, 2)
    assert.equal(secondRun[0].owner.birthMs, 500, 'relaunched frame incarnation records birthMs at relaunch cut')
    const lPlay = {
        key: 'L:1', phase: 'paused', ms: 600, tMs: 600, pinMs: 600, originMs: 600, endMs: 1000,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: loopSource,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { lPlay.ms = lPlay.tMs = lPlay.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const lHost = new Host()
    const lSill = mountSill(lHost, {
        read: () => lPlay,
        visits: { read: () => lField.state, stepVisit: (d) => lField.stepVisit(d), clear: () => lField.clear() },
    })
    lField.stepVisit(3 - lField.state.visitIndex)
    lSill.paint()
    assert.equal(lHost.querySelector('.sill-rail-selection').textContent, 'stem · 2 · 4/4 · 0.6s · τ 0.1s')
    lSill.destroy()

    // Hover probe on sibling visit in Time-trace mode carries probed actor identity and restores on leave
    const abSource = [
        'def grow len do',
        '  when len >= 20 do',
        '    fw len',
        '    wait 0.1',
        '    grow len * 0.6',
        '  end',
        'end',
        'as A do',
        '  grow 40',
        'end',
        'wait 0.05',
        'as B do',
        '  grow 45',
        'end',
    ].join('\n')
    const abFrom = abSource.indexOf('fw len') + 3
    const abTerm = { from: abFrom, to: abFrom + 3, text: 'len' }
    const abField = createWitnessField()
    abField.inspectSource(abSource, 3, { term: abTerm, evalOpts: termInspection })
    const b150 = abField.state.visits.findIndex((v) => v.owner?.name === 'B' && v.atMs === 150)
    assert.ok(b150 > 0)
    abField.follow(b150)
    abField.watch(abTerm)
    const abPlay = {
        key: 'AB:1', phase: 'paused', ms: 150, tMs: 150, pinMs: 150, originMs: 150, endMs: 250,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: abSource,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { abPlay.ms = abPlay.tMs = abPlay.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const abHost = new Host()
    const abSill = mountSill(abHost, {
        read: () => abPlay,
        visits: { read: () => abField.state, stepVisit: (d) => abField.stepVisit(d), clear: () => abField.clear() },
    })
    abSill.paint()
    assert.equal(abHost.querySelector('.sill-rail-selection').textContent, 'B · τ 0.1s')
    const rail = abHost.querySelector('.sill-rail')
    rail.getBoundingClientRect = () => ({ left: 0, width: 176 })
    // At endMs=250, railScale picks majorMs=200 (44px per 200ms). Cursor is at x=88 (150ms), so x=78 is ~104.5ms -> A at 100ms.
    rail.dispatch('pointermove', { pointerType: 'mouse', clientX: 78 })
    assert.equal(abHost.querySelector('.sill-rail-now').textContent, '24', 'hovered reading belongs to A at 100ms')
    assert.equal(abHost.querySelector('.sill-rail-selection').textContent, 'A', 'traceTag switches to probed actor A without B tau')
    rail.dispatch('pointerleave', { pointerType: 'mouse' })
    assert.equal(abHost.querySelector('.sill-rail-selection').textContent, 'B · τ 0.1s', 'leaving restores B · τ 0.1s')
    abSill.destroy()

    // Parameter walk uses the active move sighting's local age (not the invocation's atMs)
    const walkSource = [
        'def grow len do',
        '  when len >= 20 do',
        '    wait 0.041',
        '    fw len',
        '    wait 0.1',
        '    grow len * 0.6',
        '  end',
        'end',
        'as A do',
        '  grow 40',
        'end',
        'wait 0.15',
        'as B do',
        '  grow 40',
        'end',
    ].join('\n')
    const wFrom = walkSource.indexOf('len')
    const wField = createWitnessField()
    const { result: wRes } = wField.inspectSource(walkSource, 1, { evalOpts: termInspection })
    wField.clear()
    wField.attend(wRes.witness, 1, wFrom, 1)
    wField.watch(wField.state.term)
    const bCall = wField.state.visits.findIndex((v) => v.owner?.name === 'B' && v.atMs === 150)
    assert.ok(bCall >= 0)
    wField.stepVisit(bCall - (wField.state.visitIndex ?? -1))
    const walk = walkOf(wField.state)
    wField.stepVisit(0, { term: wField.state.term, visitIndex: bCall, visitCount: wField.state.visits.length, walk, origin: 0 })
    const wPlay = {
        key: 'W:1', phase: 'paused', ms: 191, tMs: 191, pinMs: 191, originMs: 191, endMs: 400,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: walkSource,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { wPlay.ms = wPlay.tMs = wPlay.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    const wHost = new Host()
    const wSill = mountSill(wHost, {
        read: () => wPlay,
        visits: { read: () => wField.state, stepVisit: (d, o) => wField.stepVisit(d, o), clear: () => wField.clear() },
    })
    wSill.paint()
    assert.match(wHost.querySelector('.sill-rail-selection').textContent, /τ 0\.041s/, 'walk step 0 reports move age (191 - 150 = 41ms)')
    wField.stepVisit(1, { term: wField.state.term, visitIndex: bCall, visitCount: wField.state.visits.length, walk, origin: 0 })
    wSill.paint()
    assert.match(wHost.querySelector('.sill-rail-selection').textContent, /τ 0\.182s/, 'walk step 1 reports move age (332 - 150 = 182ms)')
    wSill.destroy()
})

test('zero-dt aperture walks causal micro-order inside one logical instant without moving world time', () => {
    const source = [
        'def grow len do',
        '  when len >= 20 do',
        '    fw len',
        '    wait 0.1',
        '    grow len * 0.6',
        '  end',
        'end',
        'as stem1 do',
        '  grow 40',
        'end',
        'wait 0.1',
        'as stem2 do',
        '  grow 50',
        'end',
    ].join('\n')
    // Encounters of fw len:
    //   0: stem1 @ 0ms   (40)
    //   1: stem1 @ 100ms (24)  <-- simultaneous at 100ms!
    //   2: stem2 @ 100ms (50)  <-- simultaneous at 100ms! (birthMs=100)
    //   3: stem2 @ 200ms (30)
    const from = source.indexOf('fw len') + 3
    const term = { from, to: from + 3, text: 'len' }
    const field = createWitnessField()
    field.inspectSource(source, 3, { term, evalOpts: termInspection })
    assert.deepEqual(field.state.visits.map((v) => [v.owner?.name, v.atMs]), [
        ['stem1', 0], ['stem1', 100], ['stem2', 100], ['stem2', 200],
    ])

    const scrubs = []
    const play = {
        key: 'Z3:1', phase: 'paused', ms: 100, tMs: 100, pinMs: 100, originMs: 100, endMs: 300,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: source,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) {
            scrubs.push(ms)
            play.ms = play.tMs = play.pinMs = ms
            followPlay(field, play)
            return true
        },
        resume() { return true }, replay() { return true },
    }
    field.follow(2, play)
    field.watch(term)

    const host = new Host()
    const sill = mountSill(host, {
        read: () => play,
        visits: {
            read: () => field.state,
            stepVisit: (d, g) => field.stepVisit(d, g),
            follow: (i, p) => field.follow(i, p),
            clear: () => field.clear(),
        },
    })
    const rail = host.querySelector('.sill-rail')
    const now = () => host.querySelector('.sill-rail-now').textContent
    const sel = () => host.querySelector('.sill-rail-selection').textContent

    // Resting on settled end of t=100ms (2/2: stem2 = 50)
    sill.paint()
    assert.equal(now(), '50')
    assert.equal(sel(), 'stem2 · τ 0s · 2/2')
    assert.match(rail.getAttribute('aria-valuetext'), /step 2 of 2/)
    assert.equal((host.querySelector('.sill-rail-values').getAttribute('d').match(/[ML]/g) ?? []).length, 1)
    assert.equal((host.querySelector('.sill-rail-siblings').getAttribute('d').match(/[ML]/g) ?? []).length, 2)

    // ArrowLeft opens the zero-dt aperture to 1/2 (stem1 = 24) WITHOUT scrubbing world time
    rail.dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} })
    assert.deepEqual(scrubs, [], 'in-instant step does not call scrubTo')
    assert.equal(play.tMs, 100)
    assert.equal(field.state.visitIndex, 1)
    assert.equal(now(), '24')
    assert.equal(sel(), 'stem1 · 1/2')
    assert.equal(host.querySelector('.sill-rail-siblings').getAttribute('d'), '', 'future causal sibling at same t=100ms is hidden at 1/2')

    // followPlay while still paused at t=100ms preserves 1/2 (does not snap back to settled 2/2)
    followPlay(field, play)
    assert.equal(field.state.visitIndex, 1)

    // ArrowLeft again crosses the boundary cleanly to t=0ms (singleton -> no step badge)
    rail.dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} })
    assert.deepEqual(scrubs, [0])
    assert.equal(field.state.visitIndex, 0)
    assert.equal(now(), '40')
    assert.equal(sel(), 'stem1')

    // ArrowRight from t=0ms crosses forward into t=100ms at causal ENTRY 1/2 (stem1 = 24)
    rail.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
    assert.deepEqual(scrubs, [0, 100])
    assert.equal(field.state.visitIndex, 1, 'crossing forward enters cluster at causal step 1/2')
    assert.equal(now(), '24')
    assert.equal(sel(), 'stem1 · 1/2')

    // ArrowRight again walks in-place to 2/2 (stem2 = 50), blooming stem2 at t=100ms
    rail.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
    assert.deepEqual(scrubs, [0, 100], 'second ArrowRight stays at t=100ms')
    assert.equal(field.state.visitIndex, 2)
    assert.equal(now(), '50')
    assert.equal(sel(), 'stem2 · τ 0s · 2/2')

    // ArrowRight again crosses cleanly to t=200ms (singleton -> no step badge)
    rail.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
    assert.deepEqual(scrubs, [0, 100, 200])
    assert.equal(field.state.visitIndex, 3)
    assert.equal(now(), '30')
    assert.equal(sel(), 'stem2 · τ 0.1s')

    // Dragging away from a zero-dt micro-step drops preferred and settles normally
    rail.dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} })
    rail.dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} })
    assert.equal(field.state.visitIndex, 1)
    play.ms = play.tMs = play.pinMs = 150
    followPlay(field, play)
    assert.equal(field.state.visitIndex, 2, 'moving past t=100ms to 150ms settles to latest <= 150ms')
    sill.destroy()
})

test('zero-dt stepping honors strict boundaries between instants and causal move bounds on post-order recursion', () => {
    // 1. Between instants (150ms), End (400ms), and before first encounter (50ms)
    const loopSrc = [
        'loop 2 do',
        '  wait 0.1',
        '  loop 3 do',
        '    fw count',
        '  end',
        'end',
        'wait 0.2',
    ].join('\n')
    const lFrom = loopSrc.indexOf('count')
    const lTerm = { from: lFrom, to: lFrom + 5, text: 'count' }
    const lField = createWitnessField()
    lField.inspectSource(loopSrc, 4, { term: lTerm, evalOpts: termInspection })
    const lPlay = {
        key: 'Z3B:1', phase: 'paused', ms: 150, tMs: 150, pinMs: 150, originMs: 150, endMs: 400,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: loopSrc,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { lPlay.ms = lPlay.tMs = lPlay.pinMs = ms; followPlay(lField, lPlay); return true },
        resume() { return true }, replay() { return true },
    }
    lField.follow(2, lPlay)
    lField.watch(lTerm)
    const lHost = new Host()
    const lSill = mountSill(lHost, {
        read: () => lPlay,
        visits: {
            read: () => lField.state,
            stepVisit: (d, g) => lField.stepVisit(d, g),
            follow: (i, p) => lField.follow(i, p),
            clear: () => lField.clear(),
        },
    })
    const lRail = lHost.querySelector('.sill-rail')
    lSill.paint()
    // At 150ms -> ArrowLeft lands at 100ms step 3/3 (index 2), NOT 2/3
    lRail.dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} })
    assert.equal(lPlay.tMs, 100)
    assert.equal(lField.state.visitIndex, 2)
    assert.equal(lHost.querySelector('.sill-rail-selection').textContent, '3/3')
    // End (400ms) -> ArrowLeft lands at 200ms step 3/3 (index 5)
    lRail.dispatch('keydown', { key: 'End', preventDefault() {} })
    assert.equal(lPlay.tMs, 400)
    lRail.dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} })
    assert.equal(lPlay.tMs, 200)
    assert.equal(lField.state.visitIndex, 5)
    assert.equal(lHost.querySelector('.sill-rail-selection').textContent, '3/3')
    // At 50ms (before first encounter, selectedSighting=null) -> ArrowRight lands at 100ms step 1/3 (index 0)
    lPlay.scrubTo(50)
    lSill.paint()
    assert.equal(lField.state.selectedSighting, null)
    lRail.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
    assert.equal(lPlay.tMs, 100)
    assert.equal(lField.state.visitIndex, 0)
    assert.equal(lHost.querySelector('.sill-rail-selection').textContent, '1/3')
    lSill.destroy()

    // 2. Post-order recursion: rewinding to 1/4 (climb 8) must NOT highlight post-order fw 8 before its children run
    const climbSrc = [
        'def climb len do',
        '  when len > 1 do',
        '    climb len / 2',
        '  end',
        '  fw len',
        'end',
        'wait 0.1',
        'climb 8',
        'wait 0.2',
    ].join('\n')
    const cField = createWitnessField()
    const { result: cRes } = cField.inspectSource(climbSrc, 1, { evalOpts: termInspection })
    cField.clear()
    const cPlay = {
        key: 'Z3C:1', phase: 'paused', ms: 100, tMs: 100, pinMs: 100, originMs: 100, endMs: 300,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: climbSrc,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { cPlay.ms = cPlay.tMs = cPlay.pinMs = ms; followPlay(cField, cPlay); return true },
        resume() { return true }, replay() { return true },
    }
    cField.attend(cRes.witness, 1, climbSrc.indexOf('len'), 1, null, cPlay)
    cField.watch(cField.state.term)
    const cHost = new Host()
    const cSill = mountSill(cHost, {
        read: () => cPlay,
        visits: {
            read: () => cField.state,
            stepVisit: (d, g) => cField.stepVisit(d, g),
            follow: (i, p) => cField.follow(i, p),
            clear: () => cField.clear(),
        },
    })
    const cRail = cHost.querySelector('.sill-rail')
    cSill.paint()
    assert.equal(cField.state.visitIndex, 3, 'starts on settled 4/4 (climb 1)')
    assert.ok(projectWitnessView(cField.state).highlight?.moves?.length > 0, 'settled 4/4 highlights fw 1')
    // Rewind 3 steps inside t=100ms to 1/4 (climb 8)
    cRail.dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} })
    cRail.dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} })
    cRail.dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} })
    assert.equal(cPlay.tMs, 100)
    assert.equal(cField.state.visitIndex, 0)
    const view0 = projectWitnessView(cField.state)
    assert.equal(cField.state.reached, 1, 'only pre-call When len > 1 ran before climb 4')
    assert.ok(!view0.highlight?.moves?.some(m => m.nodeValue === 'fw'), 'post-order fw 8 has not happened yet at 1/4')
    assert.ok(!view0.lens?.effects?.some(e => e.line === 5), 'line 5 fw 8 effect is absent at 1/4')
    assert.ok(view0.lens?.effects?.some(e => e.line === 2 && e.values?.[0] === true), 'pre-call When len > 1 is true at 1/4')
    cSill.destroy()
})

test('shuffled single-owner trace never plots future points and retained stepInstant refuses stale field or play key', async () => {
    const { visitAxis } = await import('../../../assets/js/nerve/visit-rail.js')
    const owner = { name: 'detached', birthMs: 0 }
    const v = (seq, atMs, scalar) => ({ seq, atMs, scalar, owner })
    const visits = [v(4, 200, 4), v(1, 100, 1), v(3, 100, 3), v(2, 100, 2)]
    const values = visits.map(r => r.scalar)
    const witness = { basisDigest: 'b1', sightings: visits, experiment: { kind: 'detached', standalone: true, ageMs: null, source: 'x', extent: 'finished' } }
    let state = {
        phase: 'active', following: true, watching: true, witness, visits, values,
        visitIndex: 1, selectedSighting: visits[1], term: { from: 0, to: 1, label: 'x' },
    }
    const play = { key: 'K1', phase: 'paused', tMs: 100, authorized: true, canScrub: true, caughtUp: true, admittedSource: 'x' }
    let followed = null
    const field = {
        read: () => state,
        follow: (idx, p) => { followed = [idx, p.key]; return true },
    }
    const axis = visitAxis(field, play)
    const tr = axis.trace(100, 1, null)
    assert.ok(!tr.path.includes('200'), `shuffled trace must exclude future t=200 point: ${tr.path}`)
    assert.ok(tr.path.startsWith('M100 '), `shuffled trace starts at t=100: ${tr.path}`)
    const step = axis.stepInstant(1)
    assert.equal(step.index, 3)
    for (const patch of [{ key: 'K2' }, { authorized: false }, { alone: false }, { caught: true },
        { handGrabbing: true }, { moon: { comparing: true } }, { caughtUp: false },
        { admittedSource: 'fw 9' }, { canScrub: false }, { incarnationPhase: 'fault' }, { tMs: 150 }]) {
        assert.equal(step.apply({ ...play, tMs: step.atMs, ...patch }), false, JSON.stringify(patch))
    }
    assert.equal(followed, null)
    const original = state
    state = { ...state, followKey: 'other' }
    assert.equal(step.apply({ ...play, tMs: step.atMs }), false, 'changed field followKey rejected')
    state = original
    state = { ...state, visits: [...visits] }
    assert.equal(step.apply(play), false, 'replaced visits array rejected')
    assert.equal(followed, null)
    const mutablePlay = { ...play }
    const mutableStep = visitAxis(field, mutablePlay).stepInstant(1)
    mutablePlay.key = 'K2'
    assert.equal(mutableStep.apply({ ...play, key: 'K1', tMs: mutableStep.atMs }), true,
        'apply compares captured primitive key, not the mutable play object')
    assert.deepEqual(followed, [mutableStep.index, 'K1'])
})

test('Sill traces timed intervals and marks a cross-actor wake with a spark', () => {
    const motionSrc = [
        'speed 50',
        'loop 2 do',
        '  fw (count + 1) * 25',
        '  wait 0.2',
        'end',
    ].join('\n')
    const mFrom = motionSrc.indexOf('(count + 1) * 25')
    const mTerm = { from: mFrom, to: mFrom + '(count + 1) * 25'.length, text: '(count + 1) * 25' }
    const field = createWitnessField()
    field.inspectSource(motionSrc, 3, { term: mTerm, evalOpts: termInspection })
    const firstFw = field.state.visits[0]
    const secondFw = field.state.visits[1]
    assert.equal(firstFw.atMs, 500)
    assert.equal(firstFw.durationMs, 500)
    assert.equal(secondFw.atMs, 1700)
    assert.equal(secondFw.durationMs, 1000)

    const play = {
        key: 'B4:1', phase: 'paused', ms: 1700, tMs: 1700, pinMs: 1700, originMs: 1700, endMs: 2000,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: motionSrc,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { play.ms = play.tMs = play.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    field.follow(1, play)
    field.watch(mTerm)

    const host = new Host()
    const sill = mountSill(host, {
        read: () => play,
        visits: { read: () => field.state, stepVisit: (d, g) => field.stepVisit(d, g), follow: (i, p) => field.follow(i, p), clear: () => field.clear() },
    })
    sill.paint()
    const breathPath = host.querySelector('.sill-rail-breath').getAttribute('d')
    const segs = [...breathPath.matchAll(/M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/g)].map(m => m.slice(1).map(Number))
    assert.equal(segs.length, 2, 'two timed fw intervals paint two breath spans')
    assert.equal(segs[0][0], 0, 'first breath starts at t=0')
    assert.ok(segs[0][2] > 0 && segs[0][1] === segs[0][3], 'first breath is horizontal across its motion duration')
    assert.ok(segs[1][0] > segs[0][2] && segs[1][2] > segs[1][0], 'second breath starts after wait 0.2 and spans twice as long')
    assert.ok(Math.abs((segs[1][2] - segs[1][0]) / (segs[0][2] - segs[0][0]) - 2) < 0.05, '1000ms breath is 2x width of 500ms breath')

    field.clear()
    sill.paint()
    assert.equal(host.querySelector('.sill-rail-breath').getAttribute('d'), '', 'clearing witness clears breath path')
    sill.destroy()

    const waitSrc = [
        'as stem2 do',
        '  rt beacon.heading',
        '  wait 0.2',
        '  rt beacon.heading',
        'end',
        'as beacon do',
        '  rt 45',
        '  wait 0.2',
        '  rt 30',
        'end',
    ].join('\n')
    const wField = createWitnessField()
    const rtFrom = waitSrc.indexOf('beacon.heading')
    const rtTerm = { from: rtFrom, to: rtFrom + 'beacon.heading'.length, text: 'beacon.heading' }
    wField.inspectSource(waitSrc, 2, { term: rtTerm, evalOpts: termInspection })
    const blockedVisit = wField.state.visits[0]
    assert.equal(blockedVisit.blockedOn?.name, 'beacon')
    assert.equal(blockedVisit.blockedOn?.waitMs, 0)

    const wPlay = {
        key: 'W4:1', phase: 'paused', ms: 0, tMs: 0, pinMs: 0, originMs: 0, endMs: 300,
        authorized: true, canScrub: true, caughtUp: true, admittedSource: waitSrc,
        can: { hold: false, resume: true, replay: true },
        scrubTo(ms) { wPlay.ms = wPlay.tMs = wPlay.pinMs = ms; return true },
        resume() { return true }, replay() { return true },
    }
    wField.follow(0, wPlay)
    wField.watch(rtTerm)

    const wHost = new Host()
    const wSill = mountSill(wHost, {
        read: () => wPlay,
        visits: { read: () => wField.state, stepVisit: (d, g) => wField.stepVisit(d, g), follow: (i, p) => wField.follow(i, p), clear: () => wField.clear() },
    })
    wSill.paint()
    assert.match(wHost.querySelector('.sill-rail-selection').textContent, /✦ beacon/)
    assert.match(wHost.querySelector('.sill-rail').getAttribute('aria-valuetext'), /waited for beacon/)

    wField.clear()
    wSill.paint()
    assert.equal(wHost.querySelector('.sill-rail-breath').getAttribute('d'), '')
    wSill.destroy()
})
