// Kernel primitives — cell, observable, arena.
// Run with: node --test test/js/kernel/kernel_test.mjs
//
// wound/world_cell_test.mjs pins the world cell's public contract UNCHANGED.
// This file pins the generics themselves, so a drift in the law is local.

import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { createObservable, createAtom } from "../../../assets/js/kernel/observable.js"
import { createCell } from "../../../assets/js/kernel/cell.js"
import { createArena } from "../../../assets/js/kernel/arena.js"
import { attach } from "../../../assets/js/kernel/attach.js"

describe("createObservable — one watch/notify", () => {
    test("watch then notify delivers; unwatch stops delivery", () => {
        const obs = createObservable()
        const seen = []
        const un = obs.watch((x) => seen.push(x))
        obs.notify("a")
        un()
        obs.notify("b")
        assert.deepEqual(seen, ["a"])
    })

    test("unwatch mid-fan retires delivery; no sibling is skipped", () => {
        const obs = createObservable()
        const order = []
        let unB
        obs.watch(() => {
            order.push("a")
            unB()
        })
        unB = obs.watch(() => order.push("b"))
        obs.watch(() => order.push("c"))
        obs.notify()
        assert.deepEqual(order, ["a", "c"], "b was retired mid-fan; c still heard the breath")
    })

    test("a watcher born mid-fan does not hear the breath it was born into", () => {
        const obs = createObservable()
        const heard = []
        obs.watch(() => {
            heard.push("a")
            obs.watch(() => heard.push("late"))
        })
        obs.notify()
        assert.deepEqual(heard, ["a"], "the snapshot is what this buys")
        obs.notify()
        assert.deepEqual(heard, ["a", "a", "late"])
    })

    test("notify carries args; cell-style breath may carry none", () => {
        const obs = createObservable()
        let args
        obs.watch((...a) => { args = a })
        obs.notify()
        assert.deepEqual(args, [])
        obs.notify(1, 2)
        assert.deepEqual(args, [1, 2])
    })
})

describe("createAtom — value over the one observable", () => {
    test("deref / swap / keyed watch", () => {
        const atom = createAtom(1)
        assert.equal(atom.deref(), 1)
        const seen = []
        atom.watch("k", (old, next) => seen.push([old, next]))
        atom.swap((n) => n + 1)
        assert.equal(atom.deref(), 2)
        assert.deepEqual(seen, [[1, 2]])
        atom.unwatch("k")
        atom.swap((n) => n + 1)
        assert.deepEqual(seen, [[1, 2]])
    })

    test("re-watch same key replaces the previous watcher", () => {
        const atom = createAtom(0)
        let a = 0, b = 0
        atom.watch("k", () => a++)
        atom.watch("k", () => b++)
        atom.swap((n) => n + 1)
        assert.equal(a, 0)
        assert.equal(b, 1)
    })

    test("re-watch REPLACES IN PLACE — the key keeps its turn in the fan", () => {
        const atom = createAtom(0)
        const order = []
        atom.watch("first", () => order.push("first"))
        atom.watch("second", () => order.push("second"))
        atom.watch("first", () => order.push("first again"))
        atom.swap((n) => n + 1)
        assert.deepEqual(order, ["first again", "second"],
            "the key is the identity; re-watching must not move it to the back")
    })


    test("an identity swap is not news — watchers do not hear it", () => {
        const held = { n: 1 }
        const atom = createAtom(held)
        const seen = []
        atom.watch("k", (old, next) => seen.push([old, next]))
        assert.equal(atom.swap(() => held), held)
        assert.deepEqual(seen, [])
        const send = atom.swapDeferred(() => held)
        send()
        assert.deepEqual(seen, [])
        atom.swap(() => ({ n: 2 }))
        assert.equal(seen.length, 1)
    })
})

