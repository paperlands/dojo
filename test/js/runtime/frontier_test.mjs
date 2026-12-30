import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stage, chorus, countLookups, observeCut } from '../profile/frontier.mjs'

test('the same wake time does not make waiting and landing interchangeable', () => {
    for (const [source, landing] of [['wait 0.5\nfw 50', null], ['speed 100\nfw 50', 500]]) {
        const { scheduler, actor } = stage(source)
        const cut = ms => observeCut(scheduler, actor, ms)
        assert.equal(cut(0).resume, 500)
        const release = scheduler.defer(actor)
        assert.equal(cut(499).settled, true)
        const held = cut(500)
        assert.equal(held.landing, landing)
        assert.equal(held.progressed, false)
        assert.equal(held.finished, false)
        assert.equal(held.settled, landing === null)
        release()
        const resumed = cut(500)
        assert.equal(resumed.settled, true)
        assert.equal(resumed.finished, true)
        assert.deepEqual(resumed.position, [50, 0, 0])
    }
})

test('a burst of flushed strokes yields before the next reduction poll without replaying a deposit', () => {
    let time = 0
    const { scheduler, actor } = stage('loop 100 do\n fw 1\n rt 1\nend', {
        execOpts: { strokeMax: 1, breathEvery: 1024 }, clock: () => ++time,
    })
    const paths = () => actor.channel.drain().filter(e => e.type === 'path')
    scheduler.sliceFor(0)
    scheduler.tick(0)
    assert.equal(actor.suspension.kind, 'breath')
    const first = paths()
    assert.equal(first.length, 32)
    scheduler.sliceFor(null)
    scheduler.tick(0)
    assert.equal(scheduler.done, true)
    assert.equal(first.length + paths().length, 100)
})
test('a full channel still owns its instant while deferred, and returns the stroke exactly once', () => {
    const { scheduler, actor } = stage('fw 1\nrt 30\nfw 2\nwait 1', { channelCapacity: 1, execOpts: { strokeMax: 1 } })
    const cut = () => observeCut(scheduler, actor, 0)
    assert.equal(cut().suspension, 'credit')
    const release = scheduler.defer(actor)
    const types = () => actor.channel.drain().map(event => event.type)
    assert.deepEqual(types(), ['path'])
    assert.equal(cut().settled, false)
    assert.deepEqual(types(), [])
    release()
    assert.equal(cut().settled, false)
    assert.deepEqual(types(), ['path'])
    assert.equal(cut().settled, true)
    assert.deepEqual(types(), ['beat'])
})

test('every phase pattern gives each independent actor the same walk', () => {
    for (const phases of [1, 2, 3, 8]) {
        const run = chorus({ active: 8, phases, strokes: 3 })
        run.play()
        assert.deepEqual(run.positions(), Array(8).fill(3))
        assert.deepEqual(run.scheduler.errors, [])
    }
})

test('an independent sleeper needs no identity lookup to step or certify the earlier cut', () => {
    const { scheduler, peers } = chorus({ active: 8, phases: 8 })
    const [first, ...later] = peers
    const { byId } = countLookups(scheduler, () => {
        scheduler.tick(1)
        assert.equal(scheduler.isSettledThrough(1), true)
    })
    assert.ok(byId.has(first.id))
    for (const peer of later) assert.equal(byId.has(peer.id), false)
    assert.equal(Object.hasOwn(scheduler.root._registry, 'get'), false)
})

test('independent holds cost one membership build, not one scan per active frame and cut', () => {
    const work = held => {
        const run = chorus({ active: 8, phases: 8, held, strokes: 4 })
        try {
            const { total } = countLookups(run.scheduler, run.play)
            assert.deepEqual(run.positions(), [...Array(8).fill(4), ...Array(held).fill(0)])
            return total
        } finally { run.release() }
    }
    assert.ok(work(16) <= work(0) + 16)
})

test('closed arithmetic samples without recomputation, but count and replacement stay live', () => {
    const run = source => {
        const { scheduler, actor } = stage(source)
        const { readouts } = scheduler, register = readouts.register
        let computes = 0
        readouts.register = function (owner, name, compute, ...rest) {
            const observed = new Proxy(compute, {
                apply(fn, receiver, args) { computes++; return Reflect.apply(fn, receiver, args) },
            })
            return register.call(this, owner, name, observed, ...rest)
        }
        scheduler.tick(0)
        assert.deepEqual(scheduler.errors, [])
        assert.ok(scheduler.done)
        return { computes, x: observeCut(scheduler, actor, 0).position[0] }
    }
    for (const expr of ['1', '1/3', '2*3+1']) {
        const draw = n => run('let a = ' + expr + '\nloop ' + n + ' do\n fw a\nend')
        const one = draw(1), many = draw(100)
        assert.equal(many.computes, one.computes)
        assert.ok(Math.abs(many.x - one.x * 100) < 1e-9)
    }
    assert.equal(run('let a = count\nloop 10 do\n fw a\nend').x, 45)
    assert.equal(run('let a = 3\nlet b = a+1\nlet a = 4\nfw b').x, 5)
})
test('a directly held owner need not search the other holds; final release catches up in causal order', () => {
    const run = chorus({ active: 2, phases: 2, held: 3, strokes: 2 })
    const { scheduler, peers } = run
    const last = peers.at(-1)
    const releaseLast = scheduler.defer(last)
    run.play()
    assert.deepEqual(run.positions(), [2, 2, 0, 0, 0])
    const { total } = countLookups(scheduler, () => assert.equal(scheduler.isSettledThrough(102), true))
    assert.equal(total, 0)
    run.release()
    for (let i = 0; i < 4; i++) scheduler.tick(102)
    assert.deepEqual(run.positions(), [2, 2, 2, 2, 0])
    assert.equal(releaseLast(), true)
    assert.equal(releaseLast(), false)
    assert.equal(scheduler.isSettledThrough(102), false)
    scheduler.tick(102)
    assert.deepEqual(run.positions(), [2, 2, 2, 2, 1])
    assert.equal(scheduler.isSettledThrough(102), false)
    scheduler.tick(102)
    assert.deepEqual(run.positions(), [2, 2, 2, 2, 2])
    assert.equal(scheduler.isSettledThrough(102), true)
})
