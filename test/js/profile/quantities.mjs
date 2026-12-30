import { rationalOfValue } from '../../../assets/js/turtling/mafs/rational.js'
import { topology } from '../../../assets/js/turtling/profile/observatory_topology.js'

export function quantities(scheduler, names, owner = 'host') {
    return Object.fromEntries(names.map(name => {
        const result = scheduler.readScalar(name, owner)
        const number = result.kind === 'value' && rationalOfValue(result.value)
        if (!number) throw new Error(name + ': ' + (result.message ?? (result.kind === 'value' ? 'not a finite scalar' : result.kind)))
        return [name, String(number)]
    }))
}

export function connections(scheduler, owner) {
    const graph = topology(scheduler)
    if (!graph.available || graph.truncated) return null
    return graph.nodes.filter(n => n.source === 'f' + owner.id).map(({ id, key, dependencies }) =>
        ({ id, key, dependencies }))
}

export function activity(nodes, events, name) {
    const matches = nodes?.filter(n => n.key === name)
    if (matches?.length !== 1) return null
    const [{ id, dependencies }] = matches
    const work = events.filter(e => e.stage === 'readout' && 'r' + e.node === id)
    return { inputs: dependencies.length, work: work.map(e => [e.work, e.changed]) }
}
