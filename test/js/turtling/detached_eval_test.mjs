import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { evaluateCandidate, observeCandidate } from "../../../assets/js/turtling/detached_eval.js"
import { nearestSighting, sightingsAtLine, summarizeLine } from "../../../assets/js/turtling/witness.js"
import { createActorState } from "../../../assets/js/turtling/executor.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { Versor } from "../../../assets/js/turtling/mafs/versors.js"
import { buildWorld, fork, worldOf } from "../laws/harness.mjs"

const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-3) => near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps)

const ALLOWED_IMPORTS = new Set([
    "./scheduler.js",
    "./parse.js",
    "./mafs/parse.js",
    "./mafs/evaluate.js",
    "./mafs/term_readings.js",
    "./mafs/versors.js",
    "./trial_inputs.js",
    "./se3.js",
    "./frame_tree.js",
    "./cue_ledger.js",
    "./epoch.js",
    "./walk_cursor.js",
    "./witness.js",
    "./laws/hand_choices.js",
])

test("detached_eval obeys strict turtling-only import allowlist, uses no wall clock, and never touches live worlds or Math.random", () => {
    const src = readFileSync(new URL("../../../assets/js/turtling/detached_eval.js", import.meta.url), "utf8")
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map(m => m[1])
    assert.ok(imports.length > 0)
    for (const spec of imports) {
        assert.ok(ALLOWED_IMPORTS.has(spec), `disallowed import in detached_eval.js: ${spec}`)
    }
    assert.doesNotMatch(src, /performance\.now/, "must never read wall clock")
    const reader = readFileSync(new URL("../../../assets/js/turtling/mafs/term_readings.js", import.meta.url), "utf8")
    const dependencies = [...reader.matchAll(/from\s+["']([^"']+)["']/g)].map(m => m[1])
    assert.deepEqual(dependencies.sort(), ["./evaluate.js", "./parse.js"])
    assert.doesNotMatch(reader, /performance\.now|Math\.random|Date\.now/)

    let admissions = 0, notices = 0, shouts = 0, draws = 0
    const origRandom = Math.random
    Math.random = () => { draws++; return 0.5 }
    try {
        const live = buildWorld({
            clock: () => 0,
            onShout: () => { shouts++ },
            admit: ({ requested }) => { admissions++; return { accepted: true, transform: requested } },
        })
        const frame = live.hotSwapChild("live", fork("live", "speed 60\nfw 120"), { fresh: true, deferStart: true })
        live.onAcceptedChange(() => { notices++ })
        live.tick(500)
        const snap = () => ({ pose: worldOf(frame), H: live.lastTickTime, motion: live.motionRevision, admissions, notices, shouts })
        const before = snap()

        const ok = evaluateCandidate("fw 40\nrt 90\nfw 20")
        assert.equal(ok.status, "ready")
        const traced = evaluateCandidate("fw 40\nrt 90\nfw 20", { witness: { terms: true } })
        assert.equal(traced.status, "ready")
        assert.equal(traced.basis.digest, ok.basis.digest)
        assert.equal(evaluateCandidate("fw random", { witness: { terms: true } }).status, "unavailable")
        assert.equal(evaluateCandidate("shout 'nope' 1").status, "unavailable")

        const hiddenRandom = parseProgram("def pick(n) do\n  fw (n + random)\nend")[0]
        const dynamicRefusal = evaluateCandidate("pick(1)", {
            env: { functions: { pick: { parameters: ["n"], body: hiddenRandom.children } } },
        })
        assert.equal(dynamicRefusal.status, "unavailable")
        assert.equal(dynamicRefusal.reason, "nondeterministic-random", "runtime sentinel must catch random hidden in env.functions")

        assert.deepEqual(snap(), before, "live world must be completely untouched by detached evaluations")
        assert.equal(draws, 0, "global Math.random must never be touched even when static scan is bypassed")
    } finally {
        Math.random = origRandom
    }
})

test("contiguous walks, pen-up jumps, pure turns, and empty source map honestly to immutable Epochs", () => {
    const walk = evaluateCandidate("fw 20\nlt 90\nfw 10")
    assert.equal(walk.status, "ready")
    assert.equal(walk.extent, "finished")
    assert.equal(walk.witness, null)
    assert.equal(walk.epochs.length, 1)
    assert.equal(walk.epochs[0].origin, "potential")
    assert.ok(near3(walk.epochs[0].epoch.sample(0).position, [0, 0, 0]))
    assert.ok(near3(walk.epochs[0].epoch.sample(1).position, [20, 10, 0]))
    assert.ok(near3(walk.terminalPose.position, [20, 10, 0]))
    assert.ok(Object.isFrozen(walk) && Object.isFrozen(walk.epochs) && Object.isFrozen(walk.terminalPose.position))

    const jumped = evaluateCandidate("fw 10\njmp 30\nfw 10")
    assert.equal(jumped.status, "ready")
    assert.equal(jumped.epochs.length, 2, "pen-up jmp must split runs rather than bridging a chord")
    assert.deepEqual(jumped.epochs.map(e => e.origin), ["trace", "potential"])
    assert.ok(near3(jumped.epochs[0].epoch.sample(1).position, [10, 0, 0]))
    assert.ok(near3(jumped.epochs[1].epoch.sample(0).position, [40, 0, 0]))
    assert.ok(near3(jumped.epochs[1].epoch.sample(1).position, [50, 0, 0]))

    const turn = evaluateCandidate("rt 90")
    assert.equal(turn.status, "ready")
    assert.equal(turn.epochs.length, 1)
    assert.equal(turn.epochs[0].origin, "point")
    assert.equal(turn.epochs[0].anchor, "from-here")

    const empty = evaluateCandidate("")
    assert.equal(empty.status, "ready")
    assert.equal(empty.extent, "finished")
    assert.deepEqual(empty.epochs, [])
    assert.ok(near3(empty.terminalPose.position, [0, 0, 0]))
})

