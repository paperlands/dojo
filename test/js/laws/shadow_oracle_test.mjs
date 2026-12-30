import { test } from "node:test"
import assert from "node:assert/strict"
import { Versor } from "../../../assets/js/turtling/mafs/versors.js"
import { shadowCheck, analyzeLawReads } from "../../../assets/js/turtling/laws/shadow.js"
import { AUTHORED } from "../../../assets/js/turtling/laws/authored.js"

const idOf = (frameOrId) => frameOrId != null && typeof frameOrId === "object" ? frameOrId.id : frameOrId
const identity = () => Versor.raw(1, 0, 0, 0)
const turned = () => Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 90)
const pose = (x = 0, y = 0, z = 0, rotation = identity()) => ({ position: [x, y, z], rotation })

function frame(id, parent = null, options = {}) {
    const node = {
        id, name: `F${id}`, parent,
        children: options.children ?? new Map(),
        installations: options.installations ?? new Map(),
        isPlace: true, done: true, error: null, unresolved: null,
        transform: { deref: () => pose() },
    }
    if (parent && !parent.children.has(node.name)) parent.children.set(node.name, node)
    return node
}

function registryOf(...frames) {
    return new Map(frames.map((f) => [f.id, f]))
}

function world(base = new Map(), resolve = null) {
    const fallback = pose()
    const basePose = (id) => base.get(id) ?? fallback
    const read = (target, overrides) => {
        const id = idOf(target)
        const resolved = resolve?.(id, overrides, read)
        if (resolved) return resolved
        if (overrides?.has(target)) return overrides.get(target)
        if (overrides?.has(id)) return overrides.get(id)
        return basePose(id)
    }
    return {
        read,
        transform: (target) => basePose(idOf(target)),
    }
}

const distance = (a, b, radius, extra = {}) => ({
    feature: "distance", endpoints: [a, b], scope: "s", frame: null,
    predicate: radius, owner: "o",
    expression: { type: "distance", references: [a, b], radius },
    ...extra,
})

const framedDistance = (target, source, radius, value = [1, 0, 0]) => ({
    feature: "distance", endpoints: [target], scope: "s", frame: null,
    predicate: radius, owner: "o",
    expression: { type: "distance", references: [target, { frame: source, value, relative: true }], radius },
})

test("empty and idle worlds are equivalent and silent", () => {
    const empty = shadowCheck({ activeLaws: [], registry: new Map(), world: world(), changed: [] })
    assert.equal(empty.equivalent, true)
    assert.equal(empty.sound, true)
    assert.equal(empty.coneCount, 0)

    const A = frame(1), B = frame(2), M = frame(3)
    const law = distance(A.id, B.id, 5)
    const base = new Map([[A.id, pose(0)], [B.id, pose(5)], [M.id, pose(50)]])
    const result = shadowCheck({
        activeLaws: [law], registry: registryOf(A, B, M), world: world(base), changed: [M],
    })
    assert.equal(result.equivalent, true)
    assert.equal(result.sound, true)
    assert.equal(result.coneCount, 0)
})

test("a local change selects only the laws reading its framed closure", () => {
    const A = frame(1), B = frame(2), X = frame(3), Y = frame(4)
    const local = distance(A.id, B.id, 5)
    const unrelated = distance(X.id, Y.id, 5)
    const base = new Map([[A.id, pose(0)], [B.id, pose(5)], [X.id, pose(0)], [Y.id, pose(5)]])
    const result = shadowCheck({
        activeLaws: [local, unrelated], registry: registryOf(A, B, X, Y),
        world: world(base), changed: [A], overrides: new Map([[A, pose(1)]]),
    })
    assert.equal(result.equivalent, true)
    assert.equal(result.sound, true)
    assert.deepEqual(result.coneLaws, [local])
    assert.equal(result.coneCount, 1)
})

