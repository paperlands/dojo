import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialWitnessField, projectWitnessView, stepWitness } from '../../../assets/js/editor/witness-field.js'
import { followPlay, recordTerms, termInspection } from '../../../assets/js/editor/term-focus.js'
import { playbackEvidence, playbackEligible, pausedTie } from '../../../assets/js/editor/playback-evidence.js'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
const sighting = (seq, extra = {}) => ({
    seq, line: 3, endLine: 3, nodeType: 'Call', nodeValue: 'fw', frameName: 'core',
    callDepth: 0, callStack: ['core'], loopPath: [], stmtTag: 1, penDown: true,
    drew: true, displaced: false, position: [0, 0, 0], endPosition: [10, 0, 0],
    vars: { size: 10 }, ...extra,
})
const witnessOf = (sightings, extra = {}) => ({ basisDigest: 'digest-A', sightings, dropped: 0, truncated: false, ...extra })
const playWitness = (source = 'src') => ({ truncated: false, filtered: 0, sightings: [],
    experiment: { kind: 'detached', standalone: true, ageMs: null, extent: 'finished', source } })
const tiedVisits = () => [{ atMs: 500, seq: 0, scalar: 1 }, { atMs: 500, seq: 1, scalar: 2 }]
const tiedTerm = { from: 0, to: 1, text: 'x' }
const types = reply => reply.effects.map(effect => effect.type)
const active = (events = []) => {
    const witness = witnessOf([sighting(0, { vars: { size: 40 } }), sighting(1, { vars: { size: 20 } })])
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3, docRevision: 7 })
    return events.reduce((state, event) => stepWitness(state, event).state, start.state)
}

test('the initial field is idle, frozen, and projects an empty view', () => {
    const state = initialWitnessField()
    assert.equal(state.phase, 'idle')
    assert.equal(state.witness, null)
    assert.equal(state.visitIndex, null)
    assert.ok(Object.isFrozen(state))
    assert.deepEqual(projectWitnessView(state), { highlight: null, lens: null })
})

test('inspect loads the visits and projects the first highlight and lens purely from state', () => {
    const reply = stepWitness(initialWitnessField(), {
        type: 'inspect', witness: witnessOf([sighting(0), sighting(1)]), line: 3, docRevision: 7,
    })
    assert.equal(reply.consumed, true)
    assert.equal(reply.state.phase, 'active')
    assert.equal(reply.state.visits.length, 2)
    assert.equal(reply.state.visitIndex, 0)
    assert.equal(reply.state.selectedSighting.seq, 0)
    assert.equal(reply.state.basisDigest, 'digest-A')
    assert.equal(reply.state.summary.visits, 2)
    assert.deepEqual(types(reply), [])

    const view = projectWitnessView(reply.state)
    assert.ok(Object.isFrozen(view))
    assert.equal(view.highlight.sighting.seq, 0)
    assert.equal(view.highlight.basisDigest, 'digest-A')
    assert.equal(view.lens.stale, false)
    assert.equal(view.lens.visitCount, 2)
    assert.equal(view.lens.liveBasisDigest, 'digest-A')
    assert.ok(view.lens.label.includes('size = 10'))
})

test('opening a visit needs depth, not the bindings of every other visit', () => {
    const later = sighting(1, { callDepth: 3 })
    Object.defineProperty(later, 'vars', { get() { assert.fail('read an unselected environment') } })
    const witness = witnessOf([sighting(0, { callDepth: 1 }), later])
    const { state } = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3 })
    const { lens } = projectWitnessView(state)
    assert.deepEqual([lens.visitCount, lens.minDepth, lens.maxDepth], [2, 1, 3])
})

test('inspect refuses a witness without a deterministic basis digest', () => {
    for (const witness of [null, {}, { sightings: [] }, witnessOf([sighting(0)], { basisDigest: null }),
        witnessOf([sighting(0)], { basisDigest: '' }), witnessOf([sighting(0)], { basisDigest: 5 })]) {
        const reply = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3 })
        assert.equal(reply.consumed, false, JSON.stringify(witness))
        assert.equal(reply.state.phase, 'idle')
    }
})