test("inspecting terms preserves the active call and its argument identities", () => {
    for (const [source, distance] of [
        ["fn twice(x) x*2\nfw twice(3)", 6],
        ["fn twice(n) n*2\nfn nested(t) twice(t)+t\nfw nested(3)", 9],
        ["let M=(5,0)\nfn half(p) p.x/2\nfw half(M)", 2.5],
    ]) {
        const plain = evaluateCandidate(source)
        const inspected = evaluateCandidate(source, { witness: { terms: true } })
        assert.deepEqual(plain.terminalPose.position, [distance, 0, 0])
        assert.equal(inspected.status, "ready", inspected.error)
        assert.deepEqual(inspected.terminalPose, plain.terminalPose, source)
        const move = inspected.witness.sightings.at(-1)
        assert.equal(Number(move.terms.find(term => term.argument)?.value), distance)
    }
})

test("nested as frames emit settled and in-flight epochs honestly in world coordinates", () => {
    const settled = evaluateCandidate("fw 10\nas 'wing' do\n  lt 90\n  fw 20\nend")
    assert.equal(settled.status, "ready")
    assert.equal(settled.basis.coordChart, "world")
    assert.equal(settled.epochs.length, 2)
    assert.ok(near3(settled.epochs[0].epoch.sample(1).position, [10, 0, 0]))
    assert.ok(near3(settled.epochs[1].epoch.sample(0).position, [10, 0, 0]), "nested frame starts at parent world pose")
    assert.ok(near3(settled.epochs[1].epoch.sample(1).position, [10, 20, 0]), "nested frame ends in world coordinates")

    const flying = evaluateCandidate("fw 10\nas 'wing' do\n  speed 20\n  lt 90\n  fw 20\nend", { ageMs: 500 })
    assert.equal(flying.status, "ready")
    assert.equal(flying.extent, "in-flight")
    assert.equal(flying.epochs.length, 2)
    const wingEpoch = flying.epochs[1].epoch
    assert.ok(near3(wingEpoch.sample(wingEpoch.t0).position, [10, 0, 0]))
    assert.ok(near3(wingEpoch.sample(wingEpoch.t1).position, [10, 10, 0]), "in-flight nested frame projects in world coordinates")
})

test("a focus skips visits without welding their neighbours, even on the same loop line", () => {
    for (const [tail, runs] of [["rt 0", 1], ["jmp 0", 3], ["fw 5\n fw -5", 3]]) {
        const code = `loop 3 do\n fw 10\n ${tail}\nend`
        const focused = evaluateCandidate(code, { focus: { line: 2 } })
        assert.equal(focused.status, "ready")
        assert.equal(focused.cue.segments.length, 3)
        assert.equal(focused.epochs.length, runs, tail)
    }
})

test("a parked stroke cannot spend a later lift before it reaches the sink", () => {
    for (const pace of ["", "speed 100\n"]) {
        const code = pace + "fw 1\njmp 0\nfw 1\njmp 0\nfw 1"
        const focused = evaluateCandidate(code, { focus: { line: 1, endLine: code.split("\n").length } })
        assert.equal(focused.status, "ready")
        assert.equal(focused.epochs.length, 3)
    }
})

test("focus never joins two owners or two lifts, but keeps one curved glide together", () => {
    const focus = code => evaluateCandidate(code, { focus: { line: 1, endLine: code.split("\n").length } })
    const siblings = focus("as A do\n fw 10\nend\nas B do\n jmpto 10 0\n fw 10\nend")
    assert.equal(siblings.epochs.length, 2)
    assert.equal(focus("jmp 10\njmp 0\njmp 10").epochs.length, 2)
    const arc = evaluateCandidate("speed 100\narc (100/(2*pi)) 360", { focus: { line: 2 }, env: { penDown: false } })
    assert.equal(arc.cue.segments.length, 0)
    assert.equal(arc.epochs.length, 1)
    assert.equal(arc.epochs[0].epoch.knots.length, arc.cue.glides.length + 1)
})

test("focus isolates only the candidate tail epochs inside a full program with def, loop, and let", () => {
    const code = [
        "def leg(n) do",
        "  fw n",
        "end",
        "let step = 15",
        "fw 50",
        "lt 90",
        "leg(step)",
    ].join("\n")

    const res = evaluateCandidate(code, { focus: { line: 6, endLine: 7 } })
    assert.equal(res.status, "ready")
    assert.equal(res.basis.kind, "full-source")
    assert.deepEqual(res.basis.focus, { line: 6, endLine: 7 })
    assert.equal(res.epochs.length, 1, "focused tail emits only the tail segment, not the prefix fw 50")
    assert.equal(res.epochs[0].origin, "potential")
    assert.ok(near3(res.epochs[0].epoch.sample(0).position, [50, 0, 0]), "tail starts where prefix ended")
    assert.ok(near3(res.epochs[0].epoch.sample(1).position, [50, 15, 0]), "tail runs def leg(step) after lt 90")
    assert.ok(near3(res.terminalPose.position, [50, 15, 0]))
})