describe("createCell — registry-of-one", () => {
    test("empty cell answers null; register and get round-trip", () => {
        const cell = createCell()
        assert.equal(cell.get(), null)
        const face = { who: () => "me" }
        cell.register(face)
        assert.equal(cell.get(), face)
    })

    test("later mount wins; earlier unregister is a no-op", () => {
        const cell = createCell()
        const first = cell.register({ n: 1 })
        const second = cell.register({ n: 2 })
        first()
        assert.equal(cell.get().n, 2)
        second()
        assert.equal(cell.get(), null)
    })

    test("register and release each breathe once; payload none", () => {
        const cell = createCell()
        const breaths = []
        cell.watch((...args) => breaths.push(args))
        const un = cell.register({})
        un()
        assert.deepEqual(breaths, [[], []], "no payload, ever — the signal law")
    })

    test("registering nothing still hands back an unregister that fires", () => {
        const cell = createCell()
        cell.register({ n: 1 })
        const un = cell.register(undefined)
        assert.equal(cell.get(), null, "nothing displaces the occupant")
        let heard = 0
        cell.watch(() => heard++)
        un()
        assert.equal(heard, 1, "the release breathes — it is not a dead closure")
    })

    test("owner guard: only the live registrant clears the cell", () => {
        const cell = createCell()
        const a = {}
        const b = {}
        const unA = cell.register(a)
        cell.register(b)
        unA()
        assert.equal(cell.get(), b)
    })

    test("a throwing reader cannot veto registration or strand other readers", (t) => {
        const cell = createCell()
        const failure = new Error("reader failed")
        const report = t.mock.method(console, "error", () => {})
        const seen = []
        cell.watch(() => { throw failure })
        cell.watch(() => seen.push(cell.get()))
        const value = {}
        const unregister = cell.register(value)
        unregister()
        assert.deepEqual(seen, [value, null])
        assert.deepEqual(report.mock.calls.map(({ arguments: args }) => args.at(-1)), [failure, failure])
    })

    test("scoped publication is revoked before dependent teardown during a reader's call", () => {
        const cell = createCell()
        const scope = createArena()
        const seen = []
        scope.add(() => seen.push(["terminal teardown", cell.get()]))
        cell.watch(() => {
            if (cell.get()) scope.destroy()
        })
        cell.watch(() => seen.push(["later reader", cell.get()]))

        cell.register("new terminal", scope.add)
        assert.equal(scope.alive, false)
        assert.equal(cell.get(), null)
        assert.deepEqual(seen, [
            ["later reader", null], ["terminal teardown", null], ["later reader", null],
        ])
    })

    test("a dead scope cannot preempt; a reentrant successor survives prior teardown", () => {
        const cell = createCell()
        const prior = createArena()
        const value = {}
        let successor
        const once = cell.watch(() => {
            once()
            successor = cell.register(value)
            prior.destroy()
        })
        const first = cell.register(value, prior.add)
        first()
        assert.equal(cell.get(), value)
        assert.throws(() => cell.register({}, prior.add), /use after destroy/)
        assert.equal(cell.get(), value)
        successor()
        assert.equal(cell.get(), null)
    })

    test("an adoption that retires before publication never displaces an incumbent", () => {
        const cell = createCell()
        const prior = cell.register("incumbent")
        const seen = []
        cell.watch(() => seen.push(cell.get()))
        const release = cell.register("cancelled", (retire) => retire())
        release()
        assert.equal(cell.get(), "incumbent")
        prior()
        assert.deepEqual(seen, [null])
    })
})

