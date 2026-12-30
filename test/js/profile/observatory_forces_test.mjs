import assert from 'node:assert/strict'
import test from 'node:test'
import { at } from '../laws/harness.mjs'
import { crossings, drawing, journey } from './force_journey.mjs'
import { between, upstream } from '../../../assets/js/turtling/profile/relations.js'
import { inspectCapture } from '../../../assets/js/turtling/profile/observatory_report.js'
import { handTrace } from '../../../assets/js/turtling/profile/hand_trace.js'

const values = cuts => cuts.map(({ through, ...facts }) => facts)
const cut = (run, name) => run.cuts.find(c => c.action === name)
const outcomes = run => crossings(run.capture).map(r => r.decisions.map(([, stage, status]) => stage + ':' + status))
const commit = ['propose:commit', 'publish:commit']

test('concurrent worlds: the same requests and final drawing, different surviving suppliers', t => {
    const worlds = [false, true].map(each => {
        const run = drawing(undefined, { local: true })
        t.after(run.dispose)
        run.view.seekTo(500)
        return { ...run, each }
    })
    assert.equal(handTrace, null)
    const [slow, fast] = worlds
    for (const x of [2, 3, 2]) {
        slow.trace.hand.input('move', () => {
            for (const { actor, scheduler, each } of worlds) {
                const result = scheduler.requestMotion(actor.children.get('A'), at(x), scheduler.motionRevision)
                assert.equal(result.kind, 'accept')
                if (each) scheduler.tick(500)
            }
        })
    }
    slow.scheduler.tick(500)
    const suppliers = worlds.map(({ view, actor, trace, each }) => {
        view.syncScene()
        assert.equal(actor.sheet.marks.get('vector:V').to[1], 3)
        trace.stop()
        const cut = JSON.parse(JSON.stringify(trace.read()))
        const { events, gaps } = cut
        assert.deepEqual(gaps, [])
        const requests = events.filter(e => e.stage === 'request')
        assert.deepEqual(requests.map(e => e.hand), each ? [null, null, null] : [1, 2, 3])
        const end = events.findLast(e => e.stage === 'reconcile' && e.kind === 'vector')
        const suppliers = upstream(events, e => e === end)
        const origins = requests.filter(e => suppliers.includes(e))
        assert.equal(origins.length, 1)
        const [start] = origins
        const path = between(events, e => e === start, e => e === end)
        assert.deepEqual(path.map(e => e.stage), ['request', 'queue', 'mark', 'reconcile'])
        const report = inspectCapture(cut, 'between #' + start.seq + ' #' + end.seq)
        assert.match(report, /4 retained/)
        assert.ok(!report.includes('skip'))
        return requests.indexOf(start) + 1
    })
    assert.deepEqual(suppliers, [1, 3])
})
test('a returned value can make the first queued obligation applicable again', () => {
    const away = journey({ xs: [2, 3] }), back = journey()
    assert.deepEqual(outcomes(away), [['skip:no-revision'], commit])
    assert.deepEqual(outcomes(back), [commit, ['skip:handled'], ['skip:handled']])
    assert.equal(cut(away, 'flush').line, 4)
    assert.equal(cut(back, 'flush').line, 3)
    const rows = crossings(back.capture)
    assert.equal(new Set(rows.map(r => r.id)).size, 3)
    const write = back.capture.events.find(e => e.stage === 'write' && e.roles.about?.obligation)
    assert.equal(write.roles.about.obligation, rows[0].id)
    assert.deepEqual(crossings(JSON.parse(JSON.stringify(back.capture))), rows)
})