test('inspect on a line with no visits is still active, projecting lens without 3D highlight', () => {
    const reply = stepWitness(initialWitnessField(), { type: 'inspect', witness: witnessOf([]), line: 9 })
    assert.equal(reply.state.phase, 'active')
    assert.equal(reply.state.visitIndex, null)
    assert.equal(reply.state.selectedSighting, null)
    assert.deepEqual(types(reply), [])

    const view = projectWitnessView(reply.state)
    assert.equal(view.highlight, null)
    assert.equal(view.lens.line, 9)
    assert.equal(view.lens.visitCount, 0)
    assert.equal(view.lens.stale, false)
})

test('focusLine switches line inside the loaded witness without re-evaluating it', () => {
    const witness = witnessOf([sighting(0), sighting(1), sighting(2, { line: 5, endLine: 5 })])
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3 }).state
    const reply = stepWitness(start, { type: 'focusLine', line: 5 })
    assert.equal(reply.consumed, true)
    assert.equal(reply.state.witness, start.witness, 'the witness is reused, not recomputed')
    assert.equal(reply.state.visits.map(s => s.seq).join(), '2')
    assert.equal(reply.state.visitIndex, 0)
    assert.deepEqual(types(reply), [])
})

test('stepVisit cycles visitIndex modulo the visit count and clears the ties', () => {
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness: witnessOf([sighting(0), sighting(1)]), line: 3 }).state
    const once = stepWitness(start, { type: 'stepVisit', delta: 1 }).state
    assert.equal(once.visitIndex, 1)
    assert.equal(once.selectedSighting.seq, 1)
    const twice = stepWitness(once, { type: 'stepVisit', delta: 1 }).state
    assert.equal(twice.visitIndex, 0, 'stepping past the end wraps')
    const back = stepWitness(start, { type: 'stepVisit', delta: -1 }).state
    assert.equal(back.visitIndex, 1, 'stepping before the start wraps backwards')
})

test('stepVisit and focusLine refuse outside active, and a zero step is quiet', () => {
    const idle = initialWitnessField()
    assert.equal(stepWitness(idle, { type: 'stepVisit', delta: 1 }).consumed, false)
    assert.equal(stepWitness(idle, { type: 'focusLine', line: 3 }).consumed, false)
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness: witnessOf([sighting(0)]), line: 3 }).state
    assert.equal(stepWitness(start, { type: 'stepVisit', delta: 0 }).consumed, false)
    const empty = stepWitness(initialWitnessField(), { type: 'inspect', witness: witnessOf([]), line: 3 }).state
    assert.equal(stepWitness(empty, { type: 'stepVisit', delta: 1 }).consumed, false)
})

test('selectVisit jumps to a visit and emits one-shot revealLine', () => {
    const witness = witnessOf([sighting(0), sighting(1, { line: 5, endLine: 5 })])
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3 }).state
    const reply = stepWitness(start, { type: 'selectVisit', seq: 1 })
    assert.equal(reply.state.line, 5)
    assert.equal(reply.state.selectedSighting.seq, 1)
    assert.deepEqual(types(reply), ['revealLine'])
    assert.deepEqual(reply.effects[0], { line: 5, type: 'revealLine' })
    assert.equal(stepWitness(start, { type: 'selectVisit', seq: 99 }).consumed, false)
})

test('pickPoint cycles through geometric ties on a repeated edge and emits one-shot revealLine', () => {
    const first = sighting(0, { loopPath: [[3, 0]] })
    const second = sighting(1, { loopPath: [[3, 1]] })
    const witness = witnessOf([first, second])
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3 }).state
    const one = stepWitness(start, { type: 'pickPoint', worldPoint: [5, 1, 0] })
    assert.equal(one.consumed, true)
    assert.equal(one.state.selectedSighting.seq, 1, 'the first pick lands on a tie')
    assert.deepEqual(one.state.tieSeqs, [0, 1])
    const two = stepWitness(one.state, { type: 'pickPoint', worldPoint: [5, 1, 0] })
    assert.equal(two.state.selectedSighting.seq, 0, 'a second click on the same point cycles the other tie')
    assert.deepEqual(types(two), ['revealLine'])
})

test('pickPoint refuses when idle, when stale, and when nothing is near', () => {
    assert.equal(stepWitness(initialWitnessField(), { type: 'pickPoint', worldPoint: [0, 0, 0] }).consumed, false)
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness: witnessOf([sighting(0)]), line: 3, docRevision: 7 }).state
    const stale = stepWitness(start, { type: 'contextChange', context: { docRevision: 8 } }).state
    assert.equal(stepWitness(stale, { type: 'pickPoint', worldPoint: [0, 0, 0] }).consumed, false)
    assert.equal(stepWitness(start, { type: 'pickPoint', worldPoint: [500, 0, 0], maxDist: 1 }).consumed, false)
    assert.equal(stepWitness(start, { type: 'pickPoint', worldPoint: [0, 0] }).consumed, false)
})

