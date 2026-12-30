import { test } from "node:test"
import assert from "node:assert/strict"
import { createScenePlayback } from "../../../assets/js/hooks/shell/scene-playback.js"
import { createOuterPlayback } from "../../../assets/js/hooks/shell/outer-playback.js"
import { createCorePlayCues } from "../../../assets/js/hooks/shell/core-play-cues.js"
import { guideEnvelope } from "../../../assets/js/turtling/cue_light.js"
import { PEER, SELF } from "../../../assets/js/kernel/witness.js"
import { reparseProgram } from "../../../assets/js/turtling/parse.js"
import { frameWorldTransform } from "../../../assets/js/turtling/scheduler.js"
import { at, buildWorld, drive } from "../laws/harness.mjs"

const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-3) => near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps)

function bench({ reduced = false, maxTicks = 40 } = {}) {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const parseMemo = new Map()
    const cues = new Map()
    const cueLog = []
    const watchers = new Set()
    const timers = []
    let clock = 1000
    let grant = null
    let live = { id: "A", text: "", line: 1 }

    scheduler.onAcceptedChange(() => {
        for (const fn of [...watchers]) fn()
    })

    const turtle = {
        scheduler,
        upsertAmbient(slot, name, code, options = {}) {
            const held = parseMemo.get(slot)
            const ast = options.nodes ?? reparseProgram(code, held?.text ?? null, held?.ast ?? null)
            parseMemo.set(slot, { text: code, ast })
            scheduler.hotSwapChild(slot, {
                name,
                source: options.source ?? null,
                code: { ast, functions: null },
                style: { color: "silver" },
            }, { deferStart: true, fresh: options.fresh === true })
            options.preparePlay?.()
            drive(scheduler, { maxTicks })
            return { success: true }
        },
        removeAmbient(slot) {
            scheduler.removeChild(slot)
            parseMemo.delete(slot)
        },
        programFor(slot) { return parseMemo.get(slot)?.ast ?? null },
        light() {},
        reflectGate() {},
        handLocalChoices() { return [] },
        setCue(key, cue) {
            if (cue == null) cues.delete(key)
            else cues.set(key, cue)
            cueLog.push({ key, kind: cue?.kind ?? null, cue })
        },
        onAcceptedChange(fn) {
            watchers.add(fn)
            return () => watchers.delete(fn)
        },
    }

    const slot = (place, addr) => `${place}/${addr}`
    const law = {
        seatOf: (addr, place) => slot(place, addr),
        bindingsOf: (addr, place) => [{ root: "document", slot: slot(place, addr) }],
    }
    const playback = createScenePlayback(turtle, { law, grantOf: () => grant })
    const core = playback.controls("core", () => live.id)
    const playCues = createCorePlayCues({
        turtle,
        core,
        treeOf: (addr, place) => turtle.programFor(law.seatOf(addr, place)),
        readLiveDoc: () => live,
        now: () => clock,
        reducedMotion: () => reduced,
        scheduleTimer: (fn, ms) => {
            const entry = { fn, ms, cancelled: false }
            timers.push(entry)
            return () => { entry.cancelled = true }
        },
    })

    const admit = (addr, text, { place = "core", line = live.line } = {}) => {
        grant = { place, addr }
        live = { id: addr, text, line }
        playback.perform({
            gone: [],
            source: text,
            runs: [{ slot: slot(place, addr), name: addr, code: text }],
        }, { addr, witness: SELF })
        playCues.onAdmitted()
    }

    const typeLocal = (addr, text, line = live.line) => {
        live = { id: addr, text, line }
        playCues.onDocChange({ id: addr, local: true })
    }

    const moveCursor = (line, selections = null) => {
        live = { ...live, line, ...(selections ? { selections } : { selections: undefined }) }
        playCues.onCursorChange()
    }

    const selectRanges = (selections) => {
        live = { ...live, line: selections[0].line, selections }
        playCues.onCursorChange()
    }

    const switchTab = (nextAddr, nextText, nextLine = 1) => {
        live = { id: nextAddr, text: nextText, line: nextLine, selections: undefined }
        playCues.onDocChange({ id: nextAddr, local: false })
        playCues.onLost()
    }

    return {
        turtle, scheduler, cues, cueLog, timers, playCues, playback, core,
        admit, typeLocal, moveCursor, selectRanges, switchTab,
        setClock: (t) => { clock = t },
        loseOwner: () => { grant = { place: "outer", addr: live.id }; playCues.onLost() },
        lamp: () => cues.get("core-walk-lamp") ?? null,
        flash: () => cues.get("core-change-flash") ?? null,
    }
}

test("a selection can change sides without changing lines", () => {
    const b = bench({ reduced: true })
    const text = "let M.position - A.position = B.position - M.position"
    b.admit("A", "let A=(-100,0)\nlet B=(100,0)\nlet M\n" + text, { line: 4 })
    const both = b.lamp().spans
    assert.equal(both.length, 2)
    const eq = text.indexOf("=")
    b.selectRanges([{ line: 4, text, column: 4, endColumn: eq }])
    assert.deepEqual(b.lamp().spans, [both[0]])
    b.selectRanges([{ line: 4, text, column: eq + 1, endColumn: text.length }])
    assert.deepEqual(b.lamp().spans, [both[1]])
    b.moveCursor(4)
    assert.deepEqual(b.lamp().spans, both)
})