test("explicit env pose, vars, and AST functions evaluate a detached tail without aliasing or accepting closures", () => {
    const pose = {
        position: [10, 5, 0],
        rotation: Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 90),
    }
    const vars = { step: 20, dims: [3, 4] }
    const defAst = parseProgram("def hop(d) do\n  fw d\nend")[0]
    const functions = { hop: { parameters: ["d"], body: defAst.children } }

    const res = evaluateCandidate("hop(step)", { env: { pose, vars, functions } })
    assert.equal(res.status, "ready")
    assert.equal(res.basis.kind, "tail-from-basis")
    assert.equal(res.epochs.length, 1)
    assert.ok(near3(res.epochs[0].epoch.sample(0).position, [10, 5, 0]))
    assert.ok(near3(res.epochs[0].epoch.sample(1).position, [10, 25, 0]))
    assert.ok(near3(res.terminalPose.position, [10, 25, 0]))

    pose.position[0] = 999
    vars.dims[0] = 999
    assert.deepEqual(res.basis.pose.position, [10, 5, 0], "mutating caller pose must not mutate basis")
    assert.deepEqual(res.basis.vars.dims, [3, 4], "mutating caller arrays must not mutate frozen vars snapshot")

    const emptyAtPose = evaluateCandidate("", {
        env: { pose: { position: [7, -3, 2], rotation: Versor.raw(1, 0, 0, 0) } },
    })
    assert.equal(emptyAtPose.status, "ready")
    assert.ok(near3(emptyAtPose.terminalPose.position, [7, -3, 2]), "frame cell and actor state must agree at t=0")

    const cyclicNode = { type: "Call", value: "fw", children: [] }
    cyclicNode.children.push(cyclicNode)
    const unhashable = evaluateCandidate("fw 10", {
        env: { functions: { bad: { parameters: [], body: [cyclicNode] } } },
    })
    assert.equal(unhashable.status, "unavailable")
    assert.equal(unhashable.reason, "unhashable-basis")

    assert.equal(evaluateCandidate("fw 10", { env: { vars: { __depth__: 2 } } }).reason, "invalid-vars")
    assert.equal(evaluateCandidate("fw 10", { env: { vars: { buf: new Float64Array([1]) } } }).reason, "invalid-vars")
    assert.equal(evaluateCandidate("fw 10", { env: { functions: { bad: () => 1 } } }).reason, "invalid-functions")
    assert.equal(evaluateCandidate("fw 10", { env: { pose: { position: [NaN, 0, 0], rotation: Versor.raw(1, 0, 0, 0) } } }).reason, "invalid-pose")
    assert.throws(
        () => createActorState({ lens: true, transform: SE3.identity() }),
        /lens and explicit transform are mutually exclusive/,
    )
})

test("event-driven stepping crosses wait and paced speed without tick-spinning, and finite ageMs captures in-flight motion", () => {
    const paced = evaluateCandidate("speed 60\nfw 60\nwait 1\nfw 60", { caps: { maxTicks: 8 } })
    assert.equal(paced.status, "ready")
    assert.equal(paced.extent, "finished")
    assert.ok(near3(paced.terminalPose.position, [120, 0, 0]))
    assert.ok(paced.epochs.length >= 1)

    const mid = evaluateCandidate("speed 60\nfw 120", { ageMs: 500 })
    assert.equal(mid.status, "ready")
    assert.equal(mid.extent, "in-flight")
    assert.ok(near3(mid.terminalPose.position, [30, 0, 0]))
    assert.equal(mid.epochs.length, 1, "in-flight motion must still emit a visible partial Epoch")
    const ep = mid.epochs[0].epoch
    assert.ok(near3(ep.sample(ep.t0).position, [0, 0, 0]))
    assert.ok(near3(ep.sample(ep.t1).position, [30, 0, 0]))

    const tooLong = evaluateCandidate("wait 10\nfw 10", { caps: { maxAgeMs: 2000 } })
    assert.equal(tooLong.status, "unavailable")
    assert.equal(tooLong.reason, "age-outside-trial")
})

test("random, side effects, parse/runtime errors, execution truncation, and trace overflow refuse honestly", () => {
    assert.equal(evaluateCandidate("fw random").reason, "nondeterministic-random")
    assert.equal(evaluateCandidate("def f() do\n  fw random\nend\nf()").reason, "nondeterministic-random")
    assert.equal(evaluateCandidate("shout 'hi' 1").reason, "side-effect-refused")

    const randAllowed = evaluateCandidate("fw (10 + random)", { allowRandom: true })
    assert.equal(randAllowed.status, "ready")
    assert.equal(randAllowed.basis.seedPolicy, "nondeterministic")
    assert.equal(randAllowed.basis.digest, null, "nondeterministic draws must not claim a content-addressed digest")

    const parseBad = evaluateCandidate("loop 3 do\n  fw 10")
    assert.equal(parseBad.status, "refused")
    assert.equal(parseBad.reason, "parse-error")

    const runtimeBad = evaluateCandidate("stop")
    assert.equal(runtimeBad.status, "refused")
    assert.equal(runtimeBad.reason, "runtime-error")

    const deep = evaluateCandidate(
        "def spiral(n) do\n  when n > 0 do\n    fw n\n    spiral(n - 1)\n  end\nend\nspiral(20)",
        { caps: { maxRecurseDepth: 3 } },
    )
    assert.equal(deep.status, "unavailable")
    assert.equal(deep.reason, "execution-truncated")

    const overflow = evaluateCandidate("loop 20 do\n  fw 5\n  rt 15\nend", { caps: { traceMax: 3 } })
    assert.equal(overflow.status, "unavailable")
    assert.equal(overflow.reason, "trace-overflow")
})

