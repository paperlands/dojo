// Real outer lifecycle + outer.mount over mocked ports: the switch/draft seam
// no helper sees. Events go through makeShellHook's acquire/arrive path.

import { registerHooks } from "node:module"
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { openWatch, step } from "../../../assets/js/editor/watch-law.js"

const noop = () => {}
const stops = () => noop
const listeners = []
// The port tests own the world's identity and its breath; everything else sees null.
let currentWorld = null
const wakes = []
let toggleFollow
const attends = []
const peerMarks = []
const pushes = []
const forks = []
const reaches = []
const follows = []
// The address bar is a fact store: the harness reads it as a Map.
const bar = new Map()
const link = {
    read: (key) => (bar.has(key) ? bar.get(key) : null),
    carry: (key, value) => {
        const held = bar.has(key) ? bar.get(key) : null
        if (value == null ? held == null : held === String(value)) return
        if (value == null) bar.delete(key)
        else bar.set(key, String(value))
    },
    address: () => "",
}

function makeArena() {
    return {
        alive: true,
        add: noop,
        on: (...args) => listeners.push(args),
        child: () => makeArena(),
        destroy: noop,
    }
}

const mock = {
    scene: { attend: (...args) => attends.push(args), observe: noop, claim: noop, restore: noop, remove: noop, sub: stops, fork: (payload) => forks.push(payload) },
    temporal: { quiet: (fn) => Object.assign(fn, { cancel: noop }) },
    printAST: () => "",
    mountReach: (_view, options) => { reaches.push(options); return { cleanup: noop, reset: noop, pause: noop } },
    setPeerCell: (_view, line) => peerMarks.push(line),
    follow: (...args) => follows.push(args),
    haltFollow: noop,
    mountChase: (_view, options) => { toggleFollow = options.onToggle; return { cleanup: noop, stir: noop, update: noop } },
    openWatch,
    step,
    mountDiagnosticsInk: stops,
    verdict: () => ({ state: "ok" }),
    seatHealth: () => () => ({}),
    readWounds: () => ({ release: noop, read: () => [], watch: stops, changed: noop }),
    world: () => currentWorld,
    watchWorld: (fn) => { wakes.push(fn); return stops() },
    OUTERSHELL: "outershell",
    mountSun: () => ({ release: noop, tick: noop }),
    nerve: () => null,
    nerveSeat: {},
    listeners: { theme: () => ({ mount: stops }) },
    register: stops,
    createArena: makeArena,
    attach: stops,
    safePush: (_hook, name, payload) => pushes.push([name, payload]),
    dispatchPhx: (name, detail) => globalThis.__outerDispatch?.(name, detail),
    isKeepAddress: addr => /^\/keeps\/[a-f0-9]{64}$/.test(addr),
}

const exportsByFile = {
    "/bridged.js": ["scene"],
    "/utils/temporal.js": ["temporal"],
    "/turtling/parse.js": ["printAST"],
    "/editor/reach.js": ["mountReach"],
    "/editor/code-cell-activation.js": ["setPeerCell"],
    "/editor/peer-attention.js": ["follow", "haltFollow", "mountChase"],
    "/editor/watch-law.js": ["openWatch", "step"],
    "/editor/diagnostics.js": ["mountDiagnosticsInk"],
    "/weave/queries.js": ["verdict"],
    "/weave/seat-health.js": ["seatHealth"],
    "/weave/wounds.js": ["readWounds"],
    "/weave/world.js": ["world", "watchWorld"],
    "/weave/page.js": ["OUTERSHELL"],
    "/nerve/sun.js": ["mountSun"],
    "/hooks/nerve.js": ["nerve", "nerveSeat"],
    "/shell/core.js": ["listeners"],
    "/shell/outer-shell-payload.js": ["dispatchPhx", "isKeepAddress"],
    "/kernel/arena.js": ["createArena"],
    "/kernel/attach.js": ["attach"],
    "/adapter.js": ["safePush"],
    "/assets/js/link.js": ["link"],
}

registerHooks({
    load(url, context, nextLoad) {
        for (const [suffix, names] of Object.entries(exportsByFile)) {
            if (url.endsWith(suffix)) {
                return {
                    format: "module",
                    shortCircuit: true,
                    source: names.map((n) => `export const ${n} = globalThis.__outerMountMocks.${n};`).join("\n"),
                }
            }
        }
        return nextLoad(url, context)
    },
})

globalThis.__outerMountMocks = { ...mock, link }
const { outer } = await import("../../../assets/js/hooks/shell/outer.js")
const { makeShellHook } = await import("../../../assets/js/hooks/shell/lifecycle.js")

globalThis.document = { getElementById: () => null }

const A = "class:shell:PaperLand:wren"
const B = "class:shell:PaperLand:fox"

