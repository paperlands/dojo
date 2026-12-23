import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialProposalField, projectProposalView, stepProposal } from '../../../assets/js/editor/proposal-field.js'

const basis = digest => ({ digest: digest ?? 'digest-A' })
const made = (extra = {}) => ({
    id: 'p1',
    kind: 'tail',
    ghostText: 'fw 5',
    anchor: { from: 10, to: 10 },
    replacement: 'fw 5',
    epochs: [],
    basis: basis(),
    context: { docRevision: 7, selectionSignature: 'sel-1', peerAddr: 'Ada', drafting: false },
    ...extra,
})
const run = (state, ...events) => events.reduce((s, e) => stepProposal(s, e).state, state)
const types = reply => reply.effects.map(effect => effect.type)

const proposed = () => stepProposal(initialProposalField(), { type: 'propose', proposal: made() })

test('the initial field is idle, frozen, and projects an empty view', () => {
    const state = initialProposalField()
    assert.equal(state.phase, 'idle')
    assert.equal(state.proposal, null)
    assert.equal(state.computedDigest, null)
    assert.ok(Object.isFrozen(state))
    assert.deepEqual(projectProposalView(state), { cue: null, ghosts: null, ghostText: null })
})

test('a valid proposal captures the basis digest and projects ghosts + ghost text purely from state', () => {
    const reply = stepProposal(initialProposalField(), {
        type: 'propose',
        proposal: made({ epochs: [{ id: 1 }], meta: { witnessLabel: 'size = 5' } }),
    })
    assert.equal(reply.consumed, true)
    assert.deepEqual(types(reply), [])
    assert.equal(reply.state.phase, 'proposed')
    assert.equal(reply.state.computedDigest, 'digest-A')
    assert.ok(Object.isFrozen(reply) && Object.isFrozen(reply.effects) && Object.isFrozen(reply.state.proposal))

    const view = projectProposalView(reply.state)
    assert.ok(Object.isFrozen(view))
    assert.equal(view.ghosts.stale, false)
    assert.equal(view.ghosts.proposal, reply.state.proposal)
    assert.equal(view.ghostText.stale, false)
    assert.equal(view.ghostText.witnessLabel, 'size = 5')
})

test('a text-only proposal projects ghost text with null ghosts and threads optional flag', () => {
    const reply = proposed()
    const view = projectProposalView(reply.state)
    assert.equal(view.ghosts, null)
    assert.equal(view.ghostText.ghostText, 'fw 5')
    assert.equal(view.ghostText.optional, false)

    const optReply = stepProposal(initialProposalField(), {
        type: 'propose',
        proposal: made({ ghostText: ' size', replacement: ' size', meta: { optional: true } }),
    })
    assert.equal(projectProposalView(optReply.state).ghostText.optional, true)
})

test('an invalid proposal is a no-op that does not consume', () => {
    for (const proposal of [null, {}, made({ id: '' }), made({ ghostText: null, epochs: [] }),
        made({ anchor: { from: 5, to: 2 } }), made({ anchor: { from: -1, to: 0 } }), made({ anchor: 'x' })]) {
        const reply = stepProposal(initialProposalField(), { type: 'propose', proposal })
        assert.equal(reply.consumed, false, JSON.stringify(proposal))
        assert.deepEqual(reply.effects, [])
        assert.equal(reply.state.phase, 'idle')
    }
})

test('a proposal with epochs but no ghost text is valid, and projects ghosts with null ghostText', () => {
    const reply = stepProposal(initialProposalField(), { type: 'propose', proposal: made({ ghostText: null, epochs: [{ id: 1 }] }) })
    assert.equal(reply.consumed, true)
    assert.equal(reply.state.proposal.anchor, null)
    assert.equal(reply.state.proposal.epochs.length, 1)
    const view = projectProposalView(reply.state)
    assert.ok(view.ghosts)
    assert.equal(view.ghostText, null)
})