test('contextChange is a partial patch, names its reason, and stale projection clears highlight and live values', () => {
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness: witnessOf([sighting(0)]), line: 3, docRevision: 7 }).state
    assert.equal(stepWitness(start, { type: 'contextChange', context: {} }).consumed, false)
    assert.equal(stepWitness(start, { type: 'contextChange', context: { selectionSignature: 'x' } }).consumed, false, 'an untracked field is not a drift')
    const doc = stepWitness(start, { type: 'contextChange', context: { docRevision: 8 } })
    assert.equal(doc.state.phase, 'stale')
    assert.equal(doc.state.staleReason, 'doc-changed')
    assert.deepEqual(types(doc), [])

    const staleView = projectWitnessView(doc.state)
    assert.equal(staleView.highlight, null, 'stale projection clears 3D highlight')
    assert.equal(staleView.lens.stale, true)
    assert.equal(staleView.lens.label, '')
    assert.equal(staleView.lens.liveBasisDigest, null)

    const again = stepWitness(doc.state, { type: 'contextChange', context: { docRevision: 8 } })
    assert.equal(again.consumed, false, 'the same reason must not repaint')
    const basis = stepWitness(start, { type: 'contextChange', context: { basisDigest: 'digest-B' } })
    assert.equal(basis.state.staleReason, 'basis-drifted')
    const both = stepWitness(start, { type: 'contextChange', context: { docRevision: 8, basisDigest: 'digest-B' } })
    assert.equal(both.state.staleReason, 'doc-changed', 'the document is checked before the basis')
})

test('a stale field refuses the lens moves without mutating state', () => {
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness: witnessOf([sighting(0)]), line: 3, docRevision: 7 }).state
    const stale = stepWitness(start, { type: 'contextChange', context: { docRevision: 8 } }).state
    for (const event of [{ type: 'focusLine', line: 4 }, { type: 'stepVisit', delta: 1 }, { type: 'selectVisit', seq: 0 }]) {
        const reply = stepWitness(stale, event)
        assert.equal(reply.consumed, false, event.type)
        assert.equal(reply.state, stale, `${event.type} must hand the same state back`)
    }
})

test('clear returns to idle and projects empty view, and is a no-op when already idle', () => {
    assert.equal(stepWitness(initialWitnessField(), { type: 'clear' }).consumed, false)
    const reply = stepWitness(active(), { type: 'clear' })
    assert.equal(reply.consumed, true)
    assert.deepEqual(types(reply), [])
    assert.equal(reply.state.phase, 'idle')
    assert.equal(reply.state.witness, null)
    assert.deepEqual(projectWitnessView(reply.state), { highlight: null, lens: null })
})

test('the reducer never mutates a witness it was handed', () => {
    const witness = witnessOf([sighting(0), sighting(1)])
    const before = JSON.stringify(witness)
    const state = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3 }).state
    stepWitness(state, { type: 'stepVisit', delta: 1 })
    assert.equal(JSON.stringify(witness), before)
    assert.ok(Object.isFrozen(state) && Object.isFrozen(state.visits))
})

test('an unknown event is a quiet no-op', () => {
    assert.equal(stepWitness(active(), { type: 'nope' }).consumed, false)
    assert.equal(stepWitness(active(), undefined).consumed, false)
})

test('inspect and focusLine refuse non-positive or non-integer line numbers', () => {
    const witness = witnessOf([sighting(0)])
    for (const line of [0, -1, 1.5, NaN, Infinity, null, '3']) {
        assert.equal(stepWitness(initialWitnessField(), { type: 'inspect', witness, line }).consumed, false)
    }
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3 }).state
    for (const line of [0, -3, 2.5, NaN, null]) {
        const reply = stepWitness(start, { type: 'focusLine', line })
        assert.equal(reply.consumed, false)
        assert.equal(reply.state, start)
    }
})