describe("createArena — one lifetime, no individual free", () => {
    test("destroy is idempotent", () => {
        const a = createArena()
        a.destroy()
        a.destroy()
        assert.equal(a.alive, false)
    })

    test("cleanups run LIFO — reverse registration order", () => {
        const a = createArena()
        const order = []
        a.add(() => order.push(1))
        a.add(() => order.push(2))
        a.add(() => order.push(3))
        a.destroy()
        assert.deepEqual(order, [3, 2, 1])
    })

    test("child is destroyed before the parent's own cleanups", () => {
        const parent = createArena()
        const order = []
        parent.add(() => order.push("parent"))
        const child = parent.child()
        child.add(() => order.push("child"))
        parent.destroy()
        assert.deepEqual(order, ["child", "parent"])
    })

    test("registering on a destroyed arena throws (zombie-mount case)", () => {
        const a = createArena()
        a.destroy()
        assert.throws(() => a.add(() => {}), /use after destroy/)
        assert.throws(() => a.child(), /use after destroy/)
        assert.throws(() => a.clear(), /use after destroy/)
        assert.throws(() => a.pass(), /use after destroy/)
    })

    test("clear resets without destroying — arena stays alive for reuse", () => {
        const a = createArena()
        const order = []
        a.add(() => order.push("first"))
        a.clear()
        assert.equal(a.alive, true)
        a.add(() => order.push("second"))
        a.destroy()
        assert.deepEqual(order, ["first", "second"])
        assert.equal(a.alive, false)
    })

    test("on() pairs addEventListener with removeEventListener on destroy", () => {
        const a = createArena()
        const calls = []
        const el = {
            addEventListener(type, fn, opts) { calls.push(["add", type, fn, opts]) },
            removeEventListener(type, fn, opts) { calls.push(["rem", type, fn, opts]) },
        }
        const fn = () => {}
        a.on(el, "click", fn, { passive: true })
        assert.equal(calls.length, 1)
        assert.equal(calls[0][0], "add")
        a.destroy()
        assert.equal(calls[1][0], "rem")
        assert.equal(calls[1][2], fn)
        assert.deepEqual(calls[1][3], { passive: true })
    })

    test("nested grandchild dies with parent; order is outside-in of children first", () => {
        const root = createArena()
        const order = []
        root.add(() => order.push("root"))
        const mid = root.child()
        mid.add(() => order.push("mid"))
        const leaf = mid.child()
        leaf.add(() => order.push("leaf"))
        root.destroy()
        // mid.destroy runs before root's cleanups; leaf before mid's.
        assert.deepEqual(order, ["leaf", "mid", "root"])
    })

    test("pass() — take supersedes prior commits; current observes without bumping; destroy kills all", () => {
        const a = createArena()
        const lane = a.pass()
        const initial = lane.current()
        assert.equal(initial(), true)

        const first = lane.take()
        assert.equal(initial(), false, "taking supersedes initial generation")
        assert.equal(first(), true)

        const observer = lane.current()
        assert.equal(first(), true, "current() does not advance the lane")
        assert.equal(observer(), true)

        const second = lane.take()
        assert.equal(first(), false, "stale pass cannot commit")
        assert.equal(observer(), false, "observer of prior generation is voided")
        assert.equal(second(), true)

        a.destroy()
        assert.equal(second(), false, "destroyed arena voids active pass")
        assert.equal(lane.take()(), false, "late take on dead arena yields dead predicate")
        assert.equal(lane.current()(), false, "late current on dead arena yields dead predicate")
    })

    test("pass() — independent lanes do not cancel each other; child arena inherits parent death", () => {
        const parent = createArena()
        const child = parent.child()
        const fold = child.pass()
        const copy = child.pass()

        const onFold = fold.take()
        const foldSeenByCopy = fold.current()
        const onCopy = copy.take()
        assert.equal(onFold(), true, "copy lane does not cancel fold lane")
        assert.equal(foldSeenByCopy() && onCopy(), true)

        const nextCopy = copy.take()
        assert.equal(onCopy(), false, "second copy cancels first copy")
        assert.equal(onFold(), true, "fold remains unaffected")
        assert.equal(foldSeenByCopy() && nextCopy(), true)

        const nextFold = fold.take()
        assert.equal(foldSeenByCopy(), false, "refold voids copy bound to prior fold")
        assert.equal(nextFold(), true)

        parent.destroy()
        assert.equal(nextFold(), false, "parent destroy voids child arena passes")
    })

    test("add() runs duplicate function references in LIFO order", () => {
        const a = createArena()
        let count = 0
        const bump = () => { count += 1 }
        a.add(bump)
        a.add(bump)
        a.destroy()
        assert.equal(count, 2)
    })

    test("raf() self-retires on fire and cancels without firing on destroy", () => {
        const origRaf = globalThis.requestAnimationFrame
        const origCancel = globalThis.cancelAnimationFrame
        let nextId = 1
        const queue = new Map()
        const cancelled = []
        globalThis.requestAnimationFrame = (fn) => {
            const id = nextId++
            queue.set(id, fn)
            return id
        }
        globalThis.cancelAnimationFrame = (id) => {
            cancelled.push(id)
            queue.delete(id)
        }
        try {
            const a = createArena()
            const seen = []
            const first = a.raf((t) => seen.push(["first", t]))
            queue.get(first)(16)
            queue.delete(first)
            assert.deepEqual(seen, [["first", 16]])

            const second = a.raf((t) => seen.push(["second", t]))
            const staleCb = queue.get(second)
            a.destroy()
            assert.deepEqual(cancelled, [second], "fired raf self-retired; only live raf was cancelled")
            staleCb(32)
            assert.deepEqual(seen, [["first", 16]], "destroyed arena never invokes a late raf callback")
        } finally {
            globalThis.requestAnimationFrame = origRaf
            globalThis.cancelAnimationFrame = origCancel
        }
    })

    test("timer() self-retires on fire and cancels without firing on destroy", () => {
        const origSet = globalThis.setTimeout
        const origClear = globalThis.clearTimeout
        let nextId = 1
        const timers = new Map()
        const cleared = []
        globalThis.setTimeout = (fn) => {
            const id = nextId++
            timers.set(id, fn)
            return id
        }
        globalThis.clearTimeout = (id) => {
            cleared.push(id)
            timers.delete(id)
        }
        try {
            const a = createArena()
            const seen = []
            const first = a.timer(() => seen.push("first"), 10)
            timers.get(first)()
            timers.delete(first)

            const second = a.timer(() => seen.push("second"), 10)
            const staleCb = timers.get(second)
            a.destroy()
            assert.deepEqual(cleared, [second], "fired timer self-retired; only live timer was cleared")
            staleCb()
            assert.deepEqual(seen, ["first"], "destroyed arena never invokes a late timer callback")
        } finally {
            globalThis.setTimeout = origSet
            globalThis.clearTimeout = origClear
        }
    })

    test("early child.destroy() detaches from parent without affecting live siblings", () => {
        const parent = createArena()
        const order = []
        const first = parent.child()
        first.add(() => order.push("first"))
        const second = parent.child()
        second.add(() => order.push("second"))

        first.destroy()
        assert.deepEqual(order, ["first"])
        parent.destroy()
        assert.deepEqual(order, ["first", "second"])
    })
})