test('replacing an active proposal updates state to the new frozen proposal object', () => {
    const first = proposed().state
    const reply = stepProposal(first, { type: 'propose', proposal: made({ id: 'p2' }) })
    assert.deepEqual(types(reply), [])
    assert.equal(reply.state.proposal.id, 'p2')
    assert.notEqual(reply.state.proposal, first.proposal)
})

test('context change on an idle field is a no-op', () => {
    const reply = stepProposal(initialProposalField(), { type: 'contextChange', context: { docRevision: 9 } })
    assert.equal(reply.consumed, false)
    assert.deepEqual(reply.effects, [])
})

test('a peer switch clears cleanly to idle', () => {
    const reply = stepProposal(proposed().state, { type: 'contextChange', context: { peerAddr: 'Bibi' } })
    assert.equal(reply.consumed, true)
    assert.deepEqual(types(reply), [])
    assert.equal(reply.state.phase, 'idle')
    assert.deepEqual(projectProposalView(reply.state), { cue: null, ghosts: null, ghostText: null })
})

test('a cue-only proposal is valid and projects cue without requiring epochs or ghost text', () => {
    const cue = { segments: [{ from: [0, 0, 0], to: [10, 0, 0] }], glides: [], turns: [], heads: [] }
    const reply = stepProposal(initialProposalField(), {
        type: 'propose',
        proposal: made({ ghostText: null, epochs: [], cue }),
    })
    assert.equal(reply.consumed, true)
    assert.equal(reply.state.proposal.cue, cue)
    const view = projectProposalView(reply.state)
    assert.equal(view.cue.cue, cue)
    assert.equal(view.cue.stale, false)
    assert.equal(view.ghosts, null)
    assert.equal(view.ghostText, null)
})

test('a drafting flip clears cleanly to idle', () => {
    const reply = stepProposal(proposed().state, { type: 'contextChange', context: { drafting: true } })
    assert.equal(reply.state.phase, 'idle')
    assert.deepEqual(types(reply), [])
})

test('a document drift marks stale, preserving the proposal and digest while stripping live witnessLabel in projection', () => {
    const live = stepProposal(initialProposalField(), {
        type: 'propose',
        proposal: made({ epochs: [{ id: 1 }], meta: { witnessLabel: 'size = 5' } }),
    }).state
    const reply = stepProposal(live, { type: 'contextChange', context: { docRevision: 8 } })
    assert.equal(reply.state.phase, 'stale')
    assert.equal(reply.state.staleReason, 'doc-changed')
    assert.equal(reply.state.proposal, live.proposal, 'the proposal survives so the UI can show what went stale')
    assert.equal(reply.state.computedDigest, 'digest-A', 'the digest survives so the UI can say as-of')
    assert.deepEqual(types(reply), [])

    const view = projectProposalView(reply.state)
    assert.equal(view.ghosts.stale, true)
    assert.equal(view.ghosts.staleReason, 'doc-changed')
    assert.equal(view.ghostText.stale, true)
    assert.equal(view.ghostText.witnessLabel, null, 'stale projection strips live witness values')
})

test('selection drift and basis drift name their own reasons', () => {
    const live = proposed().state
    assert.equal(stepProposal(live, { type: 'contextChange', context: { selectionSignature: 'sel-2' } }).state.staleReason, 'selection-changed')
    assert.equal(stepProposal(live, { type: 'contextChange', context: { basisDigest: 'digest-B' } }).state.staleReason, 'basis-drifted')
})

test('an unchanged context neither consumes nor restamps, and a repeated reason is quiet', () => {
    const live = proposed().state
    assert.equal(stepProposal(live, { type: 'contextChange', context: { docRevision: 7 } }).consumed, false)
    const stale = stepProposal(live, { type: 'contextChange', context: { docRevision: 8 } }).state
    const again = stepProposal(stale, { type: 'contextChange', context: { docRevision: 8 } })
    assert.equal(again.consumed, false, 'an already-stale proposal with the same reason must not repaint')
    assert.deepEqual(again.effects, [])
})