test('same endpoint, different journeys: three publications can meet one surviving scene entry', () => {
    const once = journey(), each = journey({ each: true })
    assert.deepEqual(outcomes(each), [commit, commit, commit])
    assert.deepEqual(each.cuts.filter(c => c.action === 'tick').map(c => [c.x, c.sheet, c.line]), [[3, 3, 1], [4, 4, 1], [3, 3, 1]])
    assert.deepEqual(values(once.cuts.slice(-6)), values(each.cuts.slice(-6)))
    for (const run of [once, each]) {
        const { events } = run.capture
        const [create, update, remove] = events.filter(e => e.stage === 'reconcile')
        assert.deepEqual([create.status, update.status, remove.status], ['create', 'update', 'remove'])
        assert.equal(create.entry, update.entry)
        assert.equal(remove.entry, update.entry)
        assert.equal(remove.mark, update.mark)
        assert.equal(events.find(e => e.status === 'withdraw').previous, update.mark)
        assert.ok(events.some(e => e.stage === 'retain-sheet' && e.count === 1))
        assert.equal(cut(run, 'flush').original, true)
        assert.equal(cut(run, 'withdraw').sheet, null)
        assert.equal(cut(run, 'withdraw').line, 3)
        assert.equal(cut(run, 'remove').line, null)
        const rows = crossings(run.capture)
        const applied = rows.filter(r => r.entry)
        assert.equal(applied.length, 1)
        assert.equal(applied[0].id, run === once ? rows[0].id : rows[2].id)
        assert.equal(applied[0].mark, update.mark)
    }
})

test('reading the Observatory leaves the lag intact; asking the compositor for names reconciles it', () => {
    for (const options of [{}, { each: true }, { look: true }]) {
        const run = journey(options)
        assert.deepEqual(values(run.cuts), values(journey({ ...options, record: false }).cuts))
        const settled = cut(run, 'settled'), inspect = cut(run, 'inspect')
        assert.equal(inspect.through, settled.through)
        assert.deepEqual([inspect.sheet, inspect.line], [3, 1])
        assert.equal(cut(run, options.look ? 'ask' : 'flush').line, 3)
    }
})

test('retiring the source cancels all three; an evicted queue is not a cancellation', () => {
    const retired = journey({ retire: true })
    assert.deepEqual(outcomes(retired), Array(3).fill(['skip:retired']))
    const partial = journey({ capacity: 8 })
    assert.ok(partial.capture.gaps.includes('ring-evicted'))
    assert.throws(() => crossings(partial.capture), /partial evidence/)
    const complete = journey().capture
    const late = complete.events.slice(complete.events.findIndex(e => e.stage === 'queue') + 1)
    assert.throws(() => crossings({ events: late, gaps: [] }), /missing queue origin/)
    assert.deepEqual(values(partial.cuts), values(journey().cuts))
})

test('a sheet can change twice while its other mark, entry, line and geometry persist', t => {
    const { scheduler, actor, scene, view, trace, dispose } = drawing(
        'let A\nlet U\nlet V=[80,A.x,0]\nlet W=[90,U.x,0]\nwait 2')
    t.after(dispose)
    view.seekTo(500)
    const lineAt = x => {
        let line
        scene.traverse(o => {
            if (o.geometry?.attributes?.instanceEnd?.getX(0) === x) line = o
        })
        return line
    }
    const mark = actor.sheet.marks.get('vector:W'), line = lineAt(90), geometry = line.geometry
    assert.ok(mark)
    assert.ok(lineAt(80))
    assert.equal(scheduler.requestMotion(actor.children.get('A'), at(2), scheduler.motionRevision).kind, 'accept')
    scheduler.tick(500)
    view.flush()
    assert.equal(lineAt(80).geometry.attributes.instanceEnd.getY(0), 2)
    scheduler.bindings.bindStatic(actor, 'V', 12)
    view.flush()
    assert.equal(lineAt(80), undefined)
    assert.equal(lineAt(90), line)
    assert.equal(line.geometry, geometry)
    assert.equal(actor.sheet.marks.get('vector:W'), mark)
    const { events, gaps } = trace.read()
    assert.deepEqual(gaps, [])
    const rows = events.filter(e => e.stage === 'reconcile')
    const survivor = rows.find(e => e.status === 'retain')
    assert.deepEqual(rows.filter(e => e.entry === survivor.entry).map(e => [e.status, e.mark]),
        ['create', 'retain', 'retain'].map(status => [status, survivor.mark]))
    assert.deepEqual(rows.filter(e => e.entry !== survivor.entry).map(e => e.status), ['create', 'update', 'remove'])
})
