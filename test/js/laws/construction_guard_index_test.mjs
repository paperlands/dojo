import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

const guardRecipe = `def rig a m b q do
  when q > 45 do
    let m.position-a.position=(2/3)*(b.position-a.position)
  end
end`

function rootOf(scheduler) {
    for (const frame of scheduler.registry.values()) {
        if (!frame.parent) return frame
    }
    return scheduler.root
}

test('guard lookup visits unrelated owners and guards zero times after the incidence index is warm', () => {
    const count = 12
    const lines = [guardRecipe, 'let A=(0,0)', 'jmpto 0 0', 'let D', 'jmpto 30 0', 'let M', 'jmpto 30 0', 'let B']
    for (let i = 0; i < count; i++) lines.push(`jmpto 30 0\nlet X${i}`)
    for (let i = 0; i < count; i++) lines.push(`let fig${i}=rig A M B X${i}.x`)
    const s = buildWorld({ clock: () => 0, trace: true })
    const h = s.hotSwapChild('host', fork('host', lines.join('\n')))
    drive(s)
    assert.deepEqual(s.errors, [])
    assert.equal(s.root._guards.size, count)

    let ownerVisits = 0
    let guardVisits = 0
    const originalValues = s.registry.values.bind(s.registry)
    s.registry.values = function* () {
        for (const frame of originalValues()) {
            ownerVisits++
            yield frame
        }
    }
    for (const guards of s.root._guards.values()) {
        const entries = guards[Symbol.iterator].bind(guards)
        guards[Symbol.iterator] = function* () {
            for (const guard of entries()) {
                guardVisits++
                yield guard
            }
        }
    }

    const moved = s.requestMotion(h.children.get('D'), at(1, 0), s.motionRevision, 'world', { drag: true })
    assert.equal(moved.kind, 'accept')
    assert.equal(guardVisits, count, 'first move builds the incidence index once')
    assert.equal(ownerVisits, 0, 'even a cold lookup visits no unrelated registry entries')

    ownerVisits = 0
    guardVisits = 0
    const unrelated = s.requestMotion(h.children.get('D'), at(2, 0), s.motionRevision, 'world', { drag: true })
    assert.equal(unrelated.kind, 'accept')
    assert.equal(ownerVisits, 0, 'warm unrelated move scans no owners')
    assert.equal(guardVisits, 0, 'warm unrelated move visits no guards')

    ownerVisits = 0
    guardVisits = 0
    const crossing = s.requestMotion(h.children.get('X0'), at(60, 0), s.motionRevision, 'world', { drag: true })
    assert.equal(crossing.kind, 'unresolved')
    assert.equal(worldOf(h.children.get('X0'))[0], 30)
    assert.equal(ownerVisits, 0)
    assert.equal(guardVisits, 0)
})

test('rewiring a figure retires its old guard incidence and installs the new one', () => {
    const s = buildWorld({ clock: () => 0, trace: true })
    const h = s.hotSwapChild('host', fork('host', `${guardRecipe}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let fig=rig A M B B.x
let fig=rig A M B C.x`))
    drive(s)
    assert.deepEqual(s.errors, [])
    const guarded = [...s.registry.values()].find(f => f.name === 'fig')
    assert.deepEqual([...s.root._guards.get(guarded)].flatMap(g => [...g.frames].map(f => f.name)), ['C'])

    assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world', { drag: true }).kind, 'accept')
    assert.equal(worldOf(h.children.get('B'))[0], 60)
    assert.equal(s.requestMotion(h.children.get('C'), at(60, 0), s.motionRevision, 'world', { drag: true }).kind, 'unresolved')
    assert.equal(worldOf(h.children.get('C'))[0], 30)
})

