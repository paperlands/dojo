import assert from 'node:assert/strict'
import { bindDeclaration, createLawStore, incidentLaws, reviseLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { endpointIndex } from '../../../assets/js/turtling/laws/component.js'
import { setImmediate } from 'node:timers/promises'

const pin = id => bindDeclaration({ feature: 'position', scope: 0, frame: 0, endpoints: [id], predicate: [id, 0, 0] })
const heap = async () => {
    for (let i = 0; i < 3; i++) { await setImmediate(); global.gc() }
    return process.memoryUsage().heapUsed
}

async function history(steps) {
    const store = createLawStore()
    const key = store.apply(pin(1))
    store.apply(pin(2))
    const revise = i => store.apply(reviseLaw(store.lawAt(key), [i, 0, 0]))
    for (let i = 0; i < 1000; i++) revise(i)
    let past = store.active()
    const before = await heap()
    for (let i = 1; i <= steps; i++) revise(i)
    const held = await heap()
    assert.equal(store.lawAt(key).predicate[0], steps)
    assert.equal(endpointIndex(past).get(1)[0].predicate[0], 999)
    const untouched = incidentLaws(store, 2)[0]
    let queries = 0, cpu = 0
    const start = process.threadCpuUsage()
    do {
        for (let i = 0; i < 64; i++) assert.equal(incidentLaws(past, 2)[0], untouched)
        queries += 64
        const { user, system } = process.threadCpuUsage(start)
        cpu = user + system
    } while (cpu < 25000)
    past = null
    const released = await heap()
    assert.equal(store.count(), 2)
    return { steps, growthKiB: Math.round((held - before) / 1024), releasedKiB: Math.round((held - released) / 1024),
        pastLookupNs: Math.round(cpu * 1000 / queries) }
}

function breadth(ids) {
    const store = createLawStore()
    const keys = store.applyAll(Array.from({ length: ids }, (_, id) => pin(id)))
    const steps = 3000
    function run(read) {
        let sum = 0
        const start = process.threadCpuUsage()
        for (let i = 0; i < steps; i++) {
            const id = i % ids
            store.apply(reviseLaw(store.lawAt(keys[id]), [i, 0, 0]))
            sum += read(id)[0].predicate[0]
        }
        const { user, system } = process.threadCpuUsage(start)
        assert.equal(sum, steps * (steps - 1) / 2)
        return Math.round((user + system) * 100 / steps) / 100
    }
    const live = id => incidentLaws(store, id)
    const snapshot = id => store.incidentSnapshot().get(id)
    run(live)
    run(snapshot)
    return { ids, liveUs: run(live), snapshotUs: run(snapshot), activeUs: run(id => incidentLaws(store.active(), id)) }
}

if (!global.gc) throw new Error('run node --expose-gc test/js/profile/index_history.mjs')
const results = []
for (const n of [2000, 20000]) results.push(await history(n))
console.table(results)
console.table([32, 512, 4096].map(breadth))