test("a standing Lamp wakes on a hand change, follows an equal-version rerun, then moves rigidly", () => {
    const b = bench()
    b.admit("A", `def rod d do
  when d > 0 do
    fw d
    rt 45
    jmp 7
    fw 1
  end
end
let X
let length = X.x
let R = rod length
wait 1`, { line: 3 })
    b.selectRanges([{ line: 3, endLine: 6 }])
    const lamp = b.lamp(), { scheduler } = b
    const { children } = scheduler.root.children.get("core/A")
    const rod = children.get("R")
    const move = (frame, x, y) => {
        assert.equal(scheduler.requestMotion(frame, { ...at(x, y), rotation: frameWorldTransform(frame).rotation }, scheduler.motionRevision, "world").kind, "accept")
        scheduler.readouts.drain()
        drive(scheduler)
    }
    assert.ok(scheduler.done)
    assert.equal(lamp.envelope, null)
    assert.equal(lamp.animating(4000), false)
    move(children.get("X"), 20, 0)
    assert.equal(lamp.animating(4000), true)
    assert.equal(lamp.segments[0].to[0], 20)
    const envelope = lamp.envelope, incarnation = rod.runIncarnation
    const version = rod.actorState.cueLedger.version
    move(children.get("X"), 30, 0)
    assert.equal(children.get("R"), rod)
    assert.ok(rod.runIncarnation > incarnation)
    assert.equal(rod.actorState.cueLedger.version, version)
    assert.equal(lamp.segments[0].to[0], 30)
    const segments = lamp.segments
    const pose = [lamp.turns[0].position, lamp.glides[0].from, lamp.heads.at(-1).position]
    const spatialRevision = scheduler.spatialRevision
    const [x, y] = frameWorldTransform(rod).position
    move(rod, x + 50, y + 9)
    assert.ok(scheduler.spatialRevision > spatialRevision)
    assert.equal(rod.actorState.cueLedger.version, version)
    assert.strictEqual(b.lamp(), lamp)
    assert.strictEqual(lamp.envelope, envelope)
    assert.ok(near3(lamp.segments[0].to, segments[0].to.map((n, i) => n + [50, 9, 0][i])))
    const moved = [lamp.turns[0].position, lamp.glides[0].from, lamp.heads.at(-1).position]
    for (let i = 0; i < pose.length; i++) assert.ok(near3(moved[i], pose[i].map((n, j) => n + [50, 9, 0][j])))
    assert.equal(b.flash(), null)
})

test("Replay rebinds the frame and GPU admission without replacing or re-kindling the Lamp", () => {
    const b = bench()
    b.admit("A", "fw 10", { line: 1 })
    const lamp = b.lamp(), envelope = lamp.envelope
    const before = lamp.gpuState(2000), old = b.scheduler.root.children.get("core/A")
    const replay = b.core.prepareReplay({ seat: "core/A", id: old.id, run: old.run })
    assert.equal(replay(), true)
    const after = lamp.gpuState(2000)
    assert.notEqual(after.frameId, before.frameId)
    assert.notStrictEqual(after.sourceAdmission, before.sourceAdmission)
    assert.strictEqual(lamp, b.lamp())
    assert.strictEqual(lamp.envelope, envelope)
    assert.equal(lamp.segments[0].to[0], 10)
    assert.equal(b.flash(), null)
})

