import assert from 'node:assert/strict'
import test from 'node:test'
import { createCapture } from '../../../assets/js/turtling/profile/capture.js'
import { between, common, downstream, followJourney, matching, references, route, upstream } from '../../../assets/js/turtling/profile/relations.js'
import { parsePath, tracePath } from '../../../assets/js/turtling/profile/paths.js'

const ids = rows => rows.map(e => e.seq)
const replay = cut => JSON.parse(JSON.stringify(cut))

function press({ label, removeMill = false }) {
    const log = createCapture({ now: () => 0 })
    for (const fruit of ['pear', 'apple', 'plum']) {
        log.emit({ stage: 'pick' }, { to: { crate: fruit }, about: { orchard: 'west' } })
    }
    if (!removeMill) log.emit({ stage: 'grind' }, {
        from: { fruit: Object.freeze(['pear', 'apple']) }, to: { [label]: 'pulp:α' },
    })
    log.emit({ stage: 'squeeze' }, { from: { mash: 'pulp:α' }, to: { lot: 'juice/1' }, state: { machine: 'mill' } })
    log.emit({ stage: 'inspect' }, { from: { station: 'mill' }, about: { orchard: 'west' } })
    log.emit({ stage: 'fill' }, { from: { contents: 'juice/1' }, to: { bottles: Object.freeze(['left', 'right']) } })
    log.emit({ stage: 'ship' }, { from: { bottle: 'right' } })
    log.emit({ stage: 'taste' }, { from: { bottle: 'left' } })
    log.stop()
    return replay(log.read()).events
}

test('the same fork and join survive renaming every event and every port, even across export', () => {
    for (const label of ['delivery', 'obligation', '未知']) {
        const events = press({ label })
        const renamed = events.map(({ seq, roles }) => ({ seq, stage: 'x', roles: Object.fromEntries(
            Object.entries(roles).map(([key, group]) => [key, Array.isArray(group) ? group.map(k => '_' + k)
                : Object.fromEntries(Object.entries(group).map(([k, v]) => ['_' + k, v]))])) }))
        for (const cut of [events, renamed]) {
            assert.deepEqual(ids(followJourney(cut, 'pear')), [1, 4, 5, 7, 8, 9])
            assert.deepEqual(ids(upstream(cut, matching('#8'))), [1, 2, 4, 5, 7, 8])
            assert.deepEqual(ids(between(cut, matching('pear'), matching('#8'))), [1, 4, 5, 7, 8])
            assert.deepEqual(route(cut[4]), [['pulp:α'], ['juice/1', 'mill']])
            assert.deepEqual(ids(followJourney(cut, 'plum')), [3])
        }
    }
    assert.deepEqual(ids(followJourney(press({ removeMill: true }), 'pear')), [1])
})

test('two plausible writers, one exact lot, no future writers and no certainty after eviction', () => {
    const log = createCapture({ capacity: 4, now: () => 0 })
    const issue = lot => log.emit({ stage: 'issue', lot }, { state: { bin: 'flour' } })
    issue('A')
    issue('B')
    log.emit({ stage: 'bake', lot: 'A' }, { from: { ingredient: 'flour' }, to: { product: 'loaf' } })
    issue('D')
    const cut = replay(log.read())
    const query = parsePath('upstream #3 writes')
    assert.deepEqual(ids(tracePath(cut, query).rows), [1, 2, 3])
    assert.deepEqual(ids(tracePath(cut, parsePath('upstream #3 direct')).rows), [3])
    const lots = e => !e.lot ? null : e.stage === 'issue' ? [[], [e.lot]] : [[e.lot], []]
    assert.deepEqual(ids(tracePath(cut, query, lots).rows), [1, 3])
    const partial = replay(cut)
    delete partial.events[2].lot
    const uncertain = tracePath(partial, query, lots)
    assert.deepEqual(uncertain.unknown, [3])
    assert.deepEqual(uncertain.unlinked, ['#3'])
    assert.deepEqual(uncertain.missing, [])
    log.emit({ stage: 'recall', lot: 'B' })
    const tail = replay(log.read())
    const surviving = tracePath(tail, query)
    assert.deepEqual(ids(surviving.rows), [2, 3])
    assert.deepEqual(surviving.gaps, ['ring-evicted'])
    assert.deepEqual(tracePath(tail, parsePath('between #1 #3')).missing, ['#1'])
})