test("facing, carried descendants and derived support form one fixed-point cone", () => {
    const M = frame(1), beacon = frame(2), A = frame(3), B = frame(5)
    const tip = frame(4, A)
    const registry = registryOf(M, beacon, A, tip, B)
    const law = framedDistance(B.id, B.id, 1)
    const facings = new Map([
        [A, { reading: { frames: [beacon] } }],
        [B, { reading: { frames: [tip] } }],
    ])
    const derivedEdges = [{ from: M, to: beacon }]
    const base = new Map([[M.id, pose(0)], [beacon.id, pose(0)], [A.id, pose(0)], [tip.id, pose(0)], [B.id, pose(0)]])
    const changedWorld = world(base, (id, overrides) => {
        if (id === B.id && overrides?.has(M)) return pose(0, 0, 0, turned())
        return null
    })
    const full = shadowCheck({
        activeLaws: [law], registry, world: changedWorld,
        overrides: new Map([[M, pose(1)]]), facings, derivedEdges,
    })
    assert.equal(full.equivalent, true)
    assert.equal(full.sound, true)
    assert.ok(full.coneLaws.includes(law))
    assert.deepEqual(new Set(full.worklist), new Set([M.id, beacon.id, A.id, tip.id, B.id]))
    assert.deepEqual(full.actualChanged.sort(), [M.id, B.id].sort())

    const drifted = shadowCheck({
        activeLaws: [law], registry, world: changedWorld,
        overrides: new Map([[M, pose(1)]]), facings: new Map(), derivedEdges: null,
    })
    assert.equal(drifted.equivalent, true)
    assert.equal(drifted.sound, false)
    assert.ok(drifted.missedChangedFrames.includes(B.id))
    assert.ok(drifted.missedLaws.some((row) => row.read === B.id))
})

test("a readouts adapter supplies the derived reverse edges", () => {
    const source = frame(1), target = frame(2), tip = frame(3)
    const head = frame(4)
    const law = distance(target.id, tip.id, 1)
    const base = new Map([[source.id, pose(0)], [target.id, pose(0)], [tip.id, pose(1)], [head.id, pose(0)]])
    const changedWorld = world(base, (id, overrides) => {
        if (overrides?.has(source) && (id === target.id || id === tip.id)) return pose(0, 0, 0, turned())
        return null
    })
    const readouts = {
        producedFrames: () => [target, tip],
        drivenSources: (f) => f === target ? new Set([source]) : f === tip ? new Set([target]) : new Set(),
    }
    const result = shadowCheck({
        activeLaws: [law], registry: registryOf(source, target, tip, head), world: changedWorld,
        overrides: new Map([[source, pose(1)]]), readouts,
        facings: new Map([[head, { reading: { frames: [tip] } }]]),
    })
    assert.equal(result.equivalent, true)
    assert.equal(result.sound, true)
    assert.ok(result.coneLaws.includes(law))
    assert.ok(result.worklist.includes(target.id))
    assert.ok(result.worklist.includes(tip.id))
})

test("rotation-only override and installation-owned children enter the closure", () => {
    const P = frame(1), C = frame(2, P), I = frame(3)
    P.installations.set("site", { frame: I })
    const law = framedDistance(C.id, C.id, 1)
    const base = new Map([[P.id, pose(0)], [C.id, pose(0)], [I.id, pose(0)]])
    const changedWorld = world(base, (id, overrides) => {
        if (!overrides?.has(P)) return null
        if (id === P.id) return pose(0, 0, 0, turned())
        if (id === C.id || id === I.id) return pose(0, 0, 0, turned())
        return null
    })
    const result = shadowCheck({
        activeLaws: [law], registry: registryOf(P, C, I), world: changedWorld,
        overrides: new Map([[P, pose(0, 0, 0, turned())]]), changed: [P],
    })
    assert.equal(result.equivalent, true)
    assert.equal(result.sound, true)
    assert.ok(result.worklist.includes(C.id))
    assert.ok(result.worklist.includes(I.id))
    assert.ok(result.actualChanged.includes(P.id))
    assert.ok(result.actualChanged.includes(C.id))
    assert.ok(result.actualChanged.includes(I.id))
})