test("the outer binder changes peer seats without taking replay authority", () => {
    const b = bench(), watchers = new Set()
    const mount = {
        shell: { state: { selection: { ranges: [{ from: 0, to: 0 }] } } },
        selectionBridge: { sub(fn) { watchers.add(fn); return () => watchers.delete(fn) } },
    }
    const controls = selected => b.playback.controls("outer", selected, { passiveCues: true })
    const outer = createOuterPlayback(b.turtle, {
        attended: () => true,
        terminals: { get: () => mount, watch: () => () => {} }, controls,
        treeOf: addr => b.turtle.programFor(`outer/${addr}`),
    })
    const bind = (addr, code) => {
        b.playback.perform({ gone: [], source: code, runs: [{ slot: `outer/${addr}`, name: addr, code }] },
            { addr, witness: PEER })
        mount.shell.state.doc = { toString: () => code, lineAt: () => ({ number: 1, from: 0 }) }
        const binding = outer.port.bind({ addr, mount })
        for (const notify of watchers) notify({ selection: mount.shell.state.selection, doc: mount.shell.state.doc, reader: true })
        return binding
    }
    const a = bind("Ada", "fw 13")
    const first = b.cues.get("outer-walk-lamp")
    assert.equal(first.segments[0].to[0], 13)
    const frame = b.scheduler.root.children.get("outer/Ada")
    assert.equal(controls(() => "Ada").prepareReplay({ seat: "outer/Ada", id: frame.id, run: frame.run }), null)
    const bibi = bind("Bibi", "fw 21")
    assert.notStrictEqual(b.cues.get("outer-walk-lamp"), first)
    assert.equal(b.cues.get("outer-walk-lamp").segments[0].to[0], 21)
    assert.equal(b.cues.get("outer-change-flash"), undefined)
    assert.equal(watchers.size, 1)
    assert.equal(a.release(), false)
    assert.equal(bibi.release(), true)
    assert.equal(watchers.size, 0)
    assert.equal(b.cues.get("outer-walk-lamp"), undefined)
    outer.close()
})
test("a resting witness borrows the lamp's light instead of replacing it in one frame", () => {
    const b = bench()
    b.admit("A", "fw 192", { line: 1 })
    b.setClock(1500)
    const guideLight = guideEnvelope(1500)
    b.playCues.onAttentionChange({ guideLight })
    const lamp = b.lamp()
    for (const now of [1500, 1600, 1700, 1800, 1900]) {
        const prior = lamp.gpuState(now)?.exhaleIntensity ?? 0
        assert.equal(prior + guideLight.intensity(now), 1)
    }
    assert.equal(lamp.active(1900), false)
    assert.equal(lamp.animating(1900), false)
    const still = guideEnvelope(1500, true)
    assert.equal(still.intensity(1500), 1)
    assert.equal(still.animating(1500), false)
})
test("single cursor lights active strokes, turn action guides, control structures, and exhales patiently on quiet lines", () => {
    const b = bench()
    const code = [
        "loop 4 do",
        "  # comment",
        "  fw 10",
        "  rt 90",
        "",
        "end",
        "rt 45",
        "fw 5",
    ].join("\n")
    b.admit("A", code, { line: 1 })
    assert.equal(b.lamp()?.segments.length, 4, "loop header lights all 4 loop sides")
    assert.equal(b.lamp()?.turns.length, 4, "a loop header composes its turn legs; screen-cell admission, not the mask, keeps them legible")
    assert.equal(b.lamp()?.heads.length, 1, "the query keeps the arrival as evidence; the painter lets the final turn guide carry it")
    assert.ok(near3(b.lamp().heads[0].position, [0, 0, 0]), "loop terminal head rests at [0,0,0]")
    assert.ok(near3(b.lamp().heads[0].forward, [1, 0, 0]), "loop terminal head reflects final post-turn facing")
    assert.ok(near3(b.lamp().turns.at(-1).forward, [1, 0, 0]), "and the last turn guide agrees with it")
    assert.equal(b.lamp().animating(1000), true, "highlight kindles gently on arrival")
    assert.equal(b.lamp().animating(1300), false, "settled highlight drives zero idle RAF")

    b.setClock(1300)
    b.moveCursor(2)
    assert.equal(b.lamp()?.segments.length, 0, "comment line has no active target")
    assert.equal(b.lamp()?.active(1350), true, "previous highlight exhales gently")
    assert.equal(b.lamp()?.active(1600), false, "exhale retires cleanly")
    assert.equal(b.lamp()?.animating(1600), false, "zero idle RAF after exhale")

    b.setClock(1700)
    b.moveCursor(3)
    assert.equal(b.lamp()?.segments.length, 4, "fw line lights its 4 drawn segments")

    b.setClock(2000)
    b.moveCursor(4)
    assert.equal(b.lamp()?.segments.length, 0, "turn line focuses on its turn action guides")
    assert.equal(b.lamp()?.turns.length, 4, "interior turn shows all 4 corner turn action guides")
    assert.ok(near(b.lamp().turns[0].angleRad, -Math.PI / 2), "rt 90 records clockwise -90° sweep")

    b.setClock(2400)
    b.moveCursor(6)
    assert.equal(b.lamp()?.segments.length, 4, "loop end lights its enclosing loop")

    b.setClock(2800)
    b.moveCursor(7)
    assert.equal(b.lamp()?.turns.length, 1, "top-level turn shows its turn action guide")
    assert.ok(near(b.lamp().turns[0].angleRad, -Math.PI / 4), "rt 45 records -45° sweep")

    b.setClock(3200)
    b.moveCursor(8)
    assert.equal(b.lamp()?.segments.length, 1, "top-level fw lights only its single segment")
    assert.equal(b.lamp()?.turns.length, 0)
    assert.equal(b.lamp()?.heads.length, 1, "top-level fw lights its arrival head")
})

test("cursor on rt 45 retains all 20 turns and paints guides without an injected palette", () => {
    const b = bench({ reduced: true })
    b.admit("A", "loop 20 do\n  fw 50\n  rt 45\n  fw 100\n  rt 90\nend", { line: 3 })
    const lamp = b.lamp()
    assert.equal(lamp.turns.length, 20)
    assert.ok(lamp.turns.every(turn => near(turn.angleRad, -Math.PI / 4)))
    assert.equal(lamp.hasStrokes, false)

    let strokes = 0
    const ctx = {
        save() {}, restore() {}, setLineDash() {},
        beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {}, fill() {},
        stroke() { strokes++ },
    }
    lamp.paint({ now: 1000, projectPoint: ([x, y]) => [x, -y], drawCtx: () => ctx })
    assert.ok(strokes > 0)
})

test("recursive spiral retains every rt 90 for the screen-space turn layer", () => {
    const b = bench()
    b.admit("A", "def name len do\n  fw len\n  rt 90\n  name len+10\nend\nname", { line: 3 })
    assert.equal(b.lamp()?.turns.length, 360)
    assert.ok(b.lamp().turns.every(turn => near(turn.angleRad, -Math.PI / 2)))
})

test("multi-line and multi-cursor selections compose strokes, turn guides, glides, and arrival heads together", () => {
    const b = bench()
    const code = [
        "fw 10",
        "rt 90",
        "fw 20",
        "jmp 5",
        "fw 15",
    ].join("\n")
    b.admit("A", code, { line: 1 })

    b.selectRanges([{ line: 1, endLine: 3 }])
    assert.equal(b.lamp()?.segments.length, 2, "both selected fw lines glow together")
    assert.equal(b.lamp()?.turns.length, 1, "selected turn line shows its turn action guide alongside strokes")
    assert.equal(b.lamp()?.heads.length, 1, "connected multi-line path lights one arrival head without colliding with the turn vertex")
    assert.ok(near3(b.lamp().heads[0].position, [10, -20, 0]))
    assert.ok(near3(b.lamp().heads[0].forward, [0, -1, 0]))

    b.selectRanges([{ line: 1, endLine: 1 }, { line: 4, endLine: 5 }])
    assert.equal(b.lamp()?.segments.length, 2, "disjoint multi-cursor selections glow all selected strokes")
    assert.equal(b.lamp()?.glides.length, 1, "selected jmp shows its moonlight glide")
    assert.equal(b.lamp()?.heads.length, 2, "one arrival per selection run: the run's passage end, not every knot in it")
    assert.ok(near3(b.lamp().heads[0].position, [10, 0, 0]), "range 1 ends where its stroke ended")
    assert.ok(near3(b.lamp().heads[1].position, [10, -40, 0]), "range 4-5 ends after its glide and stroke, not at the knot between them")
})

