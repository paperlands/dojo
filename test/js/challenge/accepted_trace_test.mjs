import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, deps, drive, fork, worldOf } from '../laws/harness.mjs'
import { headlessWorld } from '../host/harness.mjs'
import { createScheduler, metaRoot } from '../../../assets/js/turtling/scheduler.js'
import { reparseProgram } from '../../../assets/js/turtling/parse.js'
import { TraceBuilder, tracePoints } from '../../../assets/js/turtling/trace_builder.js'
import { traceEvidence } from '../../../assets/js/turtling/trace_evidence.js'
import { coldScan, liveCursor, equalRatios, equalGaps, pinCard, sourceMatches } from '../../../assets/js/challenge/first_three_visits.js'
import { spanCrossing } from '../../../assets/js/turtling/geometry.js'

const path = ['coil']
const score = 'jmpto (4,1,0)\ngoto (4,-1,0)\njmpto (8,1,0)\ngoto (8,-1,0)\njmpto (16,1,0)\ngoto (16,-1,0)'
const source = { docId: 'lesson', sourceRev: 1 }

test('a split changes the accepted root once; pin survives disposal and question switch', () => {
    const { world, turtle } = headlessWorld(), s = turtle.scheduler
    const frame = s.hotSwapChild('host', { ...fork('coil', score + '\nspeed 1\nfw 5'), source })
    const cursor = liveCursor(), received = []
    s.onAcceptedTrace(['host'], r => { if (r) received.push(cursor.update(r)) })
    assert.ok(frame.inFlight)
    const t = (frame.inFlight.t0 + frame.inFlight.t1) / 2
    const before = s.readAcceptedTrace(['host'])
    while (frame.channel.put({ type: 'beat' })) {}
    assert.ok(s.splitFlow(frame, t))
    const r = s.readAcceptedTrace(['host']), card = pinCard(r, received.at(-1))
    assert.equal(r.pointCount, before.pointCount + 1)
    assert.equal(received.length, 2)
    assert.equal(s.splitFlow(frame,t),null)
    assert.equal(received.length, 2)
    const steps = cursor.extractionSteps
    turtle.advance(t + 10000); world.dispose()
    assert.deepEqual(card.extraction.marks.map(m => m.at[0]), [4,8,16])
    assert.deepEqual(card.traceRoot.source, source)
    assert.equal(equalGaps(card.extraction).status, 'misses'); assert.equal(equalRatios(card.extraction).status, 'holds')
    assert.equal(cursor.extractionSteps,steps)
})

test('overlap after closure is still ambiguous for a whole-walk intersection', () => {
    const s = buildWorld({ trace: true })
    s.hotSwapChild('coil',fork('coil',score + '\njmpto (2,0,0)\ngoto (3,0,0)')); drive(s)
    const r = s.readAcceptedTrace(path), points = [...tracePoints(r)]
    assert.deepEqual(coldScan(r).marks.map(m => m.at[0]),[4,8,16])
    assert.ok(points.some(({ pt, cont }, i) => cont && spanCrossing({ from: points[i-1].pt, to: pt },
        { from: [0,0,0], to: [32,0,0] }).kind === 'overlap'))
})

test('cuts agree across budgets while delivery may coalesce', () => {
    function run(budget) {
        const cuts = [], seen = []
        let clock = 0, privatePrefixSeen = false
        const s = createScheduler(metaRoot(), { createDeps: deps, execOpts: { traceGeometry: true, breathEvery: 1 },
            clock: () => ++clock, onTraceCut: r => cuts.push([r.pointCount,r.extent]) })
        s.onAcceptedTrace(path,r => { if (r) seen.push([r.pointCount,r.extent]) })
        const frame = s.hotSwapChild('coil',fork('coil','fw 2\nwait 1\nloop 15 do\nfw 1\nend\nwait 1\nfw 3'),{ deferStart: true })
        for (let i = 0; i < 1000 && !s.done; i++) {
            s.withSlice(budget, () => s.tick(i * 1000)); for (const f of s.registry.values()) f.channel.drain()
            if (frame.suspension?.kind === 'breath' && frame.batch.traceBuilder.pointCount > s.readAcceptedTrace(path).pointCount) privatePrefixSeen = true
        }
        assert.equal(s.done,true)
        assert.deepEqual(cuts, [[0,'open'],[2,'open'],[17,'open'],[18,'sealed']])
        assert.equal(privatePrefixSeen, budget === 4)
        let n = 0
        for (const pair of cuts) if (JSON.stringify(pair) === JSON.stringify(seen[n])) n++
        assert.equal(n,seen.length); assert.deepEqual(seen.at(-1),[18,'sealed'])
        return cuts
    }
    assert.deepEqual(run(4),run(1000))
})

