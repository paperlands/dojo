import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, Mesh } from '../../../assets/js/utils/three-entry.js'
import { witnessDraw } from '../../../assets/js/turtling/draw-witness.js'
import { registerHooks } from 'node:module'

const hook = registerHooks({
    resolve(specifier, context, next) {
        return next(/^\.\/three\.(core|module)\.min$/.test(specifier) ? `${specifier}.js` : specifier, context)
    },
})
const { Turtle } = await import('../../../assets/js/turtling/turtle.js')
hook.deregister()

function fixture() {
    const own = new Mesh()
    const other = new Mesh()
    const main = new Group().add(own, other)
    const renderer = {
        info: { render: { calls: 0 } },
        submits: new Map(),
        render() {
            for (const [object, count] of this.submits) {
                const args = [this, main, null, object.geometry, object.material]
                object.onBeforeRender(...args)
                this.info.render.calls += count
                object.onAfterRender(...args)
            }
        },
    }
    return { renderer, own, other, main }
}

test('a culled, transparent or zero-count submission does not stand for the saved drawing', () => {
    const { renderer, own, other } = fixture()
    const render = () => witnessDraw([own], renderer, () => renderer.render())
    renderer.submits.set(other, 1)
    assert.equal(render(), false)
    renderer.submits.set(own, 0)
    assert.equal(render(), false)
    renderer.submits.set(own, 1)
    own.material.opacity = 0
    assert.equal(render(), false)
    own.material.opacity = 1
    assert.equal(render(), true)
    assert.equal(Object.hasOwn(own, 'onAfterRender'), false)
})

test('the render witness does not consume existing callbacks or survive a failed frame', () => {
    const { renderer, own } = fixture()
    let calls = 0
    const prior = () => calls++
    own.onAfterRender = prior
    renderer.submits.set(own, 1)
    assert.throws(() => witnessDraw([own], renderer, () => {
        renderer.render()
        throw new Error('draw failed')
    }), /draw failed/)
    assert.equal(calls, 1)
    assert.equal(own.onAfterRender, prior)
})

test('only a submitted drawing from the watched seat incarnation hands off', () => {
    const { renderer, own, other, main } = fixture()
    const frame = { run: 1 }
    const children = new Map([['keep', frame]])
    const turtle = Object.assign(Object.create(Turtle.prototype), {
        _arena: { alive: true },
        scheduler: { root: { children } },
        compositor: { inkLayersOf: roots => roots.has(frame) ? [own] : [] },
        stage: { renderer, scene: main, camera: null },
        requestRender() {},
    })
    let handedOff = 0
    const watch = () => turtle.watchSeatDraw(['keep'], () => handedOff++)

    assert.equal(typeof watch(), 'function')
    renderer.submits.set(other, 1)
    turtle._renderCompositorFrame()
    assert.equal(handedOff, 0)
    frame.run++
    renderer.submits.set(own, 1)
    turtle._renderCompositorFrame()
    assert.equal(handedOff, 0)
    const cancel = watch()
    cancel()
    turtle._renderCompositorFrame()
    assert.equal(handedOff, 0)
    assert.equal(typeof watch(), 'function')
    cancel()
    turtle._renderCompositorFrame()
    turtle._renderCompositorFrame()
    assert.equal(handedOff, 1)
})
