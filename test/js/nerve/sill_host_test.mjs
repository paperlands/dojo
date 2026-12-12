// TWO MOUNTS, ONE HOST. When a successor takes the element, the predecessor's
// teardown and its ASYNC completion are both stale writes: they must leave the host
// exactly as the successor left it. Ownership is the test the instrument already has
// — are these still my nodes? (id:outer-sill-lifetime)
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { mountSill } from '../../../assets/js/nerve/sill.js'
import { CLOSED, openAt, radians } from '../../../assets/js/nerve/ring.js'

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