test('ink credit and held completion retries do not publish', () => {
    for (const program of ['fw 3','jmp 3','','terminal']) {
        const s = buildWorld({ capacity: 1, trace: true, strokeMax: 0, clock: () => 0, breathEvery: 1024 })
        const f = s.hotSwapChild('coil',fork('coil',program === 'terminal' ? '' : program),{ deferStart: true })
        if (program === 'terminal') f.generator = (function* () { return { actorState: f.batch } })()
        f.pendingClear = true; f.channel.put({ type: 'beat' })
        const seen = []; s.onAcceptedTrace(path,r => seen.push(r))
        for (let i = 0; i < 3; i++) s.tick(0)
        assert.equal(seen.length,1); assert.equal(seen[0].pointCount,0); assert.equal(f.done,false)
        f.channel.drain(); drive(s)
        assert.equal(seen.filter(r => r.extent === 'sealed').length,1)
    }
})

test('a retained cell answers with the line at admission, not the reused node’s current span', () => {
    const s = buildWorld({ trace: true }), program = 'wait 1\nfw 10', spec = { ...fork('coil',program), source }
    const f = s.hotSwapChild('coil',spec), fw = spec.code.ast[1]
    const shifted = reparseProgram('# heading\n' + program, program, spec.code.ast)
    assert.equal(shifted[2],fw); assert.equal(fw.span.line,3)
    const again = s.hotSwapChild('coil',{ ...spec, code: { ...spec.code, ast: shifted.slice(1) }, source: { ...source, sourceRev: 2 } })
    assert.equal(f,again); drive(s)
    const r = s.readAcceptedTrace(path)
    assert.deepEqual(r.source,source); assert.equal([...tracePoints(r)].at(-1).span.line,2)
    assert.equal(sourceMatches(pinCard(r,coldScan(r)),{ ...source, sourceRev: 2 }),false)
    assert.equal('spanTable' in r.source,false)
})

test('a callback sees its sibling already installed at the same cut', () => {
    const s = buildWorld({ trace: true, breathEvery: 1000 })
    const seen = []
    s.onAcceptedTrace(['host','A'], a => {
        if (a) seen.push([a, s.readAcceptedTrace(['host','B'])])
    })
    s.hotSwapChild('host',fork('host','let A = fw 4\nlet B = fw 8'))
    const [a,b] = seen.at(-1)
    assert.equal(a.commitSeq,b.commitSeq)
    assert.equal(a.pointCount,2); assert.equal(b.pointCount,2)
    const pinned = a, before = seen.length
    s.hotSwapChild('unrelated',fork('unrelated','fw 6'))
    assert.equal(s.readAcceptedTrace(['host','A']), pinned)
    assert.equal(seen.length,before)
    s.removeChild('host'); assert.equal(s.readAcceptedTrace(['host','A']),null)
})

test('stale owner retirement cannot delete a replacement cut in the same batch', () => {
    const owner = (id, runIncarnation) => ({ id, runIncarnation, _traceKey: JSON.stringify(path),
        batch: { traceBuilder: new TraceBuilder() } })
    for (const replacement of [owner(2, 1), owner(1, 2)]) {
        const evidence = traceEvidence(), previous = owner(1, 1), seen = []
        evidence.subscribe(path, cut => seen.push(cut))
        evidence.cut(previous)
        evidence.batch(() => {
            evidence.cut(replacement)
            evidence.retire(previous)
        })
        assert.deepEqual(seen.map(r => r && [r.frameId, r.runIncarnation]),
            [null, [1, 1], [replacement.id, replacement.runIncarnation]])
        const installed = evidence.read(path)
        evidence.retire(previous)
        assert.equal(evidence.read(path), installed)
        evidence.retire(replacement)
        assert.equal(seen.at(-1), null)
    }
})

test('an uninstalled birth retired within a batch does not look like a public change', () => {
    const batches = [], seen = []
    const evidence = traceEvidence(null, batch => batches.push(batch))
    const frame = { id: 1, runIncarnation: 1, _traceKey: JSON.stringify(path),
        batch: { traceBuilder: new TraceBuilder() } }
    evidence.subscribe(path, cut => seen.push(cut))
    evidence.batch(() => {
        evidence.cut(frame)
        evidence.retire(frame)
    })
    assert.deepEqual(seen, [null])
    assert.deepEqual(batches, [])
})

