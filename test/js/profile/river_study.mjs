import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from '../laws/harness.mjs'
import { settle } from '../laws/walk.mjs'
import { complete, cross } from './inquiry.mjs'
import { record } from './world_record.mjs'

const joint = `jmpto 57 0
let hand
let hand.z=0
let bird=(-68,hand.x)
let river=(0,hand.y)
let fish=(-68,2*river.y-bird.y)
let then=trace fish`
const meeting = '\nlet together=(bird.y,river.y)\nlet chord=trace together'

export function* experiments() {
    yield* cross({ service: ['each', 'both'], intent: ['place', 'drag'], first: ['bird', 'river'] })
    yield { first: 'joint', service: 'once', intent: 'place' }
}

function agenda({ first, service, intent }) {
    assert.ok([...experiments()].some(s => s.first === first && s.service === service && s.intent === intent))
    return first === 'joint' ? ['hand'] : first === 'bird' ? ['bird', 'river'] : ['river', 'bird']
}

function journey(spec, recording) {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const source = spec.first === 'joint' ? joint
        : readFileSync(new URL('../../../scripts/play/rungs/river-stories.plang', import.meta.url), 'utf8')
    const host = s.hotSwapChild('host', fork('host', source + meeting))
    drive(s)
    assert.deepEqual(s.errors, [])
    const point = name => host.children.get(name)
    const subjects = agenda(spec)
    const ids = Object.fromEntries([...subjects, 'fish', 'together'].map(name => [name, point(name).id]))
    const read = () => ['bird', 'river', 'fish'].map(k => worldOf(point(k))[1])
    function play(cursor) {
        const cuts = []
        for (const name of subjects) {
            const xy = name === 'bird' ? [-68, 63] : name === 'river' ? [0, -3] : [63, -3]
            const intent = spec.intent === 'drag' ? { drag: true } : null
            const answer = s.requestMotion(point(name), at(...xy), s.motionRevision, 'world', intent)
            assert.equal(answer.kind, 'accept')
            const cut = { name, time: s.time.current, seq: cursor(), immediate: read() }
            if (spec.service === 'each' || name === subjects.at(-1)) {
                const result = settle(s, 0)
                assert.ok(result.settled)
                assert.deepEqual(result.errors, [])
                cut.settled = read()
            }
            cuts.push(cut)
        }
        const runs = k => s.readScalar(k).value.runs
        const fish = runs('then').map(run => run.map(p => p[1]))
        const chord = runs('chord').map(run => run.map(([x, y]) => [x, y]))
        return { cuts, fish, chord }
    }
    return recording ? { spec, ids, ...record(s, play) } : play(() => null)
}

export function check({ spec, ids, cuts, fish, chord, capture }) {
    const events = complete(capture).filter(e => e.lane === 'world')
    const stages = stage => events.filter(e => e.stage === stage)
    const names = agenda(spec)
    assert.deepEqual(cuts.map(c => c.name), names)
    assert.equal(new Set([...names, 'fish', 'together'].map(k => ids[k])).size, names.length + 2)
    const requests = stages('request'), replies = stages('reply'), gates = stages('gate')
    for (const rows of [requests, replies, gates]) assert.equal(rows.length, names.length)
    const visits = [[57, 0]]
    let current = visits[0], height = -57
    for (const [i, cut] of cuts.entries()) {
        const request = requests[i], gate = gates[i], reply = replies[i]
        assert.ok(request.seq < gate.seq && gate.seq < reply.seq && reply.seq === cut.seq)
        assert.equal(reply.request, request.worldSeq)
        assert.equal(reply.roles.from.request, request.roles.to.request)
        assert.equal(gate.status, 'valid')
        if (i) assert.ok(request.seq > replies[i - 1].seq)
        assert.equal(reply.status, 'accept')
        assert.equal(gate.frame, ids[cut.name])
        assert.equal(cut.time, 0)
        if (cut.name === 'bird') current = [63, current[1]]
        if (cut.name === 'river') current = [current[0], -3]
        assert.deepEqual(cut.immediate, [...current, height])
        if (cut.name === 'hand') current = [63, -3]
        if (spec.service === 'each' || i === cuts.length - 1) {
            visits.push(current)
            height = 2 * current[1] - current[0]
            assert.deepEqual(cut.settled, [...current, height])
        } else assert.equal(cut.settled, undefined)
    }
    const group = xs => spec.intent === 'drag' ? xs.map(x => [x]) : [xs]
    assert.deepEqual(chord, group(visits))
    assert.deepEqual(fish, group(visits.map(([b, r]) => 2 * r - b)))
    const queues = stages('queue')
    assert.equal(new Set(queues.map(q => q.obligation)).size, queues.length)
    const trials = []
    for (const target of ['fish', 'together']) {
        const outcomes = events.filter(e => e.target === ids[target] && ['skip', 'publish'].includes(e.stage))
        const offers = queues.filter(q => q.target === ids[target])
        assert.equal(offers.length, 2)
        assert.equal(outcomes.length, offers.length)
        for (const [i, q] of offers.entries()) {
            const end = outcomes.find(e => e.obligation === q.obligation)
            assert.ok(q.obligation && end && end.seq > q.seq)
            assert.equal(q.roles.to.obligation, end.roles.from.obligation)
            assert.equal(q.time, 0)
            if (names.length > 1) assert.ok(requests[i].seq < q.seq && q.seq < replies[i].seq)
            const skipped = spec.service !== 'each' && i === 0
            assert.equal(end.stage, skipped ? 'skip' : 'publish')
            assert.equal(end.status, skipped ? 'no-revision' : 'commit')
            if (i === 0) assert.equal(end.seq < requests.at(-1).seq, spec.service === 'each')
            trials.push({ target, id: q.obligation, queued: q.seq, end: end.seq, status: end.status })
        }
    }
    return trials
}

export function compare(spec) {
    const control = journey(spec, false)
    const history = journey(spec, true)
    const { cuts, fish, chord } = history
    assert.deepEqual({ cuts: cuts.map(c => ({ ...c, seq: null })), fish, chord }, control)
    return { history, trials: check(history) }
}

export function readings({ history, trials }) {
    const { cuts, spec, chord, fish } = history
    const visits = chord.flat()
    const meetings = trials.filter(t => t.target === 'together')
    const signed = chord.reduce((area, run) => area + run.slice(1).reduce((sum, [x, y], i) => {
        const [u, v] = run[0], [a, b] = run[i]
        return sum + ((a - u) * (y - v) - (b - v) * (x - u)) / 2
    }, 0), 0)
    return [{
        label: [spec.first, spec.intent, spec.service].join('/'),
        note: 'together: ' + meetings.map(t => '#' + t.queued + '→#' + t.end + ' ' + t.status).join(', '),
        seen: {
            clock: cuts.map(c => c.time), fish: fish.flat(), visits, chord, area: signed,
            requests: cuts.length, accepted: cuts.map(c => c.name),
            obligations: meetings.map(t => t.status),
        },
        answers: {
            first: spec.first, corner: visits.length === 3 ? visits[1] : null,
            connected: chord.length === 1, area: signed,
        },
    }]
}
