import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOuterPlayback } from '../../../assets/js/hooks/shell/outer-playback.js'
import { createScenePlayback } from '../../../assets/js/hooks/shell/scene-playback.js'
import { pageLaw, OUTERSHELL, PEER } from '../../../assets/js/weave/page.js'
import { peerCueRgb, readCuePalette } from '../../../assets/js/turtling/cue_primitives.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { buildWorld, drive } from '../laws/harness.mjs'

function outerBench() {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const law = pageLaw(), cues = new Map(), selectors = new Set()
    let attended = true, now = 0
    const turtle = {
        scheduler,
        upsertAmbient(slot, name, code, options) {
            scheduler.hotSwapChild(slot, {
                name, source: options.source,
                code: { ast: options.nodes ?? parseProgram(code), functions: null }, style: { color: 'silver' },
            }, { deferStart: true })
            drive(scheduler)
            return { success: true }
        },
        removeAmbient: slot => scheduler.removeChild(slot),
        light() {}, reflectGate() {},
        setCue(key, cue) { if (cue) cues.set(key, cue); else cues.delete(key) },
        setGhostPickHandler() { assert.fail('an OuterShell source cue must not acquire a canvas target') },
    }
    const playback = createScenePlayback(turtle, { law, grantOf: () => null })
    const state = { doc: null }
    const mount = {
        shell: { state },
        selectionBridge: { sub(fn) { selectors.add(fn); return () => selectors.delete(fn) } },
    }
    const outer = createOuterPlayback(turtle, {
        terminals: { get: () => mount, watch: () => () => {} },
        controls: selected => playback.controls(OUTERSHELL, selected, { passiveCues: true }),
        treeOf: addr => law.tree(addr, OUTERSHELL),
        attended: () => attended,
        now: () => now,
    })
    const doc = text => ({
        toString: () => text,
        lineAt: offset => ({ number: text.slice(0, offset).split('\n').length, from: text.lastIndexOf('\n', offset - 1) + 1 }),
    })
    return {
        scheduler, law, state, cues, outer,
        lamp: () => cues.get('outer-walk-lamp'),
        bind: (addr, readPeerAttend) => outer.port.bind({ addr, mount, readPeerAttend }),
        setDoc(text) { state.doc = doc(text) },
        admit(addr, text, line = 1) {
            const ans = law.observe(addr, { name: addr, doc: parseProgram(text), place: OUTERSHELL, witness: PEER, attention: { line } })
            this.setDoc(ans.source)
            playback.perform(ans, { addr, witness: PEER })
            outer.onAdmitted()
        },
        select(offset, reader = true) {
            const selection = { ranges: [{ from: offset, to: offset }] }
            for (const fn of selectors) fn({ selection, doc: state.doc, reader })
        },
        setForeground(on) {
            attended = on
            if (on) outer.onAdmitted()
            else outer.retireReader()
        },
        advance(ms) { now += ms },
        now: () => now,
    }
}

test('a passive peer line cannot light a lamp; a followed line takes the place of the reader lamp', () => {
    const b = outerBench(), peer = { line: 1, following: false, drafting: false }
    b.admit('Ada', 'fw 20')
    const binding = b.bind('Ada', () => peer)
    assert.equal(b.lamp(), undefined)
    b.select(0)
    const reader = b.lamp()
    assert.equal(reader.gpuState(240).sunRgb, null)

    peer.following = true
    b.advance(240)
    binding.onPeerAttend()
    assert.notStrictEqual(b.lamp(), reader)
    const active = b.lamp().gpuState(480)
    assert.deepEqual(active.sunRgb, peerCueRgb(readCuePalette()))
    assert.equal(active.exhaleMask, null, 'the old local lamp does not compete with the peer')
    assert.equal(b.scheduler.ghosts.size, 0)

    peer.following = false
    binding.onPeerAttend()
    assert.equal(b.lamp(), undefined, 'unfollowing does not recall an old selection or leave a violet fade')
    b.select(0)
    assert.equal(b.lamp().gpuState(480).sunRgb, null)
    b.outer.close()
})

test('the peer cue belongs to the attended shell and does not mint a background ghost', () => {
    const b = outerBench(), peer = { line: 1, following: true }
    b.admit('Ada', 'fw 20\nrt 90')
    const binding = b.bind('Ada', () => peer)
    assert.ok(b.lamp())
    b.setForeground(false)
    peer.line = 2
    binding.onPeerAttend()
    assert.equal(b.lamp(), undefined)
    assert.equal(b.scheduler.ghosts.size, 0)
    peer.following = false
    b.setForeground(true)
    assert.equal(b.lamp(), undefined, 'refocusing without choosing a new guide leaves the cue quiet')
    b.outer.close()
})

test('a followed code line uses its seated cell and refuses an unrelated source revision', () => {
    const b = outerBench(), peer = { line: 4, following: true }
    b.admit('Ada', '###\nA meadow.\n```\nfw 20\n```\n###', peer.line)
    const binding = b.bind('Ada', () => peer)
    assert.equal(b.scheduler.root.children.has('outershell:Ada'), false)
    const lamp = b.lamp()
    assert.ok(lamp?.hasStrokes)
    assert.equal(b.scheduler.registry.get(lamp.frameId).address, 'outershell:Ada#1')
    b.setDoc('fw 99')
    binding.onPeerAttend()
    assert.equal(b.lamp(), undefined, 'the visible document must match the admitted source')
    b.outer.close()
})

test('an open keep can light only an actual reader selection, not a landing or old attention', () => {
    const b = outerBench(), addr = '/keeps/fixture'
    b.admit(addr, 'fw 20\nfw 15')
    b.bind(addr)
    b.select(0, false)
    assert.equal(b.lamp(), undefined)
    b.select(0)
    assert.ok(b.lamp())
    b.setForeground(false)
    b.select(0)
    b.setForeground(true)
    assert.equal(b.lamp(), undefined)
    b.select(0)
    assert.ok(b.lamp())
    b.admit(addr, 'fw 21\nfw 16')
    assert.equal(b.lamp()?.gpuState(1000)?.activeIntensity ?? 0, 0)
    b.outer.close()
})
