import { Audience } from './audience.js'
import { unwinds } from './coroutine.js'
import { liveIn } from './frame.js'
import { passTurn } from './turn_order.js'

export function calledInline(frame) {
    const call = frame._root?._turn?.call
    return call && frame !== call.outer && call.stack.includes(frame)
}

export function createInvoker(registry, routeFor, step) {
    const retained = new WeakMap()

    return function invoke(turn, entry, eager = false) {
        const audience = Audience.resume(retained.get(entry.generator))
        retained.delete(entry.generator)
        const stack = [entry]
        const outer = eager ? null : entry
        const outerRoute = outer && routeFor(outer, audience)
        turn.call = { stack, outer }
        try {
            while (stack.length) {
                const frame = stack.at(-1)
                const route = frame === outer ? outerRoute : routeFor(frame, audience)
                let result
                do {
                    result = step(frame, route)
                    if (result.produced) turn.produced = true
                } while (result.verdict === 'continue' && !frame.done)

                if (result.verdict === 'spawned') {
                    stack.push(result.spawned)
                    continue
                }
                if (result.verdict === 'paused') passTurn(turn, frame)
                if (result.verdict === 'parked' || (frame !== outer && unwinds(frame))) {
                    turn.stop = true
                    for (const caller of stack) {
                        if (caller.generator && liveIn(registry, caller)) retained.set(caller.generator, audience.suspend())
                    }
                    break
                }
                stack.pop()
            }
        } finally {
            turn.call = null
        }
        if (audience.publish(registry)) turn.produced = true
    }
}