test("old and new facing edges can both seed the closure and cycles terminate", () => {
    const oldTarget = frame(1), newTarget = frame(2), head = frame(3), other = frame(4)
    const law = distance(other.id, newTarget.id, 1)
    const prior = new Map([[head, { reading: { frames: [oldTarget] } }]])
    const current = new Map([[head, { reading: { frames: [newTarget] } }]])
    const cycle = new Map([
        [head, { reading: { frames: [other] } }],
        [other, { reading: { frames: [head] } }],
    ])
    const base = new Map([[oldTarget.id, pose(0)], [newTarget.id, pose(1)], [head.id, pose(0)], [other.id, pose(0)]])
    const result = shadowCheck({
        activeLaws: [law], registry: registryOf(oldTarget, newTarget, head, other), world: world(base),
        changed: [oldTarget], facings: [prior, current],
    })
    assert.ok(result.worklist.includes(head.id))
    assert.equal(result.equivalent, true)

    const cycleResult = shadowCheck({
        activeLaws: [law], registry: registryOf(oldTarget, newTarget, head, other), world: world(base),
        changed: [head], facings: cycle,
    })
    assert.ok(cycleResult.worklist.includes(head.id))
    assert.ok(cycleResult.worklist.includes(other.id))
    assert.equal(cycleResult.equivalent, true)
})

test("a law with live reads, pending support or unknown projection is selected or forced", () => {
    const A = frame(1), B = frame(2), M = frame(3)
    const base = new Map([[A.id, pose(0)], [B.id, pose(5)], [M.id, pose(50)]])
    const registry = registryOf(A, B, M)
    const liveLaw = (live) => ({
        ...distance(A.id, B.id, 5),
        expression: { type: "distance", references: [A.id, B.id], radius: 5, live },
    })
    const read = liveLaw({
        readIds: () => [M.id], pendingReadIds: () => null, supportIds: () => [],
        baseFactorFrames: [], factors: [], unprojectable: false,
    })
    const selected = shadowCheck({
        activeLaws: [read], registry, world: world(base), changed: [M],
    })
    assert.equal(selected.coneCount, 1)
    assert.equal(selected.equivalent, true)

    const pending = liveLaw({
        readIds: () => [], pendingReadIds: () => "unknown", supportIds: () => [],
        baseFactorFrames: [], factors: [],
    })
    const forced = shadowCheck({
        activeLaws: [pending], registry, world: world(base), changed: [M],
    })
    assert.equal(forced.coneCount, 1)
    assert.ok(forced.uncertainLaws.includes(pending))
    assert.equal(forced.equivalent, true)
    assert.equal(forced.sound, true)

    const unprojectable = liveLaw({
        readIds: () => [B.id], supportIds: () => [], baseFactorFrames: [],
        factors: [], unprojectable: true,
    })
    const forcedProjection = shadowCheck({
        activeLaws: [unprojectable], registry, world: world(base), changed: [M],
    })
    assert.equal(forcedProjection.coneCount, 1)
    assert.ok(forcedProjection.uncertainLaws.includes(unprojectable))
})

test("candidate and rebinding laws are forced and their new dependencies are seeded", () => {
    const A = frame(1), B = frame(2), M = frame(3), N = frame(4)
    const base = new Map([[A.id, pose(0)], [B.id, pose(5)], [M.id, pose(0)], [N.id, pose(0)]])
    const registry = registryOf(A, B, M, N)
    const oldLaw = distance(A.id, M.id, 0)
    const newLaw = distance(A.id, N.id, 0)
    const unrelated = distance(B.id, M.id, 5)
    const result = shadowCheck({
        activeLaws: [unrelated, newLaw], registry, world: world(base),
        candidateLaws: [newLaw], rebindings: [[oldLaw, newLaw]], changed: [N],
    })
    assert.ok(result.coneLaws.includes(newLaw))
    assert.ok(result.worklist.includes(N.id))
    assert.equal(result.equivalent, true)
    assert.equal(result.sound, true)
})

test("unverified laws are included in effective-list order", () => {
    const U1 = frame(1), U2 = frame(2), M = frame(3)
    const base = new Map([[U1.id, pose(0)], [U2.id, pose(1)], [M.id, pose(9)]])
    const registry = registryOf(U1, U2, M)
    const broken = distance(U1.id, U2.id, 5)
    const valid = distance(M.id, U1.id, 9)
    const missed = shadowCheck({
        activeLaws: [broken, valid], registry, world: world(base), changed: [M],
    })
    assert.equal(missed.equivalent, false)
    assert.equal(missed.mismatch.kind, "status")

    const included = shadowCheck({
        activeLaws: [valid, broken], registry, world: world(base), changed: [M],
        unverified: [broken],
    })
    assert.equal(included.equivalent, true)
    assert.equal(included.full.law, included.cone.law)
    assert.equal(included.full.law, broken)
    const reversed = shadowCheck({
        activeLaws: [broken, valid], registry, world: world(base), changed: [M],
        unverified: [broken],
    })
    assert.equal(reversed.equivalent, true)
    assert.equal(reversed.full.law, reversed.cone.law)
    assert.equal(reversed.coneLaws[0], broken)
    assert.equal(reversed.coneLaws[1], valid)
})

