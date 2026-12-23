import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { buildWorld, drive, at, fork, worldOf } from '../laws/harness.mjs'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'

if (!global.gc) throw new Error('run with node --expose-gc')
const source = readFileSync(new URL('../../../scripts/play/rungs/moving-shores.plang', import.meta.url), 'utf8')
const s = buildWorld({ clock: () => 0, trace: true })
const times = [], rebuilds = []
const heap = []
const cycle = [0, 60, 80, 120, 140, 40, 0, -40, -140, -120, -80, -60]

function play() {
    const start = performance.now()
    const host = s.hotSwapChild('host', fork('host', source))
    drive(s)
    const { W, P } = Object.fromEntries(host.children)
    rebuilds.push(performance.now() - start)
    for (let turn = 0; turn < 4; turn++) for (const x of cycle) {
        const t = performance.now()
        assert.equal(s.requestMotion(W, at(x,-140), s.motionRevision, 'world', {drag:true}).kind, 'accept')
        drive(s)
        const state = pointStateOf(P,s)
        times.push(performance.now() - t)
        if (Math.abs(x) > 120) {
            assert.equal(state.status,'previous')
            assert.equal(state.interaction.offered,false)
        } else {
            assert.equal(state.status,'accepted')
            assert.ok(Math.abs(worldOf(P)[0]-x) <= 20+1e-6)
            assert.ok(Math.abs(Math.hypot(...worldOf(P))-100) < 1e-6)
        }
    }
    assert.deepEqual(s.errors,[])
    s.removeChild('host')
    assert.equal(s.readouts.size,0)
    assert.equal(s.laws.count(),0)
}

for (let i = 0; i < 250; i++) {
    play()
    if ((i+1)%50 === 0) {
        await new Promise(resolve => setImmediate(resolve))
        global.gc()
        heap.push(Math.round(process.memoryUsage().heapUsed/1024))
    }
}
function summary(values) {
    values.sort((a,b) => a-b)
    const ms = p => +values[Math.floor((values.length-1)*p)].toFixed(3)
    return { n:values.length, p50:ms(.5), p95:ms(.95), p99:ms(.99), max:ms(1) }
}
console.log({ shiftMs:summary(times), rebuildMs:summary(rebuilds), heapKiB:heap })