test('pickMatches validates witness identity and cohort integrity, preserves hit order, and cycles', () => {
    const witness = witnessOf([
        sighting(0, { line: 3, endLine: 3 }),
        sighting(1, { line: 5, endLine: 5 }),
        sighting(2, { line: 3, endLine: 3 }),
    ])
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3, docRevision: 7 }).state

    const foreignWitness = witnessOf([...witness.sightings])
    assert.equal(stepWitness(start, { type: 'pickMatches', witness: foreignWitness, seqs: [1, 2] }).consumed, false)
    assert.equal(stepWitness(start, { type: 'pickMatches', witness, seqs: [] }).consumed, false)
    assert.equal(stepWitness(start, { type: 'pickMatches', witness, seqs: [1, 1] }).consumed, false)
    assert.equal(stepWitness(start, { type: 'pickMatches', witness, seqs: [1, 99] }).consumed, false)
    assert.equal(stepWitness(start, { type: 'pickMatches', witness, seqs: ['1'] }).consumed, false)

    const one = stepWitness(start, { type: 'pickMatches', witness, seqs: [2, 1] })
    assert.equal(one.consumed, true)
    assert.equal(one.state.selectedSighting.seq, 2, 'first pick selects first hit in cohort order')
    assert.deepEqual(one.state.tieSeqs, [2, 1])
    assert.deepEqual(types(one), ['revealLine'])
    assert.equal(one.effects[0].line, 3)

    const two = stepWitness(one.state, { type: 'pickMatches', witness, seqs: [2, 1] })
    assert.equal(two.consumed, true)
    assert.equal(two.state.selectedSighting.seq, 1, 'second pick advances through hit order')
    assert.deepEqual(two.state.tieSeqs, [2, 1])
    assert.equal(two.effects[0].line, 5)

    const stale = stepWitness(two.state, { type: 'contextChange', context: { docRevision: 8 } }).state
    assert.equal(stepWitness(stale, { type: 'pickMatches', witness, seqs: [2, 1] }).consumed, false)
})

test('staleReason is sticky to the first invalidating event in either order and resets on fresh inspect', () => {
    const witness = witnessOf([sighting(0)])
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3, docRevision: 7 }).state

    const docFirst = stepWitness(start, { type: 'contextChange', context: { docRevision: 8 } })
    assert.equal(docFirst.state.staleReason, 'doc-changed')
    const afterBasis = stepWitness(docFirst.state, { type: 'contextChange', context: { basisDigest: 'digest-B' } })
    assert.equal(afterBasis.consumed, false)
    assert.equal(afterBasis.state, docFirst.state)
    assert.equal(afterBasis.state.staleReason, 'doc-changed')

    const basisFirst = stepWitness(start, { type: 'contextChange', context: { basisDigest: 'digest-B' } })
    assert.equal(basisFirst.state.staleReason, 'basis-drifted')
    const afterDoc = stepWitness(basisFirst.state, { type: 'contextChange', context: { docRevision: 8 } })
    assert.equal(afterDoc.consumed, false)
    assert.equal(afterDoc.state, basisFirst.state)
    assert.equal(afterDoc.state.staleReason, 'basis-drifted')

    const refreshed = stepWitness(basisFirst.state, { type: 'inspect', witness, line: 3, docRevision: 8 })
    assert.equal(refreshed.consumed, true)
    assert.equal(refreshed.state.phase, 'active')
    assert.equal(refreshed.state.staleReason, null)
})

test('projectWitnessView surfaces run truncation and selected sighting omissions honestly and strips omissions when stale', () => {
    const witness = witnessOf([sighting(0, { omittedVars: ['deep', 'fn'] })], { truncated: true, dropped: 4 })
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3, docRevision: 7 }).state
    const liveView = projectWitnessView(start)
    assert.equal(liveView.lens.truncated, true)
    assert.equal(liveView.lens.omittedCount, 2)

    const stale = stepWitness(start, { type: 'contextChange', context: { docRevision: 8 } }).state
    const staleView = projectWitnessView(stale)
    assert.equal(staleView.lens.stale, true)
    assert.equal(staleView.lens.omittedCount, 0)
    assert.equal(staleView.lens.truncated, true)
})