test("ordering keeps the exact effective list across violation and cannot-measure", () => {
    const A = frame(1), B = frame(2), M = frame(3)
    const base = new Map([[A.id, pose(0)], [B.id, pose(5)], [M.id, pose(0)]])
    const registry = registryOf(A, B, M)
    const violationOne = distance(A.id, B.id, 9)
    const violationTwo = distance(B.id, A.id, 7)
    const ghost = {
        feature: "distance", endpoints: [A.id, "GHOST"], scope: "s", frame: null,
        predicate: 5, owner: "o", expression: { type: "distance", references: [A.id, "GHOST"], radius: 5 },
    }
    const first = shadowCheck({
        activeLaws: [violationTwo, violationOne], registry, world: world(base),
        changed: [A], overrides: new Map([[A, pose(1)]]),
    })
    assert.equal(first.equivalent, true)
    assert.equal(first.full.law, violationTwo)
    assert.equal(first.cone.law, violationTwo)

    const cannotFirst = shadowCheck({
        activeLaws: [ghost, violationOne], registry, world: world(base),
        changed: [M], unverified: [violationOne],
    })
    assert.equal(cannotFirst.full.status, "cannot-measure")
    assert.equal(cannotFirst.equivalent, true)
    assert.equal(cannotFirst.cone.law, ghost)
    assert.equal(cannotFirst.cone.reason, cannotFirst.full.reason)

    const violationFirst = shadowCheck({
        activeLaws: [violationOne, ghost], registry, world: world(base),
        changed: [A], overrides: new Map([[A, pose(1)]]), unverified: [violationOne, ghost],
    })
    assert.equal(violationFirst.equivalent, true)
    assert.equal(violationFirst.full.status, "violation")
    assert.equal(violationFirst.cone.law, violationOne)
})

test("instrumentation catches a dropped dependency even when both verdicts are valid", () => {
    const A = frame(1), B = frame(2)
    const law = distance(A.id, B.id, 5)
    const base = new Map([[A.id, pose(0)], [B.id, pose(5)]])
    const result = shadowCheck({
        activeLaws: [law], registry: registryOf(A, B), world: world(base),
        changed: [B], dependencyOverride: new Map([[law, [A.id]]]),
    })
    assert.equal(result.equivalent, true)
    assert.equal(result.sound, false)
    assert.ok(result.missedLaws.some((row) => row.law === law && row.read === B.id))
    assert.ok(result.unrecordedReads.some((row) => row.law === law && row.read === B.id))
    assert.ok(result.reads.byLaw.get(law).has(A.id))
    assert.ok(result.reads.byLaw.get(law).has(B.id))
})

test("a mutable world is re-read on every shadow call, with no certificate carried", () => {
    const A = frame(1), B = frame(2)
    const law = distance(A.id, B.id, 5)
    const base = new Map([[A.id, pose(0)], [B.id, pose(5)]])
    const mutable = world(base)
    const first = shadowCheck({ activeLaws: [law], registry: registryOf(A, B), world: mutable, changed: [A] })
    assert.equal(first.full.status, "valid")
    assert.equal(first.equivalent, true)

    base.set(A.id, pose(1))
    const second = shadowCheck({ activeLaws: [law], registry: registryOf(A, B), world: mutable, changed: [A] })
    assert.equal(second.full.status, "violation")
    assert.equal(second.equivalent, true)
    assert.equal(second.sound, true)
    assert.equal(second.cone.law, law)
})

test("analyzeLawReads covers framed inputs, law frames and expression frames", () => {
    const term = {
        type: "distance",
        references: ["A", { frame: "F", value: [2, 0, 0], relative: true }],
        radius: 5,
        frame: "G",
    }
    const law = { feature: "distance", endpoints: ["A"], frame: "H", scope: "s", owner: "o", predicate: 5, expression: term }
    const analysis = analyzeLawReads(law, null)
    assert.deepEqual([...analysis.ids].sort(), ["A", "F", "G", "H"])
    assert.equal(analysis.uncertain, false)
})