test("basis is 64-bit content-addressed, canonicalizes -0, and detects every basis dimension change", () => {
    const a1 = evaluateCandidate("fw 10")
    const a2 = evaluateCandidate("fw 10")
    assert.equal(a1.basis.digest, a2.basis.digest)
    assert.match(a1.basis.digest, /^[0-9a-f]{16}$/)
    assert.equal(a1.basis.coordChart, "world")
    assert.equal(a1.basis.seedPolicy, "deterministic")

    const negZero = evaluateCandidate("fw 10", {
        env: { pose: { position: [-0, 0, 0], rotation: Versor.raw(1, -0, 0, 0) } },
    })
    const posZero = evaluateCandidate("fw 10", {
        env: { pose: { position: [0, 0, 0], rotation: Versor.raw(1, 0, 0, 0) } },
    })
    assert.equal(negZero.basis.digest, posZero.basis.digest, "-0 and +0 must hash identically")

    const bSource = evaluateCandidate("fw 11")
    const bAge = evaluateCandidate("fw 10", { ageMs: 100 })
    const bFocus = evaluateCandidate("fw 10", { focus: { line: 1, endLine: 1 } })
    const bPen = evaluateCandidate("fw 10", { env: { penDown: false } })
    const bVars = evaluateCandidate("fw 10", { env: { vars: { k: 1 } } })
    const pose = { position: [1, 2, 3], rotation: Versor.raw(1, 0, 0, 0) }
    const bPose1 = evaluateCandidate("fw 10", { env: { pose } })
    pose.position[0] = 9
    const bPose2 = evaluateCandidate("fw 10", { env: { pose } })

    const digests = new Set([
        a1.basis.digest,
        bSource.basis.digest,
        bAge.basis.digest,
        bFocus.basis.digest,
        bPen.basis.digest,
        bVars.basis.digest,
        bPose1.basis.digest,
        bPose2.basis.digest,
    ])
    assert.equal(digests.size, 8, "every basis dimension must change the content-addressed digest")
})

test("pull-only witness captures recursion depth, callStack, live vars, and 3D world segments for Drawing->Code lookup", () => {
    const code = [
        "def branch(size) do",
        "  when size >= 10 do",
        "    fw size",
        "    lt 90",
        "    branch(size / 2)",
        "  end",
        "end",
        "branch(40)",
    ].join("\n")

    const quiet = evaluateCandidate(code)
    assert.equal(quiet.status, "ready")
    assert.equal(quiet.witness, null, "witness remains null unless explicitly pulled")

    const pulled = evaluateCandidate(code, { witness: true })
    assert.equal(pulled.status, "ready")
    assert.equal(pulled.witness.basisDigest, pulled.basis.digest)
    assert.equal(pulled.witness.truncated, false)

    const fwVisits = sightingsAtLine(pulled.witness, 3)
    assert.equal(fwVisits.length, 3)
    assert.deepEqual(fwVisits.map(s => s.callDepth), [1, 2, 3])
    assert.deepEqual(fwVisits.map(s => s.callStack), [
        ["branch"],
        ["branch", "branch"],
        ["branch", "branch", "branch"],
    ])
    assert.deepEqual(fwVisits.map(s => s.vars.size), [40, 20, 10])
    assert.ok(fwVisits.every(s => !("__depth__" in s.vars)))
    assert.ok(fwVisits.every(s => s.drew === true))

    const summary = summarizeLine(pulled.witness, 3)
    assert.equal(summary.visits, 3)
    assert.equal(summary.minDepth, 1)
    assert.equal(summary.maxDepth, 3)
    assert.equal(summary.trajectories.length, 3, "each recursion depth keeps its own trajectory")

    const twigHit = nearestSighting(pulled.witness, [35, 20, 0], { line: 3, maxDist: 1 })
    assert.ok(twigHit)
    assert.equal(twigHit.matches.length, 1)
    assert.equal(twigHit.matches[0].callDepth, 3)
    assert.equal(twigHit.matches[0].vars.size, 10)
    assert.ok(near3(twigHit.matches[0].position, [40, 20, 0]))
    assert.ok(near3(twigHit.matches[0].endPosition, [30, 20, 0]))
})

test("a changed helper can withdraw a path without losing the new scalar from the witness", () => {
    const source = `fn f(t) path((0,0),(t,0))
let rail=f(7)
fn f(t) t+5
fw 1`
    for (const witness of [false, true, { terms: true }]) {
        const result = evaluateCandidate(source, { witness })
        assert.equal(result.status, "ready")
        assert.equal(result.cue.segments.length, 1)
        if (!witness) continue
        const rows = result.witness.sightings
        assert.deepEqual(rows[1].omittedVars, ["rail"])
        assert.equal(rows.at(-1).vars.rail, 12)
        assert.deepEqual(rows.at(-1).omittedVars, [])
    }
    const revived = evaluateCandidate(source + "\nfn f(t) path((2,0),(t,0))\nfw 1", { witness: true })
    assert.equal(revived.status, "ready")
    assert.equal(revived.cue.segments.length, 3)
    assert.deepEqual(revived.witness.sightings.at(-1).omittedVars, ["rail"])
})

test("a figure capturing a path before the first commit cannot consume its mark", () => {
    const score = `fn line(t) path((0,0),(t,0))
let rail=line(7)
def draw n do
  fw n
end
let a=draw 1`
    for (const witness of [false, true]) {
        const result = evaluateCandidate(score, { witness })
        assert.equal(result.status, "ready")
        assert.deepEqual(result.cue.segments.map(s => s.to[0]).sort(), [1, 7])
    }
})

test("a name entering the world can take a forwarded rule's place before the first commit", () => {
    const page = `fn edge(t) (t,t*t)
fn plot(f) path(f,steps(0..1,2))
let rail=plot(edge)
fw 2`
    for (const witness of [false, true]) {
        const trial = tail => evaluateCandidate(page + "\n" + tail + "\nfw 3", { witness })
        for (const newName of ["let edge", "let edge=14"]) {
            const result = trial(newName)
            assert.equal(result.status, "ready")
            assert.equal(result.cue.segments.length, 2, newName)
            if (witness) assert.deepEqual(result.witness.sightings.at(-1).omittedVars, [])
        }
        assert.deepEqual(trial("fn edge(t) (t+10,t)").cue.segments.at(-1).to, [11, 1, 0])
    }
})

