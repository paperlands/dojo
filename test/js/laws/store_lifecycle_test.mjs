import { test } from "node:test"
import assert from "node:assert/strict"
import { addressOf, createLawStore, incidentLaws } from "../../../assets/js/turtling/laws/replacement.js"
import { componentLookup, componentOf, endpointIndex } from "../../../assets/js/turtling/laws/component.js"

const rawDistance = (address, a = "A", b = "B", value = 5, extra = {}) => ({
    feature: "distance", ...(address === undefined ? {} : { address }),
    endpoints: [a, b], scope: "s", frame: null, predicate: value,
    expression: { type: "distance", references: [a, b], radius: value },
    owner: "o", ...extra,
})
const addresses = (store) => store.active().map((law) => law.address)

test("canonical rows: address is last, computed, frozen, shared by lawAt and active()", () => {
    const store = createLawStore()
    const raw = { ...rawDistance(undefined), address: undefined }
    const key = addressOf({ ...raw, address: undefined })
    store.apply(raw)
    const active = store.active()
    const row = active[0]
    assert.equal(row.address, key, "an explicit undefined address cannot clobber the key")
    assert.strictEqual(store.lawAt(key), row, "active() and lawAt() share the canonical row")
    assert.ok(Object.isFrozen(row))
    assert.ok(Object.isFrozen(active))
    assert.strictEqual(store.active(), active, "the snapshot array is reused until a write")
    const snapshot = store.active()
    store.apply(rawDistance("other", "C", "D"))
    assert.strictEqual(snapshot[0], row, "an old snapshot keeps its row and array")
    assert.equal(store.active().length, 2)
    assert.notStrictEqual(store.active(), snapshot)
})

test("snapshot payload: external mutation cannot change the stored law; foreign identities are preserved", () => {
    const owner = { line: 7 }
    const source = { ast: true }
    const use = { frames: [], kind: "use" }
    const live = { readIds: () => ["A"] }
    const frame = { id: 99, name: "F", transform: {}, children: new Map() }
    const raw = {
        ...rawDistance("snap", "A", "B", 5, { owner }),
        source,
        expression: {
            type: "distance",
            references: ["A", { frame, value: [2, 0, 0], relative: true }],
            radius: 5, source, use, live,
            value: [1, 2, 3],
        },
    }
    const store = createLawStore()
    store.apply(raw)
    const stored = store.lawAt("snap")
    assert.strictEqual(stored.owner, owner)
    assert.strictEqual(stored.source, source)
    assert.strictEqual(stored.expression.source, source)
    assert.strictEqual(stored.expression.use, use)
    assert.strictEqual(stored.expression.live, live)
    assert.strictEqual(stored.expression.references[1].frame, frame, "a frame graph is not cloned or frozen")
    assert.ok(!Object.isFrozen(frame))
    raw.predicate = 99
    raw.endpoints.push("Z")
    raw.expression.radius = 99
    raw.expression.references[0] = "Z"
    raw.expression.value[0] = 9
    assert.equal(stored.predicate, 5)
    assert.deepEqual(stored.endpoints, ["A", "B"])
    assert.equal(stored.expression.radius, 5)
    assert.equal(stored.expression.references[0], "A")
    assert.deepEqual(stored.expression.value, [1, 2, 3])
    assert.ok(Object.isFrozen(stored.expression))
    assert.ok(Object.isFrozen(stored.expression.references[1].value))
})

test("snapshot payload preserves accessor descriptors instead of invoking them", () => {
    let reads = 0
    const refs = ["A", "B"]
    const law = {
        feature: "distance", address: "probe", endpoints: ["A", "B"], scope: "s", frame: null, owner: "o",
        expression: { type: "distance", radius: 5, get references() { reads++; return refs } },
    }
    const store = createLawStore()
    store.apply(law)
    const stored = store.lawAt("probe")
    const desc = Object.getOwnPropertyDescriptor(stored.expression, "references")
    assert.ok(desc.get, "the getter survives canonicalization")
    reads = 0
    assert.deepEqual(stored.expression.references, ["A", "B"])
    assert.equal(reads, 1)
})

