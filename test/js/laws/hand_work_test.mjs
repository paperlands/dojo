import test from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, fork, drive, worldOf, at } from './harness.mjs'
import { createReadouts } from '../../../assets/js/turtling/laws/readout.js'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { createPointReadCache, pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'
import { placementObligations } from '../../../assets/js/turtling/laws/verdict.js'
import { claimStage } from '../../../assets/js/turtling/publication.js'
import { worldHeadAt } from '../../../assets/js/turtling/frame_tree.js'
import { awaitingPlacement } from '../../../assets/js/turtling/laws/replacement.js'

const link = 'let A\nlet B\nlet A.x-B.y=0'
const background = '\nlet C\nlet C.y=C.x\nlet D=(0,0,0)\nlet E\nlet E.y=2'

function drawing(src) {
    const s = buildWorld({})
    const host = s.hotSwapChild('host', fork('host',src))
    drive(s)
    assert.equal(host.unresolved,null)
    assert.deepEqual(s.errors,[])
    const f = name => host.children.get(name)
    const move = n => s.requestMotion(f('A'),at(n,0),s.motionRevision,'world')
    return { s, f, move }
}

test('a sheet-only response reaches the stage after settlement, even with empty channels', () => {
    const {s,f,move} = drawing('let A\nlet B=(A.x,0,0)\nlet C=(2,3,0)')
    const paper = claimStage(s)
    function drain() {
        const rows = []
        for (const [,frame] of paper.pendingPaper()) {
            const events = frame.channel.drain(paper.token)
            const sheet = paper.takeSheet(frame.sheet)
            rows.push([frame.name,events.length,!!sheet?.head])
        }
        return rows
    }
    try {
        drain()
        const cache = createPointReadCache()
        const before = cache.read(s)
        const prior = [...'ABC'].map(n => before.head(f(n)))
        assert.ok(Object.isFrozen(prior[2].position))
        assert.equal(move(10).kind,'accept')
        s.tick(3000)
        assert.deepEqual(drain(),[['A',0,true],['B',0,true]])
        assert.deepEqual(drain(),[])
        const after = cache.read(s)
        for (const [i,n] of [...'ABC'].entries()) {
            const p = f(n)
            assert.equal(after.head(p) === prior[i],n === 'C')
            assert.deepEqual(after.head(p),worldHeadAt(p))
            assert.deepEqual(after(p).at,after.head(p).position)
        }
        assert.deepEqual(after(f('B')).at,[10,0,0])
    } finally { paper.release() }
})

test('a carried head changes with its parent, and a sampled placement is not the committed pose', () => {
    const {s,f} = drawing('let A')
    const point = f('A'), parent = point.parent
    point.origin = null
    const cache = createPointReadCache()
    const initial = cache.read(s)(point)
    parent.transform.swap(()=>at(20))
    const next = cache.read(s)
    assert.notEqual(next(point),initial)
    assert.deepEqual(next.head(point).position,[20,0,0])
    const placement = s.root._placementAt
    s.root._placementAt = (frame,t) => frame === point ? [t,2,0] : undefined
    try {
        for (const t of [1,2,1]) {
            const read = cache.read(s,t)
            assert.deepEqual(read(point).at,[t,2,0])
            assert.deepEqual(read.head(point),worldHeadAt(point,t))
        }
    } finally { s.root._placementAt = placement }
    assert.deepEqual(cache.read(s)(point).at,[20,0,0])
})

test('a fixed subject can turn when only its aim target moves', () => {
    const {s,f} = drawing('let A\njmpto 10 0\nlet T\nlet A.facing=T')
    const cache = createPointReadCache()
    const a = f('A'), local = a.transform.deref()
    const before = cache.read(s).head(a)
    f('T').transform.swap(()=>at(0,10))
    assert.equal(a.transform.deref(),local)
    const after = cache.read(s).head(a)
    assert.notDeepEqual(after.rotation,before.rotation)
    assert.deepEqual(after,worldHeadAt(a))
})
test('skip empty placement searches only when the producer index answers no', () => {
    let scans = 0
    const readouts = { *producerKeys() { scans++ } }
    const point = {}
    assert.equal(awaitingPlacement(point,{readouts}),false)
    readouts.isDriven = () => false
    for (let i = 0; i < 500; i++) assert.equal(awaitingPlacement(point,{readouts}),false)
    assert.equal(scans,1)
    readouts.isDriven = () => true
    assert.equal(awaitingPlacement(point,{readouts}),false)
    assert.equal(scans,2)
})
test('one shared equation does not evict an unrelated drawing from every overlay pass', () => {
    const {s,f,move} = drawing(link + background)
    const cache = createPointReadCache()
    const a = cache.read(s), b = cache.read(s)
    for (const name of 'ABCDE') assert.equal(a(f(name)),b(f(name)),name)
    assert.equal(move(5).kind,'accept')
    const next = cache.read(s)
    for (const name of 'ABCDE') {
        const point = f(name)
        assert.deepEqual(next(point),pointStateOf(point,s))
        assert.equal(next(point) === a(point),'CDE'.includes(name),name)
    }
})

test('remote holds, body changes and a new row can all close a reused projection', () => {
    const {s,f} = drawing(link+'\nlet C\nlet B.y-C.z=0')
    const cache = createPointReadCache()
    function check(dof) {
        const answer = cache.read(s)(f('A'))
        assert.deepEqual(answer,pointStateOf(f('A'),s))
        assert.equal(answer.dof,dof)
        return answer
    }
    const first = check(3)
    assert.equal(check(3),first)
    f('C').heldAttempts = new Set(['test'])
    check(2)
    f('C').heldAttempts.clear()
    check(3)
    f('C').actorState = {}
    check(2)
    f('C').actorState = null
    check(3)
    const id = f('C').id
    s.laws.apply({feature:'coordinate',axis:'z',endpoints:[id],predicate:0,
        expression:{type:'coordinate',references:[id],axis:'z',value:0,op:'='}})
    check(2)
})

for (const name of ['C','D','E']) test('a warm background proof reopens a moved '+name, () => {
    const {s,f,move} = drawing(link+background)
    assert.equal(move(1).kind,'accept')
    const rows = s.laws.active()
    assert.deepEqual(placementObligations(rows,[f('A').id,f('B').id]),[rows[0]])
    assert.equal(move(2).kind,'accept')
    const frame = f(name), before = frame.transform.deref()
    frame.transform.swap(() => at(11,7))
    assert.equal(move(3).kind,'refuse')
    assert.deepEqual(worldOf(f('A')),[2,0,0])
    frame.transform.swap(() => before)
    assert.equal(move(4).kind,'accept')
})

for (const feature of ['position','equation','coordinate'])
    test('a replaced '+feature+' method cannot inherit the previous hand proof', () => {
        const {f,move} = drawing(link+background)
        assert.equal(move(1).kind,'accept')
        const row = AUTHORED[feature], original = row.measure
        let reject = false
        try {
            row.measure = (law,ctx) => reject && !law.endpoints.includes(f('A').id)
                ? { status:'violation', law, residual:10 } : original(law,ctx)
            assert.equal(move(2).kind,'accept')
            reject = true
            assert.equal(move(3).kind,'refuse')
        } finally { row.measure = original }
        assert.equal(move(4).kind,'accept')
    })

test('an accessor cannot borrow the stability of the genuine equation returned on its first read', () => {
    const {s,f,move} = drawing(link+background)
    const law = s.laws.active()[1]
    let payload = law.expression.value
    s.laws.apply({...law, expression:{...law.expression, get value(){ return payload }}})
    assert.equal(move(1).kind,'accept')
    const cache = createPointReadCache()
    assert.equal(cache.read(s)(f('C')).dof,2)
    payload = null
    assert.notEqual(cache.read(s)(f('C')).status,'accepted')
    assert.equal(move(2).kind,'unresolved')
})

test('a trace or static mark owns a registration, not a scalar evaluation', () => {
    const r = createReadouts(), mark = { kind:'path' }
    r.register(1,'trace',undefined,mark)
    r.register(1,'static',null,mark)
    r.register(1,'scalar',()=>42)
    const calls = []
    const trace = { scalar:node=>calls.push(node.key), emit(){} }
    r.recompute(undefined,null,trace)
    r.recompute(undefined,null,trace)
    assert.equal(r.drivesOf(1,'trace'),mark)
    assert.equal(r.drivesOf(1,'static'),mark)
    assert.deepEqual(calls,['scalar','scalar'])
})
