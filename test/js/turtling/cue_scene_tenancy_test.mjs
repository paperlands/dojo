import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { createCueMaterial } from '../../../assets/js/turtling/render/line/cue-material.js'

// render/index.js pulls a vendored troika build with a bare ".min" specifier Node cannot resolve;
// the GPU cue pass never touches it.
registerHooks({
    load(url, context, nextLoad) {
        if (url.endsWith('/turtling/render/index.js'))
            return { format: 'module', shortCircuit: true, source: 'export default {}' }
        return nextLoad(url, context)
    },
})

const { Turtle } = await import('../../../assets/js/turtling/turtle.js')

const lit = (key, extra = {}) => ({ key, activeIntensity: 1, exhaleIntensity: 0, ...extra })

function rig({ cues, prepare }) {
    const renders = [], asked = []
    const renderer = { autoClear: true, render: (scene) => renders.push(scene) }
    const turtle = Object.assign(Object.create(Turtle.prototype), {
        _cues: new Map(cues),
        _overlay: null,
        _lastGuideInstances: 0,
        _lastView: null,
        scheduler: { registry: new Map() },
        stage: { renderer, camera: { name: 'camera' } },
        _inkOf: () => null,
        _moonlight: { reconcileEdge() {} },
        compositor: {
            prepareCueScene(state, palette, haloRgb) {
                asked.push({ state, palette, haloRgb })
                return prepare(state)
            },
            clearCueScene() {},
        },
    })
    Object.defineProperty(turtle, 'hasGpuCue', { value: true, configurable: true })
    Object.defineProperty(turtle, 'hasGpuGuides', { value: false, configurable: true })
    return { turtle, renders, asked, renderer }
}

test('every lit cue reaches the GPU pass, not just the first one registered', () => {
    const a = { gpuState: () => lit('a') }, b = { gpuState: () => lit('b', { activeIntensity: 0, exhaleIntensity: 1 }) }
    const { turtle, renders, asked, renderer } = rig({
        cues: [['a', a], ['b', b]],
        prepare: state => ({ sceneFor: state.key }),
    })

    const states = turtle._prepareGpuCues(10)

    assert.deepEqual(renders.map(scene => scene.sceneFor), ['a', 'b'], 'both cues render, in registry order')
    assert.deepEqual(asked.map(call => call.state.key), ['a', 'b'], 'each cue builds its own scene from its own state')
    assert.equal(states.size, 2)
    assert.equal(states.get(a).key, 'a')
    assert.equal(states.get(b).key, 'b')
    assert.equal(renderer.autoClear, true, 'the prior autoClear is restored')
})

test('a cue whose scene cannot be built is skipped without stealing the other cue pass', () => {
    const denied = { gpuState: () => lit('denied') }, kept = { gpuState: () => lit('kept') }
    const { turtle, renders } = rig({
        cues: [['denied', denied], ['kept', kept]],
        prepare: state => state.key === 'denied' ? null : { sceneFor: state.key },
    })

    const states = turtle._prepareGpuCues(10)

    assert.deepEqual(renders.map(scene => scene.sceneFor), ['kept'])
    assert.equal(states.has(denied), false, 'an unbuilt scene is not marked GPU-brushed')
    assert.equal(states.has(kept), true)
})

test('no lit cue means no render pass and no autoClear mutation', () => {
    const quiet = { gpuState: () => null }, plain = {}
    const { turtle, renders, renderer } = rig({ cues: [['quiet', quiet], ['plain', plain]], prepare: () => ({}) })

    const states = turtle._prepareGpuCues(10)

    assert.equal(renders.length, 0)
    assert.equal(states.size, 0)
    assert.equal(renderer.autoClear, true)
})

