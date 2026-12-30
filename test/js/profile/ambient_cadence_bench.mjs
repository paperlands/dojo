import assert from 'node:assert/strict'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { LineMaterial } from '../../../assets/js/utils/three-addons/lines/LineMaterial.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { createScheduler, metaRoot } from '../../../assets/js/turtling/scheduler.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { deps, fork } from '../laws/harness.mjs'

const source = `as charge do
  loop 360 do
    fw 1
    rt 1
    as spear do
      loop 360 do
        fw 1
        lt 1
      end
    end
    wait 1/15
  end
end`

const orbit = source.replace('fw 1', 'fw 10').replace('fw 1\n        lt 1', 'fw 3\n        rt 1')
    .replace('    wait 1/15\n', '')

const petals = `draw petal n do
  loop n do
    fw 2*(1-cos(count*360/n))
    rt 360/n
  end
end
as charge do
  loop 360 do
    fw 10
    rt 1
    as spear do
      loop 3 do
        petal 120
        rt 120
      end
    end
  end
end`

if (!global.gc) throw Error('Run with node --expose-gc')

function memory() {
    const { heapUsed, arrayBuffers } = process.memoryUsage()
    return [heapUsed, arrayBuffers].map(n => +(n / 1048576).toFixed(2))
}

function retained() {
    global.gc()
    global.gc()
    return memory()
}

function walk(recordCues, reuseStrokes, program = source) {
    const scheduler = createScheduler(metaRoot(), {
        createDeps: deps, execOpts: { traceGeometry: true, recordCues, reuseStrokes },
    })
    const scene = new Group(), ink = new LineMaterial({ vertexColors: true })
    ink._cached = true
    const compositor = createCompositor(scheduler, {
        scene, camera: { position: new Vector3(0, 0, 1000) },
        materials: { getInk: () => ink, clear: () => ink.dispose() }, requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText: () => { throw Error('no labels') } })
    const samples = [], points = []
    const before = retained()
    const seat = scheduler.hotSwapChild('host', {
        ...fork('host', program), source: { docId: 'bench', sourceRev: 1 },
    }, { fresh: true, deferStart: true })
    let n = 0, totalMs = 0
    for (let frame = 0; frame < 2000 && !scheduler.done; frame++) {
        const start = performance.now()
        compositor.advance(frame * 1000 / 60)
        const elapsed = performance.now() - start
        totalMs += elapsed
        const charge = seat.children.get('charge')
        const spear = charge.children.get('spear')
        const count = compositor.probeLayerFor(charge.id)?.trails[0]?.geomInstanceCount ?? 0
        if (count === n) continue
        samples.push(elapsed)
        n = count
        const circle = compositor.probeLayerFor(spear.id)?.trails[0]?.geomInstanceCount
        assert.equal(circle, 360)
        if (n === 1 || n % 90 === 0) {
            const [heapMiB, buffersMiB] = retained()
            points.push({ n, frame, layers: scene.children.length, heapMiB, buffersMiB })
        }
    }
    assert.deepEqual(scheduler.errors, [])
    assert.equal(scheduler.done, true)
    assert.equal(n, 360)
    samples.sort((a, b) => a - b)
    const at = f => +samples[Math.floor(f * (samples.length - 1))].toFixed(2)
    console.log({ recordCues, reuseStrokes, before, updates: samples.length, totalMs: Math.round(totalMs),
        p50Ms: at(.5), p95Ms: at(.95), maxMs: at(1) })
    console.table(points)
    scheduler.removeChild('host')
    compositor.dispose()
}

console.log('Live compositor · 60 Hz input · active updates only · no GPU')
for (const recordCues of [true, false]) walk(recordCues, false)
walk(true, true)
console.log('Wait-free orbit · all 360 turns · same cues and geometry')
for (const reuse of [false, true, true, false]) walk(true, reuse, orbit)
console.log('Nested expression-driven petals · 3 × 120 segments')
for (const reuse of [false, true]) walk(true, reuse, petals)

console.log('Detached · heap and array buffers (MiB) · before / at return / after GC')
for (const opts of [{ witness: true }, { witnessOnly: true, witness: true }, {}]) {
    const before = retained()
    const start = performance.now()
    const result = evaluateCandidate(source, { ...opts, caps: { maxCommands: 2048 } })
    const ms = +(performance.now() - start).toFixed(2)
    const after = memory()
    console.log({ opts, ms, before, after, retained: retained(), reason: result.reason })
    assert.equal(result.reason, 'execution-truncated')
}