test("apply replacement preserves slot; replaceAll same-address moves to the end", () => {
    const store = createLawStore()
    store.apply(rawDistance("a"))
    store.apply(rawDistance("b"))
    store.apply(rawDistance("c"))
    assert.deepEqual(addresses(store), ["a", "b", "c"])
    store.apply(rawDistance("b", "B", "C", 9))
    assert.deepEqual(addresses(store), ["a", "b", "c"], "apply overwrite keeps its slot")
    const installed = store.lawAt("a")
    const next = { ...rawDistance("a"), predicate: 7, expression: { type: "distance", references: ["A", "B"], radius: 7 } }
    assert.equal(store.replaceAll([[installed, next]]), true)
    assert.deepEqual(addresses(store), ["b", "c", "a"], "replaceAll deletes old keys then inserts in pair order")
    assert.equal(store.lawAt("a").predicate, 7)
})

test("replaceAll supports a swap and mixed delete/reinsert", () => {
    const store = createLawStore()
    store.apply(rawDistance("a", "A", "B", 1))
    store.apply(rawDistance("b", "C", "D", 2))
    const oldA = store.lawAt("a"), oldB = store.lawAt("b")
    const swapped = store.replaceAll([
        [oldA, { ...rawDistance("b", "A", "B", 10) }],
        [oldB, { ...rawDistance("a", "C", "D", 20) }],
    ])
    assert.equal(swapped, true)
    assert.deepEqual(addresses(store), ["b", "a"], "next entries are inserted in pair order after deletion")
    assert.equal(store.lawAt("b").predicate, 10)
    assert.equal(store.lawAt("a").predicate, 20)

    store.apply(rawDistance("c", "E", "F", 3))
    const oldB2 = store.lawAt("b")
    assert.equal(store.replaceAll([[oldB2, rawDistance("d", "A", "B", 11)]]), true)
    assert.deepEqual(addresses(store), ["a", "c", "d"], "a mixed delete/reinsert appends the new key")
})

test("replaceAll rejects stale/ABA rows, duplicate old keys, duplicate next keys and collisions atomically", () => {
    const store = createLawStore()
    store.apply(rawDistance("a", "A", "B", 1))
    store.apply(rawDistance("b", "C", "D", 2))
    const stale = store.lawAt("a")
    store.apply(rawDistance("a", "A", "B", 3))
    let changes = 0
    const watched = createLawStore({ onChange: () => { changes++ } })
    watched.apply(rawDistance("a", "A", "B", 1))
    changes = 0
    const watchedStale = { ...rawDistance("a", "A", "B", 9) }
    const v0 = watched.version
    assert.equal(watched.replaceAll([[watchedStale, rawDistance("a", "A", "B", 4)]]), false)
    assert.equal(watched.version, v0)
    assert.equal(changes, 0)
    assert.equal(watched.lawAt("a").predicate, 1)

    assert.equal(store.replaceAll([[stale, rawDistance("a", "A", "B", 4)]]), false, "ABA row identity mismatch rejects")
    const currentA = store.lawAt("a"), currentB = store.lawAt("b")
    const before = store.active()
    const version = store.version
    assert.equal(store.replaceAll([[currentA, rawDistance("x")], [currentA, rawDistance("y")]]), false)
    assert.equal(store.replaceAll([[currentA, rawDistance("x")], [currentB, rawDistance("x")]]), false)
    assert.equal(store.replaceAll([[currentA, rawDistance("b")]]), false, "collision with a surviving key")
    assert.strictEqual(store.active(), before)
    assert.equal(store.version, version)

    store.apply(rawDistance("c", "E", "F", 1))
    const rowA = store.lawAt("a")
    assert.equal(store.replaceAll([[rowA, rawDistance("z", "A", "B", 8)]]), true,
        "a stale-but-unchanged canonical row from an old snapshot still matches")
})

