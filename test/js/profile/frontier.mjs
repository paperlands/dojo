import { createScheduler, metaRoot } from '../../../assets/js/turtling/scheduler.js'
import { deps, fork, worldOf } from '../laws/harness.mjs'

export function stage(source, options = {}) {
    const scheduler = createScheduler(metaRoot(), { createDeps: deps, ...options })
    const actor = scheduler.hotSwapChild('main', fork('main', source), { fresh: true, deferStart: true })
    return { scheduler, actor }
}

export function countLookups(scheduler, drive) {
    const registry = scheduler.root._registry
    const own = Object.getOwnPropertyDescriptor(registry, 'get')
    const get = registry.get
    const byId = new Map()
    let total = 0
    registry.get = function (id) {
        total++
        byId.set(id, (byId.get(id) ?? 0) + 1)
        return get.call(this, id)
    }
    try {
        drive()
        return { total, byId }
    } finally {
        if (own) Object.defineProperty(registry, 'get', own)
        else delete registry.get
    }
}

export function observeCut(scheduler, actor, ms) {
    const progressed = scheduler.tick(ms)
    return {
        ms, progressed, settled: scheduler.isSettledThrough(ms), finished: scheduler.done,
        position: worldOf(actor), resume: actor.done ? null : actor.resumeAt,
        landing: actor.inFlight?.t1 ?? null, suspension: actor.suspension?.kind ?? null,
    }
}

export function score({ active, phases, held = 0, strokes = 12 }) {
    if (![active, phases, held, strokes].every(Number.isInteger) || active < phases || phases < 1 ||
        phases >= 100 || held < 0 || strokes < 1) throw new RangeError('invalid chorus')
    const source = Array.from({ length: active + held }, (_, i) => `as peer${i} do
  wait ${(1 + i % phases) / 1000}
  loop ${strokes} do
    fw 1
    wait 0.1
  end
end`).join('\n')
    const times = Array.from({ length: phases * strokes }, (_, i) => Math.floor(i / phases) * 100 + 1 + i % phases)
    return { source, times, active, held }
}

export function chorus(spec) {
    const { source, times, active, held } = score(spec)
    const { scheduler, actor } = stage(source)
    scheduler.tick(0)
    const peers = [...actor.children.values()]
    if (peers.length !== active + held || !scheduler.isSettledThrough(0)) throw new Error('chorus did not assemble')
    const releases = peers.slice(active).map(peer => scheduler.defer(peer))
    return {
        scheduler, peers, times,
        play() {
            for (const ms of times) {
                scheduler.tick(ms)
                if (!scheduler.isSettledThrough(ms)) throw new Error(`unsettled at ${ms} ms`)
            }
        },
        release() { for (const resume of releases) resume() },
        positions() { return peers.map(peer => worldOf(peer)[0]) },
    }
}