test('a scrub covers visit guides only while its ink is active, without retiring the watch', () => {
    const seen = []
    const witness = { paint: () => seen.push('visit') }
    const peer = { paint: () => seen.push('peer') }
    const form = { coversVisits: true, active: now => now < 20, paint: () => seen.push('form') }
    const { turtle } = rig({
        cues: [['witness', witness], ['peer', peer], ['landing', form]],
        prepare: () => null,
    })
    turtle._overlay = { left: 0, top: 0, begin() {}, ctx: {} }
    turtle._drawCues(10)
    assert.deepEqual(seen, ['peer', 'form'])
    turtle._drawCues(20)
    assert.deepEqual(seen, ['peer', 'form', 'visit', 'peer'])
})
test('a scrub leaves the watched value above the trial ink, without painting the old guide', () => {
    const seen = []
    const witness = { paint: () => seen.push('guide'), paintCallout: () => seen.push('value') }
    const scrub = { coversVisits: true, active: () => true, paint: () => seen.push('trial') }
    const { turtle } = rig({ cues: [['witness', witness], ['number-scrub', scrub]], prepare: () => null })
    turtle._overlay = { left: 0, top: 0, begin() {}, ctx: {} }
    turtle._drawCues(10)
    assert.deepEqual(seen, ['trial', 'value'])
})
test('each rendered cue brushes its own strokes, and an unbuilt cue brushes none', () => {
    const seen = new Map()
    const cue = (key, state) => ({
        active: () => true,
        gpuState: () => state,
        paint: env => seen.set(key, {
            active: env.gpuStrokesActive === true,
            strokes: env.gpuActiveStrokes,
            exhale: env.gpuExhaleStrokes,
        }),
    })
    const local = cue('local', lit('local'))
    const peer = cue('peer', lit('peer', { activeIntensity: 0, exhaleIntensity: 1 }))
    const denied = cue('denied', lit('denied'))
    const { turtle } = rig({
        cues: [['local', local], ['peer', peer], ['denied', denied]],
        prepare: state => state.key === 'denied' ? null : { sceneFor: state.key },
    })
    turtle._overlay = { left: 0, top: 0, begin() {}, ctx: {} }

    turtle._drawCues(10)

    assert.deepEqual(seen.get('local'), { active: true, strokes: true, exhale: false })
    assert.deepEqual(seen.get('peer'), { active: true, strokes: false, exhale: true }, 'a second voice is not starved')
    assert.deepEqual(seen.get('denied'), { active: false, strokes: undefined, exhale: undefined }, 'the 2D fallback keeps its strokes')
})

test('a cue may tint its own sun through the shared material, and the palette is the default', () => {
    const mat = createCueMaterial({ maskSize: 8 })
    const palette = { light: false, sunRgb: [245, 165, 82], moonRgb: [252, 232, 212] }
    const sun = () => mat.uniforms.uSunColor.value.toArray().map(v => Math.round(v * 255))
    const halo = () => mat.uniforms.uHaloColor.value.toArray().map(v => Math.round(v * 255))

    mat.syncStyle({ palette })
    assert.deepEqual(sun(), [245, 165, 82], 'no per-cue tint falls back to the palette sun')
    assert.deepEqual(halo(), [245, 165, 82])

    mat.syncStyle({ palette, sunRgb: [56, 189, 248] })
    assert.deepEqual(sun(), [56, 189, 248], 'a peer lamp shines in its own tint')
    assert.deepEqual(halo(), [56, 189, 248], 'and the halo follows the same voice')

    mat.syncStyle({ palette, sunRgb: [56, 189, 248], haloRgb: [7, 8, 9] })
    assert.deepEqual(sun(), [56, 189, 248])
    assert.deepEqual(halo(), [7, 8, 9], 'an explicit halo still wins')

    const core = () => mat.uniforms.uCoreColor.value.toArray().map(v => Math.round(v * 255))
    const lightPalette = { light: true, sunRgb: [245, 165, 82], moonRgb: [252, 232, 212] }
    mat.syncStyle({ palette: lightPalette, sunRgb: [56, 189, 248] })
    assert.deepEqual(core(), [56, 189, 248], 'on paper the core follows the same voice as the sun')
    mat.syncStyle({ palette: lightPalette })
    assert.deepEqual(core(), [245, 165, 82], 'and falls back to the palette sun when untinted')
    mat.dispose()
})