test("applyAll allows duplicate addresses, returns duplicate keys, and keeps B2", () => {
    const store = createLawStore()
    store.apply(rawDistance("base", "X", "Y", 0))
    const keys = store.applyAll([
        rawDistance("dup", "A", "B", 1),
        rawDistance("dup", "A", "B", 2),
        rawDistance("tail", "C", "D", 3),
    ])
    assert.deepEqual(keys, ["dup", "dup", "tail"])
    assert.equal(store.count(), 3)
    assert.deepEqual(addresses(store), ["base", "dup", "tail"])
    assert.equal(store.lawAt("dup").predicate, 2)
})

test("applyAll precomputes before writing; unknown address failure is atomic", () => {
    const store = createLawStore()
    store.apply(rawDistance("keep", "K", "L", 1))
    const before = store.active(), version = store.version
    let changes = 0
    const watched = createLawStore({ onChange: () => changes++ })
    watched.apply(rawDistance("keep", "K", "L", 1))
    changes = 0
    const watchedVersion = watched.version
    assert.throws(() => watched.applyAll([
        rawDistance("new", "A", "B", 2),
        { feature: "mystery", endpoints: ["A"], scope: "s", frame: null, predicate: 1 },
    ]))
    assert.equal(watched.version, watchedVersion)
    assert.equal(changes, 0)
    assert.equal(watched.count(), 1)
    assert.equal(watched.lawAt("keep").predicate, 1)
    assert.strictEqual(store.active(), before)
    assert.equal(store.version, version)
})

test("no-op and failure paths do not bump version or call onChange", () => {
    let changes = 0
    const store = createLawStore({ onChange: () => { changes++ } })
    const v = store.version
    assert.deepEqual(store.applyAll([]), [])
    assert.equal(store.replaceAll([]), true)
    assert.equal(store.clear(), undefined)
    assert.equal(store.retract("missing"), "noop")
    assert.equal(store.retractScope("missing"), "noop")
    assert.equal(store.retractIdentities([]), "noop")
    assert.equal(store.edit("missing", rawDistance("a")), "future")
    assert.equal(store.version, v)
    assert.equal(changes, 0)

    store.apply(rawDistance("a", "A", "B", 1))
    changes = 0
    const v2 = store.version
    assert.equal(store.edit("o", rawDistance("different", "C", "D", 2)), "fresh-play")
    assert.equal(store.version, v2)
    assert.equal(changes, 0)
    assert.equal(store.edit("o", rawDistance("a", "A", "B", 5)), "revised")
    assert.equal(store.version, v2 + 1)
    assert.equal(changes, 1)
})

test("one version increment and one consistent callback per successful batch", () => {
    const seen = []
    const store = createLawStore({
        onChange() {
            seen.push({ version: store.version, count: store.count(), active: store.active(), row: store.lawAt("tail") })
        },
    })
    store.apply(rawDistance("base", "K", "L", 1))
    const v = store.version
    seen.length = 0
    store.applyAll([rawDistance("one", "A", "B", 1), rawDistance("tail", "C", "D", 2)])
    assert.equal(store.version, v + 1)
    assert.equal(seen.length, 1)
    assert.equal(seen[0].version, v + 1)
    assert.equal(seen[0].count, 3)
    assert.ok(seen[0].active.some((law) => law.address === "tail"))
    assert.strictEqual(seen[0].row, store.lawAt("tail"))
    assert.deepEqual(incidentLaws(store, "C"), [store.lawAt("tail")])
})

test("owner index preserves multi-address order after reorder; edit picks first; retract removes all", () => {
    const store = createLawStore()
    const law = (address, a, b) => rawDistance(address, a, b, 1, { owner: "A" })
    store.apply(law("x", "A", "B"))
    store.apply(law("y", "C", "D"))
    assert.equal(store.edit("A", law("x", "A", "B")), "revised", "x is first before reorder")
    const installedX = store.lawAt("x")
    assert.equal(store.replaceAll([[installedX, law("x", "A", "B")]]), true)
    assert.deepEqual(addresses(store), ["y", "x"])
    assert.equal(store.edit("A", law("y", "C", "D")), "revised", "after reorder y is first")
    assert.equal(store.edit("A", law("x", "A", "B")), "fresh-play", "edit acts on the first owned address")
    assert.equal(store.retract("A"), "retracted")
    assert.equal(store.count(), 0)
    assert.equal(store.retract("A"), "noop")
})