test('projectWitnessView projects live color swatches on active sightings and strips them when stale', () => {
    const witness = witnessOf([
        sighting(0, { vars: { dusk: '#b969a5', n: 10, label: 'not-a-color' } }),
        sighting(1, { vars: { dusk: 'rgba(249, 112, 102, 0.5)', n: 20 } }),
    ])
    const start = stepWitness(initialWitnessField(), { type: 'inspect', witness, line: 3, docRevision: 7 }).state
    const liveView = projectWitnessView(start)
    assert.equal(liveView.lens.swatches.length, 1)
    assert.deepEqual(liveView.lens.swatches[0], { name: 'dusk', css: '#b969a5', hex: '#b969a5', special: null })

    const next = stepWitness(start, { type: 'stepVisit', delta: 1 }).state
    const nextView = projectWitnessView(next)
    assert.equal(nextView.lens.swatches[0].css, 'rgba(249, 112, 102, 0.5)')

    const stale = stepWitness(next, { type: 'contextChange', context: { docRevision: 8 } }).state
    assert.deepEqual(projectWitnessView(stale).lens.swatches, [])
})

test('playbackEvidence separates fresh adoption, same-run evidence and keyed lag hold', () => {
    const witness = playWitness()
    const visit = { atMs: 1500 }
    const state = { phase: 'active', following: true, watching: true, glance: false, witness,
        visits: [visit], selectedSighting: visit, followKey: 'a' }
    const play = (extra = {}) => ({ key: 'a', phase: 'running', tMs: 1550, authorized: true, alone: true,
        caughtUp: true, admittedSource: 'src', can: { hold: true }, ...extra })
    const base = playbackEvidence(state, play())
    assert.equal(base.adopt, true)
    assert.equal(base.linked, true)
    assert.equal(base.held, false)
    assert.equal(base.selected, visit)

    const foreign = playbackEvidence(state, play({ key: 'b' }))
    assert.equal(foreign.adopt, true, 'a fresh valid run may be adopted')
    assert.equal(foreign.linked, false)
    assert.equal(foreign.selected, null, 'old run evidence is withheld before the follow callback')

    assert.equal(playbackEvidence(state, play({ phase: 'paused', canScrub: false })).linked, false)
    assert.equal(playbackEvidence(state, play({ phase: 'paused', canScrub: true })).linked, true)
    assert.equal(playbackEvidence(state, play({ authorized: false })).linked, false)
    assert.equal(playbackEvidence(state, play({ tMs: 1400 })).linked, false)
    assert.equal(playbackEvidence(state, play({ tMs: 1400 })).selected, null)

    const lag = playbackEvidence(state, play({ caughtUp: false }))
    assert.equal(lag.adopt, false)
    assert.equal(lag.linked, false)
    assert.equal(lag.held, true)
    assert.equal(playbackEvidence(state, play({ caughtUp: false, key: 'b' })).held, false)
    assert.equal(playbackEvidence({ ...state, followKey: null }, play({ caughtUp: false })).held, false, 'manual no-key is not entitled to lag hold')
    assert.equal(playbackEvidence({ ...state, followKey: null }, play({ phase: 'paused', canScrub: true })).linked, true)
    assert.equal(playbackEligible(play()), true)
    assert.equal(playbackEligible(play({ caughtUp: false })), true)
    assert.equal(playbackEligible(play({ phase: 'paused', canScrub: false })), false)
    assert.equal(playbackEligible(play({ key: null })), false)
    assert.equal(pausedTie(state, play({ phase: 'paused', canScrub: true, tMs: 1500 })), visit)
    assert.equal(pausedTie(state, play({ phase: 'paused', canScrub: true, tMs: 1500, key: 'b' })), null)
})