test('ghost text and completion previews carry no authority to edit', () => {
    for (const extra of [{ replacement: undefined }, { replacement: null }, { kind: 'completion' }]) {
        const live = stepProposal(initialProposalField(), { type: 'propose', proposal: made(extra) }).state
        const reply = stepProposal(live, { type: 'kindle' })
        assert.equal(reply.consumed, false)
        assert.equal(reply.state, live)
        assert.deepEqual(reply.effects, [])
    }
})

test('kindle commits only from proposed, returning idle plus one-shot commitEdit', () => {
    const reply = stepProposal(proposed().state, { type: 'kindle', source: 'tab' })
    assert.equal(reply.consumed, true)
    assert.deepEqual(types(reply), ['commitEdit'])
    assert.equal(reply.effects[0].anchor.from, 10)
    assert.equal(reply.effects[0].replacement, 'fw 5')
    assert.equal(reply.effects[0].source, 'tab')
    assert.equal(reply.state.phase, 'idle')
})

test('kindle refuses from stale, idle, or a mismatched expected id without changing state', () => {
    const live = proposed().state
    const stale = stepProposal(live, { type: 'contextChange', context: { docRevision: 8 } }).state
    for (const [state, event] of [
        [initialProposalField(), { type: 'kindle', source: 'tab' }],
        [stale, { type: 'kindle', source: 'tab' }],
        [live, { type: 'kindle', source: 'tab', expectedId: 'p2' }],
    ]) {
        const reply = stepProposal(state, event)
        assert.equal(reply.consumed, false)
        assert.deepEqual(reply.effects, [])
        assert.equal(reply.state, state, 'a refused kindle must hand the same state object back')
    }
})

test('exhale dismisses proposed or stale proposals with one-shot exhaled action and is a no-op when idle', () => {
    const idleReply = stepProposal(initialProposalField(), { type: 'exhale' })
    assert.equal(idleReply.consumed, false)
    assert.deepEqual(idleReply.effects, [])

    const live = proposed().state
    const reply = stepProposal(live, { type: 'exhale' })
    assert.equal(reply.consumed, true)
    assert.deepEqual(types(reply), ['exhaled'])
    assert.equal(reply.effects[0].proposal, live.proposal)
    assert.equal(reply.state.phase, 'idle')

    const stale = stepProposal(live, { type: 'contextChange', context: { docRevision: 8 } }).state
    const staleReply = stepProposal(stale, { type: 'exhale' })
    assert.equal(staleReply.consumed, true)
    assert.deepEqual(types(staleReply), ['exhaled'])
    assert.equal(staleReply.state.phase, 'idle')
})

test('clear is a no-op when idle and clears silently otherwise', () => {
    const idleReply = stepProposal(initialProposalField(), { type: 'clear' })
    assert.equal(idleReply.consumed, false)
    assert.deepEqual(idleReply.effects, [])
    const reply = stepProposal(proposed().state, { type: 'clear' })
    assert.equal(reply.consumed, true)
    assert.deepEqual(types(reply), [])
    assert.equal(reply.state.phase, 'idle')
})

test('an unknown event and a missing event are quiet no-ops', () => {
    const live = proposed().state
    assert.equal(stepProposal(live, { type: 'nope' }).consumed, false)
    assert.equal(stepProposal(live, undefined).consumed, false)
    assert.equal(stepProposal(live, undefined).state, live)
})

test('the reducer never mutates the proposal it was handed', () => {
    const input = made({ epochs: [{ id: 1 }] })
    const snapshot = JSON.stringify(input)
    run(initialProposalField(), { type: 'propose', proposal: input })
    assert.equal(JSON.stringify(input), snapshot)
})