test("namesAny keeps the empty sourceIds distinction", () => {
    const framed = (sourceIds) => ({
        feature: "distance", address: `framed-${sourceIds ? "empty" : "absent"}`,
        endpoints: ["A"], scope: "s", frame: null, owner: "o",
        ...(sourceIds ? { sourceIds: [] } : {}),
        expression: { type: "distance", references: ["A", { frame: "F", value: [0, 0, 0] }], radius: 5 },
    })
    const store = createLawStore()
    store.apply(framed(false))
    store.apply(framed(true))
    assert.equal(store.retractIdentity("F"), "retracted")
    assert.equal(store.retractIdentity("F"), "noop")
    assert.ok(store.lawAt("framed-empty"), "explicit empty sourceIds does not fall back to inputFrames")
    assert.equal(store.lawAt("framed-absent"), null)
})

test("endpoint and incidence snapshots isolate old closures and old buckets", () => {
    const store = createLawStore()
    const lawAB = rawDistance("ab", "A", "B", 5)
    const lawCD = rawDistance("cd", "C", "D", 5)
    store.apply(lawAB)
    const epOld = store.endpointSnapshot()
    const incOld = store.incidentSnapshot()
    const lookupOld = componentLookup(store)
    const bucketOld = epOld.get("A")
    assert.equal(bucketOld.length, 1)
    store.apply(lawCD)
    assert.deepEqual(epOld.get("A"), bucketOld)
    assert.equal(epOld.get("C"), undefined)
    assert.equal(incOld.get("C"), undefined)
    assert.equal(lookupOld(["A"]).frames.has("C"), false, "an old lookup stays pinned to its version")
    assert.ok(componentOf(store, ["A"]).frames.has("C") === false)
    const lawBC = rawDistance("bc", "B", "C", 5)
    store.apply(lawBC)
    const lookupNew = componentLookup(store)
    assert.equal(lookupNew(["A"]).frames.has("C"), true)
    assert.equal(lookupOld(["A"]).frames.has("C"), false)
    assert.strictEqual(store.endpointSnapshot().get("A"), bucketOld, "copy-on-write keeps untouched buckets")
    store.apply(rawDistance("ad", "A", "D", 5))
    assert.notStrictEqual(store.endpointSnapshot().get("A"), bucketOld)
    assert.ok(store.endpointSnapshot().get("A").includes(store.lawAt("ab")))
    assert.ok(store.endpointSnapshot().get("A").includes(store.lawAt("ad")))
    assert.strictEqual(epOld.get("A"), bucketOld, "the old snapshot keeps its old bucket after a write")
})

test("incidentLaws is incremental per store and snapshots isolate returned arrays", () => {
    const store = createLawStore()
    store.apply(rawDistance("ab", "A", "B", 1))
    const before = incidentLaws(store, "A")
    assert.equal(before.length, 1)
    store.apply(rawDistance("ac", "A", "C", 2))
    assert.equal(before.length, 1, "old incident array is not mutated")
    const after = incidentLaws(store, "A")
    assert.equal(after.length, 2)
    assert.deepEqual(new Set(after), new Set([store.lawAt("ab"), store.lawAt("ac")]))
})

test("mutable arrays bypass caches; frozen arrays may be cached", () => {
    const lawA = rawDistance("a", "A", "B", 1)
    const lawC = rawDistance("c", "C", "D", 2)
    const list = [lawA]
    assert.deepEqual([...componentOf(list, ["A"]).frames].sort(), ["A", "B"])
    assert.equal(endpointIndex(list).get("C"), undefined)
    assert.deepEqual(incidentLaws(list, "C"), [])
    list.push(lawC)
    assert.equal(endpointIndex(list).get("C")?.[0], lawC)
    assert.deepEqual(incidentLaws(list, "C"), [lawC])

    const frozen = Object.freeze([lawA])
    assert.strictEqual(endpointIndex(frozen), endpointIndex(frozen))
})