test("witness respects line filtering, per-frame loopPath tuples, and nested as frame world coordinates", () => {
    const code = [
        "fw 10",
        "loop 2 do",
        "  fw 5",
        "end",
        "as 'wing' do",
        "  fw 12",
        "end",
    ].join("\n")

    const res = evaluateCandidate(code, { witness: { lines: [3, 6] } })
    assert.equal(res.status, "ready")
    assert.equal(res.witness.sightings.length, 3)

    const loopVisits = sightingsAtLine(res.witness, 3)
    assert.equal(loopVisits.length, 2)
    assert.deepEqual(loopVisits.map(s => s.loopPath), [[[2, 0]], [[2, 1]]])

    const wingVisits = sightingsAtLine(res.witness, 6)
    assert.equal(wingVisits.length, 1)
    assert.equal(wingVisits[0].frameName, "wing")
    assert.ok(near3(wingVisits[0].position, [20, 0, 0]))
    assert.ok(near3(wingVisits[0].endPosition, [32, 0, 0]))
})

test("focus on a loop header with a nested binding uses shared walk_cursor coverage", () => {
    const code = [
        "loop 2 do",
        "  let s = 10",
        "  fw s",
        "end",
        "fw 30",
    ].join("\n")
    const res = evaluateCandidate(code, { focus: { line: 1, endLine: 1 } })
    assert.equal(res.status, "ready")
    assert.equal(res.epochs.length, 1)
    assert.ok(near3(res.epochs[0].epoch.sample(0).position, [0, 0, 0]))
    assert.ok(near3(res.epochs[0].epoch.sample(1).position, [20, 0, 0]))
})

test("focused pure turn emits a turnEpoch pointing toward the post-turn heading", () => {
    const res = evaluateCandidate("fw 20\nrt 90", { focus: { line: 2, endLine: 2 } })
    assert.equal(res.status, "ready")
    assert.equal(res.epochs.length, 1)
    const turn = res.epochs[0].epoch.turn
    assert.ok(turn)
    assert.ok(near3(turn.position, [20, 0, 0]))
    assert.ok(near3(turn.start, [1, 0, 0]))
    assert.ok(near3(turn.end, [0, -1, 0]))
    assert.ok(near3(turn.forward, [0, -1, 0]))
    assert.ok(near(turn.angleRad, -Math.PI / 2, 1e-6))
})

test("evaluateCandidate returns lossless frozen cue preserving glides, strokes, turns, and goto heading", () => {
    const glideRes = evaluateCandidate("fw 50\njmpto [30, -40]", { focus: { line: 2, endLine: 2 } })
    assert.equal(glideRes.status, "ready")
    assert.equal(Object.isFrozen(glideRes.cue), true)
    assert.equal(glideRes.cue.segments.length, 0)
    assert.equal(glideRes.cue.glides.length, 1)
    assert.ok(near3(glideRes.cue.glides[0].from, [50, 0, 0]))
    assert.ok(near3(glideRes.cue.glides[0].to, [30, -40, 0]))

    const gotoRes = evaluateCandidate("fw 50\ngoto [30, -40]", { focus: { line: 2, endLine: 2 } })
    assert.equal(gotoRes.status, "ready")
    assert.equal(gotoRes.cue.segments.length, 1)
    assert.equal(gotoRes.cue.glides.length, 0)
    assert.equal(gotoRes.cue.heads.length, 1)
    assert.ok(near3(gotoRes.cue.heads[0].position, [30, -40, 0]))
    assert.ok(near3(gotoRes.cue.heads[0].forward, [1, 0, 0]))

    const comboRes = evaluateCandidate("fw 20\nlt 90\nfw 15")
    assert.equal(comboRes.status, "ready")
    assert.equal(comboRes.cue.segments.length, 2)
    assert.equal(comboRes.cue.turns.length, 1)
    assert.equal(comboRes.cue.heads.length, 1)
    assert.ok(near3(comboRes.cue.heads[0].position, [20, 15, 0]))
    assert.ok(near3(comboRes.cue.heads[0].forward, [0, 1, 0]))

    const aimRes = evaluateCandidate("fw 50\nfaceto [100, 0]", { focus: { line: 2, endLine: 2 } })
    assert.equal(aimRes.status, "ready")
    assert.equal(aimRes.cue.segments.length, 0)
    assert.equal(aimRes.cue.turns.length, 1)
    assert.ok(near(aimRes.cue.turns[0].angleRad, 0, 1e-6))
    assert.ok(near3(aimRes.cue.turns[0].end, [1, 0, 0]))
})