test("selecting a control structure composes its whole travel, and knots inside one passage are not arrivals", () => {
    const b = bench()
    b.admit("A", ["loop 360 do", "  jmp 100", "  fw 100", "end"].join("\n"), { line: 1 })
    assert.equal(b.lamp()?.segments.length, 360, "the loop header composes all 360 sides")
    assert.equal(b.lamp()?.glides.length, 360, "travel inside a selected block composes with its ink")
    assert.equal(b.lamp()?.heads.length, 1, "360 knots collapse to the loop's single arrival")
    assert.ok(near3(b.lamp().heads[0].position, [72000, 0, 0]), "the arrival is the loop's terminal pose")

    b.selectRanges([{ line: 2, endLine: 3 }])
    assert.equal(b.lamp()?.segments.length, 360)
    assert.equal(b.lamp()?.glides.length, 360)
    assert.equal(b.lamp()?.heads.length, 1, "the body's 720 chain ends are one passage")
})

test("travel composes from the selection closure, not from whether the block happened to draw", () => {
    const travelOnly = bench()
    travelOnly.admit("A", ["loop 3 do", "  jmp 100", "end"].join("\n"), { line: 1 })
    assert.equal(travelOnly.lamp()?.glides.length, 3)

    const withInk = bench()
    withInk.admit("A", ["loop 3 do", "  jmp 100", "  fw 0.001", "end"].join("\n"), { line: 1 })
    assert.equal(withInk.lamp()?.glides.length, 3, "one invisible stroke no longer erases the loop's travel")
    assert.equal(withInk.lamp()?.segments.length, 3)
})

test("control structures (loop, when, def, as) and def call sites glow their associated geometry or turn-only actions", () => {
    const b = bench()
    const code = [
        "def petal s do",
        "  fw s",
        "  rt 90",
        "end",
        "petal 10",
        "petal 20",
        "when 1 do",
        "  fw 5",
        "end",
        "loop 2 do",
        "  rt 30",
        "end",
        "as wing do",
        "  fw 7",
        "end",
    ].join("\n")
    b.admit("A", code, { line: 1 })
    assert.equal(b.lamp()?.segments.length, 2, "def header lights all strokes drawn by the definition")

    b.moveCursor(5)
    assert.equal(b.lamp()?.segments.length, 1, "first def call lights only its own stroke")
    assert.ok(near3(b.lamp().segments[0].to, [10, 0, 0]))

    b.moveCursor(6)
    assert.equal(b.lamp()?.segments.length, 1, "second def call lights only its own stroke")
    assert.ok(near3(b.lamp().segments[0].from, [10, 0, 0]))
    assert.ok(near3(b.lamp().segments[0].to, [10, -20, 0]))

    b.moveCursor(7)
    assert.equal(b.lamp()?.segments.length, 1, "when header lights its branch strokes")

    b.moveCursor(10)
    assert.equal(b.lamp()?.segments.length, 0)
    assert.equal(b.lamp()?.turns.length, 2, "turn-only loop glows its turn action guides")

    b.moveCursor(13)
    assert.equal(b.lamp()?.segments.length, 1, "as wing header lights the ambient child frame's strokes")
})

test("local edit fw 10 -> fw 15 clears stale lamp while typing, then flashes only +5; undo flashes -5", () => {
    const b = bench()
    b.admit("A", "fw 10", { line: 1 })
    assert.equal(b.lamp()?.segments.length, 1)
    assert.equal(b.flash(), null)

    b.typeLocal("A", "fw 1", 1)
    assert.equal(b.lamp(), null, "stale lamp clears immediately on keystroke")
    b.typeLocal("A", "fw 15", 1)
    b.admit("A", "fw 15", { line: 1 })

    const f = b.flash()
    assert.ok(f, "settling local edit triggers change flash")
    assert.equal(f.coverage.added.length, 1)
    assert.equal(f.coverage.removed.length, 0)
    assert.ok(near3(f.coverage.added[0].from, [10, 0, 0]))
    assert.ok(near3(f.coverage.added[0].to, [15, 0, 0]))
    assert.equal(f.active(1000), true)
    assert.equal(f.animating(1000), true)
    assert.equal(f.active(1000 + f.durationMs), false, "flash expires cleanly")
    assert.equal(f.animating(1000 + f.durationMs), false, "zero idle RAF after decay")
    assert.equal(b.lamp()?.segments.length, 1, "cursor lamp re-anchors on settled run")

    b.setClock(2000)
    b.typeLocal("A", "fw 10", 1)
    b.admit("A", "fw 10", { line: 1 })
    const back = b.flash()
    assert.ok(back)
    assert.equal(back.coverage.added.length, 0)
    assert.equal(back.coverage.removed.length, 1)
    assert.ok(near3(back.coverage.removed[0].from, [10, 0, 0]))
    assert.ok(near3(back.coverage.removed[0].to, [15, 0, 0]))
})