test("store queries do not call active() internally", () => {
    const store = createLawStore()
    let activeCalls = 0
    const active = store.active
    store.active = () => { activeCalls++; return active() }
    store.apply(rawDistance("ab", "A", "B", 1))
    store.applyAll([rawDistance("ac", "A", "C", 1), rawDistance("cd", "C", "D", 1)])
    store.replaceAll([[store.lawAt("ab"), rawDistance("ab", "A", "B", 2)]])
    store.edit("o", rawDistance("ab", "A", "B", 3))
    incidentLaws(store, "A")
    store.endpointSnapshot().get("A")
    store.incidentSnapshot().get("A")
    componentOf(store, ["A"])
    componentLookup(store)(["A"])
    store.retract("o")
    assert.equal(activeCalls, 0)
})

test("immutability applies to applyAll, replaceAll and edit", () => {
    const store = createLawStore()
    const first = rawDistance("a", "A", "B", 1)
    store.applyAll([first])
    first.expression.radius = 99
    first.predicate = 99
    assert.equal(store.lawAt("a").predicate, 1)

    const old = store.lawAt("a")
    const next = rawDistance("a", "A", "B", 2)
    assert.equal(store.replaceAll([[old, next]]), true)
    next.expression.radius = 99
    next.predicate = 99
    assert.equal(store.lawAt("a").predicate, 2)

    const edited = rawDistance("a", "A", "B", 3)
    assert.equal(store.edit("o", edited), "revised")
    edited.expression.radius = 99
    edited.predicate = 99
    assert.equal(store.lawAt("a").predicate, 3)
})

test("clear and retract remove from all incremental indexes without stale buckets", () => {
    const store = createLawStore()
    store.apply(rawDistance("ab", "A", "B", 1))
    store.apply(rawDistance("bc", "B", "C", 2))
    store.retractScope("s")
    assert.equal(store.count(), 0)
    assert.equal(store.endpointSnapshot().get("A"), undefined)
    assert.equal(store.incidentSnapshot().get("A"), undefined)
    assert.deepEqual(incidentLaws(store, "A"), [])
    assert.deepEqual([...componentOf(store, ["A"]).frames], ["A"])
    store.apply(rawDistance("cd", "C", "D", 3))
    assert.deepEqual([...componentOf(store, ["C"]).frames].sort(), ["C", "D"])
    store.clear()
    assert.equal(store.count(), 0)
    assert.equal(store.endpointSnapshot().get("C"), undefined)
})


test("frozen array incidence is cached per map, not per id", () => {
    const list = Object.freeze([rawDistance("ab", "A", "B", 1), rawDistance("cd", "C", "D", 2)])
    assert.deepEqual(incidentLaws(list, "A"), [list[0]])
    assert.deepEqual(incidentLaws(list, "C"), [list[1]])
    assert.deepEqual(incidentLaws(list, "missing"), [])
})

test("an unopened snapshot keeps key order through a same-size change and reinsertion", () => {
    const store = createLawStore()
    store.applyAll([rawDistance("ab", 1, 2), rawDistance("bc", 2, 3)])
    const active = store.active()
    const early = [store.endpointSnapshot(), store.incidentSnapshot(), endpointIndex(active)]
    const untouched = store.lawAt("bc")
    store.apply(rawDistance("ab", "1", 2))
    const middle = store.endpointSnapshot()
    store.apply(rawDistance("ab", 1, 2))
    const late = store.incidentSnapshot()
    store.clear()

    for (const view of early) {
        assert.deepEqual([...view.keys()], [1, 2, 3])
        assert.deepEqual([...view.values()], [[active[0]], active, [untouched]])
        assert.equal(view.get("1"), undefined)
    }
    assert.deepEqual([...middle.keys()], [2, 3, "1"])
    assert.deepEqual([...late.keys()], [2, 3, 1])
    assert.equal(late.get(3), early[1].get(3))
    assert.equal(late.get(2)[1], untouched)
    assert.notEqual(late.get(2)[0], active[0])
    assert.equal(store.incidentSnapshot().size, 0)
})