test('ancestry is ordered on every hop; retrospective journey links are not ancestry', () => {
    const cut = press({ label: 'delivery' })
    assert.deepEqual(ids(common(cut, matching('#8'), matching('#9'))), [1, 2, 4, 5, 7])
    const rows = [{ seq: 1, roles: { from: { a: 'x' }, to: { b: 'y' } } },
        { seq: 2, roles: { to: { a: 'x' } } }, { seq: 3, roles: { from: { b: 'y' } } }]
    assert.deepEqual(ids(followJourney(rows, '#2')), [1, 2, 3])
    assert.deepEqual(ids(upstream(rows, matching('#3'))), [1, 3])
    assert.deepEqual(ids(downstream(rows, matching('#2'))), [2])
    assert.deepEqual(between(rows, matching('#2'), matching('#3')), [])
})
test('only a declared execution scope links otherwise independent actions; exceptions restore the outer scope', () => {
    const log = createCapture()
    log.emit({ stage: 'invite' }, { to: { party: 'birthday' } })
    log.within({ occasion: 'birthday' }, () => {
        assert.throws(() => log.within({ occasion: 'wedding' }, () => {
            log.emit({ stage: 'dance' })
            throw Error('rain')
        }), /rain/)
        log.emit({ stage: 'sing' }, { to: { sound: 'song' } })
    })
    log.emit({ stage: 'remember' }, { about: { occasion: 'birthday' } })
    log.emit({ stage: 'hear' }, { from: { sound: 'song' } })
    const { events } = replay(log.read())
    assert.deepEqual(ids(downstream(events, e => e.stage === 'invite')), [1, 3, 5])
    assert.deepEqual(ids(upstream(events, e => e.stage === 'hear')), [1, 3, 5])
    assert.deepEqual(ids(events.filter(matching('birthday'))), [1, 3, 4])
})

test('a return collects siblings without linking them to each other or escaping its call', () => {
    const log = createCapture({ now: () => 0 })
    const completion = { result: 'juice' }
    log.emit({ stage: 'order' }, { to: { ticket: 'one' } })
    log.within({ ticket: 'one' }, () => {
        log.emit({ stage: 'pick' })
        assert.throws(() => log.within({ ticket: 'two' }, () => {
            log.emit({ stage: 'spill' })
            throw Error('lost')
        }, { result: 'lost' }), /lost/)
        log.emit({ stage: 'wash' })
    }, completion)
    log.emit({ stage: 'unrelated' })
    log.emit({ stage: 'serve' }, { scope: completion })
    const cut = replay(log.read())
    const ancestors = question => ids(tracePath(cut, 'upstream ' + question).rows)
    assert.deepEqual(ancestors('#6'), [1, 2, 4, 6])
    assert.deepEqual(ancestors('#4'), [1, 4])
    assert.deepEqual(ancestors('#6 direct'), [6])
    assert.equal(references(cut.events[1]).get('juice'), 'result')
    assert.equal(route(cut.events[1]), null)
})

test('a failed inner call retains its outer completion and unwinds only its own port', () => {
    const log = createCapture()
    const done = { order: 'served' }
    log.within({ ticket: 'one' }, () => {
        assert.throws(() => log.within({ task: 'grind' }, () => {
            log.emit({ stage: 'jam' })
            throw Error('blocked')
        }, { mill: 'flour' }), /blocked/)
        log.emit({ stage: 'substitute' })
    }, done)
    log.emit({ stage: 'serve' }, { scope: done })
    const cut = replay(log.read())
    assert.deepEqual(cut.events[0].roles.returns, { order: 'served', mill: 'flour' })
    assert.deepEqual(cut.events[1].roles.returns, done)
    assert.deepEqual(ids(tracePath(cut, 'upstream #3').rows), [1, 2, 3])
})

test('an unfamiliar frozen record can travel but mutable objects, accessors and evicted origins cannot', () => {
    const log = createCapture({ capacity: 1 })
    const accessor = Object.freeze({ get value() { assert.fail('inspection executed a getter') } })
    log.emit({ stage: 'lost' }, { to: { payload: 'parcel' } })
    log.emit({ stage: 'received', parcel: Object.freeze({ mass: 1 }), unknown: {}, accessor },
        { from: { payload: 'parcel' }, about: { live: {} } })
    const held = log.read()
    assert.deepEqual(held, replay(held))
    assert.deepEqual(held.events[0].parcel, { mass: 1 })
    assert.deepEqual([...references(held.events[0]).keys()], ['parcel'])
    assert.deepEqual(new Set(held.gaps), new Set(['ring-evicted', 'field-omitted']))
    assert.deepEqual(ids(upstream(held.events, matching('parcel'))), [2])
})