test("a paced ride flashes its own arrivals only after the whole seat settles", () => {
    const b = bench({ maxTicks: 1 })
    const ride = `let rider
let rider.distance = 200/pi
as rider do
  dive 90
  as oath world do
    color coral
    fw 25
  end
  as wrist do
    as spear do
      color gold
      fw 20
    end
  end
  let wrist.turn = -my.turn
  speed 100
  turnSpeed 90
  loop 3 do
    fw 100
    rt 90
  end
end`
    b.admit("A", "")
    b.typeLocal("A", ride)
    b.admit("A", ride)
    assert.equal(b.flash(), null)
    drive(b.scheduler, { after() {
        if (!b.scheduler.done) assert.equal(b.flash(), null)
    } })
    const flash = b.flash()
    assert.ok(flash?.coverage?.added.length)
    const heads = flash.layers.flatMap(layer => layer.heads ?? [])
    const radius = 200 / Math.PI
    assert.equal(heads.length, 3, "rider, oath and spear walked; the wrist only carried")
    assert.ok(heads.some(h => near3(h.position, [radius, 0, 0]) && near3(h.forward, [0, 0, -1])))
    assert.ok(heads.some(h => near3(h.position, [radius, 0, -25])))
    assert.ok(heads.some(h => near3(h.position, [radius, -20, 0])))
    assert.equal(flash.layers.filter(l => l.kind === "stroke-layer").length, 1, "no invented glides from the origin")
})

test("same-named nested walkers match by path across reorder, even without ink", () => {
    const actor = (name, action) => `as ${name} do\n as tip do\n  ${action}\n end\nend`
    const left = actor("west", "jmp 10"), right = actor("east", "jmp 20")
    const b = bench()
    b.admit("A", left + "\n" + right)
    const reordered = right + "\n" + left
    b.typeLocal("A", reordered)
    b.admit("A", reordered)
    assert.equal(b.flash(), null)
    const changed = actor("east", "jmp 25") + "\n" + actor("west", "jmp 10\n  roll 90")
    b.typeLocal("A", changed)
    b.admit("A", changed)
    const flash = b.flash()
    assert.ok(flash)
    assert.equal(flash.coverage, null)
    const turn = flash.layers.find(l => l.kind === "turn-layer").turns[0]
    assert.ok(turn.rollOnly && near3(turn.position, [10, 0, 0]))
    const head = flash.layers.find(l => l.kind === "head-layer").heads[0]
    assert.ok(near3(head.position, [25, 0, 0]))
    assert.ok(flash.poses.some(p => p.moved && near3(p.before.position, [20, 0, 0])))
})

test("a sibling pivot cannot take the arrival of a walker at the same point", () => {
    const b = bench()
    const score = (length, angle) => `as runner do\n fw ${length}\nend\nas pivot do\n jmp 20\n rt ${angle}\nend`
    b.admit("A", score(10, 0))
    const changed = score(20, 90)
    b.typeLocal("A", changed)
    b.admit("A", changed)
    const layers = b.flash().layers
    const head = layers.find(l => l.kind === "head-layer").heads[0]
    const turn = layers.find(l => l.kind === "turn-layer").turns[0]
    assert.ok(near3(head.position, turn.position))
    assert.ok(near3(head.forward, [1, 0, 0]))
    assert.ok(near3(turn.forward, [0, -1, 0]))
})

test("turn edit flashes head sweep and pure 3D roll flashes rollOnly head cue", () => {
    const b = bench()
    b.admit("A", "fw 5\nrt 90", { line: 2 })
    b.typeLocal("A", "fw 5\nrt 60", 2)
    b.admit("A", "fw 5\nrt 60", { line: 2 })
    const turn = b.flash()
    assert.ok(turn?.pose?.turned)
    assert.equal(turn.pose.rollOnly, false)
    assert.equal(turn.coverage, null)

    b.setClock(2000)
    b.admit("A", "fw 5", { line: 1 })
    b.typeLocal("A", "fw 5\nroll 90", 2)
    b.admit("A", "fw 5\nroll 90", { line: 2 })
    const roll = b.flash()
    assert.ok(roll?.pose?.turned)
    assert.equal(roll.pose.rollOnly, true)
    assert.equal(roll.coverage, null)
})

test("an accepted wait borrows only its own run's clock, never the hand or a replacement run", () => {
    const b = bench({ maxTicks: 1 })
    const text = "fw 279\nwait 2.9\nfw time*100"
    let clock
    const cue = { passage: { measure: { kind: "wait", startMs: 0 } }, yieldLight(_now, read) { clock = read } }
    b.typeLocal("A", text)
    b.playCues.carryPreview("A", { source: text, cue })
    b.admit("A", text)
    assert.equal(clock(), 0)
    b.setClock(8500)
    assert.equal(clock(), 0)
    b.scheduler.tick(1450)
    assert.equal(clock(), 1450)
    b.scheduler.tick(2900)
    const frame = b.scheduler.root.children.get("core/A")
    assert.ok(near3(frameWorldTransform(frame).position, [569, 0, 0]))
    b.admit("A", "fw 5")
    assert.equal(clock(), null)
    b.playCues.dispose()
})
test("the displayed candidate bridges release to admission, not a second change flash", () => {
    const b = bench()
    b.admit("A", "fw 10")
    b.typeLocal("A", "fw 15")
    const cue = { kind: "proposal" }
    const shown = { source: "fw 15", cue }
    b.playCues.carryPreview("B", shown)
    b.playCues.carryPreview("A", { ...shown, source: "fw 14" })
    b.playCues.carryPreview("A", { ...shown, cue: { partial: true } })
    assert.equal(b.cues.has("core-landing"), false)
    b.playCues.carryPreview("A", shown)
    assert.equal(b.cues.get("core-landing"), cue)
    b.admit("A", "fw 15")
    assert.equal(b.cues.has("core-landing"), false)
    assert.ok(b.timers.at(-1).cancelled)
    assert.equal(b.flash(), null)
    b.playCues.dispose()
})