test("changes across adjacent pages and the final partial page cannot rewrite an earlier cut", () => {
    const store = createLawStore()
    const point = (id, value) => rawDistance(String(id), id, id, value)
    const ids = Array.from({ length: 19 }, (_, i) => i)
    store.applyAll(ids.map(id => point(id, 1)))
    const early = store.endpointSnapshot()
    const changed = [4, 5, 18]
    store.applyAll(changed.map(id => point(id, 2)))
    const middle = store.endpointSnapshot()
    store.retractIdentity(4)
    store.apply(point(4, 3))
    const late = store.endpointSnapshot()

    assert.deepEqual([...early.keys()], ids)
    assert.deepEqual([...middle.keys()], ids)
    assert.deepEqual([...late.keys()], [...ids.filter(id => id !== 4), 4])
    for (const id of ids) {
        assert.equal(early.get(id)[0].predicate, 1)
        assert.equal(middle.get(id)[0].predicate, changed.includes(id) ? 2 : 1)
        if (!changed.includes(id)) assert.equal(early.get(id), middle.get(id))
        if (id !== 4) assert.equal(middle.get(id), late.get(id))
    }
    assert.equal(late.get(4)[0].predicate, 3)
})

test("snapshot iteration exposes the read-only view, never a mutable backing map", () => {
    const store = createLawStore()
    store.apply(rawDistance("ab"))
    const view = store.incidentSnapshot()
    const seen = []
    view.forEach(function (bucket, id, index) {
        assert.equal(index, view)
        assert.equal(index.clear, undefined)
        assert.equal(index.get(id), bucket)
        assert.ok(Object.isFrozen(bucket))
        this.push(id)
        store.clear()
    }, seen)
    assert.deepEqual(seen, ["A", "B"])
    assert.equal(view.size, 2)
    assert.equal(view.has("B"), true)
    assert.deepEqual(incidentLaws(store, "B"), [])
})

test("snapshot facades enumerate like a Map and reconstruct historical states", () => {
    const store = createLawStore()
    const empty = store.endpointSnapshot()
    store.apply(rawDistance("ab", "A", "B", 1))
    const one = store.endpointSnapshot()
    store.apply(rawDistance("ac", "A", "C", 2))
    const two = store.endpointSnapshot()
    store.retract("o")
    const gone = store.endpointSnapshot()
    store.apply(rawDistance("ad", "A", "D", 3))
    const readded = store.endpointSnapshot()

    assert.deepEqual([...empty.keys()], [])
    assert.equal(empty.size, 0)
    assert.deepEqual([...one.keys()].sort(), ["A", "B"])
    assert.deepEqual([...two.keys()].sort(), ["A", "B", "C"])
    assert.deepEqual([...gone.keys()], [])
    assert.deepEqual([...readded.keys()].sort(), ["A", "D"])
    assert.deepEqual(one.get("A").map((law) => law.address), ["ab"])
    assert.deepEqual(two.get("A").map((law) => law.address), ["ab", "ac"])
    assert.deepEqual(readded.get("A").map((law) => law.address), ["ad"])
    assert.equal(gone.get("A"), undefined)
    assert.equal(one.has("C"), false)
    assert.equal(two.has("C"), true)
    assert.equal(two.size, 3)
    assert.deepEqual([...one].map(([id]) => id).sort(), ["A", "B"])
    const seen = []
    two.forEach((list, id) => seen.push([id, list.length]))
    assert.deepEqual(seen.sort(), [["A", 2], ["B", 1], ["C", 1]])
})

test("active() snapshots bridge to incremental endpoint and incidence snapshots", () => {
    const store = createLawStore()
    store.apply(rawDistance("ab", "A", "B", 1))
    const oldActive = store.active()
    assert.strictEqual(endpointIndex(oldActive), endpointIndex(oldActive))
    assert.ok(typeof endpointIndex(oldActive).keys === "function")
    const oldLookup = componentLookup(oldActive)
    store.apply(rawDistance("bc", "B", "C", 2))
    assert.equal(oldLookup(["A"]).frames.has("C"), false)
    assert.equal(componentOf(oldActive, ["A"]).frames.has("C"), false)
    assert.deepEqual(incidentLaws(oldActive, "C"), [])
    assert.deepEqual(incidentLaws(store.active(), "C"), [store.lawAt("bc")])
    assert.equal(componentOf(store, ["A"]).frames.has("C"), true)
})