test('a driven read can change its source without changing its answer or reinstalling a law', () => {
    const s = buildWorld({ clock: () => 0, trace: true })
    const h = s.hotSwapChild('host', fork('host', `${guardRecipe}
let A=(0,0)
jmp 30
let B
let C
let D
jmpto 10 0
let M
let fig=rig A M B C.x`))
    drive(s)
    const point = name => h.children.get(name)
    const move = name => s.requestMotion(point(name), at(60, 0), s.motionRevision, 'world').kind
    let source = point('B')
    const r = s.readouts
    const id = r.register(h.id, 'switch', () => { r.readsink(source); return 30 })
    r.produces(id, point('C'))
    r.recompute({})
    assert.equal(move('B'), 'unresolved')
    const version = s.laws.version
    const generation = r.generation
    r.recompute({})
    assert.equal(r.generation, generation, 'unchanged inputs leave the index warm')
    source = point('D')
    r.recompute({})
    assert.equal(s.laws.version, version)
    assert.deepEqual([...r.drivenSources(point('C'))], [source])
    assert.equal(move('D'), 'unresolved')
    assert.equal(move('B'), 'accept')
    assert.equal(worldOf(point('D'))[0], 30)
})
test('a borrowed projection or observer can change support before another readout drain', () => {
    for (const route of ['projection', 'observer']) {
        const s = buildWorld({ clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `${guardRecipe}
let A=(0,0)
jmp 30
let B
let C
let D
let E
jmpto 10 0
let M
let fig=rig A M B C.x`))
        drive(s)
        const point = name => h.children.get(name)
        const move = name => s.requestMotion(point(name), at(60, 0), s.motionRevision, 'world').kind
        const compute = () => undefined
        const observer = { profile: 'derived', parent: h }
        const supply = name => {
            const frames = [point(name)]
            if (route === 'projection') compute.projection = { inputs: new Set(frames) }
            else observer.seed = { ast: [{ children: [{ use: { frames } }] }] }
        }
        supply('B')
        const id = s.readouts.register(h.id, 'switch', compute, { kind: 'place', spec: { observer, target: point('C') } })
        s.readouts.produces(id, point('C'))
        assert.equal(move('E'), 'accept')
        assert.equal(move('B'), 'unresolved', route)
        supply('D')
        assert.equal(move('D'), 'unresolved', route)
        assert.equal(move('B'), 'accept', route)
    }
})
test('retiring one nested observer releases only its share of a guarded input', () => {
    const s = buildWorld({ clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', `def child q do
  when q>45 do
    let k=1
  end
end
def guarded q do
  let sub=child q
end
def clear q do
  fd 1
end
jmp 30
let B
let f=guarded B.x
let g=child B.x
wait 1
let f=clear B.x
wait 1
let g=clear B.x`))
    const move = () => s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind
    const advance = time => { s.tick(time); s.tick(time + 10) }
    advance(0)
    const sub = h.children.get('f').children.get('sub')
    assert.equal(s.root._guards.size, 2)
    assert.equal(move(), 'unresolved')
    advance(1000)
    assert.equal(s.registry.has(sub.id), false)
    assert.deepEqual([...s.root._guards.keys()], [h.children.get('g')])
    assert.equal(move(), 'unresolved')
    advance(2000)
    assert.equal(s.root._guards.size, 0)
    assert.equal(s.root._guardIndex, null)
    assert.equal(move(), 'accept')
    assert.deepEqual(s.errors, [])
})
test('derived reach stays in the index and survives retiring the old host guard', () => {
    const source = `${guardRecipe}
let A=(0,0)
jmpto 30 0
let B
jmpto 10 0
let M
jmpto 0 0
let D
let C=(B.x,0)
let fig=rig A M B C.x`
    const s = buildWorld({ clock: () => 0, trace: true })
    const h = s.hotSwapChild('host', fork('host', source))
    drive(s)
    assert.deepEqual(s.errors, [])
    const root = rootOf(s)
    const oldFigure = h.children.get('fig')

    assert.equal(s.requestMotion(h.children.get('D'), at(60, 0), s.motionRevision, 'world', { drag: true }).kind, 'accept')
    assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world', { drag: true }).kind, 'unresolved')
    assert.equal(worldOf(h.children.get('B'))[0], 30)

    const next = s.hotSwapChild('host', fork('host', `let A=(0,0)
jmpto 30 0
let B
jmpto 10 0
let M`))
    drive(s)
    assert.equal(s.registry.has(oldFigure.id), false)
    assert.equal(s.requestMotion(next.children.get('B'), at(60, 0), s.motionRevision, 'world', { drag: true }).kind, 'accept')
    const index = root._guardIndex?.index
    for (const entries of index?.values?.() ?? []) {
        for (const entry of entries) assert.notEqual(entry.owner, oldFigure)
    }
})