describe("attach — a claim that lives exactly as long as the occupant", () => {
    test("an empty seat binds nothing; the occupant's arrival binds once", () => {
        const cell = createCell()
        const bound = []
        attach(cell, (o) => { bound.push(o.n) })
        assert.deepEqual(bound, [], "nothing to claim yet")
        cell.register({ n: 1 })
        assert.deepEqual(bound, [1])
    })

    test("a standing occupant is bound immediately, before any breath", () => {
        const cell = createCell()
        cell.register({ n: 1 })
        const bound = []
        attach(cell, (o) => { bound.push(o.n) })
        assert.deepEqual(bound, [1])
    })

    test("a reseating releases the old claim BEFORE binding the new", () => {
        const cell = createCell()
        const log = []
        cell.register({ n: 1 })
        attach(cell, (o) => {
            log.push(`bind ${o.n}`)
            return () => log.push(`release ${o.n}`)
        })
        cell.register({ n: 2 })
        assert.deepEqual(log, ["bind 1", "release 1", "bind 2"],
            "a claim never stacks — the departing one is dropped first")
    })

    test("emptying the seat releases the claim and binds nothing", () => {
        const cell = createCell()
        const log = []
        const un = cell.register({ n: 1 })
        attach(cell, (o) => {
            log.push(`bind ${o.n}`)
            return () => log.push(`release ${o.n}`)
        })
        un()
        assert.deepEqual(log, ["bind 1", "release 1"])
    })

    test("the returned release ends the claim and stops listening", () => {
        const cell = createCell()
        const log = []
        cell.register({ n: 1 })
        const detach = attach(cell, (o) => {
            log.push(`bind ${o.n}`)
            return () => log.push(`release ${o.n}`)
        })
        detach()
        assert.deepEqual(log, ["bind 1", "release 1"])
        cell.register({ n: 2 })
        assert.deepEqual(log, ["bind 1", "release 1"], "a dead attach hears nothing")
        detach()
        assert.deepEqual(log, ["bind 1", "release 1"], "idempotent")
    })

    test("a bind that returns nothing is legal — nothing to give back", () => {
        const cell = createCell()
        let binds = 0
        const detach = attach(cell, () => { binds++ })
        cell.register({})
        cell.register({})
        detach()
        assert.equal(binds, 2)
    })

    test("failure of the eager bind leaves no subscription to bind a later occupant", () => {
        const cell = createCell()
        cell.register("first")
        const seen = []
        assert.throws(() => attach(cell, (value) => {
            seen.push(value)
            if (value === "first") throw new Error("cannot bind")
        }), /cannot bind/)
        cell.register("second")
        assert.deepEqual(seen, ["first"])
    })

    test("scope death during the eager bind cleans the returned claim and unhears the seat", () => {
        const cell = createCell()
        const scope = createArena()
        const seen = []
        cell.register("first")
        attach(cell, (value) => {
            seen.push(value)
            scope.destroy()
            return () => seen.push("release " + value)
        }, scope.add)
        assert.deepEqual(seen, ["first", "release first"])
        cell.register("second")
        assert.deepEqual(seen, ["first", "release first"])
    })
})