test("only a matching admission can release the light; a new edit removes even a fading head", () => {
    const b = bench()
    b.admit("A", "fw 10")
    const glow = { kind: "change-flash" }
    const cue = { yieldLight: now => now === 1250 && glow }
    const hold = () => {
        b.typeLocal("A", "fw 20")
        b.playCues.carryPreview("A", { source: "fw 20", cue })
    }
    b.setClock(1250)
    hold()
    b.admit("A", "fw 30")
    assert.equal(b.cues.has("core-landing"), false)
    hold()
    const start = b.cueLog.length
    b.admit("A", "fw 20")
    assert.deepEqual(b.cueLog.slice(start).filter(e => e.key === "core-landing").map(e => e.cue), [glow],
        "replace the held reading with its pulse in one write")
    assert.equal(b.cues.get("core-landing"), glow)
    assert.equal(b.flash(), null)
    b.typeLocal("A", "fw 15")
    assert.equal(b.cues.has("core-landing"), false)
    hold()
    b.admit("A", "fw 20")
    b.playCues.onAttentionChange({ visible: false })
    assert.equal(b.cues.get("core-landing"), glow)
    b.playCues.onAttentionChange({ visible: true })
    assert.equal(b.cues.has("core-landing"), false)
    b.playCues.dispose()
})

test("an interrupted handoff cannot outlive the document or cancel a later handoff", () => {
    const b = bench()
    b.admit("A", "fw 10")
    const hold = source => {
        b.typeLocal("A", source)
        b.playCues.carryPreview("A", { source, cue: { kind: "proposal" } })
        assert.ok(b.cues.has("core-landing"))
        return b.timers.at(-1)
    }
    const prior = hold("fw 20")
    b.typeLocal("A", "fw 21")
    assert.equal(b.cues.has("core-landing"), false)
    const next = hold("fw 30")
    prior.fn()
    assert.ok(b.cues.has("core-landing"))
    next.fn()
    assert.equal(b.cues.has("core-landing"), false)
    hold("fw 40")
    b.loseOwner()
    assert.equal(b.cues.has("core-landing"), false)
    b.playCues.dispose()
})

test("fast tab-switch falsifier: edit fw 10 -> fw 15 then switch tab before settle flashes NEITHER tab", () => {
    const b = bench()
    b.admit("A", "fw 10", { line: 1 })
    b.typeLocal("A", "fw 15", 1)
    b.switchTab("B", "fw 20", 1)
    b.admit("B", "fw 20", { line: 1 })
    assert.equal(b.flash(), null, "Tab B must never inherit Tab A's edit ticket")

    b.switchTab("A", "fw 15", 1)
    b.admit("A", "fw 15", { line: 1 })
    assert.equal(b.flash(), null, "returning to Tab A must not flash a cancelled ticket")
})

test("whitespace-only sameSeed reuse stays silent without fabricating a flash or stale lamp", () => {
    const b = bench()
    b.admit("A", "fw 10", { line: 1 })
    b.typeLocal("A", "  fw 10", 1)
    b.admit("A", "  fw 10", { line: 1 })
    assert.equal(b.lamp(), null)
    assert.equal(b.flash(), null)
})

test("ownership loss, erase programs, and reduced-motion static expiry behave cleanly", () => {
    const b = bench({ reduced: true })
    b.admit("A", "fw 10\n# quiet", { line: 1 })
    assert.equal(b.lamp()?.animating(1000), false, "reduced-motion highlight runs zero RAF loop")
    b.moveCursor(2)
    assert.equal(b.lamp(), null, "reduced-motion clears immediately without exhale animation")

    b.moveCursor(1)
    b.typeLocal("A", "fw 15\n# quiet", 1)
    b.admit("A", "fw 15\n# quiet", { line: 1 })
    const f = b.flash()
    assert.ok(f)
    assert.equal(f.animating(1000), false, "reduced motion runs zero RAF loop")
    assert.equal(b.timers.length, 1)
    b.timers[0].fn()
    assert.equal(b.flash(), null, "reduced-motion flash clears on its single timer")

    b.loseOwner()
    assert.equal(b.lamp(), null)

    b.admit("A", "fw 10\nerase", { line: 1 })
    assert.equal(b.lamp()?.hasStrokes ?? false, false, "erased line 1 has no surviving strokes")
    b.playCues.dispose()
})

test("erase shows surviving post-erase strokes and diffs surviving output honestly", () => {
    const b = bench()
    b.admit("A", "fw 10\nerase\nfw 20", { line: 1 })
    assert.deepEqual(b.lamp().segments, [], "pre-erase fw 10 cleared from surviving page")
    assert.equal(b.lamp().envelope, null, "selection is dormant rather than removed")

    b.moveCursor(2)
    assert.equal(b.lamp()?.segments.length ?? 0, 0, "erase line itself is quiet")

    b.moveCursor(3)
    assert.equal(b.lamp()?.segments.length, 1, "post-erase fw 20 lights up")
    assert.ok(near3(b.lamp().segments[0].from, [10, 0, 0]))
    assert.ok(near3(b.lamp().segments[0].to, [30, 0, 0]))

    b.typeLocal("A", "fw 10\nerase\nfw 25", 3)
    b.admit("A", "fw 10\nerase\nfw 25", { line: 3 })
    const f = b.flash()
    assert.ok(f, "edit after erase flashes surviving delta")
    assert.equal(f.coverage.added.length, 1)
    assert.ok(near3(f.coverage.added[0].from, [30, 0, 0]))
    assert.ok(near3(f.coverage.added[0].to, [35, 0, 0]))
})