test('cut diagnostics run after installation; reentrancy and observer throws cannot split a batch', () => {
    const retired = [], observed = [], diagnostic = []
    const a = ['host', 'A'], b = ['host', 'B']
    const s = createScheduler(metaRoot(), { createDeps: deps, execOpts: { traceGeometry: true, breathEvery: 1000 },
        onTraceCut(root) {
            if (root.extent !== 'sealed' || diagnostic.length > 0) return
            diagnostic.push([s.readAcceptedTrace(a)?.extent, s.readAcceptedTrace(b)?.extent])
            throw new Error('broken cut observer')
        },
        onTraceBatch(event) {
            if (event.commitSeq === 1) {
                retired.push(s.removeChild('host'))
                throw new Error('broken batch observer')
            }
        },
    })
    for (const path of [a, b]) s.onAcceptedTrace(path, root => {
        if (root) {
            observed.push([path[1], root.commitSeq, s.readAcceptedTrace(a)?.commitSeq, s.readAcceptedTrace(b)?.commitSeq])
            if (path === a) throw new Error('broken subscriber')
        } else observed.push([path[1], null])
    })
    s.hotSwapChild('host', fork('host', 'let A = fw 4\nlet B = fw 8'))
    assert.equal(retired.length, 1)
    assert.deepEqual(diagnostic, [['sealed', 'sealed']])
    assert.deepEqual(observed, [['A', null], ['B', null], ['A', 1, 1, 1], ['B', 1, 1, 1], ['A', null], ['B', null]])
})

test('an installation walks the receiver in embedding space without owning its trace path', () => {
    const cuts = [], batches = []
    const s = createScheduler(metaRoot(), { createDeps: deps, execOpts: { traceGeometry: true, breathEvery: 1000 },
        onTraceCut: cut => cuts.push(cut), onTraceBatch: batch => batches.push(batch),
    })
    const host = s.hotSwapChild('host', fork('host', `lt 90
let fox
def behave animal do
  as animal do
    fw 3
    wait 1
    fw 4
  end
end
let hunting = behave fox`, at(10, 20)))
    const receiver = host.children.get('fox')
    const runner = [...s.registry.values()].find(frame => frame.installation && frame.receiver === receiver)
    assert.ok(runner)
    assert.deepEqual(worldOf(receiver), [10, 23, 0])
    drive(s)
    assert.deepEqual(worldOf(receiver), [10, 27, 0])
    const sealed = cuts.find(cut => cut.frameId === runner.id && cut.extent === 'sealed')
    assert.deepEqual([...tracePoints(sealed)].map(({ pt, cont }) => [pt, cont]), [
        [[10, 20, 0], 0], [[10, 23, 0], 1], [[10, 23, 0], 0], [[10, 27, 0], 1],
    ])
    assert.equal(s.readAcceptedTrace(['host', 'fox']), null)
    assert.equal(s.readAcceptedTrace(['host', 'hunting', 'fox']), null)
    assert.equal(s.readAcceptedTrace(['host', 'hunting']).pointCount, 0)
    assert.deepEqual(batches, [{ commitSeq: 1, subjectsVisited: 2 }])
})

test('a committed pose cut does not sample an inflight walk or use its delivery sequence', () => {
    const s = buildWorld({ trace: true, breathEvery: 1000 })
    const host = s.hotSwapChild('host', fork('host', 'lt 90\nlet A\nas A do\nspeed 1\nfw 6\nend', at(10, 20)))
    const A = host.children.get('A'), path = ['host', 'A']
    const time = (A.inFlight.t0 + A.inFlight.t1) / 2
    const pose = s.readAcceptedPoseCut(['host'])
    const initial = s.readAcceptedTrace(path)
    assert.equal(pose.basis, 'scheduler-embedding')
    assert.equal(initial.basis, pose.basis)
    assert.deepEqual(pose.entries[0].position, [10, 20, 0])
    assert.deepEqual(s.poseAt(A, time).position, [10, 23, 0])
    assert.equal(pose.motionRevision, 0)
    assert.equal(initial.commitSeq, 1)
    assert.ok(s.splitFlow(A, time))
    assert.deepEqual(s.readAcceptedPoseCut(['host']).entries[0].position, [10, 23, 0])
    drive(s)
    const sealed = s.readAcceptedTrace(path), revision = s.motionRevision
    assert.equal(sealed.extent, 'sealed')
    assert.equal(s.requestMotion(A, at(5, 7), revision, 'world').kind, 'accept')
    assert.ok(s.motionRevision > revision)
    assert.equal(s.readAcceptedTrace(path), sealed)
})
