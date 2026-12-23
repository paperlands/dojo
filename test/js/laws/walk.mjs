import assert from 'node:assert/strict'
import { at, buildWorld, fork, worldOf } from './harness.mjs'

export const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
export const near = (a, b, label) => assert.ok(distance(a, b) < 1e-8, `${label}: ${a} vs ${b}`)

export function walkInside(body, options) {
    return walk(`as axle do\n${body}\nend`, options, 'axle')
}

function settle(s, t) {
    for (let i = 0; i < 32; i++) {
        s.tick(t)
        for (const f of s.registry.values()) f.channel.drain()
        if (s.isSettledThrough(t)) break
    }
    return { errors: s.errors, settled: s.isSettledThrough(t) }
}

export function walk(source, options = {}, inside = null) {
    const { onSetupFail, ...worldOptions } = options
    const s = buildWorld({ clock: () => 0, capacity: 512, ...worldOptions })
    const page = s.hotSwapChild('host', fork('host', source), { deferStart: true })
    const point = name => host.children.get(name)
    const advance = (t, onFail) => {
        const result = settle(s, t)
        if (onFail && (result.errors.length || !result.settled)) return onFail(result, t)
        assert.deepEqual(result.errors, [])
        assert.ok(result.settled)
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
    advance(0, onSetupFail)
    const host = inside ? page.children.get(inside) : page
    return { s, host, point, advance, cut, move }
}