test("transform and position-only changes are detected and traced with all arguments", () => {
    const P = frame(1), B = frame(2), T = frame(3)
    const law = {
        feature: "distance", endpoints: [P.id], scope: "s", frame: null, predicate: 0, owner: "o",
        expression: { type: "distance", references: [P.id, { frame: T.id, value: [0, 0, 0] }], radius: 0 },
    }
    const registry = registryOf(P, B, T)
    const placementWorld = {
        read: () => pose(0),
        transform: (f, overrides) => (overrides?.has(B) && (f === B || f === T)) ? pose(10) : pose(0),
        position: (f, overrides) => overrides?.has(f) ? [...overrides.get(f).position] : [0, 0, 0],
    }
    const result = shadowCheck({
        activeLaws: [law], registry, world: placementWorld,
        overrides: new Map([[B, pose(10)]]), changed: [B],
    })
    assert.equal(result.full.status, "violation")
    assert.equal(result.traceEquivalent, true)
    assert.equal(result.traceMismatch, null)
    assert.equal(result.cone.status, "valid")
    assert.ok(result.missedChangedFrames.includes(T.id))
    assert.ok(result.missedLaws.some((row) => row.law === law && row.read === T.id))
    assert.equal(result.sound, false)

    const connected = shadowCheck({
        activeLaws: [law], registry, world: placementWorld,
        overrides: new Map([[B, pose(10)]]), changed: [B], derivedEdges: [{ from: B, to: T }],
    })
    assert.equal(connected.equivalent, true)
    assert.equal(connected.sound, true)
    assert.ok(connected.reads.worldTransforms.has(T.id))
})

test("a class/prototype world.position survives tracing and this-binding", () => {
    const P = frame(1), B = frame(2)
    const law = distance(P.id, B.id, 0)
    class PrototypeWorld {
        constructor() { this.calls = 0 }
        read() { return pose(0) }
        position(target, overrides) {
            this.calls++
            return overrides?.has(target) ? overrides.get(target).position : [0, 0, 0]
        }
        transform() { return pose(0) }
    }
    const world = new PrototypeWorld()
    const result = shadowCheck({
        activeLaws: [law], registry: registryOf(P, B), world,
        overrides: new Map([[B, pose(10)]]), changed: [B],
    })
    assert.equal(result.full.status, "violation")
    assert.equal(result.traceEquivalent, true)
    assert.equal(result.equivalent, true)
    assert.equal(result.sound, true)
    assert.ok(result.reads.worldPositions.has(B.id))
    assert.ok(world.calls > 0)
})

test("measure wrappers are restored even when the world throws", () => {
    const original = AUTHORED.distance.measure
    const P = frame(1), B = frame(2)
    const law = distance(P.id, B.id, 5)
    let reads = 0
    const flaky = {
        read(target) {
            reads++
            if (reads > 2) throw new Error("late read failure")
            return idOf(target) === B.id ? pose(5) : pose(0)
        },
        transform: () => pose(0),
    }
    assert.throws(() => shadowCheck({
        activeLaws: [law], registry: registryOf(P, B), world: flaky, changed: [P],
    }), /late read failure/)
    assert.equal(AUTHORED.distance.measure, original)

    const hiddenGetter = {
        read: () => pose(0),
        transform: () => pose(0),
        get unused() { throw new Error("unused getter") },
    }
    const clean = shadowCheck({
        activeLaws: [], registry: registryOf(P, B), world: hiddenGetter, changed: [P],
    })
    assert.equal(clean.equivalent, true)
    assert.equal(AUTHORED.distance.measure, original)
})

test("affine pending support reads the scope ancestor chain and forces unknown", () => {
    const A = frame(1), B = frame(2), scope = frame(3), parent = frame(4), M = frame(5)
    scope.parent = parent
    const law = {
        feature: "affine", endpoints: [A.id, B.id], scope: scope.id, frame: null,
        predicate: [1, -1], owner: "o",
        expression: { type: "affine", references: [A.id, B.id], value: [1, -1] },
    }
    const base = new Map([[A.id, pose(0)], [B.id, pose(0)], [scope.id, pose(0)], [parent.id, pose(0)], [M.id, pose(9)]])
    const registry = registryOf(A, B, scope, parent, M)
    parent._pendingSupportReads = new Set([M.id])
    const known = shadowCheck({
        activeLaws: [law], registry, world: world(base), changed: [M],
    })
    assert.ok(known.coneLaws.includes(law))
    assert.equal(known.equivalent, true)
    assert.equal(known.sound, true)

    parent._pendingSupportReads = "unknown"
    const unknown = shadowCheck({
        activeLaws: [law], registry, world: world(base), changed: [M],
    })
    assert.ok(unknown.coneLaws.includes(law))
    assert.ok(unknown.uncertainLaws.includes(law))
    assert.equal(unknown.equivalent, true)
})

