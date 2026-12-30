import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork } from '../laws/harness.mjs'
import { complete } from './inquiry.mjs'
import { record } from './world_record.mjs'

const river = readFileSync(new URL('../../../scripts/play/rungs/river-stories.plang', import.meta.url), 'utf8')
const bell = `let b = bird
let road = trace b
fn prior 0
loop 2 do
  wait 1
  fn count 0
  loop p in road do
    when p.start == 0 do
      fn count count+1
    end
  end
  shout "bird" b.y
  shout "count" count
  shout "prior" prior
  shout "since" count-prior
  when count > prior do
    shout "landing" b.y
  end
  fn prior count
end`

export function* experiments() {
    for (const before of [0, 1, 2]) for (const after of [0, 1, 2]) yield [before, after]
}

function journey(schedule, recording) {
    const shouts = []
    const s = buildWorld({ trace: true, clock: () => 0,
        onShout: (_, key, value) => shouts.push([s.time.current, key, value]) })
    const host = s.hotSwapChild('host', fork('host', river))
    drive(s)
    const bird = host.children.get('bird')
    function play(cursor) {
        s.hotSwapChild('bell', fork('bell', bell))
        s.tick(0)
        const cuts = schedule.map((trips, i) => {
            for (let n = 0; n < trips; n++) {
                for (const y of [63, 57]) {
                    const reply = s.requestMotion(bird, at(-68, y), s.motionRevision, 'world')
                    assert.equal(reply.kind, 'accept')
                    s.tick(s.time.current)
                }
            }
            s.tick((i + 1) * 1000)
            const flight = s.readScalar('flight').value.runs.map(run => run.map(p => p[1]))
            return { seq: cursor(), flight, shouts: shouts.splice(0) }
        })
        assert.deepEqual(s.errors, [])
        return { cuts }
    }
    return recording ? { schedule, bird: bird.id, ...record(s, play) } : play(() => null)
}

export function check({ schedule, bird, cuts, capture }) {
    assert.equal(schedule.length, 2)
    assert.equal(cuts.length, 2)
    assert.equal(cuts.at(-1).seq, capture.total)
    const events = complete(capture).filter(e => e.lane === 'world')
    let cursor = 0, prior = 0
    const flight = [], heights = []
    return cuts.map(({ seq, shouts, flight: trace }, i) => {
        assert.ok([0, 1, 2].includes(schedule[i]))
        assert.ok(Number.isInteger(seq) && seq > cursor)
        const between = events.filter(e => cursor < e.seq && e.seq <= seq)
        cursor = seq
        const stage = key => between.filter(e => e.stage === key)
        const requests = stage('request'), gates = stage('gate'), replies = stage('reply')
        const writes = stage('write').filter(e => e.frame === bird)
        const moves = 2 * schedule[i]
        for (const rows of [requests, gates, replies, writes]) assert.equal(rows.length, moves)
        for (const [j, reply] of replies.entries()) {
            assert.equal(reply.status, 'accept')
            assert.equal(reply.request, requests[j].worldSeq)
            assert.equal(gates[j].frame, bird)
            assert.equal(writes[j].time, i * 1000)
            assert.ok(requests[j].seq < gates[j].seq && gates[j].seq < writes[j].seq && writes[j].seq < reply.seq)
            if (!flight.length) flight.push(57)
            flight.push(j % 2 ? 57 : 63)
        }
        assert.deepEqual(trace, flight.length ? [flight] : [])
        const time = (i + 1) * 1000
        const expected = [['bird', 57], ['count', prior + moves], ['prior', prior], ['since', moves]]
        if (moves) expected.push(['landing', 57])
        assert.deepEqual(shouts, expected.map(([key, value]) => [time, key, value]))
        const sample = Object.fromEntries(shouts.map(([, key, value]) => [key, value]))
        prior = sample.count
        heights.push(sample.bird)
        return {
            label: schedule.join('-') + '/bell' + (i + 1),
            seen: { bell: i + 1, heights: [...heights], flight: trace, count: sample.count, prior: sample.prior },
            answers: { since: sample.since, landing: sample.landing ?? null },
        }
    })
}

export function compare(schedule) {
    const control = journey(schedule, false)
    const history = journey(schedule, true)
    assert.deepEqual(history.cuts.map(c => ({ ...c, seq: null })), control.cuts)
    return { history, trials: check(history) }
}

export const readings = ({ trials }) => trials