describe("ownership — one incarnation per seat, one claim per occupant", () => {
    test("re-registering the SAME occupant seats a new owner", () => {
        const cell = createCell()
        const a = {}
        const unFirst = cell.register(a)
        const unSecond = cell.register(a)
        unFirst()
        assert.equal(cell.get(), a, "the first unregister must not evict the second seat")
        unSecond()
        assert.equal(cell.get(), null)
    })

    test("a bind that reseats mid-claim loses the seat; its release runs on the spot", () => {
        const cell = createCell()
        const log = []
        let reentered = false
        cell.register({ n: 1 })
        const detach = attach(cell, (o) => {
            log.push(`bind ${o.n}`)
            if (!reentered) {
                reentered = true
                cell.register({ n: 2 })   // a synchronous reseating during the claim
            }
            return () => log.push(`release ${o.n}`)
        })
        assert.deepEqual(log, ["bind 1", "bind 2", "release 1"],
            "the stale claim is released at once — never left live")
        detach()
        assert.equal(log.at(-1), "release 2", "exactly the winning claim is released at the end")
    })
})

describe("arena — death first, siblings never stranded", () => {
    test("one throwing cleanup never strands its siblings", () => {
        const a = createArena()
        const ran = []
        a.add(() => ran.push("first"))
        a.add(() => { throw new Error("boom") })
        a.add(() => ran.push("third"))
        a.destroy()
        assert.deepEqual(ran, ["third", "first"], "LIFO, all of it, despite the boom")
    })

    test("a throwing cleanup leaves the arena DEAD — never half-alive", () => {
        const a = createArena()
        a.add(() => { throw new Error("boom") })
        a.destroy()
        assert.equal(a.alive, false)
        assert.throws(() => a.add(() => {}), /use after destroy/)
    })
})

describe("incarnation — the subscription, not the function (O2)", () => {
    test("re-registering the same callback mid-fan is a BIRTH — it waits", () => {
        const obs = createObservable()
        const seen = []
        let unA = null, unB = null
        const a = () => {
            seen.push("a")
            unA()
            unB()
            obs.watch(b)   // same fn — a NEW installation, born mid-fan
        }
        const b = () => seen.push("b")
        unA = obs.watch(a)
        unB = obs.watch(b)
        obs.notify()
        assert.deepEqual(seen, ["a"], "the fresh installation waits for the next breath")
        obs.notify()
        assert.deepEqual(seen, ["a", "b"], "and hears the next one")
    })

    test("a stale unsubscribe cannot kill a newer installation of the same fn", () => {
        const obs = createObservable()
        const heard = []
        const b = () => heard.push("b")
        const unFirst = obs.watch(b)
        unFirst()
        const unSecond = obs.watch(b)
        unFirst()   // stale — fires again
        obs.notify()
        assert.deepEqual(heard, ["b"], "the stale unsubscribe removed nothing")
        unSecond()
        obs.notify()
        assert.deepEqual(heard, ["b"], "and the live one still holds")
    })

    test("each installation hears once — a doubled watch is two subscriptions", () => {
        const obs = createObservable()
        let heard = 0
        const b = () => heard++
        obs.watch(b)
        obs.watch(b)
        obs.notify()
        assert.equal(heard, 2, "duplicate installations are the declared policy")
    })

    test("detach during the claim kills it on the spot — the release runs", () => {
        const cell = createCell()
        const log = []
        let detach = null
        let armed = false
        cell.register({ n: 1 })
        detach = attach(cell, (o) => {
            log.push(`bind ${o.n}`)
            if (armed) detach() // a later claim's own bind tears the attach down
            armed = true
            return () => log.push(`release ${o.n}`)
        })
        cell.register({ n: 2 })
        assert.deepEqual(log, ["bind 1", "release 1", "bind 2", "release 2"],
            "a dead attach installs nothing and leaks nothing")
    })

    test("a release that reseats never lets the outer call bind", () => {
        const cell = createCell()
        const log = []
        let reentered = false
        cell.register({ n: 1 })
        attach(cell, (o) => {
            log.push(`bind ${o.n}`)
            return () => {
                log.push(`release ${o.n}`)
                if (!reentered) {
                    reentered = true
                    cell.register({ n: 2 }) // reseat DURING the release
                }
            }
        })
        cell.register({ n: 3 })
        assert.deepEqual(log, ["bind 1", "release 1", "bind 2"],
            "only the nested claim binds — the outer never stacks a second")
    })
})
