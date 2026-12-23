import assert from 'node:assert/strict'
import { at, buildWorld, fork, worldOf } from './harness.mjs'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { worldTransform } from '../../../assets/js/turtling/scheduler.js'

export function play() {
    const scheduler = buildWorld()
    let now = 0, host
    const ink = new Map()
    function settle() {
        for (let i = 0; i < 64; i++) {
            scheduler.tick(now += 1000)
            for (const frame of scheduler.registry.values()) {
                for (const e of frame.channel.drain()) {
                    if (e.type === 'path') ink.set(frame.name, e.points.map(p => SE3.apply(worldTransform(frame), p)))
                }
            }
            if (scheduler.done && scheduler.isSettledThrough(now)) break
        }
        assert.equal(scheduler.done, true)
        assert.equal(scheduler.isSettledThrough(now), true)
        assert.deepEqual(scheduler.errors, [])
    }
    function seat(program, options) {
        ink.clear()
        host = scheduler.hotSwapChild('host', fork('host', program), options)
        settle()
    }
    const point = name => host.children.get(name)
    const position = name => worldOf(point(name))
    function move(name, x, y, ref = 'world') {
        assert.equal(scheduler.requestMotion(point(name), at(x, y), scheduler.motionRevision, ref).kind, 'accept')
        settle()
    }
    const drag = (name, x, y) => move(name, x, y, null)
    const reading = name => scheduler.readScalar(name).value
    return { seat, point, position, move, drag, ink, reading, choices: () => scheduler.handChoices(host) }
}
