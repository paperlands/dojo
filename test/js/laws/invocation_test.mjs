import assert from 'node:assert/strict'
import test from 'node:test'
import { claimStage } from '../../../assets/js/turtling/publication.js'
import { buildWorld, fork, worldOf } from './harness.mjs'
import { theatre } from '../profile/occasion.mjs'

function room(options = {}) {
    const stage = theatre({ capacity: 1, strokeMax: 1, breathEvery: 0, deferred: true, ...options })
    const { s } = stage
    return { ...stage, tick(t = 0) {
        s.tick(t)
        for (const frame of s.registry.values()) frame.channel.drain()
        assert.deepEqual(s.errors, [])
    } }
}

test('a silent place does not spend the letter before it becomes a listener', async () => {
    for (const strokeMax of [1,64]) {
        const { seat, through } = room({ strokeMax })
        const host = seat('room', `let ear
shout "go" 7
fw 1
fw 2
let ear = when "go" v do
  jmpto v 42
end`)
        await through(0)
        assert.deepEqual(worldOf(host.children.get('ear')), [7,42,0])
    }
})

test('an unrelated admission cannot give a writer a second turn ahead of its reader', async () => {
    for (const law of ['', 'let p\nlet d\nlet d.x>=p.x']) {
        const { seat, through } = room({ capacity: 64 })
        const A = seat('A', 'wait 0\njmp 30', true)
        seat('B', law+'\nas sub do\n  fw 1\nend', true)
        const C = seat('C', 'jmpto A.x 42', true)
        await through(0)
        assert.deepEqual(worldOf(C), [0,42,0])
        assert.deepEqual(worldOf(A), [30,0,0])
    }
})

test('a caller moving on cannot write into the held child’s past', async () => {
    for (const hold of [true,false]) {
        const { s, seat, through, tick } = room()
        const host = seat('host', `as child do
  shout "early" 1
  fw 1
  fw 2
  let lateEar = when "fromHost" v do
    jmpto v 99
  end
  jmpto lateEar.x 11
end
shout "fromHost" 77`)
        tick()
        const child = host.children.get('child')
        assert.equal(child.suspension?.kind, 'credit')
        if (hold) {
            const release = s.defer(child)
            tick()
            assert.ok(host.done)
            release()
        }
        await through(0)
        assert.deepEqual(worldOf(child), [3,11,0])
        if (hold) assert.deepEqual(worldOf(child.children.get('lateEar')), [3,11,0])
    }
})

test('a new seat may start at zero without stealing the surviving caller’s audience', async () => {
    const { s, seat, through, tick } = room()
    seat('A', 'jmp 1', true)
    const B = seat('B', `shout "go" 7
fw 1
fw 2
let ear = when "go" v do
  jmpto v 42
end`, true)
    tick()
    assert.equal(B.suspension?.kind, 'credit')
    const stage = claimStage(s)
    try { assert.ok(stage.reset()) } finally { stage.release() }
    seat('A','jmp 2',true)
    await through(0)
    assert.deepEqual(worldOf(B.children.get('ear')), [7,42,0])
})

test('a second and third park preserve the whole return path for later siblings', async () => {
    for (const strokeMax of [1,64]) {
        const { seat, through } = room({ strokeMax })
        const host = seat('room', `as outer do
  shout "s" 1
  as mid do
    shout "s" 2
    as leaf do
      fw 1
      fw 2
      shout "s" 3
      as sub do
        fw 1
        fw 2
        shout "s" 4
      end
    end
    shout "s" 5
    fw 1
    fw 2
    shout "s" 6
  end
  let ear = when "s" v do
    jmpto (x*10+v) 0
  end
  jmpto ear.x 42
end`)
        await through(0)
        assert.deepEqual(worldOf(host.children.get('outer')), [123456,42,0])
    }
})

test('holding a writer already interrupted in its step is not a voluntary yield', async () => {
    const { s, seat, through, tick } = room()
    seat('A','wait 0\njmp 30',true)
    const B = seat('B','fw 1\nfw 2\njmpto A.x 42',true)
    const C = seat('C','fw 1\nfw 2',true)
    tick()
    assert.equal(B.suspension?.kind,'credit')
    const release = s.defer(B)
    tick()
    assert.equal(C.suspension?.kind,'credit')
    release()
    await through(0)
    assert.deepEqual(worldOf(B), [0,42,0])
})

test('a later independent wake cannot close a held round', async () => {
    const { s, seat, through, tick } = room()
    const A = seat('A', 'wait 0\njmp 30', true)
    const B = seat('B', 'fw 1\nfw 2\njmpto A.x 42', true)
    const C = seat('C', 'wait 1\njmp 1', true)
    tick()
    assert.equal(B.suspension?.kind, 'credit')
    const releaseA = s.defer(A), releaseB = s.defer(B)
    for (let i=0; i<4 && !C.done; i++) tick(1000)
    assert.deepEqual(worldOf(C), [1,0,0])
    releaseA()
    releaseB()
    await through(1000)
    assert.deepEqual(worldOf(B), [0,42,0])
    assert.deepEqual(worldOf(A), [30,0,0])
})
test('holding the stage inside a shout preserves both the pending caller and the next reader', () => {
    let stage
    const s = buildWorld({ clock: () => 0, onShout: () => stage.setHeld(true) })
    const seat = (name, source) => s.hotSwapChild(name, fork(name, source), { deferStart: true })
    const A = seat('A','wait 0\njmp 30')
    const B = seat('B',`shout "go" 7
let ear = when "go" v do
  jmpto v 42
end`)
    const C = seat('C','jmpto A.x 42')
    stage = claimStage(s)
    try {
        s.tick(0)
        assert.ok(s.held)
        assert.ok(!C.done)
        stage.setHeld(false)
        for (let n=0; n<12 && !s.isSettledThrough(0); n++) s.tick(0)
        assert.ok(s.isSettledThrough(0))
        assert.deepEqual(worldOf(C), [0,42,0])
        assert.deepEqual(worldOf(B.children.get('ear')), [7,42,0])
        assert.deepEqual(worldOf(A), [30,0,0])
    } finally {
        stage.release()
    }
})

test('neither an earlier eager start nor a simultaneous landing spends a pending opportunity', async () => {
    for (const interrupt of ['fresh', 'landing']) {
        const { s, seat, through, tick } = room()
        const F = interrupt === 'landing' && seat('F', 'speed 40\nfw 40', true)
        const copy = F && seat('copy', 'let P=(F.x,0)', true)
        seat('A', 'wait 1\nwait 0\njmp 30', true)
        const B = seat('B', 'wait 1\nfw 1\nfw 2', true)
        const C = seat('C', 'wait 1\njmpto A.x 42', true)
        await through(0)
        const release = F && s.defer(F)
        tick(1000)
        assert.equal(B.suspension?.kind, 'credit')
        if (interrupt === 'fresh') s.hotSwapChild('guest', fork('guest', 'fw 1\nfw 2'), { fresh: true })
        else release()
        await through(1000)
        assert.deepEqual(worldOf(C), [0,42,0])
        if (copy) assert.deepEqual(worldOf(copy.children.get('P')), [40,0,0])
    }
})