test('followPlay keeps a keyed pending glance through lag and withdraws future evidence promptly', () => {
    const source = `as beacon do
  speed 100
  fw 300
end
as seeker do
  loop 2 do
    wait 1/2
    label beacon.x
  end
end`
    const from = source.indexOf('beacon.x')
    const term = { from, to: from + 8, text: 'beacon.x' }
    const field = createWitnessField({ turtle: { setCue() {} } })
    const inspected = field.inspectSource(source, 8, { term, docRevision: 1, evalOpts: termInspection })
    assert.equal(inspected.ok, true)
    const play = (extra = {}) => ({ key: 'a', phase: 'running', tMs: 100, authorized: true, alone: true,
        caughtUp: true, admittedSource: source, can: { hold: true }, ...extra })
    field.clear()
    assert.equal(field.attend(inspected.result.witness, 8, from, 1, term, play()), true)
    assert.deepEqual([field.state.following, field.state.glance, field.state.watching, field.state.visitIndex, field.state.followKey],
        [true, true, false, -1, 'a'])
    followPlay(field, play({ caughtUp: false }))
    assert.deepEqual([field.state.phase, field.state.glance, field.state.following, field.state.visitIndex],
        ['active', true, true, -1], 'pending glance survives a late frame')
    followPlay(field, play({ key: 'b', tMs: 50 }))
    assert.deepEqual([field.state.followKey, field.state.glance, field.state.following, field.state.visitIndex],
        ['b', true, true, -1], 'fresh run adopts its key even before the first encounter')
    followPlay(field, play({ key: 'b', caughtUp: false, tMs: 500 }))
    assert.deepEqual([field.state.followKey, field.state.glance, field.state.following, field.state.visitIndex],
        ['b', true, true, -1], 'late frame keeps the pending key instead of clearing the glance')
    followPlay(field, play({ key: 'b', tMs: 520 }))
    assert.equal(field.state.followKey, 'b')
    assert.equal(field.state.visitIndex, 0)
    assert.equal(field.state.selectedSighting.atMs, 500)
    assert.equal(field.watch(field.state.term), true)
    followPlay(field, play({ key: 'b', caughtUp: false, tMs: 100 }))
    assert.equal(field.state.watching, true, 'watch intent is retained')
    assert.equal(field.state.selectedSighting, null, 'a future selected visit is withdrawn even on lag')
    assert.equal(field.state.visitIndex, -1)
    field.dispose()
})

test('paused preference is kept only for the same linked run', () => {
    const witness = playWitness()
    const visits = tiedVisits()
    const term = tiedTerm
    let state = { phase: 'active', watching: true, following: true, followKey: 'a', witness, visits,
        values: [1, 2], selectedSighting: visits[0], visitIndex: 0, term, question: null }
    const calls = []
    const field = {
        get state() { return state },
        follow(index, play) {
            calls.push([index, play.key])
            state = { ...state, following: true, followKey: play.key ?? null, visitIndex: index,
                selectedSighting: visits[index] ?? null }
            return true
        },
    }
    const play = (key) => ({ key, phase: 'paused', tMs: 500, authorized: true, alone: true,
        canScrub: true, caughtUp: true, admittedSource: 'src' })
    followPlay(field, play('a'))
    assert.deepEqual(calls, [], 'same run keeps the chosen tie in place')
    followPlay(field, play('b'))
    assert.deepEqual(calls, [[1, 'b']], 'a new run adopts the ordinary settled encounter')
})
test('withdrawal clears an untrusted key and lagging pending offers no catch', () => {
    const witness = playWitness()
    const visits = tiedVisits()
    const term = tiedTerm
    let state = { phase: 'active', watching: true, following: true, followKey: 'a', witness, visits,
        values: [1, 2], selectedSighting: visits[0], visitIndex: 0, term, question: null }
    const field = {
        get state() { return state },
        follow(index, play) {
            state = { ...state, following: true, followKey: play?.key ?? null, visitIndex: index,
                selectedSighting: visits[index] ?? null }
            return true
        },
    }
    followPlay(field, { key: 'b', phase: 'running', tMs: 10, authorized: false, alone: true,
        caughtUp: true, admittedSource: 'src' })
    assert.equal(state.followKey, null)
    assert.equal(state.selectedSighting, null)
    assert.equal(state.watching, true)
    followPlay(field, { key: 'b', phase: 'running', tMs: 850, authorized: true, alone: true,
        caughtUp: false, admittedSource: 'src', can: { hold: true }, pause() {} })
    assert.equal(state.followKey, null)
    assert.equal(state.selectedSighting, null)
})

test('an explicit new line starts without the old watch, transport, or branch', () => {
    const src = 'def hop x do\n fw x*2\nend\nhop 10\nhop 20\nfw 8'
    const witness = recordTerms(src), field = createWitnessField()
    assert.ok(field.attend(witness, 1, src.indexOf('x'), 1))
    assert.ok(field.watch(field.state.term))
    assert.ok(field.follow(0, { key: 'old', tMs: 0 }))
    assert.ok(field.focusLine(6))
    const { watching, following, followKey, family, term, values } = field.state
    assert.deepEqual([watching, following, followKey, family, term, values], [false, false, null, null, null, [8]])
    field.dispose()
})

