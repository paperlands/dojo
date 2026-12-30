import assert from 'node:assert/strict'
import test from 'node:test'
import { buildWorld, fork, worldOf } from '../laws/harness.mjs'
import { querySubtreeCues } from '../../../assets/js/turtling/cue_ledger.js'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { claimStage } from '../../../assets/js/turtling/publication.js'
import { coupling, theatre } from './occasion.mjs'

const point = x => [x, 0, 0]
const variants = [false, true].flatMap(deferred =>
    [1, 64].flatMap(capacity => [null, 0.01].map(slice => ({ deferred, capacity, slice }))))

test('a reader joining a moving pen sees the departure of its own trace, even across a breath', async () => {
    for (const options of variants) for (const fresh of [false, true]) {
        const { s, seat, through } = theatre(options)
        seat('driver', 'speed 10\nfw 40')
        await through(0)
        await through(2350)
        const reader = seat('reader', 'let trail = trace driver world\njmpto driver.x 0\nwait 1\nfw 1', fresh)
        const start = fresh ? 0 : 23.5
        await through(2350)
        assert.deepEqual(worldOf(reader), point(fresh ? 1 : start))
        await through(3349)
        assert.deepEqual(worldOf(reader), point(fresh ? 1 : start))
        await through(3350)
        assert.deepEqual(worldOf(reader), point(start + 1))
        await through(4000)
        assert.deepEqual(s.readScalar('trail', 'reader').value.runs, [[point(start), point(40)]])
    }
})

test('only a new play resets an unstarted seat; an old pump reading cannot backdate it', async () => {
    for (const reset of [false, true]) {
        const { s, seat, through } = theatre({ deferred: true })
        await through(2350)
        const reader = seat('reader', 'fw 3\nwait 1\nfw 2')
        if (reset) {
            const stage = claimStage(s)
            try { assert.ok(stage.reset()) } finally { stage.release() }
        }
        s.tick(0, 0)
        assert.deepEqual(worldOf(reader), point(reset ? 3 : 0))
        s.tick(0)
        assert.deepEqual(worldOf(reader), point(3))
        const wake = reset ? 1000 : 3350
        await through(wake - 1)
        assert.deepEqual(worldOf(reader), point(3))
        await through(wake)
        assert.deepEqual(worldOf(reader), point(5))
    }
})

test('a yielded seat has a return date; it is not an unopened program', async () => {
    for (const pause of ['yield', 'wait 0']) {
        const { s, seat, through } = theatre({ deferred: true })
        await through(2350)
        const actor = seat('host', `fw 1\n${pause}\nwait 1\nfw 2`)
        s.tick(2350)
        assert.deepEqual(worldOf(actor), point(1))
        const stage = claimStage(s)
        try { assert.ok(stage.reset()) } finally { stage.release() }
        await through(3349)
        assert.deepEqual(worldOf(actor), point(1))
        await through(3350)
        assert.deepEqual(worldOf(actor), point(3))
    }
})

test('an unrelated wake cannot date a new play or a reader joining the current one', async () => {
    for (const options of variants) for (const fresh of [false, true]) {
        const { s, seat, through } = theatre(options)
        seat('sleeper', 'wait 1.5')
        await through(2350)
        const actor = seat('pen', 'speed 10\nfw 40', fresh)
        await through(2350)
        assert.deepEqual(createObservation(s, 2350).motion(actor).position, point(fresh ? 23.5 : 0))
    }
})

test('an inline act reads its own consequences just as a resumed act does', async () => {
    for (const options of variants) {
        const { seat, through } = theatre(options)
        const reader = seat('host', 'let A\nlet twin = (A.x,A.y)\nlet A.x = 7\ngoto twin')
        await through(0)
        assert.deepEqual(worldOf(reader), point(7))
    }
})

test('a paced reply belongs to its arrival, not the last neighbour served or the next tick', async () => {
    for (const arrival of [250, 500]) for (const neighbour of ['none', 'seat', 'old tick']) {
        let reply
        const { s, seat, through } = theatre({ admitAsync: ({ requested }) => new Promise(resolve => {
            reply = () => resolve({ accepted: true, transform: requested })
        }) })
        const runner = seat('runner', 'speed 100\nfw 100')
        s.tick(0)
        s.tick(arrival)
        assert.equal(s.isSettledThrough(arrival), false)
        if (neighbour === 'seat') seat('sleeper', 'wait 2')
        if (neighbour === 'old tick') s.tick(100)
        reply()
        await Promise.resolve()
        await through(1000)
        const pose = createObservation(s, 1000).motion(runner)
        assert.deepEqual(pose.position, point(100 - arrival / 10), neighbour)
        await through(1000 + arrival)
        assert.deepEqual(worldOf(runner), point(100))
    }
})

test('same instant, different authored order; credit and budget have no vote', async () => {
    const grass = 'jmpto -90 0\nas grass do\n  wait 1\n  jmpto ((-90+sky.x)/2) 0\nend'
    const sky = 'jmpto 90 0\nas sky do\n  wait 1\n  jmpto ((90+grass.x)/2) 0\nend'
    for (const options of variants) for (const first of [grass, sky]) {
        const { seat, through } = theatre(options)
        const host = seat('host', [first, first === grass ? sky : grass].join('\n'))
        const places = () => ['grass', 'sky'].map(name => worldOf(host.children.get(name))[0])
        await through(0)
        assert.deepEqual(places(), [-90,90])
        await through(1000)
        assert.deepEqual(places(), first === grass ? [0,45] : [-45,0])
    }
})

