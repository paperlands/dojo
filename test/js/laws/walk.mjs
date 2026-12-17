import assert from 'node:assert/strict'
import { at, buildWorld, fork, worldOf } from './harness.mjs'

export const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
export const near = (a, b, label) => assert.ok(distance(a, b) < 1e-8, `${label}: ${a} vs ${b}`)

export function walkInside(body, options) {
    return walk(`as axle do\n${body}\nend`, options, 'axle')
}

export function walk(source, options = {}, inside = null) {
    const s = buildWorld({ clock: () => 0, capacity: 512, ...options })
    const page = s.hotSwapChild('host', fork('host', source), { deferStart: true })
    const point = name => host.children.get(name)
    const advance = t => {
        for (let i = 0; i < 32; i++) {
            s.tick(t)
            for (const f of s.registry.values()) f.channel.drain()
            if (s.isSettledThrough(t)) break
        }
        assert.deepEqual(s.errors, [])
        assert.ok(s.isSettledThrough(t))
    }
    const cut = (name, t) => {
        const frame = point(name)
        const release = s.defer(frame)
        assert.ok(s.cutEpochAt(frame, t))
        return release
    }
    const move = (name, x, y) => {
        assert.equal(s.requestMotion(point(name), at(x, y), s.motionRevision).kind, 'accept')
        return worldOf(point(name))
    }
    advance(0)
    const host = inside ? page.children.get(inside) : page
    return { s, host, point, advance, cut, move }
}