test("traversal failures and stateful trace drift make the diagnostic incomplete or unsound", () => {
    const A = frame(1), B = frame(2)
    const law = distance(A.id, B.id, 5)
    const registry = registryOf(A, B)
    const badReadouts = {
        producedFrames() { throw new Error("produced failure") },
    }
    const incomplete = shadowCheck({
        activeLaws: [], registry, world: world(), readouts: badReadouts,
    })
    assert.equal(incomplete.incomplete, true)
    assert.equal(incomplete.sound, false)
    assert.ok(incomplete.diagnostics.some((entry) => entry.where === "readouts.producedFrames"))

    const badWorld = {
        read: () => pose(0),
        transform: () => { throw new Error("transform failure") },
    }
    const brokenTraversal = shadowCheck({
        activeLaws: [], registry, world: badWorld, overrides: new Map([[B, pose(1)]]),
    })
    assert.equal(brokenTraversal.incomplete, true)
    assert.equal(brokenTraversal.sound, false)
    assert.ok(brokenTraversal.diagnostics.some((entry) => entry.where.startsWith("changedFrames.transform")))

    let calls = 0
    const stateful = {
        read: (target) => {
            calls++
            if (calls <= 2) return idOf(target) === B.id ? pose(5) : pose(0)
            return idOf(target) === B.id ? pose(99) : pose(0)
        },
        transform: () => pose(0),
    }
    const drifted = shadowCheck({
        activeLaws: [law], registry, world: stateful, changed: [A],
    })
    assert.equal(drifted.full.status, "valid")
    assert.equal(drifted.traceEquivalent, false)
    assert.equal(drifted.traceMismatch.kind, "status")
    assert.equal(drifted.sound, false)
})


test("a frozen world with non-configurable methods traces through the facade", () => {
    const P = frame(1), B = frame(2)
    const law = distance(P.id, B.id, 5)
    const frozen = Object.freeze({
        read: (target, overrides) => idOf(target) === B.id && overrides?.has(B) ? pose(10) : pose(0),
        transform: () => pose(0),
        position: (target, overrides) => idOf(target) === B.id && overrides?.has(B) ? [10, 0, 0] : [0, 0, 0],
    })
    const result = shadowCheck({
        activeLaws: [law], registry: registryOf(P, B), world: frozen,
        overrides: new Map([[B, pose(10)]]), changed: [B],
    })
    assert.equal(result.full.status, "violation")
    assert.equal(result.traceEquivalent, true)
    assert.equal(result.equivalent, true)
    assert.equal(result.sound, true)
})

test("distinct law rows sharing an address are never conflated", () => {
    const A = frame(1), B = frame(2)
    const first = distance(A.id, B.id, 9)
    const second = { ...first }
    const registry = registryOf(A, B)
    const result = shadowCheck({
        activeLaws: [first, second], registry, world: world(new Map([[A.id, pose(0)], [B.id, pose(5)]])),
        unverified: [second],
    })
    assert.equal(result.full.status, "violation")
    assert.equal(result.full.law, first)
    assert.equal(result.cone.law, second)
    assert.equal(result.equivalent, false)
    assert.equal(result.mismatch.kind, "law")
    assert.equal(result.sound, false)
})

test("forced laws outside activeLaws mark the diagnostic incomplete", () => {
    const A = frame(1), B = frame(2)
    const law = distance(A.id, B.id, 5)
    const result = shadowCheck({
        activeLaws: [], registry: registryOf(A, B), world: world(new Map([[A.id, pose(0)], [B.id, pose(5)]])),
        candidateLaws: [law],
    })
    assert.equal(result.forcedNotActive.length, 1)
    assert.equal(result.incomplete, true)
    assert.equal(result.sound, false)
    assert.ok(result.diagnostics.some((entry) => entry.where === "forcedNotActive"))
})