test('a room remembers which letters preceded its own return, even across two interrupted strokes', async () => {
    const send = `as crier do
  shout "go" 7
  fw 1
  rt 90
  fw 2
  shout "go" 8
  wait 0
  shout "go" 5
end`
    const listen = 'let ear = when "go" v do\n  jmpto (x*10+v) 0\nend'
    for (const options of variants) for (const [lines, read, heard] of [
        [[send, listen], 78, 785],
        [[listen, send], 0, 785],
        [[listen, send, 'wait 0'], 78, 785],
        [[send, 'wait 0', listen], 0, 0],
    ]) {
        const { seat, through } = theatre(options)
        const room = seat('room', [...lines, 'jmpto ear.x 42'].join('\n'))
        await through(0)
        assert.deepEqual(worldOf(room), [read, 42, 0])
        assert.deepEqual(worldOf(room.children.get('ear')), point(heard))
    }
})

test('the same walk survives delivery, budget, observation and the choice of driver', async () => {
    const expected = {
        configurations: [[0,5],[2,7],[3,8],[6,11]],
        ink: [[0,2],[2,3],[3,6]].map(([a,b]) => ['A',point(a),point(b)]),
        letters: [['A','home',6]], destination: [6,11,0],
        walk: [[0,2,3,6].map(point)], done: true,
    }
    for (const admission of ['native', 'immediate', 'delayed']) {
        for (const options of variants) for (const fine of [false, true]) {
            for (const [pencil, watching] of [[true,true], [false,true], [true,false], [false,false]]) {
                const result = await coupling({ ...options, admission, fine, pencil, watching })
                assert.deepEqual(result.reading, expected, JSON.stringify({ options, admission, fine, pencil, watching }))
                const trail = admission === 'native' ? [[point(3),point(6)]] : [[point(3)],[point(6)]]
                assert.deepEqual(result.late, pencil ? trail : undefined)
                if (admission !== 'native') assert.deepEqual(result.offers, [[0,2],[2,3],[3,23],[3,6]])
            }
        }
    }
})

test('a coupled acceptance is atomic, not simultaneous with disclosure to every audience', async () => {
    const { replies, reading } = await coupling({ admission: 'delayed' })
    const [, , refused, accepted] = replies
    const prior = { pair: [3,8], pencil: [], accepted: 3, delivered: 2, letters: 0, settled: false }
    assert.deepEqual(refused, { x: 23, before: prior, after: prior })
    assert.deepEqual(accepted, { x: 6, before: prior,
        after: { ...prior, pair: [6,11], pencil: [[point(3)],[point(6)]] } })
    assert.equal(reading.walk[0].length, 4)
    assert.equal(reading.ink.length, 3)
    assert.equal(reading.letters.length, 1)
})

test('reading a passage is not the cut that makes it available to a successor', async () => {
    for (const options of variants) for (const cut of [false, true]) {
        const { seat, through, s } = theatre(options)
        const host = seat('host', `let A
as A do
  speed 10
  fw 40
end
wait 1
let late = trace A world
wait 2
as friend do
  jmp 10
  speed 10
  path late
end`)
        await through(2350)
        const pen = host.children.get('A')
        assert.deepEqual(createObservation(s, 2350).motion(pen).position, point(23.5))
        assert.deepEqual(s.readScalar('late').value.runs, [])
        if (cut) {
            const release = s.defer(pen)
            try { assert.ok(s.cutEpochAt(pen, 2350)) }
            finally { release({ armed: false }) }
        }
        await through(3000)
        assert.deepEqual(createObservation(s, 3000).motion(pen).position, point(30))
        assert.deepEqual(s.readScalar('late').value.runs, cut ? [[point(10), point(23.5)]] : [])
        await through(4000)
        const eye = createObservation(s, 4000)
        assert.deepEqual(eye.motion(pen).position, point(40))
        assert.deepEqual(eye.motion(host.children.get('friend')).position, point(cut ? 20 : 10))
    }
})

test('the cue disappears when the sheet takes the erase, not when it was offered', () => {
    for (const capacity of [1, 64]) {
        const s = buildWorld({ capacity, clock: () => 0 })
        const frame = s.hotSwapChild('host', {
            ...fork('host', 'fw 2\nerase\nfw 1'), source: { docId: 'd', sourceRev: 1 },
        }, { deferStart: true })
        const visible = []
        for (let i = 0; i < 16 && !s.done; i++) {
            s.tick(0)
            for (const event of frame.channel.drain()) {
                if (event.type === 'clear') visible.length = 0
                if (event.type === 'path') visible.push(event.points.map(p => p[0]))
            }
            const ledger = (frame.batch ?? frame.actorState).cueLedger
            const cues = querySubtreeCues([{ frame, ledger }], { whole: true })
            assert.deepEqual(cues.segments.map(({ from, to }) => [from[0], to[0]]), visible)
        }
        assert.ok(s.done)
        assert.deepEqual(visible, [[2,3]])
    }
})

test('a delayed reply cannot be spent by a new occupant of the same name', async () => {
    for (const options of variants) {
        let release
        const { s, seat, through, letters, ink } = theatre({ ...options, admitAsync: ({ requested }) => {
            const reply = { accepted: true, transform: requested }
            return requested.position[0] === 40 ? new Promise(resolve => { release = () => resolve(reply) }) : reply
        } })
        const old = seat('host', 'fw 40\nshout "home" x')
        let next
        await through(0, async () => {
            if (!release || next) return
            next = seat('host', 'fw 7\nshout "home" x')
            release()
            await Promise.resolve()
        })
        assert.deepEqual(worldOf(old), point(0))
        assert.deepEqual(worldOf(next), point(7))
        assert.deepEqual(letters, [['host','home',7]])
        assert.deepEqual(ink, [['host',point(0),point(7)]])
        assert.deepEqual(s.readPlace(['host'],'path').value.runs, [[point(0),point(7)]])
    }
})