test("live lamp lights up when a wait ticks without moving cursor and avoids envelope thrashing", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const parseMemo = new Map()
    const cues = new Map()
    const passWatchers = new Set()
    let clock = 1000
    let grant = null
    let live = { id: "A", text: "", line: 3 }
    let cueSetCount = 0

    const turtle = {
        scheduler,
        upsertAmbient(slot, name, code, options = {}) {
            const held = parseMemo.get(slot)
            const ast = options.nodes ?? reparseProgram(code, held?.text ?? null, held?.ast ?? null)
            parseMemo.set(slot, { text: code, ast })
            scheduler.hotSwapChild(slot, {
                name,
                source: options.source ?? null,
                code: { ast, functions: null },
                style: { color: "silver" },
            }, { deferStart: true })
            scheduler.tick(0)
            for (const fn of passWatchers) fn()
            return { success: true }
        },
        removeAmbient(slot) { scheduler.removeChild(slot); parseMemo.delete(slot) },
        programFor(slot) { return parseMemo.get(slot)?.ast ?? null },
        light() {},
        reflectGate() {},
        handLocalChoices() { return [] },
        setCue(key, cue) {
            if (key === "core-walk-lamp") cueSetCount++
            if (cue == null) cues.delete(key)
            else cues.set(key, cue)
        },
        onPass(fn) { passWatchers.add(fn); return () => passWatchers.delete(fn) },
        onAcceptedChange() { return () => {} },
    }
    const slot = (place, addr) => `${place}/${addr}`
    const law = {
        seatOf: (addr, place) => slot(place, addr),
        bindingsOf: (addr, place) => [{ root: "document", slot: slot(place, addr) }],
    }
    const playback = createScenePlayback(turtle, { law, grantOf: () => grant })
    const core = playback.controls("core", () => live.id)
    const playCues = createCorePlayCues({
        turtle, core,
        treeOf: (addr, place) => turtle.programFor(law.seatOf(addr, place)),
        readLiveDoc: () => live,
        now: () => clock,
        reducedMotion: () => false,
    })

    const code = "fw 10\nwait 0.5\nfw 20"
    grant = { place: "core", addr: "A" }
    live = { id: "A", text: code, line: 3 }
    playback.perform({ gone: [], source: code, runs: [{ slot: slot("core", "A"), name: "A", code }] }, { addr: "A", witness: SELF })
    playCues.onAdmitted()

    const lampBefore = cues.get("core-walk-lamp")
    assert.ok(lampBefore, "live lamp cue is mounted immediately for waiting program")
    assert.equal(lampBefore.segments.length, 0, "line 3 has not drawn yet before wait completes")
    const setsAfterAdmit = cueSetCount

    scheduler.tick(600)
    for (const fn of passWatchers) fn()

    assert.equal(cueSetCount, setsAfterAdmit, "lamp was NOT rebuilt or re-set on tick")
    const lampAfter = cues.get("core-walk-lamp")
    assert.equal(lampAfter, lampBefore, "same live lamp object observes CueLedger growth directly")
    assert.equal(lampAfter.segments.length, 1, "line 3 lights up automatically once wait resolves")
    assert.ok(near3(lampAfter.segments[0].from, [10, 0, 0]))
    assert.ok(near3(lampAfter.segments[0].to, [30, 0, 0]))
    assert.equal(lampAfter.animating(1000), true, "kindles lazily on first appearance")
    assert.equal(lampAfter.animating(1300), false, "settles with zero RAF")
    playCues.dispose()
})

test("executionTruncated disarms change flash honestly and >2048 segments still flash terminal pose changes", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0, maxRecurseDepth: 4 })
    const parseMemo = new Map()
    const cues = new Map()
    const passWatchers = new Set()
    let clock = 1000
    let grant = null
    let live = { id: "A", text: "", line: 1 }
    const turtle = {
        scheduler,
        upsertAmbient(slot, name, code, options = {}) {
            const held = parseMemo.get(slot)
            const ast = options.nodes ?? reparseProgram(code, held?.text ?? null, held?.ast ?? null)
            parseMemo.set(slot, { text: code, ast })
            scheduler.hotSwapChild(slot, {
                name, source: options.source ?? null,
                code: { ast, functions: null }, style: { color: "silver" },
            }, { deferStart: true })
            drive(scheduler)
            for (const fn of passWatchers) fn()
            return { success: true }
        },
        removeAmbient(slot) { scheduler.removeChild(slot); parseMemo.delete(slot) },
        programFor(slot) { return parseMemo.get(slot)?.ast ?? null },
        light() {}, reflectGate() {}, handLocalChoices() { return [] },
        setCue(k, c) { if (c == null) cues.delete(k); else cues.set(k, c) },
        onPass(fn) { passWatchers.add(fn); return () => passWatchers.delete(fn) },
        onAcceptedChange() { return () => {} },
    }
    const slot = (place, addr) => `${place}/${addr}`
    const law = {
        seatOf: (addr, place) => slot(place, addr),
        bindingsOf: (addr, place) => [{ root: "document", slot: slot(place, addr) }],
    }
    const playback = createScenePlayback(turtle, { law, grantOf: () => grant })
    const core = playback.controls("core", () => live.id)
    const playCues = createCorePlayCues({
        turtle, core,
        treeOf: (addr, place) => turtle.programFor(law.seatOf(addr, place)),
        readLiveDoc: () => live, now: () => clock, reducedMotion: () => false,
    })
    const run = (text) => {
        grant = { place: "core", addr: "A" }
        live = { id: "A", text, line: 1 }
        playback.perform({ gone: [], source: text, runs: [{ slot: slot("core", "A"), name: "A", code: text }] }, { addr: "A", witness: SELF })
        playCues.onAdmitted()
    }

    run("def deep n do\n fw 1\n deep n + 1\nend\ndeep 1")
    live = { id: "A", text: "def deep n do\n fw 2\n deep n + 1\nend\ndeep 1", line: 1 }
    playCues.onDocChange({ id: "A", local: true })
    run(live.text)
    assert.equal(cues.get("core-change-flash") ?? null, null, "executionTruncated run disarms Change Flash honestly")

    run("loop 2100 do\n fw 1\nend\nrt 0")
    live = { id: "A", text: "loop 2100 do\n fw 1\nend\nrt 90", line: 4 }
    playCues.onDocChange({ id: "A", local: true })
    run(live.text)
    const f = cues.get("core-change-flash")
    assert.ok(f, "oversized (>2048 seg) run still flashes decoupled terminal pose change")
    assert.equal(f.coverage, null)
    assert.equal(f.pose?.turned, true)
    playCues.dispose()
})