test('staleReason is sticky across subsequent drift events, simultaneous patches keep priority, retirement clears stale, and fresh propose resets', () => {
    const live = proposed().state

    const docFirst = stepProposal(live, { type: 'contextChange', context: { docRevision: 8 } })
    assert.equal(docFirst.state.staleReason, 'doc-changed')
    const thenSel = stepProposal(docFirst.state, { type: 'contextChange', context: { selectionSignature: 'sel-2' } })
    assert.equal(thenSel.consumed, false)
    assert.equal(thenSel.state, docFirst.state)
    assert.equal(thenSel.state.staleReason, 'doc-changed')

    const basisFirst = stepProposal(live, { type: 'contextChange', context: { basisDigest: 'digest-B' } })
    assert.equal(basisFirst.state.staleReason, 'basis-drifted')
    const thenDoc = stepProposal(basisFirst.state, { type: 'contextChange', context: { docRevision: 8 } })
    assert.equal(thenDoc.consumed, false)
    assert.equal(thenDoc.state, basisFirst.state)
    assert.equal(thenDoc.state.staleReason, 'basis-drifted')

    const simultaneous = stepProposal(live, {
        type: 'contextChange',
        context: { docRevision: 8, selectionSignature: 'sel-2', basisDigest: 'digest-B' },
    })
    assert.equal(simultaneous.state.staleReason, 'doc-changed')

    const retiredPeer = stepProposal(docFirst.state, { type: 'contextChange', context: { peerAddr: 'Bibi' } })
    assert.equal(retiredPeer.consumed, true)
    assert.equal(retiredPeer.state.phase, 'idle')

    const retiredDrafting = stepProposal(basisFirst.state, { type: 'contextChange', context: { drafting: true } })
    assert.equal(retiredDrafting.consumed, true)
    assert.equal(retiredDrafting.state.phase, 'idle')

    const fresh = stepProposal(docFirst.state, { type: 'propose', proposal: made({ id: 'p-fresh' }) })
    assert.equal(fresh.consumed, true)
    assert.equal(fresh.state.phase, 'proposed')
    assert.equal(fresh.state.staleReason, null)
})

test('buffer switch retires a proposal even when it is already stale', () => {
    const live = stepProposal(initialProposalField(), {
        type: 'propose',
        proposal: made({ context: { docRevision: 7, bufferId: 'buffer-a' } }),
    }).state
    const stale = stepProposal(live, { type: 'contextChange', context: { docRevision: 8 } }).state
    assert.equal(stale.phase, 'stale')
    const retired = stepProposal(stale, { type: 'contextChange', context: { bufferId: 'buffer-b' } })
    assert.equal(retired.consumed, true)
    assert.equal(retired.state.phase, 'idle')
    assert.deepEqual(types(retired), [])
})

test('completion proposals retire on any touched context field and never flash stale', () => {
    const fresh = () => stepProposal(initialProposalField(), {
        type: 'propose',
        proposal: made({
            kind: 'completion',
            context: {
                docRevision: 7,
                selectionSignature: 'sel-1',
                bufferId: 'buffer-a',
                peerAddr: 'Ada',
                drafting: false,
            },
        }),
    }).state

    for (const [key, value] of [
        ['docRevision', 7],
        ['selectionSignature', 'sel-1'],
        ['basisDigest', 'digest-A'],
        ['bufferId', 'buffer-a'],
        ['peerAddr', 'Ada'],
        ['drafting', false],
    ]) {
        const reply = stepProposal(fresh(), { type: 'contextChange', context: { [key]: value } })
        assert.equal(reply.consumed, false, `${key} same value must not clear`)
        assert.equal(reply.state.phase, 'proposed', key)
    }

    for (const [key, value] of [
        ['docRevision', 8],
        ['selectionSignature', 'sel-2'],
        ['basisDigest', 'digest-B'],
        ['bufferId', 'buffer-b'],
        ['peerAddr', 'Bibi'],
        ['drafting', true],
    ]) {
        const reply = stepProposal(fresh(), { type: 'contextChange', context: { [key]: value } })
        assert.equal(reply.consumed, true, key)
        assert.equal(reply.state.phase, 'idle', key)
    }

    const untouched = stepProposal(fresh(), { type: 'contextChange', context: { other: 1 } })
    assert.equal(untouched.consumed, false)
    assert.equal(untouched.state.phase, 'proposed')
})
