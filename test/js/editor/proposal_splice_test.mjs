import { test } from "node:test"
import assert from "node:assert/strict"
import { buildPeerProposal, extractPeerSnippet } from "../../../assets/js/editor/proposal-splice.js"
import { createProposalField } from "../../../assets/js/hooks/shell/proposal-field-bind.js"
import { buildWorld } from "../laws/harness.mjs"

test("extractPeerSnippet picks explicit selection first, then caret line, and refuses blank lines", () => {
    const doc = "fw 30\nlt 90\nfw 15\n\n"
    assert.equal(extractPeerSnippet(doc, { from: 6, to: 17 }), "lt 90\nfw 15")
    assert.equal(extractPeerSnippet(doc, { from: 8, to: 8 }), "lt 90")
    assert.equal(extractPeerSnippet(doc, { from: 18, to: 18 }), null)
    assert.equal(extractPeerSnippet("   \n  ", { from: 0, to: 0 }), null)
})

test("buildPeerProposal splices mid-line with newline, computes exact focus lines, and supports replacement", () => {
    const mid = buildPeerProposal({
        coreDoc: "fw 50",
        anchor: { from: 5, to: 5 },
        snippet: "lt 90\nfw 20",
        peerAddr: "Ada",
        docRevision: 3,
    })
    assert.equal(mid.candidateDoc, "fw 50\nlt 90\nfw 20")
    assert.deepEqual(mid.focus, { line: 2, endLine: 3 })
    assert.equal(mid.proposalMeta.kind, "peer-fork")
    assert.equal(mid.proposalMeta.ghostText, "\nlt 90\nfw 20")
    assert.deepEqual(mid.proposalMeta.anchor, { from: 5, to: 5 })

    const rep = buildPeerProposal({
        coreDoc: "fw 50\nrt 90\nfw 10",
        anchor: { from: 6, to: 11 },
        snippet: "lt 45",
        peerAddr: "Ada",
        docRevision: 4,
    })
    assert.equal(rep.candidateDoc, "fw 50\nlt 45\nfw 10")
    assert.deepEqual(rep.focus, { line: 2, endLine: 2 })
    assert.equal(rep.proposalMeta.replacement, "lt 45")
    assert.deepEqual(rep.proposalMeta.anchor, { from: 6, to: 11 })

    assert.equal(buildPeerProposal({ coreDoc: "fw 50", snippet: "   " }), null)
})

test("buildPeerProposal round-trips cleanly through Slice B detached_eval and Slice C ProposalField", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const commits = []
    let cue = null
    const field = createProposalField({
        turtle: { scheduler, setCue: (_key, next) => { cue = next } },
        onCommitEdit: edit => commits.push(edit),
    })

    const built = buildPeerProposal({
        coreDoc: "fw 40\n",
        anchor: { from: 6, to: 6 },
        snippet: "lt 90\nfw 25",
        peerAddr: "Ada",
        docRevision: 1,
    })
    const res = field.proposeCandidate(built.candidateDoc, { focus: built.focus }, built.proposalMeta)
    assert.equal(res.ok, true)
    assert.equal(res.result.status, "ready")
    assert.equal(res.result.epochs.length, 1)
    assert.ok(cue)

    assert.equal(field.handleTab(), true)
    assert.equal(commits.length, 1)
    assert.equal(commits[0].replacement, "lt 90\nfw 25")
    assert.deepEqual(commits[0].anchor, { from: 6, to: 6 })
    assert.equal(cue, null)
    field.dispose()
})