test("paced first-stroke inFlight lights live lamp before knot 1 commits and GPU mode skips eager 2D segment projection", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const parseMemo = new Map()
    const cues = new Map()
    const passWatchers = new Set()
    let clock = 1000
    let grant = null
    let live = { id: "A", text: "", line: 2 }
    const turtle = {
        scheduler,
        hasGpuCue: true,
        upsertAmbient(slot, name, code, options = {}) {
            const held = parseMemo.get(slot)
            const ast = options.nodes ?? reparseProgram(code, held?.text ?? null, held?.ast ?? null)
            parseMemo.set(slot, { text: code, ast })
            scheduler.hotSwapChild(slot, {
                name, source: options.source ?? null,
                code: { ast, functions: null }, style: { color: "silver" },
            }, { deferStart: true })
            scheduler.tick(0)
            for (const fn of passWatchers) fn()
            return { success: true }
        },
        removeAmbient(slot) { scheduler.removeChild(slot); parseMemo.delete(slot) },
        programFor(slot) { return parseMemo.get(slot)?.ast ?? null },
        light() {}, reflectGate() {}, handLocalChoices() { return [] },
        setCue(k, c) { if (c == null) cues.delete(k); else cues.set(k, c) },
        onPass(fn) { passWatchers.add(fn); return () => passWatchers.delete(fn) },
        onAcceptedChange() { return () => {} },
    }
    const slot = (place, addr) => `${place}/${addr}`
    const law = {
        seatOf: (addr, place) => slot(place, addr),
        bindingsOf: (addr, place) => [{ root: "document", slot: slot(place, addr) }],
    }
    const playback = createScenePlayback(turtle, { law, grantOf: () => grant })
    const core = playback.controls("core", () => live.id)
    const playCues = createCorePlayCues({
        turtle, core,
        treeOf: (addr, place) => turtle.programFor(law.seatOf(addr, place)),
        readLiveDoc: () => live, now: () => clock, reducedMotion: () => false,
    })

    const code = "speed 50\nfw 100"
    grant = { place: "core", addr: "A" }
    live = { id: "A", text: code, line: 2 }
    playback.perform({ gone: [], source: code, runs: [{ slot: slot("core", "A"), name: "A", code }] }, { addr: "A", witness: SELF })
    playCues.onAdmitted()

    const frame = scheduler.root.children.get(slot("core", "A"))
    assert.ok(frame.inFlight?.draw, "first stroke is actively inFlight before knot 1 commits")
    const lamp = cues.get("core-walk-lamp")
    assert.ok(lamp, "live lamp mounts while first stroke is flying")
    assert.equal(lamp.hasStrokes, true, "hasStrokes is true for flying first stroke")
    assert.equal(lamp.segments.length, 0, "GPU mode skips eager 2D segment projection")
    const gpu = lamp.gpuState(1050)
    assert.ok(gpu && gpu.activeIntensity > 0, "gpuState activates immediately to light syncLiveTip")
    playCues.dispose()
})

test("cross-admission exhale still paints 2D stroke fallback when GPU handles only active admission", async () => {
    const { makeLiveWalkLampCue } = await import("../../../assets/js/turtling/play_cue_paint.js")
    const adOld = { id: "old" }
    const adNew = { id: "new" }
    const mask = new Uint8Array([0, 1])
    const cue = makeLiveWalkLampCue({
        sourceAdmission: adNew,
        startedAt: 1000,
        read: () => ({
            provenance: { size: 2 },
            matchMask: mask,
            hasStrokes: true,
            segments: [{ from: [0, 0, 0], to: [10, 0, 0] }],
            segmentsOverflow: false,
            turns: [],
            glides: [],
            heads: [],
            version: "1",
        }),
        exhaling: {
            sourceAdmission: adOld,
            provenance: { size: 2 },
            matchMask: mask,
            hasStrokes: true,
            segments: [{ from: [0, 0, 0], to: [0, 10, 0] }],
            turns: [],
            glides: [],
            heads: [],
            fromIntensity: 1,
        },
    })

    const gpu = cue.gpuState(1050)
    assert.ok(gpu && gpu.activeIntensity > 0 && gpu.exhaleIntensity === 0)

    let strokesPainted = 0
    const fakeCtx = {
        save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
        stroke() { strokesPainted++ },
        setLineDash() {},
    }
    cue.paint({
        now: 1050,
        gpuStrokesActive: true,
        gpuActiveStrokes: true,
        gpuExhaleStrokes: false,
        drawCtx: () => fakeCtx,
        project: (a, b) => [[a[0], a[1]], [b[0], b[1]]],
        projectPoint: (p) => [p[0], p[1]],
        palette: { light: false, sunRgb: [245, 165, 82], moonRgb: [252, 232, 212], ashRgb: [160, 160, 160], kindleRgb: [255, 220, 160] },
    })
    assert.ok(strokesPainted > 0, "cross-admission exhale strokes paint via 2D fallback instead of vanishing")
})

