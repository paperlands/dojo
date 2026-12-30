import { createCapture } from './capture.js'
import { handTrace, startHandTrace } from './hand_trace.js'
import { createInformationFlow } from './information_flow.js'
import { startWorldFlow, worldFlow } from './world_flow.js'
import { createExperience } from './experience.js'

export function startObservatory(turtle, { capacity = 1024, now, local = false } = {}) {
    let scheduler = turtle?.scheduler
    let root = scheduler?.root
    if (!root || typeof root !== 'object') throw new Error('observatory needs a scheduler')
    if ((!local && handTrace) || worldFlow(root)) throw new Error('stop the active recorder before observing')
    const capture = createCapture({ capacity, now })
    let hand = startHandTrace(turtle, capture.clock, capacity, createInformationFlow, {
        local, gap: capture.gap,
        event(row, event, at, roles) {
            if (!attached()) return
            if (event.incomplete) capture.gap('incomplete-witness')
            if (event.omittedReads) capture.gap('links-truncated')
            append('hand', row.id, event, roles, at)
        },
    })
    function observe({ seq, at, ...event }, roles) {
        if (!attached()) return
        if (seq !== undefined) event.worldSeq = seq
        if (at !== undefined) event.time = at
        append('world', hand.scope, event, roles)
    }
    function append(lane, id, event, roles, at) {
        if (id != null) roles = { ...roles, scope: { hand: 'h' + id, ...roles?.scope } }
        capture.emit({ ...event, lane, hand: id }, roles, at)
    }
    let world = startWorldFlow(scheduler, 1, observe, createExperience(observe, capture))
    function stop() {
        if (!hand) return
        hand.stop()
        world.stop()
        capture.stop()
        hand = world = scheduler = root = turtle = null
    }
    function attached() {
        if (!hand) return false
        if (turtle.scheduler !== scheduler || scheduler.root !== root) capture.gap('scheduler-changed')
        else if ((!local && handTrace !== hand) || !world.active) capture.gap('recorder-replaced')
        else return true
        stop()
        return false
    }
    return {
        get hand() { return hand },
        read() { attached(); return capture.read() },
        stop,
    }
}