test("whole-cue reads literate meadows, deeply freezes segments, preserves overflow honesty, and keeps focused misses empty", () => {
    const meadow = evaluateCandidate("###\nNotes\n###\nfw 1")
    assert.equal(meadow.status, "ready")
    assert.equal(meadow.cue.segmentsOverflow, false)
    assert.equal(meadow.cue.segments.length, 1)
    assert.ok(near3(meadow.cue.segments[0].from, [0, 0, 0]))
    assert.ok(near3(meadow.cue.segments[0].to, [1, 0, 0]))
    assert.equal(Object.isFrozen(meadow.cue.segments), true)
    assert.equal(Object.isFrozen(meadow.cue.segments[0]), true)
    assert.equal(Object.isFrozen(meadow.cue.segments[0].from), true)
    assert.equal(Object.isFrozen(meadow.cue.segments[0].to), true)

    const meadowFocused = evaluateCandidate("###\nNotes\n###\nfw 1", { focus: { line: 4, endLine: 4 } })
    assert.equal(meadowFocused.status, "ready")
    assert.equal(meadowFocused.cue.segmentsOverflow, false)
    assert.equal(meadowFocused.cue.segments.length, 0)

    const overflow = evaluateCandidate("loop 2049 do\n  fw 1\nend\nrt 45", { witness: true })
    assert.equal(overflow.status, "ready")
    assert.equal(overflow.cue.segments, null)
    assert.equal(overflow.cue.segmentsOverflow, true)
    assert.ok(overflow.cue.turns.length >= 1)
    assert.ok(near3(overflow.terminalPose.position, [2049, 0, 0]))
    assert.ok(overflow.witness)
    assert.equal(overflow.witness.truncated, true)

    const pureTurn = evaluateCandidate("rt 45")
    assert.equal(pureTurn.status, "ready")
    assert.equal(Object.isFrozen(pureTurn.terminalPose.rotation), true)
    assert.equal(pureTurn.cue.segmentsOverflow, false)
    assert.deepEqual(pureTurn.cue.segments, [])
    assert.equal(pureTurn.cue.turns.length, 1)

    const empty = evaluateCandidate("")
    assert.equal(empty.status, "ready")
    assert.equal(empty.cue.segmentsOverflow, false)
    assert.deepEqual(empty.cue.segments, [])
    assert.deepEqual(empty.cue.turns, [])
    assert.deepEqual(empty.cue.glides, [])
    assert.deepEqual(empty.cue.heads, [])

    const focusedMiss = evaluateCandidate("fw 10", { focus: { line: 9, endLine: 9 } })
    assert.equal(focusedMiss.status, "ready")
    assert.equal(focusedMiss.cue.segmentsOverflow, false)
    assert.deepEqual(focusedMiss.cue.segments, [])

    const inFlight = evaluateCandidate("speed 100\nfw 100", { ageMs: 500 })
    assert.equal(inFlight.status, "ready")
    assert.equal(inFlight.extent, "in-flight")
    assert.equal(inFlight.cue.segmentsOverflow, false)
    assert.equal(inFlight.cue.segments.length, 1)
    assert.ok(near3(inFlight.cue.segments[0].from, [0, 0, 0]))
    assert.ok(near3(inFlight.cue.segments[0].to, [50, 0, 0]))
    assert.equal(Object.isFrozen(inFlight.cue.segments[0]), true)
    assert.equal(Object.isFrozen(inFlight.cue.segments[0].to), true)
})

test("witness sightings capture frozen world entry SE3 across loops and rotated as-frames", () => {
    const forwardOf = (r) => [
        1 - 2 * (r.y * r.y + r.z * r.z),
        2 * (r.x * r.y + r.w * r.z),
        2 * (r.x * r.z - r.w * r.y),
    ]

    const hole = evaluateCandidate("loop 5 do\n  fw 100\n  rt \nend", { witness: true })
    assert.equal(hole.status, "ready")
    const rtSightings = hole.witness.sightings.filter(s => s.line === 3)
    assert.equal(rtSightings.length, 5)
    assert.ok(near3(rtSightings[0].position, [100, 0, 0]))
    assert.equal(Object.isFrozen(rtSightings[0].rotation), true)
    assert.ok(near3(forwardOf(rtSightings[0].rotation), [1, 0, 0]))

    const turned = evaluateCandidate("rt 90\nfw 10\nrt 45", { witness: true })
    assert.equal(turned.status, "ready")
    const secondTurn = turned.witness.sightings.find(s => s.line === 3)
    assert.ok(secondTurn?.rotation)
    assert.ok(near3(secondTurn.position, [0, -10, 0]))
    assert.ok(near3(forwardOf(secondTurn.rotation), [0, -1, 0]))

    const child = evaluateCandidate("fw 10\nrt 90\nas B do\n  fw 20\n  rt 45\nend", { witness: true })
    assert.equal(child.status, "ready")
    const childRt = child.witness.sightings.find(s => s.line === 5 && s.frameName === "B")
    assert.ok(childRt?.rotation)
    assert.ok(near3(childRt.position, [10, -20, 0]))
    assert.ok(near3(forwardOf(childRt.rotation), [0, -1, 0]))
})

test("hidden work can pause inside a stroke without moving a packet boundary", () => {
    const source = "fn angle\nloop 500 do\n fw 1\n rt angle\n fn angle angle+38\nend\nfill"
    const options = { witness: { terms: true, maxSightings: 4096 }, caps: { maxTicks: 1 } }
    const whole = evaluateCandidate(source, { ...options, epochs: false })
    assert.equal(whole.status, "ready")
    let work = 0, pauses = 0
    const run = observeCandidate(source, options, { prefixes: false, clock: () => ++work, sliceMs: 0 })
    let step
    while (!(step = run.next()).done) {
        assert.equal(step.value, null)
        pauses++
    }
    assert.ok(pauses > 4, 'poll more often than the ordinary 512 reductions')
    assert.deepEqual(step.value, whole)
})

test("a sliced drawing resumes across breaths and waits without replaying or spending extra logical ticks", () => {
    const source = "loop 800 do\n fw 1\n rt 3\nend\nfill\nwait 1\nrt 90\nfw 2"
    const options = { caps: { maxTicks: 2 }, witness: true }
    const whole = evaluateCandidate(source, options)
    assert.equal(whole.status, "ready")
    let time = 0
    const run = observeCandidate(source, options, { clock: () => ++time, sliceMs: 0 })
    const first = run.next().value
    assert.equal(first.extent, "building")
    const n = first.cue.segments.length
    assert.ok(n > 0 && n < 800)
    assert.equal(first.witness, undefined)
    assert.equal(first.terminalPose, undefined)
    let step
    do { step = run.next() } while (!step.done)
    assert.equal(first.cue.segments.length, n)
    assert.deepEqual(step.value.cue, whole.cue)
    assert.deepEqual(step.value.terminalPose, whole.terminalPose)
    assert.equal(step.value.witness.sightings.length, whole.witness.sightings.length)
    assert.deepEqual(step.value.epochs, [])
})

