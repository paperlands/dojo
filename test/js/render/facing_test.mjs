import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Scene, PerspectiveCamera, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import Head from '../../../assets/js/turtling/render/head.js'
import { IDENT, at, buildWorld, fork } from '../laws/harness.mjs'
import { near } from '../laws/walk.mjs'

function render(name) {
    const score = readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
    const s = buildWorld({ capacity: 512, clock: () => 0 })
    s.hotSwapChild('host', fork('host', score))
    const scene = new Scene(), heads = []
    const compositor = createCompositor(s, {
        scene, camera: new PerspectiveCamera(), materials: createMaterialCache(),
        requestRender() {}, viewOffset: () => IDENT,
    }, {
        focus: createFocus(s),
        createText: () => ({}),
        createHead: group => {
            const head = new Head(group)
            heads.push(head.turtleGroup)
            return head
        },
    })
    return { s, compositor, heads }
}

test('a moving head and its follower agree with the measured tilt midway through a turn', () => {
    const { s, compositor, heads } = render('living-sky')
    try {
        for (let t = 0; t <= 5000; t += 50) {
            compositor.advance(t)
            if (t !== 2500 && t !== 5000) continue
            const [sky,eye] = heads.filter(g => g.visible).sort((a,b) => a.position.z-b.position.z)
            const skyAt = sky.getWorldPosition(new Vector3())
            const eyeAt = eye.getWorldPosition(new Vector3())
            const offset = eyeAt.sub(skyAt)
            assert.ok(Math.abs(offset.length() - 200) < 1e-7)
            const axis = new Vector3(1,0,0).applyQuaternion(sky.quaternion)
            assert.ok(Math.abs(offset.dot(axis)-100) < 1e-7)
            near(new Vector3(1,0,0).applyQuaternion(eye.quaternion).toArray(), offset.normalize().negate().toArray(), 'on screen')
        }
        assert.deepEqual(s.errors, [])
    } finally {
        compositor.dispose()
    }
})

test('two rendered needles: a finished head follows the hand without rotating its ink layer', () => {
    const { s, compositor, heads } = render('two-needles')
    try {
        compositor.advance(0)
        const [first,second] = heads.filter(g => g.visible).sort((a,b) => a.parent.position.x-b.parent.position.x)
        const aim = g => new Vector3(1,0,0).applyQuaternion(g.quaternion).toArray()
        const q = Math.SQRT1_2
        near(aim(first),[q,q,0],'blue faces the sun once')
        near(aim(second),[-q,q,0],'coral faces it too')
        const sun = s.root.children.get('host').children.get('sun')
        assert.equal(s.requestMotion(sun,at(0,-90),s.motionRevision,'world').kind,'accept')
        compositor.advance(20)
        near(aim(first),[q,q,0],'the earlier command is over')
        near(aim(second),[-q,-q,0],'the relationship is live')
        near(aim(second.parent),[1,0,0],'its paper stayed still')
    } finally {
        compositor.dispose()
    }
})
