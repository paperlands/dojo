import { test } from "node:test"
import assert from "node:assert/strict"
import { createGhostLease } from "../../../assets/js/turtling/ghost_lease.js"
import { createGhostLedger } from "../../../assets/js/turtling/ghost_ledger.js"
import { staticPointEpoch } from "../../../assets/js/turtling/epoch.js"

const specAt = x => ({
    epoch: staticPointEpoch([x, 0, 0]),
    voice: "hold",
    pick: null,
    mode: "detached",
    origin: "witness",
})

test("createGhostLease refuses invalid group names and tolerates unmounted schedulers", () => {
    assert.throws(() => createGhostLease({}, ""), TypeError)
    assert.throws(() => createGhostLease({}, null), TypeError)

    const lease = createGhostLease({ scheduler: null }, "witness")
    assert.deepEqual(lease.publish("s1", [specAt(1)]), [])
    assert.equal(lease.isResident(), false)
    lease.clear()
    lease.dispose()
})

test("createGhostLease checks exact ID residency, handles partial clears, swaps, and scheduler switches", () => {
    let scheduler = { ghosts: createGhostLedger() }
    const turtle = { get scheduler() { return scheduler } }
    const lease = createGhostLease(turtle, "proposal")

    const ids1 = lease.publish("sig-a", [specAt(0), specAt(10)])
    assert.equal(ids1.length, 2)
    assert.equal(lease.isResident(), true)
    const rev0 = scheduler.ghosts.revision

    const idsAgain = lease.publish("sig-a", [specAt(0), specAt(10)])
    assert.deepEqual(idsAgain, ids1)
    assert.equal(scheduler.ghosts.revision, rev0, "identical resident publish causes zero ledger churn")

    scheduler.ghosts.dismiss(ids1[0])
    assert.equal(lease.isResident(), false, "partial external dismissal breaks residency")
    scheduler.ghosts.add({ ...specAt(99), group: "proposal" })
    assert.equal(scheduler.ghosts.byGroup("proposal").length, 2)
    assert.equal(lease.isResident(), false, "same count with foreign ghost ID still fails residency")

    const ids2 = lease.publish("sig-a", [specAt(0), specAt(10)])
    assert.equal(lease.isResident(), true)
    assert.notDeepEqual(ids2, ids1)

    const s1 = scheduler
    const s2 = { ghosts: createGhostLedger() }
    scheduler = s2
    assert.equal(lease.isResident(), false)
    const ids3 = lease.publish("sig-a", [specAt(0), specAt(10)])
    assert.equal(s1.ghosts.hasGroup("proposal"), false, "old scheduler group cleared on swap")
    assert.equal(s2.ghosts.byGroup("proposal").length, 2)
    assert.equal(ids3.length, 2)

    lease.dispose()
    assert.equal(s2.ghosts.hasGroup("proposal"), false)
    assert.deepEqual(lease.publish("sig-b", [specAt(5)]), [], "disposed lease never resurrects ghosts")
})

test("createGhostLease survives re-entrant publish inside ledger watcher during clear and dispose", () => {
    const ghosts = createGhostLedger()
    const turtle = { scheduler: { ghosts } }
    const lease = createGhostLease(turtle, "witness")

    lease.publish("sig-1", [specAt(1)])
    let triggered = false
    ghosts.watch(() => {
        if (triggered) return
        triggered = true
        lease.publish("sig-reentrant", [specAt(2)])
    })

    lease.dispose()
    assert.equal(ghosts.hasGroup("witness"), false, "watcher fired during dispose cannot resurrect ghosts")
})

test("createGhostLease lets newer re-entrant publish, clear, or dispose win during replacement and multi-spec add", () => {
    {
        const ghosts = createGhostLedger()
        const lease = createGhostLease({ scheduler: { ghosts } }, "proposal")
        lease.publish("sig-a", [specAt(1)])

        let innerIds = null
        let armed = true
        const unwatch = ghosts.watch(() => {
            if (!armed) return
            armed = false
            innerIds = lease.publish("sig-c", [specAt(3)])
        })

        const outerIds = lease.publish("sig-b", [specAt(2)])
        unwatch()
        assert.deepEqual(outerIds, [], "superseded outer publish aborts without overwriting newer intent")
        assert.equal(innerIds.length, 1)
        assert.deepEqual(ghosts.byGroup("proposal"), innerIds, "no orphaned ghost from superseded publish")
        assert.equal(lease.isResident(), true)
    }

    {
        const ghosts = createGhostLedger()
        const lease = createGhostLease({ scheduler: { ghosts } }, "proposal")
        lease.publish("sig-a", [specAt(1)])

        let armed = true
        const unwatch = ghosts.watch(() => {
            if (!armed) return
            armed = false
            lease.clear()
        })

        const outerIds = lease.publish("sig-b", [specAt(2)])
        unwatch()
        assert.deepEqual(outerIds, [])
        assert.equal(ghosts.hasGroup("proposal"), false, "re-entrant clear during replacement cancels outer publish")
        assert.equal(lease.isResident(), false)
    }

    {
        const ghosts = createGhostLedger()
        const lease = createGhostLease({ scheduler: { ghosts } }, "proposal")
        lease.publish("sig-a", [specAt(1)])

        let armed = true
        const unwatch = ghosts.watch(() => {
            if (!armed) return
            armed = false
            lease.dispose()
        })

        const outerIds = lease.publish("sig-b", [specAt(2)])
        unwatch()
        assert.deepEqual(outerIds, [])
        assert.equal(ghosts.hasGroup("proposal"), false, "re-entrant dispose during replacement leaves lease clean")
        assert.equal(lease.isResident(), false)
    }

    {
        const ghosts = createGhostLedger()
        const lease = createGhostLease({ scheduler: { ghosts } }, "proposal")
        let innerIds = null
        let armed = true
        const unwatch = ghosts.watch(() => {
            if (!armed) return
            armed = false
            innerIds = lease.publish("sig-c", [specAt(9)])
        })

        const outerIds = lease.publish("sig-multi", [specAt(1), specAt(2)])
        unwatch()
        assert.deepEqual(outerIds, [], "watcher superseding mid-add aborts remaining specs")
        assert.equal(innerIds.length, 1)
        assert.deepEqual(ghosts.byGroup("proposal"), innerIds)
        assert.equal(lease.isResident(), true)
    }
})

test("createGhostLease rolls back partial batch add failure without clobbering a superseding owner", () => {
    {
        const ghosts = createGhostLedger()
        const lease = createGhostLease({ scheduler: { ghosts } }, "proposal")
        assert.throws(() => lease.publish("pair", [specAt(1), {}]))
        assert.deepEqual(ghosts.byGroup("proposal"), [], "partial batch failure must roll back earlier specs")
        assert.equal(lease.isResident(), false, "rolled-back batch must not report resident")
    }

    {
        const ghosts = createGhostLedger()
        const lease = createGhostLease({ scheduler: { ghosts } }, "proposal")
        let innerIds = null
        let armed = true
        const unwatch = ghosts.watch(() => {
            if (!armed) return
            armed = false
            innerIds = lease.publish("sig-c", [specAt(9)])
            throw new Error("watcher boom after superseding")
        })

        assert.throws(() => lease.publish("pair", [specAt(1), specAt(2)]), /watcher boom/)
        unwatch()
        assert.equal(innerIds.length, 1)
        assert.deepEqual(ghosts.byGroup("proposal"), innerIds, "rollback must preserve superseding owner")
        assert.equal(lease.isResident(), true)
    }
})