let text = ""
let drafting = false

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

async function mount({ deferBoot = false } = {}) {
    text = ""
    drafting = false
    listeners.length = 0
    pushes.length = 0
    forks.length = 0
    reaches.length = 0
    follows.length = 0
    attends.length = 0
    peerMarks.length = 0
    bar.clear()
    const selectionStatus = { dataset: {}, querySelector: () => null }
    const forkButton = { disabled: true }
    globalThis.document = {
        getElementById: (id) => ({
            "outer-selection-status": selectionStatus,
            "outer-fork": forkButton,
        })[id] ?? null,
    }

    const term = {
        outer: noop,
        drafting: () => drafting,
        shell: {
            dom: {},
            scrollDOM: {},
            state: {
                selection: { main: { head: 0 } },
                doc: { lineAt: () => ({ number: 1 }), lines: 4 },
            },
        },
        bridge: { sub: stops },
        getValue: () => text,
        changeouter: (s) => {
            if (!drafting) text = s
        },
        beginDraft: () => {
            drafting = true
        },
        endDraft: () => {
            drafting = false
        },
        streamOrigin: noop,
    }

    const handlers = {}
    const requests = []
    const env = { dataset: {} }

    let releaseBoot
    const bootReady = deferBoot
        ? new Promise((resolve) => { releaseBoot = resolve })
        : Promise.resolve({ term, cm6: {} })
    const hook = makeShellHook({
        boot: () => bootReady,
        surfaces: { outershell: outer },
    })

    hook.el = {
        dataset: { target: "outershell" },
        closest: (selector) => (selector === "#outerenv" ? env : null),
    }
    hook.handleEvent = (name, callback) => {
        handlers[name] = callback
    }
    hook.pushEvent = (name, payload) => {
        let resolve
        let reject
        const promise = new Promise((res, rej) => {
            resolve = res
            reject = rej
        })
        requests.push({ name, payload, promise, resolve, reject })
        return promise
    }

    hook.mounted()
    await tick()

    const fire = (name, payload) => handlers[name]?.(payload)
    globalThis.__outerDispatch = fire

    const payloadFor = (addr, source, view = "watch", draft_live = true) => ({
        addr,
        origin_name: addr,
        view,
        draft_live,
        source,
        diagnostics: [],
    })

    const see = (addr, source, view = "watch", draft_live = true) =>
        fire("seeOuterShell", payloadFor(addr, source, view, draft_live))

    // Real local departure: open the exact envelope, then dispatch it through
    // the lifecycle. The correlated seeWeave request is the only ack.
    const seeLocal = (addr, source, view = "watch", draft_live = true) => {
        const payload = payloadFor(addr, source, view, draft_live)
        const token = hook.selection.open(payload)
        fire("seeOuterShell", payload)
        return token
    }

    const intent = (addr, view = "watch", draft_live = true, follow_peer = true) =>
        fire("outerIntent", { addr, view, draft_live, follow_peer })

    // A true user peer click: the raw outerSelect command, never a server intent.
    const selectPeer = (addr) =>
        fire("outerSelect", { addr, view: "watch", draft_live: true, follow_peer: true })

    const keydown = listeners.find(([, name, , capture]) => name === "keydown" && capture === true)?.[2]

    const press = (key) => {
        const event = {
            key,
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            prevented: false,
            preventDefault() {
                this.prevented = true
            },
        }
        keydown(event)
        return event
    }

    const close = (local = true) => fire("outerClose", local ? { local: true } : {})

    const resolveRequest = (name, reply) => {
        const request = [...requests].reverse().find((entry) => entry.name === name)
        assert.ok(request, `no ${name} request`)
        request.resolve(reply)
        return request
    }

    const boot = async () => {
        releaseBoot?.({ term, cm6: {} })
        await tick()
    }

    const clickFork = () => {
        const onClick = listeners.find(([el, name]) => el === hook.el && name === "click")?.[2]
        onClick?.({ target: { closest: () => forkButton } })
    }
    const takeAttention = () => {
        const onHand = listeners.find(([el, name]) => el === env && name === "mousedown")?.[2]
        onHand?.({ type: "mousedown", target: { closest: () => null } })
    }
    return {
        hook,
        env,
        selectionStatus,
        forkButton,
        clickFork,
        takeAttention,
        readerHasAttention: () => reaches[0].gate(),
        boot,
        surface: hook.surface,
        selection: hook.selection,
        requests,
        fire,
        press,
        see,
        seeLocal,
        intent,
        selectPeer,
        close,
        bar,
        resolveRequest,
        tick,
    }
}

