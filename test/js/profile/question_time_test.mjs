import assert from 'node:assert/strict'
import test from 'node:test'
import { at, buildWorld, fork, settleThrough, worldOf } from '../laws/harness.mjs'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'

const questions = {
    direct: 'D.x 42',
    projected: 'dot([A.x-B.x,D.x,0],[0,1,0]) 42',
    reversed: 'dot([D.x,A.x-B.x,0],[1,0,0]) 42',
    separate: 'D.x (A.x-B.x)',
}

const room = `let A
let B
jmp 60
let D
let D.x >= A.x-B.x
as A do
  wait 1
  goto 0 1
  goto 40 1
end
as B do
  limitMessage 1
  wait 1
  goto 0 1
  goto 40 1
  when "call" v do
    wait 0
  end
end
${Object.entries(questions).map(([name, args]) => `as ${name} do
  wait 1
  jmpto ${args}
  shout "saw" x
end`).join('\n')}`

function play(abort, watch) {
    const answers = []
    const s = buildWorld({
        admit: ({ requested }) => ({ accepted: true, transform: requested }),
        capacity: 1, breathEvery: 0, clock: () => 0,
        onShout(who, topic, value) { if (topic === 'saw') answers.push([who, value]) },
    })
    const recorder = watch && startObservatory({ scheduler: s })
    try {
        const host = s.hotSwapChild('host', fork('host', room), { deferStart: true })
        assert.ok(settleThrough(s, 0).settled)
        const child = name => host.children.get(name)
        const [A, B, D] = ['A','B','D'].map(child)
        const positions = () => [A,B,D].map(f => worldOf(f)[0])
        const owes = frame => frame.suspension?.kind === 'credit'
        function advance(keep) {
            s.tick(1000)
            for (const frame of s.registry.values()) if (!keep.includes(frame)) frame.channel.drain()
        }
        for (let i = 0; i < 16 && !owes(A); i++) advance([A,B])
        assert.ok(owes(A))
        const releaseA = s.defer(A)
        for (let i = 0; i < 16 && !owes(B); i++) advance([A,B])
        assert.ok(owes(B))
        assert.equal(s.requestMotion(D, at(-60), s.motionRevision).kind, 'accept')
        const releaseB = s.defer(B)
        releaseA()
        for (let i = 0; i < 16; i++) advance([B])
        assert.deepEqual(positions(), [40,0,0])
        assert.equal(s.isSettledThrough(1000), false)
        assert.deepEqual(answers, [['direct',0]])
        if (abort) s.hotSwapChild('noise', fork('noise', 'shout "call" 1\nshout "call" 2'))
        releaseB()
        for (let i = 0; i < 32 && !s.isSettledThrough(1000); i++) advance([])
        assert.ok(s.isSettledThrough(1000))
        assert.deepEqual(s.errors.map(e => [e.name,e.kind]), abort ? [['B','ink']] : [])
        const d = abort ? 40 : 0
        assert.deepEqual(positions(), [40,40-d,d])
        assert.deepEqual(answers, [['direct',0], ['projected',d], ['reversed',d], ['separate',0]])
        assert.deepEqual(worldOf(child('separate')), [0,d,0])
        if (!recorder) return
        const capture = recorder.read()
        assert.deepEqual(capture.gaps, [])
        const waits = capture.events.filter(e => e.stage === 'dataflow')
        assert.equal(waits.length, 6)
        for (const name of ['projected','reversed','separate']) {
            const events = waits.filter(e => e.frame === child(name).id)
            assert.deepEqual(events.map(e => [e.status,e.target,e.time]), [['blocked',B.id,1000], ['cleared',B.id,1000]])
            assert.equal(events[0].roles.to.wait, events[1].roles.from.wait)
        }
    } finally { if (recorder) recorder.stop() }
}

for (const abort of [false, true]) {
    test(`a completed argument survives a wait; a partly built vector does not (B ${abort ? 'stops' : 'finishes'})`, () => {
        for (const watch of [false, true]) play(abort, watch)
    })
}

test('wait refreshes an installed cursor; yield keeps it, even at the same instant', () => {
    for (const pause of ['wait 0', 'yield']) for (const edits of [[], [20], [100], [100,20]]) {
        const s = buildWorld({ clock: () => 0, trace: true })
        const host = s.hotSwapChild('host', fork('host', 'let A'))
        assert.ok(settleThrough(s, 0).settled)
        const A = host.children.get('A')
        const src = s.hotSwapChild('src', fork('src', `let a=A\nas a do\n  fw 20\n  ${pause}\n  fw 5\nend`))
        const [{ frame: writer }] = s.installationsOf(src)
        s.tick(0)
        assert.deepEqual(worldOf(A), [20,0,0])
        assert.equal(writer.done, false)
        for (const x of edits) assert.equal(s.requestMotion(A, at(x), s.motionRevision).kind, 'accept')
        assert.deepEqual(settleThrough(s, 0), { errors: [], settled: true })
        const displaced = pause === 'wait 0' && edits.includes(100)
        const from = displaced ? edits.at(-1) : 20
        assert.deepEqual(worldOf(A), [from+5,0,0])
        const runs = writer.actorState.traceBuilder.materializeRuns().map(run => run.map(p => p[0]))
        assert.deepEqual(runs, displaced ? [[0,20],[from,from+5]] : [[0,20,25]])
    }
})

test('two missing names in one command are different waits even before they have frame IDs', () => {
    const s = buildWorld({ clock: () => 0 })
    const recorder = startObservatory({ scheduler: s })
    try {
        const reader = s.hotSwapChild('reader', fork('reader', 'goto a.x b.x'))
        s.hotSwapChild('a', fork('a', '', at(3)))
        s.tick(0)
        s.hotSwapChild('b', fork('b', '', at(5)))
        assert.ok(settleThrough(s, 0).settled)
        assert.deepEqual(worldOf(reader), [3,5,0])
        const waits = recorder.read().events.filter(e => e.stage === 'dataflow')
        assert.deepEqual(waits.map(e => [e.status,e.target]), [
            ['blocked',null], ['cleared',null], ['blocked',null], ['cleared',null],
        ])
        assert.notEqual(waits[0].wait, waits[2].wait)
    } finally { recorder.stop() }
})

test('retirement clears a wait without answering it or inventing a target', () => {
    const s = buildWorld()
    const recorder = startObservatory({ scheduler: s })
    try {
        const reader = s.hotSwapChild('reader', fork('reader', 'fw missing.x'))
        s.removeChild('reader')
        const events = recorder.read().events.filter(e => e.frame === reader.id)
        assert.deepEqual(events.map(e => [e.stage,e.status,e.target]), [
            ['dataflow','blocked',null], ['dataflow','cleared',null],
        ])
    } finally { recorder.stop() }
})
