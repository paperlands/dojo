import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { inspectCapture, neighborhood } from '../../../assets/js/turtling/profile/observatory_report.js'
import { inventory } from '../../../assets/js/turtling/profile/observatory_model.js'
import { walk } from '../laws/walk.mjs'

const cli = fileURLToPath(new URL('observe.mjs', import.meta.url))
function run(args, input) {
    const result = spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
}

test('a retained map can be interrogated again without re-running the world', () => {
    const raw = run(['--json'])
    const data = JSON.parse(raw)
    const question = inspectCapture(data, 'why B')
    assert.match(question, /A\.x/)
    assert.match(question, /position L3/)
    assert.match(question, /Consumers +f\d+ tip/)
    assert.match(question, /0, 3, 0 · committed/)
    assert.deepEqual(data.observation.positions, [[4, 3, 0], [9, 3, 0]])
    const text = run(['--load=-', 'why B', 'hot'], raw)
    assert.ok(text.startsWith(question))
    assert.match(text, /World work by identity/)
    const f = data.world.frames.find(f => f.name === 'B')
    assert.match(inspectCapture(data, 'timeline ' + f.id), /project/)
    assert.equal(JSON.stringify(data), raw.trim())
})

test('reopening a path preserves the reading and the selected window; an explicit query sees all events', () => {
    const data = { session: 1, total: 3, dropped: 0, gaps: [], events: [
        { seq: 1, stage: 'first', roles: { to: { token: 'x' } } },
        { seq: 2, stage: 'second', roles: { to: { token: 'x' } } },
        { seq: 3, stage: 'use', roles: { about: { token: 'x' }, scopes: ['token'] } },
    ], path: { version: 1, query: 'upstream #3 scoped', after: 1 } }
    const raw = JSON.stringify(data)
    assert.match(run(['--load=-'], raw), /2 retained · Handoffs \+ enclosing/)
    assert.match(run(['--load=-', 'upstream #3'], raw), /3 retained · Handoffs/)
    assert.match(inspectCapture(data, 'upstream #3 direct'), /Present but no port/)
    assert.match(inspectCapture(data, 'common #1 #9'), /Not retained: #9/)
    assert.match(inspectCapture(data, 'between #3 #1'), /No matching route/)
    assert.match(inspectCapture({ ...data, gaps: ['field-omitted'] }, 'upstream #3'), /Partial evidence/)
    assert.match(inspectCapture(data, 'upstream #3 nonsense'), /Optional reading/)
})
test('local branching, masked reads and duplicate names stay legible without transitive shortcuts', () => {
    const { s } = walk('let A\nlet k = A.x+A.y\nlet B = (k,3,0)\nlet C = (B.z+k,4,0)\nwait 2')
    const world = inventory({ scheduler: s })
    const focus = neighborhood(world, 'k')
    assert.equal(focus.inputs.length, 1)
    assert.match(focus.inputs[0], /A\.xy/)
    assert.equal(focus.outputs.length, 2)
    assert.match(focus.lines.join('\n'), /┴/)
    const c = neighborhood(world, 'C')
    assert.match(c.lines.join('\n'), /B\.z/)
    assert.match(c.lines.join('\n'), /┬/)
    assert.equal(c.inputs.length, 1)
    const duplicate = { ...world, frames: [...world.frames, { name: 'A', id: 'f99999' }] }
    assert.match(neighborhood(duplicate, 'A').error, /Ambiguous/)
})

test('rejected admission remains inspectable rather than aborting the profiling process', () => {
    const raw = run(['--stdin', '--json'], 'let B\nas A do\n wait 100\nend\nlet A.position = (B.x,100,0)')
    const data = JSON.parse(raw)
    assert.equal(data.errors, 1)
    assert.equal(data.world.lawCount, 0)
    assert.equal(data.world.topology.total, 0)
    assert.match(inspectCapture(data, 'timeline gate'), /unsupported/)
})