describe("the address bar holds the fact, not the step", () => {
    test("a keep names itself in the bar; a hand clears it", async () => {
        const shell = await mount()
        const keep = "/keeps/" + "a".repeat(64)

        shell.see(keep, "fw 1")
        assert.equal(shell.bar.get("addr"), keep)

        // A hand is presence, not an address: the word leaves the bar.
        shell.selectPeer(A)
        shell.resolveRequest("restoreShell", { addr: A, view: "watch", draft_live: true, follow_peer: true })
        await shell.tick()
        shell.see(A, "fw 1")
        assert.equal(shell.bar.has("addr"), false)
    })

    test("closing takes the name out of the bar", async () => {
        const shell = await mount()
        const keep = "/keeps/" + "b".repeat(64)

        shell.see(keep, "fw 1")
        assert.equal(shell.bar.get("addr"), keep)

        shell.close()
        assert.equal(shell.bar.has("addr"), false)
    })
})

describe("explicit switch: displayed code is not yet the selected document", () => {
    test("waiting code is labelled and cannot be forked under the next peer", async () => {
        const shell = await mount()
        assert.equal(shell.env.dataset.outerSelection, "closed")
        assert.equal(shell.forkButton.disabled, true)

        shell.see(A, "fw 10")
        assert.equal(shell.env.dataset.outerSelection, "ready")
        assert.equal(shell.forkButton.disabled, false)
        shell.selectPeer(B)
        assert.equal(text, "fw 10")
        assert.equal(shell.env.dataset.outerSelection, "waiting")
        assert.equal(shell.selectionStatus.dataset.state, "waiting")
        assert.equal(shell.forkButton.disabled, true)
        shell.clickFork()
        assert.deepEqual(forks, [])

        shell.resolveRequest("restoreShell", { addr: B, view: "watch", draft_live: true, follow_peer: true })
        await shell.tick()
        shell.see(B, "fw 20")
        assert.equal(shell.env.dataset.outerSelection, "ready")
        assert.equal(shell.selectionStatus.dataset.state, "ready")
        assert.equal(shell.forkButton.disabled, false)
        shell.clickFork()
        assert.equal(forks[0].addr, B)
        assert.equal(forks[0].source, "fw 20")

        shell.close()
        assert.equal(shell.env.dataset.outerSelection, "closed")
        assert.equal(shell.selectionStatus.dataset.state, "closed")
        assert.equal(shell.forkButton.disabled, true)
    })

    test("peer-update consent does not take or return local user attention", async () => {
        currentWorld = { attentionAt: () => "outershell" }
        try {
            const shell = await mount()
            shell.see(A, "fw 10")
            shell.fire("outerAttend", { addr: A, attend: { line: 1 } })
            toggleFollow()
            assert.equal(shell.readerHasAttention(), false)
            shell.intent(A, "watch", true, false)
            assert.equal(shell.readerHasAttention(), false)
            shell.takeAttention()
            assert.equal(shell.readerHasAttention(), true)
            shell.intent(A, "watch", true, true)
            assert.equal(shell.readerHasAttention(), true)
        } finally { currentWorld = null }
    })

    test("following is explicit; the peer can move a mark in the background but never the viewport", async () => {
        let place = "coreshell"
        currentWorld = { attentionAt: () => place }
        try {
            const shell = await mount()
            shell.see(A, "fw 10\nfw 20\nfw 30\nfw 40")
            const line = n => shell.fire("outerAttend", { addr: A, attend: { line: n } })
            line(1)
            assert.equal(peerMarks.at(-1), 1)
            assert.deepEqual(follows, [])
            assert.deepEqual(attends, [])

            toggleFollow()
            assert.deepEqual(attends.at(-1), [A, 1, { place: "outershell", witness: "self", claim: null }])
            place = "outershell"
            wakes.at(-1)()
            line(2)
            assert.deepEqual(attends.at(-1), [A, 2, { place: "outershell", witness: "peer", claim: null }])
            assert.deepEqual(follows.map(([, n]) => n), [1, 2])

            place = "coreshell"
            wakes.at(-1)()
            line(3)
            place = "outershell"
            wakes.at(-1)()
            line(4)
            assert.equal(peerMarks.at(-1), 4)
            assert.deepEqual(follows.map(([, n]) => n), [1, 2], "returning does not silently follow")
            assert.equal(shell.readerHasAttention(), true)
            toggleFollow()
            assert.equal(follows.at(-1)[1], 4)
        } finally {
            currentWorld = null
            wakes.length = 0
        }
    })
    test("a pending selection rejects a key without entering a draft", async () => {
        const { press, see, selectPeer, resolveRequest, tick: wait } = await mount()
        see(A, "fw 10")

        selectPeer(B)

        const event = press("9")
        assert.equal(event.prevented, true, "ghost A must not receive the edit intent")
        assert.equal(drafting, false)
        assert.deepEqual(pushes, [], "no subjectless draft is pushed")
        assert.equal(text, "fw 10", "ghost A is unchanged")

        resolveRequest("restoreShell", { addr: B, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        see(B, "fw 20")
        assert.equal(text, "fw 20", "B lands and replaces the ghost")
        assert.equal(drafting, false)
    })

    test("a key that beats the intent is retired by the matching re-assert", async () => {
        const { press, see, selectPeer, resolveRequest, tick: wait } = await mount()
        see(A, "fw 10")

        const event = press("9")
        assert.equal(event.prevented, false)
        assert.equal(drafting, true)
        assert.deepEqual(pushes, [["outerDraft", { addr: A }]])
        text = "9fw 10"

        selectPeer(B)
        assert.equal(drafting, false)

        resolveRequest("restoreShell", { addr: B, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        see(B, "fw 20")
        assert.equal(text, "fw 20")
        assert.equal(drafting, false)
    })

    test("an explicit switch to a different peer retires the draft", async () => {
        const { press, see, selectPeer, resolveRequest, tick: wait } = await mount()
        see(A, "fw 10")
        press("9")
        text = "9fw 10"

        selectPeer(B)
        resolveRequest("restoreShell", { addr: B, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        see(B, "fw 20")
        assert.equal(drafting, false)
        assert.equal(text, "fw 20")
    })
})

describe("a keep opens through the hand's door, at its beginning", () => {
    const KEEP = "/keeps/" + "a".repeat(64)

    test("a keep lands on line 1 without inventing attention", async () => {
        const shell = await mount()
        shell.see(KEEP, "fw 10")
        assert.equal(text, "fw 10")
        assert.equal(follows.length, 1, "one landing per arrival")
        assert.equal(follows[0][1], 1)
        assert.deepEqual(attends, [], "the arrival is not a reader gesture")
        shell.fire("outerAttend", { addr: KEEP, attend: { line: 1 } })
        assert.deepEqual(peerMarks, [null], "a saved document has no live peer marker")
        assert.equal(attends.length, 0)
    })

    test("a repeated push of the same keep keeps the reader's place", async () => {
        const shell = await mount()
        shell.see(KEEP, "fw 10")
        shell.see(KEEP, "fw 10")
        assert.equal(follows.length, 1, "opening is the arrival, not every push")
        assert.equal(attends.length, 0)
    })

    test("a hand without a line is not invented one", async () => {
        const shell = await mount()
        shell.see(A, "fw 10")
        assert.deepEqual(follows, [], "no attend, no movement — the peer line owns it")
        assert.deepEqual(attends, [], "and nothing is claimed on their behalf")
    })
})

describe("matching refresh, reconnect, and local weave open preserve a live draft", () => {
    test("a repeated matching outerIntent keeps the draft", async () => {
        const { press, see, intent } = await mount()
        see(A, "fw 10")
        intent(A)
        press("9")
        text = "9fw 10"
        assert.equal(drafting, true)

        intent(A, "draft", true, true)
        assert.equal(drafting, true)
        assert.equal(text, "9fw 10")
    })

    test("a same-address document refresh preserves the draft", async () => {
        const { press, see, intent } = await mount()
        see(A, "fw 10")
        intent(A)
        press("9")
        text = "9fw 10"

        see(A, "fw 10", "watch", true)
        assert.equal(drafting, true)
        assert.equal(text, "9fw 10")
    })

    test("an invalid restore reply keeps the pending selection", async () => {
        const { hook, see, intent, requests, selection, tick: wait } = await mount()
        see(A, "fw 10")
        intent(A)

        const latest = () => [...requests].reverse().find((entry) => entry.name === "restoreShell")
        const valid = { addr: A, view: "draft", draft_live: true, follow_peer: true }

        hook.reconnected()
        latest().resolve(undefined)
        await wait()
        assert.ok(selection.pending(), "silence keeps protection")

        hook.reconnected()
        latest().resolve({ ...valid, addr: B })
        await wait()
        assert.ok(selection.pending(), "wrong address keeps protection")

        hook.reconnected()
        latest().resolve(valid)
        await wait()
        assert.equal(selection.pending(), null)
    })

    test("reconnected() restores the same address with a correlated request", async () => {
        const { hook, press, see, intent, requests, selection, tick: wait } = await mount()
        see(A, "fw 10")
        intent(A)
        press("9")
        text = "9fw 10"

        hook.reconnected()

        const request = [...requests].reverse().find((entry) => entry.name === "restoreShell")
        assert.ok(request, "reconnect sends a correlated restoreShell")
        assert.equal(request.payload.addr, A)
        assert.equal(request.payload.view, "draft")
        assert.equal(request.payload.draft_live, true)
        assert.ok(selection.pending(), "reconnect holds a new pending incarnation")

        request.resolve({ addr: A, view: "draft", draft_live: true, follow_peer: true })
        await wait()

        assert.equal(selection.pending(), null)
        assert.equal(drafting, true)
        assert.equal(text, "9fw 10")
    })

    test("a reconnect during boot restores newest local B, never retired A", async () => {
        const { hook, requests, seeLocal, boot, selection, tick: wait } =
            await mount({ deferBoot: true })

        seeLocal(A, "fw A")
        seeLocal(B, "fw B")
        hook.reconnected()

        assert.equal(hook.surface, null, "reconnect is queued while boot is pending")
        await boot()

        const restores = requests.filter((entry) => entry.name === "restoreShell")
        assert.equal(restores.length, 1, "reconnect asks once")
        assert.equal(restores[0].payload.addr, B, "newest local descriptor wins")
        assert.equal(
            restores.some((entry) => entry.payload.addr === A),
            false,
            "retired historical A is never restored",
        )
        assert.equal(text, "fw B")
        assert.equal(selection.pending()?.addr, B)
        await wait()
    })

describe("cross-origin local weave open vs a delayed server intent", () => {
    test("a stale server B descriptor must not retire a newer local A draft", async () => {
        const { press, see, seeLocal, intent, selection } = await mount()

        // B seeTurtle was requested; the client already displays B.
        see(B, "fw 20")
        intent(B)

        // The client-local library open A is newer than the B request and is
        // immediately editable (lvdx-5). The server has not processed it yet.
        const token = seeLocal(A, "lib 10")
        const event = press("9")
        assert.equal(event.prevented, false, "local A is a real selection, not a ghost")
        assert.equal(drafting, true)
        assert.deepEqual(pushes, [["outerDraft", { addr: A }]])
        text = "9lib 10"

        // A delayed outerIntent B arrives before the server acks seeWeave A.
        intent(B)
        assert.equal(drafting, true, "stale B must not retire the newer local A draft")
        assert.equal(text, "9lib 10")
        assert.equal(selection.pending(), token)

        // Only the correlated completion clears this exact incarnation.
        assert.equal(selection.ack(token), true)
        assert.equal(drafting, true)
        assert.equal(text, "9lib 10")
    })

    test("an old A acknowledgement cannot clear a newer A and let stale B retire it", async () => {
        const { press, see, seeLocal, intent, selection } = await mount()

        see(B, "fw 20")
        intent(B)

        const first = seeLocal(A, "lib 1")
        press("9")
        text = "9lib 1"

        const second = seeLocal(A, "lib 2")
        assert.equal(drafting, true)
        assert.equal(text, "9lib 1")

        // Delayed completion for A1 must not clear A2.
        assert.equal(selection.ack(first), false)
        intent(B)
        assert.equal(drafting, true, "older A ack + stale B must not retire the newer A draft")
        assert.equal(text, "9lib 1")

        assert.equal(selection.ack(second), true)
        assert.equal(drafting, true)
        assert.equal(text, "9lib 1")
    })
})

describe("local close is one correlated request with a close fence", () => {
    test("local close departs before deferred boot; ordered ACK then B wins", async () => {
        const { hook, requests, see, seeLocal, selectPeer, resolveRequest, close, boot, selection, tick: wait } =
            await mount({ deferBoot: true })

        seeLocal(A, "fw A")
        close()

        const closes = requests.filter((entry) => entry.name === "closeTurtle")
        assert.equal(closes.length, 1, "closeTurtle leaves at raw arrival")
        assert.equal(hook.surface, null, "the request departs while boot is still pending")

        closes[0].resolve({ addr: null, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        assert.equal(selection.pending(), null, "close ACK clears the fence before B")

        selectPeer(B)
        resolveRequest("restoreShell", { addr: B, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        see(B, "fw B")
        assert.equal(hook.surface, null, "B is queued behind the pending boot")

        await boot()
        assert.equal(text, "fw B", "ordered close ACK then B intent/doc remains B after boot")
        assert.equal(selection.pending(), null)
        assert.equal(
            requests.filter((entry) => entry.name === "closeTurtle").length,
            1,
            "domain cleanup never sends a second close",
        )
    })
    test("duplicate local close ingress pushes once and the ACK clears", async () => {
        const { requests, fire, selection, tick: wait } = await mount()
        const payload = { local: true }

        fire("outerClose", payload)
        fire("outerClose", payload)

        const closes = requests.filter((entry) => entry.name === "closeTurtle")
        assert.equal(closes.length, 1, "duplicate ingress cannot duplicate the command")
        const pending = selection.pending()
        assert.ok(pending, "first ingestion owns the close receipt")

        closes[0].resolve({ addr: null, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        assert.equal(selection.pending(), null, "the one receipt still clears the fence")
    })

    test("pre- and post-reply documents for a retired subject are rejected", async () => {
        const { press, see, seeLocal, close, requests, selection, tick: wait } = await mount()
        seeLocal(A, "lib 10")
        press("9")
        text = "9lib 10"

        close()
        assert.equal(drafting, false)
        assert.equal(text, "")

        const first = [...requests].reverse().find((entry) => entry.name === "closeTurtle")
        assert.ok(first, "local close owns one correlated request")
        assert.ok(selection.pending(), "close holds the fence")

        first.resolve(undefined)
        await wait()
        assert.ok(selection.pending(), "silence keeps the close fence")

        see(A, "stale fw 10")
        assert.equal(text, "", "pre-reply document is rejected")

        // A second local close is a newer incarnation; a canonical reply clears it.
        close()
        const second = [...requests].reverse().find((entry) => entry.name === "closeTurtle")
        assert.ok(second)
        assert.notEqual(second, first)
        second.resolve({ addr: null, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        assert.equal(selection.pending(), null)

        see(A, "post fw 10")
        assert.equal(text, "", "post-reply delivery for the retired subject is rejected")
    })

    test("a server notify cannot close a newer pending local open", async () => {
        const { press, seeLocal, close, selection } = await mount()
        seeLocal(A, "lib 10")
        press("9")
        text = "9lib 10"
        const token = selection.pending()

        close(false)
        assert.equal(drafting, true)
        assert.equal(text, "9lib 10")
        assert.equal(selection.pending(), token)
    })
    test("a stale outerLive cannot stop a newer local draft", async () => {
        const { press, seeLocal, fire, selection } = await mount()
        seeLocal(A, "lib 10")
        press("9")
        text = "9lib 10"
        const token = selection.pending()

        fire("outerLive", { live: false })
        assert.equal(drafting, true)
        assert.equal(text, "9lib 10")
        assert.equal(selection.pending(), token)
    })

    test("a hung close is retried by reconnected() and a later peer is accepted", async () => {
        const { hook, press, see, seeLocal, selectPeer, resolveRequest, close, requests, selection, tick: wait } = await mount()
        seeLocal(A, "lib 10")
        press("9")
        text = "9lib 10"

        close()
        const first = [...requests].reverse().find((entry) => entry.name === "closeTurtle")
        first.reject(new Error("offline close drop"))
        await wait()
        assert.ok(selection.pending(), "failed close keeps the fence")

        hook.reconnected()
        const closes = requests.filter((entry) => entry.name === "closeTurtle")
        assert.equal(closes.length, 2, "reconnected() retries closeTurtle")
        assert.equal(requests.some((entry) => entry.name === "restoreShell"), false)
        assert.notEqual(closes[1], first)

        closes[1].resolve({ addr: null, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        assert.equal(selection.pending(), null)

        selectPeer(B)
        resolveRequest("restoreShell", { addr: B, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        see(B, "fw B")
        assert.equal(text, "fw B")
    })

    test("a hung local A cannot block a deliberate outerSelect B", async () => {
        const { seeLocal, selectPeer, requests, selection } = await mount()
        seeLocal(A, "lib A")
        assert.equal(selection.pending()?.addr, A)

        selectPeer(B)

        const restore = requests.find((entry) => entry.name === "restoreShell")
        assert.ok(restore, "the peer command leaves as a correlated selector install")
        assert.equal(restore.payload.addr, B)
        assert.equal(selection.pending()?.addr, B)
    })

    test("outerSelect departs before boot and opens waiting on the same-subject toggle", async () => {
        const { hook, selectPeer, requests, selection, boot, env, tick: wait } =
            await mount({ deferBoot: true })

        selectPeer(B)
        const restore = requests.find((entry) => entry.name === "restoreShell")
        assert.ok(restore, "the peer command leaves at raw arrival")
        assert.equal(hook.surface, null, "the request departs while boot is pending")
        assert.equal(selection.pending()?.addr, B)

        restore.resolve({ addr: B, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        await boot()

        assert.equal(env.dataset.outerSelection, "waiting", "the selection opens before a body")
        assert.equal(text, "", "no document was fabricated")

        selectPeer(B)
        const close = requests.find((entry) => entry.name === "closeTurtle")
        assert.ok(close, "the same subject toggles through the local close path")
        assert.equal(selection.pending()?.addr, null)
    })

    test("an offline peer command stays selected; newer command and toggle win", async () => {
        const { selectPeer, requests, selection, env, tick: wait } = await mount()

        selectPeer(B)
        const offline = requests.find((entry) => entry.name === "restoreShell")
        offline.resolve(undefined)
        await wait()
        assert.equal(selection.pending()?.addr, B, "silence keeps the local fence")
        assert.equal(env.dataset.outerSelection, "waiting")

        selectPeer(A)
        const newer = [...requests].reverse().find((entry) => entry.name === "restoreShell")
        assert.equal(newer.payload.addr, A)
        assert.equal(selection.pending()?.addr, A)

        newer.resolve({ addr: A, view: "watch", draft_live: true, follow_peer: true })
        await wait()
        assert.equal(selection.pending(), null)

        selectPeer(A)
        const close = requests.find((entry) => entry.name === "closeTurtle")
        assert.ok(close, "same subject closes")
        assert.equal(selection.pending()?.addr, null)
    })

    test("outer does not listen to syncShell — Table attach never duplicates restoreShell", async () => {
        const { see, intent, fire, requests } = await mount()
        see(A, "fw 10")
        intent(A)

        assert.equal(outer.events.includes("syncShell"), false)
        fire("syncShell")
        assert.equal(requests.filter((entry) => entry.name === "restoreShell").length, 0)
    })

    test("a malformed outerSelect cannot close or own", async () => {
        const { fire, selectPeer, requests, selection } = await mount()

        fire("outerSelect", {})
        assert.equal(requests.length, 0, "no request from an unknown command")
        assert.equal(selection.current(), null, "no owner is invented")

        selectPeer(B)
        const before = requests.filter((entry) => entry.name === "closeTurtle").length
        fire("outerSelect", {})
        assert.equal(
            requests.filter((entry) => entry.name === "closeTurtle").length,
            before,
            "a malformed command cannot close the selected subject",
        )
        assert.equal(selection.current()?.addr, B)
    })

    test("reconnected() during deferred boot restores an offline outerSelect once boot finishes", async () => {
        const { hook, selectPeer, requests, boot, selection, tick: wait } =
            await mount({ deferBoot: true })

        selectPeer(B)
        requests[0].reject(new Error("offline during boot"))
        await wait()
        assert.equal(selection.pending()?.addr, B)

        hook.reconnected()
        await boot()

        const restores = requests.filter((entry) => entry.name === "restoreShell")
        assert.equal(restores.length, 2, "deferred reconnect replays restoreShell after boot")
        assert.equal(restores[1].payload.addr, B)
    })

})
})

describe("the outer port — bound by registration, not by paint", () => {
    // A port that records only what it is asked. The real port lives with the world
    // owner; here we are testing WHEN outer asks it, which is the wiring the spec fixes.
    const mkPort = () => {
        const calls = { show: [], depart: [], read: [] }
        return {
            calls,
            bind({ addr, mount }) {
                calls.show.push({ addr, mount })
                return {
                    release() { calls.depart.push({ addr, mount }); return true },
                    read() {
                        calls.read.push({ addr })
                        return { ms: 0, phase: "running", caught: false, can: { hold: false, resume: false, replay: false } }
                    },
                }
            },
        }
    }
    const breath = () => { for (const fn of [...wakes]) fn() }

    test("a selection edge binds once; breaths never rebind", async () => {
        const port = mkPort()
        currentWorld = { outerPort: port }
        try {
            const shell = await mount()
            shell.see(A, "fw 10")
            assert.equal(shell.env.dataset.outerSelection, "ready")
            assert.equal(port.calls.show.length, 1, "bound on the selection edge")
            assert.equal(port.calls.show[0].addr, A)

            for (let i = 0; i < 5; i++) breath()
            assert.equal(port.calls.show.length, 1, "five breaths bind nothing")
            assert.equal(port.calls.depart.length, 0, "and release nothing")
        } finally {
            currentWorld = null
            wakes.length = 0
        }
    })

    test("a ready-to-ready arrival releases and binds without a world wake", async () => {
        const port = mkPort()
        currentWorld = { outerPort: port }
        try {
            const shell = await mount()
            shell.see(A, "fw 10")
            assert.equal(shell.env.dataset.outerSelection, "ready")
            shell.seeLocal(B, "fw 20")
            assert.equal(shell.env.dataset.outerSelection, "ready")
            assert.deepEqual(port.calls.show.map(({ addr }) => addr), [A, B])
            assert.deepEqual(port.calls.depart.map(({ addr }) => addr), [A])
        } finally {
            currentWorld = null
            wakes.length = 0
        }
    })
    test("a NEW registration releases the old port and binds the same seat once", async () => {
        const w1 = mkPort()
        const w2 = mkPort()
        currentWorld = { outerPort: w1 }
        try {
            const shell = await mount()
            shell.see(A, "fw 10")
            assert.equal(w1.calls.show.length, 1)
            const mountToken = w1.calls.show[0].mount

            currentWorld = { outerPort: w2 }       // a reborn world, same selection
            breath()
            assert.equal(w1.calls.depart.length, 1, "the old registration is released exactly once")
            assert.equal(w2.calls.show.length, 1, "and the ready seat is bound on the new one")
            assert.equal(w2.calls.show[0].addr, A)
            assert.equal(w1.calls.depart[0].mount, mountToken, "the release names the mount that held it")

            breath(); breath()
            assert.equal(w2.calls.show.length, 1, "further breaths do not rebind")
            assert.equal(w1.calls.depart.length, 1)
        } finally {
            currentWorld = null
            wakes.length = 0
        }
    })

    // A raw peer select departs at its own edge — before any body lands — and the
    // binding's identity is the owner's incarnation, never the address alone.
    // (id:outer-sill-lifetime)
    test("a raw peer select departs at once; A → B → A binds A afresh", async () => {
        const port = mkPort()
        currentWorld = { outerPort: port }
        try {
            const shell = await mount()
            shell.see(A, "fw 10")
            assert.equal(port.calls.show.length, 1, "A is bound")

            shell.selectPeer(B)
            assert.equal(port.calls.depart.length, 1, "the departure is the command's, not a later body's")

            shell.selectPeer(A)              // B never landed; A is the address still shown
            assert.deepEqual(port.calls.show.map(({ addr }) => addr), [A, A],
                "A returns as a NEW incarnation, never the grant that predates B")

            shell.see(A, "fw 10")
            assert.equal(port.calls.show.length, 2, "the returning body binds nothing further")
        } finally {
            currentWorld = null
            wakes.length = 0
        }
    })

    test("close departs the very mount that was shown", async () => {
        const port = mkPort()
        currentWorld = { outerPort: port }
        try {
            const shell = await mount()
            shell.see(A, "fw 10")
            const mountToken = port.calls.show[0].mount
            shell.close()
            assert.equal(port.calls.depart.length, 1, "the close edge departs")
            assert.equal(port.calls.depart[0].mount, mountToken, "with its own identity")
        } finally {
            currentWorld = null
            wakes.length = 0
        }
    })
})

describe("outer close syncs right-pane deck projection and returns focus only on accepted close", () => {
    test("open/close syncs #toggle-deck and returns focus only when close is accepted and focus is not elsewhere", async () => {
        const shell = await mount()
        const hadWindowKeydown = listeners.some(([target, ev]) => target === globalThis.window && ev === "keydown")
        assert.equal(hadWindowKeydown, false, "outer does not attach a competing window Escape listener")

        const makeClassList = (initial = []) => {
            const set = new Set(initial)
            return {
                add: (c) => set.add(c),
                remove: (c) => set.delete(c),
                contains: (c) => set.has(c),
                toggle: (c, force) => {
                    const next = force === undefined ? !set.has(c) : Boolean(force)
                    if (next) set.add(c)
                    else set.delete(c)
                    return next
                },
            }
        }
        const attrs = new Map()
        const toggleDeck = {
            title: "",
            setAttribute: (k, v) => attrs.set(k, String(v)),
            getAttribute: (k) => attrs.get(k) ?? null,
        }
        const deckState = { classList: makeClassList(["deck-open"]) }
        const outerOpen = { classList: makeClassList([]) }
        const body = {}
        const externalInput = {}
        const prevDoc = globalThis.document
        const origGet = prevDoc.getElementById
        globalThis.document = {
            body,
            activeElement: body,
            getElementById: (id) => ({
                "toggle-deck": toggleDeck,
                "deck-state": deckState,
                "outer-open": outerOpen,
            })[id] ?? origGet(id),
        }

        let coreFocuses = 0
        const { register } = await import("../../../assets/js/hooks/shell/term-cell.js")
        const releaseCore = register("coreshell", { shell: { focus: () => { coreFocuses++ } } })
        try {
            shell.see(A, "fw 10")
            assert.equal(outerOpen.classList.contains("is-open"), true)
            assert.equal(toggleDeck.title, "open command deck")
            assert.equal(toggleDeck.getAttribute("aria-expanded"), "false")

            shell.selectPeer(B)
            shell.close(false)
            assert.equal(outerOpen.classList.contains("is-open"), true, "rejected server close during newer local select does not close peek")
            assert.equal(coreFocuses, 0, "rejected close never steals focus")

            globalThis.document.activeElement = externalInput
            shell.close()
            assert.equal(outerOpen.classList.contains("is-open"), false)
            assert.equal(toggleDeck.title, "close command deck")
            assert.equal(toggleDeck.getAttribute("aria-expanded"), "true")
            assert.equal(coreFocuses, 0, "accepted close does not steal focus from another input")

            shell.see(A, "fw 10")
            globalThis.document.activeElement = body
            shell.close()
            assert.equal(coreFocuses, 1, "accepted close returns focus to coreshell when focus fell to body")
        } finally {
            releaseCore?.()
            globalThis.document = prevDoc
        }
    })
})
