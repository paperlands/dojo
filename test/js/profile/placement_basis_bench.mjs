import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { walk, near } from '../laws/walk.mjs'
import { worldOf } from '../laws/harness.mjs'
import { worldTransform } from '../../../assets/js/turtling/frame_tree.js'

const session = new Session()
session.connect()
await session.post('Profiler.enable')
await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })

async function count(run) {
    await session.post('Profiler.takePreciseCoverage')
    run()
    const { result } = await session.post('Profiler.takePreciseCoverage')
    const calls = {}
    for (const { url, functions } of result) {
        if (!url.includes('/assets/js/turtling/')) continue
        for (const { functionName: name, ranges } of functions) {
            if (['get origin', 'markWorldDirty', 'compose', 'identicalPose', 'worldTransform'].includes(name))
                calls[name] = (calls[name] ?? 0) + ranges[0].count
        }
    }
    return calls
}

for (const fixed of [0, 50, 500]) {
    const w = walk(['as rider do', ...Array.from({ length: fixed }, (_, i) => `let F${i}`),
        'as tip do', 'jmp 5', 'end', 'wait 1', 'rt 90', 'end'].join('\n'), { capacity: 4096 })
    const rider = w.point('rider'), tip = rider.children.get('tip')
    const frames = [...rider.children.values()]
    assert.equal(frames.length, fixed + 1)
    const warm = frames.map(f => worldTransform(f))
    const turn = await count(() => w.advance(2000))
    const read = await count(() => near(worldOf(tip), [0, -5, 0]))
    const revisit = await count(() => {
        for (let i = 0; i < fixed; i++) assert.equal(worldTransform(frames[i]), warm[i])
        for (let i = 0; i < 100; i++) worldTransform(tip)
    })
    console.log(JSON.stringify({ fixed, turn, read, revisit }))
}
await session.post('Profiler.stopPreciseCoverage')
session.disconnect()