test("the work slice does not select evidence or certify a bounded result", () => {
    const source = "fw 10\nwait 1\nrt 90\nfw 5"
    const whole = evaluateCandidate(source)
    const lean = evaluateCandidate(source, { epochs: false })
    assert.deepEqual(lean.cue, whole.cue)
    assert.deepEqual(lean.epochs, [])

    let work = 0
    const timing = { clock: () => ++work, sliceMs: 0 }
    const animated = observeCandidate(source, { epochs: true }, timing)
    assert.equal(animated.next().value.extent, "building")
    const finished = animated.next().value
    assert.deepEqual(finished.cue, whole.cue)
    assert.deepEqual(finished.epochs.map(e => e.origin), whole.epochs.map(e => e.origin))
    assert.ok(finished.epochs.length > 0)

    const visits = observeCandidate(source, { witnessOnly: true, witness: true }, timing)
    assert.equal(visits.next().value.cue, null)
    const final = visits.next().value
    assert.ok(final.witness.sightings.length)
    assert.equal(final.cue, undefined)
    assert.equal(final.epochs, undefined)

    const caps = { maxCommands: 1 }
    const observed = observeCandidate(source, { caps }, { sliceMs: null }).next().value
    assert.equal(observed.status, "partial")
    assert.equal(observed.cue.segments.length, 1)
    const strict = evaluateCandidate(source, { caps })
    assert.equal(strict.status, "unavailable")
    assert.equal(strict.reason, observed.reason)
    assert.equal(strict.cue, undefined)
})

test("a detached depth cap bounds both the caller and its descendants without losing the return strokes", () => {
    const branch = "def branch n do\n fw n\n branch n+1\n fw 7\nend"
    const nested = "as sky do\n branch 1\nend"
    const caps = { maxRecurseDepth: 3, maxCommands: 30 }
    for (const [limit, body, steps] of [
        [700, "branch 1", [1, 2, 3, 7, 7, 7]],
        [700, nested, [1, 2, 3, 7, 7, 7]],
        [1, nested, [1, 2, 7, 7]],
        [1, "let F = branch 1", [1, 2, 3, 7, 7, 7]],
    ]) {
        const src = `${branch}\nlimitRecurse ${limit}\n${body}`
        const result = observeCandidate(src, { caps }, { clock: () => 0 }).next().value
        assert.equal(result.reason, "execution-truncated", src)
        assert.deepEqual(result.cue.segments.map(s => s.to[0] - s.from[0]), steps, src)
    }
})

test("visual observation keeps bounded ink but never promotes it to a completed walk", () => {
    const observe = (src, caps) => observeCandidate(src, { caps, witness: true }, { clock: () => 0 }).next().value
    const recursive = "def branch n do\n fw n\n branch n+1\n fw 7\nend\nbranch 1"
    const drawing = observe(recursive, { maxRecurseDepth: 3 })
    assert.equal(drawing.status, "partial")
    assert.equal(drawing.extent, "bounded")
    assert.equal(drawing.reason, "execution-truncated")
    assert.deepEqual(drawing.cue.segments.map(s => s.to[0] - s.from[0]), [1, 2, 3, 7, 7, 7])
    assert.equal(drawing.terminalPose, undefined)
    assert.equal(drawing.witness, undefined)
    assert.equal(observe("loop forever do\n fw 2\nend", { maxCommands: 8 }).cue.segments.length, 8)
    assert.equal(observe("loop 10 do\n fw 1\nend", { traceMax: 2 }).cue.segments.length, 10)
    assert.equal(observe("fw 10\nwait 61\nfw 1").cue.segments.length, 1)
    for (const src of ["fw 1\nshout 'test' 1", "fw 1\nfw random", "fw 1\nnoSuchThing 2"]) {
        assert.equal(observe(src).cue, undefined)
    }
})

test("a detached budget spans siblings, replacements and waits, but not separate trials", () => {
    const source = `as charge do
  loop 3 do
    as spear do
      fw 1
      lt 1
    end
    wait 1/15
  end
end`
    const caps = { maxCommands: 8 }
    for (const options of [{}, { witness: true, witnessOnly: true }]) {
        const result = evaluateCandidate(source, { caps, ...options })
        assert.equal(result.reason, "execution-truncated")
        assert.equal(result.witness, undefined)
        assert.equal(evaluateCandidate(source, { caps: { maxCommands: 9 }, ...options }).status, "ready")
        assert.equal(evaluateCandidate(source, { caps, ageMs: 0, ...options }).extent, "in-flight")
    }
    const siblings = "as A do\n fw 1\nend\nas B do\n fw 1\nend"
    assert.equal(evaluateCandidate(siblings, { caps: { maxCommands: 1 } }).reason, "execution-truncated")
    assert.equal(evaluateCandidate("loop 10000 do\n let a = 1\nend", { caps }).reason, "execution-truncated")
})

test("timed 360-iteration loop settles cleanly, wait 0 settles, forever and limit upsize refuse, invalid caps refuse", () => {
    const wave = `fn x 0
loop 360 do
  fw 50sin[x]
  rt 30
  fn x x+1
  wait 1/24
end`
    const settled = evaluateCandidate(wave, { witnessOnly: true, witness: { maxSightings: 4096, terms: true } })
    assert.equal(settled.status, "ready")
    assert.equal(settled.extent, "finished")
    assert.equal(settled.witness.truncated, false)
    assert.equal(settled.witness.sightings.filter(s => s.line === 3).length, 360)

    const zeroWait = evaluateCandidate("loop 3 do\n  wait 0\nend", { witnessOnly: true })
    assert.equal(zeroWait.status, "ready")
    assert.equal(zeroWait.extent, "finished")

    const infinite = evaluateCandidate("loop forever do\n  fw 1\n  wait 1/24\nend", { witnessOnly: true })
    assert.equal(infinite.status, "refused")

    const upsized = evaluateCandidate("limit 99999\nloop 500 do\n  fw 1\nend", { caps: { maxCommands: 100 } })
    assert.equal(upsized.status, "refused")

    for (const bad of [{ maxCommands: 0 }, { maxCommands: -1 }, { maxCommands: 1.5 }, { maxRecurseDepth: 0 }, { maxTicks: -1 }, { maxAgeMs: -1 }]) {
        const res = evaluateCandidate("fw 10", { caps: bad })
        assert.equal(res.status, "unavailable")
        assert.equal(res.reason, "invalid-caps")
    }
})

