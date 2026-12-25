import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { buildWorld, fork, IDENT } from '../laws/harness.mjs'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { makeLiveWalkLampCue } from '../../../assets/js/turtling/play_cue_paint.js'
import {termInspection} from '../../../assets/js/editor/term-focus.js'
import {createWitnessField} from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/turtling/walk_cursor.js'
import { createLabelLight } from '../../../assets/js/turtling/render/label-light.js'
import { readCuePalette } from '../../../assets/js/turtling/palette.js'
import { createLabelPool } from '../../../assets/js/turtling/render/label-pool.js'

function makeText() {
    const text = new Group()
    text.material = { isTroikaTextMaterial: true, defines: {} }
    text.syncs = 0
    text.sync = () => { text.syncs++ }
    return text
}

function display(t, code) {
    const source = { docId: 'demo', sourceRev: 1 }, slot = 'local'
    const scheduler = buildWorld({ trace: true, capacity: 512, strokeMax: 0, breathEvery: 1000, clock: () => 0 })
    const texts = [], cues = new Map()
    const compositor = createCompositor(scheduler, {
        scene: new Group(), camera: { position: new Vector3(0, 0, 1000) }, materials: createMaterialCache(),
        requestRender() {}, viewOffset: () => IDENT,
    }, {
        focus: createFocus(scheduler),
        createText() { const text = makeText(); texts.push(text); return text },
    })
    const spec = fork(slot, code)
    scheduler.hotSwapChild(slot, { ...spec, source })
    for (let i = 0; i <= 70; i++) compositor.advance(i * 20)
    const turtle = { scheduler, setCue(key, cue) { if (cue) cues.set(key, cue); else cues.delete(key) } }
    const field = createWitnessField({ turtle, admitted: () => ({ source, slot, code }) })
    t.after(() => { field.dispose(); compositor.dispose() })
    return {
        texts, field, cues, tick: now => compositor.lightLabels(cues, now),
        lamp(line) {
            const selection = resolveSelection(indexWalkCursor(spec.code.ast), line)
            const observer = createSeatCueObserver(scheduler, slot, source, selection)
            cues.set('lamp', makeLiveWalkLampCue({ read: () => observer.read() }))
        },
    }
}

test('a detached visit breathes on the live inscription, hands off and sleeps', t => {
    const code = `as seeker do
  loop 20  do
    jmp 30
    wait 1/24
    label beacon.x
  end
end
as beacon do
  hd
  loop 20 do
    jmp 10
    wait 1/24
    fw 100
  end
end`
    const { texts, field, tick } = display(t, code)
    const from = code.indexOf('beacon.x')
    const term = { from, to: from + 8, text: 'beacon.x' }
    assert.equal(field.inspectSource(code, 5, { term, evalOpts: termInspection }).ok, true)
    assert.equal(texts.length, 20)
    assert.equal(texts[1].text, '120')
    const ink = texts[0].color
    assert.equal(tick(0), true)
    assert.equal(tick(140), true)
    assert.equal(texts[0].scale.x, 1.10)
    const { moonRgb, sunRgb } = readCuePalette()
    assert.equal(texts[0].color, (moonRgb[0] << 16) | (moonRgb[1] << 8) | moonRgb[2])
    const halo = texts[0]._labelLight
    assert.equal(halo.uLabelStrength.value, 1)
    assert.deepEqual(Array.from(halo.uLabelSun.value, c => Math.round(c * 255)), sunRgb)
    assert.ok(halo.uLabelRadius.value > 0)
    assert.equal(texts[1]._labelLight.uLabelStrength.value, 0)
    assert.equal(tick(280), false)
    assert.equal(texts[0].scale.x, 1.04)
    field.stepVisit(1)
    tick(300)
    tick(440)
    assert.equal(texts[1].scale.x, 1.10)
    assert.ok(texts[0].scale.x > 1 && texts[0].scale.x < 1.04)
    field.stepVisit(1)
    tick(450)
    assert.equal(texts[0].color, ink)
    assert.equal(texts.filter(text => text.color !== ink).length, 2)
    field.clear()
    assert.equal(tick(460), true)
    assert.equal(tick(740), false)
    assert.ok(texts.every(text => text.syncs === 1 && text.scale.x === 1 && text.color === ink))
    assert.ok(texts.every(text => !text._labelLight.uLabelStrength.value && !text._labelLight.uLabelRadius.value))
})

test('identical co-located inscriptions keep their visits, with a live line lamp as fallback', t => {
    const code = 'loop 3 do\n  label 7\nend'
    const { texts, field, tick, lamp, cues } = display(t, code)
    const ink = texts[0].color
    const lit = () => texts.map(text => text.color !== ink)
    lamp(2)
    tick(0)
    assert.deepEqual(lit(), [false, false, true])
    field.inspectSource(code, 2)
    tick(100)
    tick(380)
    assert.deepEqual(lit(), [true, false, false])
    field.stepVisit(1)
    tick(400)
    tick(680)
    assert.deepEqual(lit(), [false, true, false])
    cues.delete('lamp')
    field.inspectSource(code + '\nlabel 8', 2)
    tick(700)
    tick(980)
    assert.deepEqual(lit(), [false, false, false])
})

test('rewrite, erase, reuse and disposal disarm a label even mid-breath', () => {
    const group = new Group(), light = createLabelLight()
    const pool = createLabelPool(group, { createText: makeText, light })
    const tagSpace = {}
    const write = index => {
        const inscription = { index, line: 1, tag: 1, text: '7' }
        pool.write({ tagSpace, inscription, text: '7', position: [0, 0, 0], rotation: IDENT.rotation, color: '#345678', textSize: 5 })
        return new Map([['lamp', { labelTarget: () => ({ provenance: tagSpace, inscription }) }]])
    }
    const first = write(1)
    const text = group.children[0]
    const ink = text.color
    text.scale.set(2, 3, 1)
    light.update(first, 0)
    light.update(first, 140)
    assert.equal(text.scale.x, 2.2)
    pool.rewrite()
    const second = write(2)
    pool.trim()
    assert.equal(light.update(first, 150), false)
    assert.deepEqual(text.scale.toArray(), [2, 3, 1])
    assert.equal(text.color, ink)
    light.update(second, 200)
    pool.hide()
    assert.equal(text.color, ink)
    assert.equal(light.update(second, 250), false)
    const third = write(3)
    assert.equal(group.children[0], text)
    light.update(third, 300)
    pool.dispose()
    assert.equal(light.update(third, 400), false)
    assert.equal(text.color, ink)
})

test('reduced motion keeps the ink distinction but does not scale or keep a frame alive', t => {
    const prior = globalThis.matchMedia
    globalThis.matchMedia = () => ({ matches: true })
    t.after(() => { if (prior) globalThis.matchMedia = prior; else delete globalThis.matchMedia })
    const { texts, field, tick } = display(t, 'label 0')
    const ink = texts[0].color
    field.inspectSource('label 0', 1)
    assert.equal(tick(0), false)
    assert.equal(texts[0].scale.x, 1)
    assert.notEqual(texts[0].color, ink)
    field.clear()
    assert.equal(tick(1), false)
    assert.equal(texts[0].color, ink)
})