test('drift keeps the source stamp, not the recording or the right to rewatch it', () => {
    const src = 'fn a 10\nfw a+1'
    const witness = recordTerms(src), field = createWitnessField()
    const from = src.lastIndexOf('a'), term = { from, to: from + 1, text: 'a' }
    assert.ok(field.inspectWitness(witness, 2, 1, term))
    assert.ok(field.watch(term))
    assert.ok(field.onContextChange({ docRevision: 2 }))
    assert.equal(field.state.witness, null)
    assert.equal(field.state.term, null)
    assert.equal(field.state.watching, false)
    assert.equal(field.rewatch(witness, 2, 2, term), false)
    assert.equal(projectWitnessView(field.state).lens.basisDigest, witness.basisDigest)
    field.dispose()
})

test('direct attend cannot ask a paused play without scrub permission', () => {
    const source = `as beacon do
  speed 100
  fw 300
end
as seeker do
  wait 1/2
  label beacon.x
end`
    const from = source.indexOf('beacon.x')
    const term = { from, to: from + 8, text: 'beacon.x' }
    const witness = recordTerms(source)
    const field = createWitnessField({ turtle: { setCue() {} } })
    const play = { key: 'a', phase: 'paused', tMs: 500, authorized: true, alone: true, caughtUp: true,
        canScrub: false, admittedSource: source }
    assert.equal(field.attend(witness, 7, from, 1, term, play), false)
    assert.equal(field.state.phase, 'idle')
    assert.equal(field.attend(witness, 7, from, 1, term, { ...play, canScrub: true }), true)
    assert.equal(field.state.phase, 'active')
    field.dispose()
})

test('choicesKey guards playback matching and alignedReadings against dragged vs undragged mismatch', async () => {
    const { matchesPlayback } = await import('../../../assets/js/turtling/witness.js')
    const { alignedReadings } = await import('../../../assets/js/editor/expression-question.js')
    const { choicesKey } = await import('../../../assets/js/turtling/laws/hand_choices.js')
    const src = 'let X\nfw X.x+10'
    const c1 = { v: 1, inputs: [{ route: { root: 'document', names: ['X'] }, action: { kind: 'translation', by: [40, 0, 0] } }] }
    const c2 = { v: 1, inputs: [{ route: { root: 'document', names: ['X'] }, action: { kind: 'translation', by: [80, 0, 0] } }] }
    const w0 = recordTerms(src)
    const w1 = recordTerms(src, c1)
    const w2 = recordTerms(src, c2)
    const play = key => ({
        phase: 'paused', authorized: true, alone: true, canScrub: true, tMs: 0,
        admittedSource: src, choicesKey: key,
    })
    assert.equal(matchesPlayback(w0, play('')), true)
    assert.equal(matchesPlayback(w0, play(choicesKey(c1))), false)
    assert.equal(matchesPlayback(w1, play('')), false)
    assert.equal(matchesPlayback(w1, play(choicesKey(c1))), true)
    assert.equal(matchesPlayback(w1, play(choicesKey(c2))), false)

    const from = src.indexOf('X.x+10')
    const term = { from, to: from + 6, text: 'X.x+10' }
    const field = createWitnessField()
    assert.equal(field.inspectWitness(w1, 2, 1, term), true)
    assert.equal(alignedReadings(field.state, src, src, w0), null)
    assert.equal(alignedReadings(field.state, src, src, w2), null)
    assert.deepEqual(alignedReadings(field.state, src, src, w1)?.values, [50])
    field.dispose()
})

test('a single-visit non-facet timed glance holds while running until its visit time arrives', () => {
    const src = 'wait 1\nfw 10+5'
    const from = src.indexOf('10+5')
    const term = { from, to: from + 4, text: '10+5' }
    const witness = recordTerms(src)
    const field = createWitnessField({ turtle: { setCue() {} } })
    const play = tMs => ({
        key: 'r1', phase: 'running', tMs, authorized: true, alone: true,
        caughtUp: true, admittedSource: src, can: { hold: true },
    })
    assert.equal(field.attend(witness, 2, from + 4, 1, term, play(200)), true)
    assert.equal(field.state.visitIndex, -1)
    assert.equal(field.observe().value, null)
    followPlay(field, play(1000))
    assert.equal(field.state.visitIndex, 0)
    assert.equal(field.observe().value, 15)
    field.dispose()
})