test("witness sightings carry scheduler-owned logical atMs for timed loops, child actors, and untimed loops", () => {
    const timed = evaluateCandidate("loop 4 do\n  fw 10\n  wait 0.5\nend", { witnessOnly: true, witness: { maxSightings: 64 } })
    assert.equal(timed.status, "ready")
    const fwTimes = timed.witness.sightings.filter(s => s.line === 2).map(s => s.atMs)
    const waitTimes = timed.witness.sightings.filter(s => s.line === 3).map(s => s.atMs)
    assert.deepEqual(fwTimes, [0, 500, 1000, 1500])
    assert.deepEqual(waitTimes, [500, 1000, 1500, 2000])

    const child = evaluateCandidate("as b do\n  wait 0.5\n  fw 10\nend\nwait 1\nfw 20", { witnessOnly: true, witness: { maxSightings: 64 } })
    assert.equal(child.status, "ready")
    assert.deepEqual(child.witness.sightings.filter(s => s.line === 3).map(s => s.atMs), [500])
    assert.deepEqual(child.witness.sightings.filter(s => s.line === 6).map(s => s.atMs), [1000])

    const untimed = evaluateCandidate("loop 3 do\n  fw 10\nend", { witnessOnly: true, witness: { maxSightings: 64 } })
    assert.equal(untimed.status, "ready")
    assert.deepEqual(untimed.witness.sightings.filter(s => s.line === 2).map(s => s.atMs), [0, 0, 0])
})

test("document choices enter the detached basis, replay free points deterministically, and reject invalid routes", () => {
    const src = "let X\nlet Y\nlet spid = X.x\nspeed spid\nfw 100"
    const move = (name, x) => ({ route: { root: "document", names: [name] }, action: { kind: "translation", by: [x, -0, 0] } })

    const plain = evaluateCandidate(src, { witnessOnly: true, witness: { terms: true } })
    assert.equal(plain.status, "refused")

    const empty = evaluateCandidate("let X\nfw 10", { choices: { v: 1, inputs: [] } })
    const omitted = evaluateCandidate("let X\nfw 10")
    assert.equal(empty.basis.digest, omitted.basis.digest)

    const a = evaluateCandidate(src, {
        witnessOnly: true, witness: { terms: true },
        choices: { v: 1, inputs: [move("X", 50), move("Y", 10)] },
    })
    const b = evaluateCandidate(src, {
        witnessOnly: true, witness: { terms: true },
        choices: { v: 1, inputs: [move("Y", 10), { route: { root: "document", names: ["X"] }, action: { kind: "translation", by: [50, 0, 0] } }] },
    })
    const c = evaluateCandidate(src, {
        witnessOnly: true, witness: { terms: true },
        choices: { v: 1, inputs: [move("X", 100), move("Y", 10)] },
    })
    assert.equal(a.status, "ready")
    assert.equal(a.basis.digest, b.basis.digest)
    assert.notEqual(a.basis.digest, c.basis.digest)
    assert.equal(a.witness.experiment.standalone, true)
    assert.equal(a.witness.experiment.choicesKey, b.witness.experiment.choicesKey)
    assert.notEqual(a.witness.experiment.choicesKey, c.witness.experiment.choicesKey)
    assert.equal(a.witness.sightings.find(s => s.line === 4).scalar, 50)
    assert.equal(c.witness.sightings.find(s => s.line === 4).scalar, 100)

    const badShape = evaluateCandidate(src, { choices: { v: 2, inputs: [] } })
    assert.equal(badShape.status, "unavailable")
    assert.equal(badShape.reason, "invalid-choices")

    const cellRoute = evaluateCandidate(src, {
        choices: { v: 1, inputs: [{ route: { root: { cell: "c1" }, names: ["X"] }, action: { kind: "translation", by: [10, 0, 0] } }] },
    })
    assert.equal(cellRoute.status, "unavailable")
    assert.equal(cellRoute.reason, "invalid-choices")
})

test("bounded partial witness is strictly opt-in, separates execution boundary from capture truncation, and keeps evaluateCandidate fail-closed", () => {
    const src = "def tree len do\n  fw len\n  rt 90\n  tree len+10\nend\ntree 10"
    const strict = evaluateCandidate(src, { witnessOnly: true, witness: { maxSightings: 4096, terms: true, partial: true } })
    assert.equal(strict.status, "unavailable")
    assert.equal(strict.reason, "execution-truncated")

    const defaultObs = observeCandidate(src, { witnessOnly: true, witness: { maxSightings: 4096, terms: true } }, { sliceMs: null, clock: () => 0 }).next().value
    assert.equal(defaultObs.status, "partial")
    assert.equal(defaultObs.extent, "bounded")
    assert.equal(defaultObs.witness, undefined)

    const optIn = observeCandidate(src, { witnessOnly: true, witness: { maxSightings: 4096, terms: true, partial: true } }, { sliceMs: null, clock: () => 0 }).next().value
    assert.equal(optIn.status, "partial")
    assert.equal(optIn.extent, "bounded")
    assert.equal(optIn.witness.truncated, false)
    assert.equal(optIn.witness.dropped, 0)
    assert.equal(optIn.witness.experiment.extent, "bounded")
    assert.equal(optIn.witness.experiment.reason, "execution-truncated")
    assert.equal(optIn.witness.sightings.filter(s => s.line === 2).length, 360)
})

