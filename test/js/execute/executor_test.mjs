// Phase 2 executor tests — run with: node --test test/js/execute/executor_test.mjs

import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { execute, drainEvents, createActorState } from "../../../assets/js/turtling/executor.js"
import { ASTNode } from "../../../assets/js/turtling/ast.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"

const near = (a, b, eps = 1e-8) => Math.abs(a - b) < eps

// Minimal math mock — handles numeric literals and variables
function mockDeps() {
    return {
        mathParser: {
            isNumeric(expr) {
                return /^-?\d+\.?\d*$/.test(expr)
            },
            parse(expr) {
                if (expr[0] === "'" || expr[0] === '"') return new Parser().parse(expr)
                return { value: expr, children: [] }
            },
            defineFunction() {},
            reset() {}
        },
        mathEvaluator: {
            constants: {},
            namespace_check(val) { return val in this.constants },
            run(tree, ctx) {
                if (tree.type === 'string') return tree.value
                if (tree.value in this.constants) return this.constants[tree.value]()
                return parseFloat(tree.value) || 0
            }
        }
    }
}

// AST helpers
function call(name, ...args) {
    return new ASTNode('Call', name,
        args.map(a => new ASTNode('Argument', String(a)))
    )
}

function loop(times, children) {
    return new ASTNode('Loop', String(times), children)
}

function define(name, params, children) {
    return new ASTNode('Define', name, children, {
        args: params.map(p => new ASTNode('Argument', p))
    })
}

function when(expr, children) {
    return new ASTNode('When', String(expr), children)
}

// Collect events of a specific type
function eventsOfType(events, type) {
    return events.filter(e => e.type === type)
}

// ---------------------------------------------------------------------------
// Basic execution
// ---------------------------------------------------------------------------

describe("execute basics", () => {
    test("empty program yields only head event", () => {
        const events = drainEvents([], mockDeps())
        assert.equal(events.length, 1)
        assert.equal(events[0].type, "head")
        assert.deepEqual(events[0].position, [0, 0, 0])
    })

    test("fw 100 yields path + head", () => {
        const ast = [call("fw", 100)]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")
        const heads = eventsOfType(events, "head")

        assert.equal(paths.length, 1)
        assert.equal(heads.length, 1)

        // Path starts at origin, ends at [100,0,0]
        assert.equal(paths[0].points.length, 2)
        assert.deepEqual(paths[0].points[0], [0, 0, 0])
        assert.ok(near(paths[0].points[1][0], 100))

        // Head at final position
        assert.ok(near(heads[0].position[0], 100))
    })

    test("fw 100 rt 90 fw 100 yields correct path", () => {
        const ast = [call("fw", 100), call("rt", 90), call("fw", 100)]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")
        const heads = eventsOfType(events, "head")

        // Single continuous path (no pen lifts)
        assert.equal(paths.length, 1)
        // 3 points: origin, [100,0,0], [100,-100,0]
        assert.equal(paths[0].points.length, 3)
        assert.ok(near(paths[0].points[2][0], 100))
        assert.ok(near(paths[0].points[2][1], -100))

        assert.ok(near(heads[0].position[0], 100))
        assert.ok(near(heads[0].position[1], -100))
    })
})

// ---------------------------------------------------------------------------
// Path management
// ---------------------------------------------------------------------------

describe("path management", () => {
    test("jmp breaks path", () => {
        const ast = [call("fw", 50), call("jmp", 20), call("fw", 50)]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")

        // Two separate path segments (jmp causes break)
        assert.equal(paths.length, 2)
    })

    test("jmpto moves in frame space and breaks path", () => {
        const ast = [call("fw", 50), call("jmpto", 100, 100), call("fw", 50)]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")
        const heads = eventsOfType(events, "head")
        assert.equal(paths.length, 2)
        // jmpto lands at (100,100); fw 50 continues along +x → (150,100)
        assert.ok(near(heads[0].position[0], 150))
        assert.ok(near(heads[0].position[1], 100))
    })

    test("beColour breaks path for new color", () => {
        const ast = [call("fw", 50), call("beColour", "'red'"), call("fw", 50)]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")

        assert.equal(paths.length, 2)
        // Second path should have new color
        assert.equal(paths[1].color, "red")
    })

    test("fill emits the boundary separately from the outline", () => {
        const ast = [
            call("fw", 100),
            call("rt", 120),
            call("fw", 100),
            call("rt", 120),
            call("fw", 100),
            call("fill")
        ]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")

        assert.equal(paths.length, 1)
        const faces = eventsOfType(events, "face")
        assert.equal(faces.length, 1)
        assert.deepEqual(faces[0].points, paths[0].points)
        assert.equal(faces[0].thickness, undefined)
    })

    test("pen up (hide path) produces no path events", () => {
        // jmp does pen-up-move-pen-down internally
        const ast = [call("jmp", 100)]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")
        assert.equal(paths.length, 0)
    })
})

// ---------------------------------------------------------------------------
// Event-producing commands
// ---------------------------------------------------------------------------

describe("event-producing commands", () => {
    test("label yields label event", () => {
        const ast = [call("label", "'hello'", 2)]
        const events = drainEvents(ast, mockDeps())
        const labels = eventsOfType(events, "label")

        assert.equal(labels.length, 1)
        assert.equal(labels[0].text, "hello")
        assert.equal(labels[0].textSize, 10)
    })

    test("grid yields grid event", () => {
        const ast = [call("grid", 10, 5)]
        const events = drainEvents(ast, mockDeps())
        const grids = eventsOfType(events, "grid")

        assert.equal(grids.length, 1)
        assert.equal(grids[0].size, 50)
        assert.equal(grids[0].divisions, 10)
    })

    test("erase yields clear event", () => {
        const ast = [call("erase")]
        const events = drainEvents(ast, mockDeps())
        const clears = eventsOfType(events, "clear")
        assert.equal(clears.length, 1)
    })

    test("wait yields wait event with duration", () => {
        const ast = [call("wait", 2)]
        const events = drainEvents(ast, mockDeps())
        const waits = eventsOfType(events, "wait")

        assert.equal(waits.length, 1)
        assert.equal(waits[0].duration, 2000)
    })
})

// ---------------------------------------------------------------------------
// Loops
// ---------------------------------------------------------------------------

describe("loops", () => {
    test("loop executes N times", () => {
        const ast = [loop(4, [call("fw", 100), call("rt", 90)])]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")

        // Square: 4x fw+rt returns to origin
        assert.ok(near(heads[0].position[0], 0))
        assert.ok(near(heads[0].position[1], 0))
    })

    test("nested loops", () => {
        const ast = [loop(2, [loop(2, [call("fw", 10)])])]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")

        // 4 forward moves of 10 = 40
        assert.ok(near(heads[0].position[0], 40))
    })
})

// ---------------------------------------------------------------------------
// Function definition and recursion
// ---------------------------------------------------------------------------

describe("functions", () => {
    test("def and call user function", () => {
        const ast = [
            define("step", [], [call("fw", 50)]),
            call("step")
        ]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")

        assert.ok(near(heads[0].position[0], 50))
    })

    test("def with parameters", () => {
        const ast = [
            define("move", ["dist"], [call("fw", "dist")]),
            call("move", 75)
        ]
        // Need a math mock that resolves scope vars
        const deps = {
            mathParser: {
                isNumeric(expr) { return /^-?\d+\.?\d*$/.test(expr) },
                parse(expr) { return { value: expr, children: [] } },
                defineFunction() {},
                reset() {}
            },
            mathEvaluator: {
                constants: {},
                namespace_check(val) { return val in this.constants },
                run(tree, ctx) {
                    if (tree.value in this.constants) return this.constants[tree.value]()
                    return parseFloat(tree.value) || 0
                }
            }
        }
        const events = drainEvents(ast, deps)
        const heads = eventsOfType(events, "head")

        assert.ok(near(heads[0].position[0], 75))
    })

    test("recursive function with depth limit", () => {
        // def spiral n do fw n spiral n-1 end
        // Can't easily test full recursion without real math parser,
        // but we can test the limit mechanism
        const ast = [
            define("boom", [], [call("fw", 1), call("boom")]),
            call("boom")
        ]
        const events = drainEvents(ast, mockDeps(), {
            maxRecurseDepth: 5
        })
        const heads = eventsOfType(events, "head")

        // Should stop at depth limit, not throw
        assert.ok(heads.length >= 1)
        // Should have moved some distance (up to depth limit)
        assert.ok(heads[0].position[0] > 0)
    })
})

// ---------------------------------------------------------------------------
// When (conditional)
// ---------------------------------------------------------------------------

describe("when (conditional)", () => {
    test("when truthy executes body", () => {
        const ast = [
            when("1", [call("fw", 100)])
        ]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")
        assert.ok(near(heads[0].position[0], 100))
    })

    test("when falsy (0) skips body", () => {
        const ast = [
            when("0", [call("fw", 100)])
        ]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")
        assert.ok(near(heads[0].position[0], 0))
    })

    test("only first truthy when matches", () => {
        const ast = [
            when("1", [call("fw", 10)]),
            when("1", [call("fw", 20)])
        ]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")
        // First when matches, second skipped
        assert.ok(near(heads[0].position[0], 10))
    })

    test("an unconsidered branch is never evaluated", () => {
        // The first-match guard is around EVALUATION itself: a later condition
        // with no answer must not kill a walk that already has its branch.
        // (id:numeric-boundaries-adversarial-followup)
        const ast = [
            when("1", [call("fw", 1)]),
            when("missing", [call("fw", 2)]),
            call("fw", 3)
        ]
        const events = drainEvents(ast, mockDeps())
        assert.deepEqual(eventsOfType(events, "head")[0].position, [4, 0, 0])
    })

    test("an unconsidered branch says nothing", () => {
        // Never asked, never told: a condition on a non-answer owes no notice
        // once the level has matched. (id:numeric-boundaries-adversarial-followup)
        const ast = [
            when("1", [call("fw", 1)]),
            when("nan", [call("fw", 2)]),
            call("fw", 3)
        ]
        const events = drainEvents(ast, mockDeps(), { scope: { nan: NaN } })
        assert.equal(eventsOfType(events, "notice").length, 0, "the branch was never asked")
        assert.deepEqual(eventsOfType(events, "head")[0].position, [4, 0, 0])
    })
})

// ---------------------------------------------------------------------------
// Pen state
// ---------------------------------------------------------------------------

describe("pen state", () => {
    test("bold changes path thickness", () => {
        const ast = [call("bold", 3), call("fw", 100)]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")

        assert.equal(paths[0].thickness, 6) // bold(3) => thickness 6
    })

    test("hide sets showTurtle false in head event", () => {
        const ast = [call("hide"), call("fw", 100)]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")
        assert.equal(heads[0].headSize, false)
    })

    test("show sets showTurtle size in head event", () => {
        const ast = [call("show", 20), call("fw", 100)]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")
        assert.equal(heads[0].headSize, 20)
    })
})

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

describe("limits", () => {
    test("command limit throws at max", () => {
        const ast = [loop(100, [call("fw", 1)])]
        assert.throws(
            () => drainEvents(ast, mockDeps(), { maxCommands: 10 }),
            /Maximum command limit/
        )
    })

    test("limitCommand adjusts limit dynamically", () => {
        const ast = [
            call("limitCommand", 5),
            loop(10, [call("fw", 1)])
        ]
        assert.throws(
            () => drainEvents(ast, mockDeps()),
            /Maximum command limit/
        )
    })

    test("a program cannot raise the host ceiling", () => {
        const ast = [
            call("limitCommand", 100),
            call("fw", 1),
            call("fw", 1),
            call("fw", 1),
            call("fw", 1),
        ]
        assert.throws(
            () => drainEvents(ast, mockDeps(), { commandCeiling: 2, maxCommands: 2 }),
            /Maximum command limit of 2 reached/
        )
    })

    test("a limit has to be a positive integer", () => {
        assert.throws(
            () => drainEvents([call("limitCommand", -3), call("fw", 1)], mockDeps()),
            /positive integer/
        )
        assert.throws(
            () => drainEvents([call("fw", 1)], mockDeps(), { commandCeiling: 0 }),
            /command ceiling must be a positive integer/
        )
        assert.throws(
            () => drainEvents([call("fw", 1)], mockDeps(), { recurseCeiling: 0 }),
            /recurse ceiling must be a positive integer/
        )
    })

    test("a recurse ceiling throws instead of truncating", () => {
        const ast = [
            define("boom", [], [call("boom"), call("fw", 1)]),
            call("boom"),
        ]
        assert.throws(
            () => drainEvents(ast, mockDeps(), { recurseCeiling: 2, maxRecurseDepth: 2 }),
            /Maximum recurse depth of 2 reached/
        )
    })

    test("a working depth passed with the ceiling is the one that stops the call", () => {
        const born = createActorState({ recurseCeiling: 500_000, maxRecurseDepth: 200_000 })
        assert.equal(born.recurseCeiling, 500_000)
        assert.equal(born.maxRecurseDepth, 200_000)
        const ast = [
            define("boom", [], [call("fw", 1), call("boom")]),
            call("boom"),
        ]
        const events = drainEvents(ast, mockDeps(), { recurseCeiling: 500_000, maxRecurseDepth: 2 })
        const heads = eventsOfType(events, "head")
        assert.ok(heads.length >= 1)
        assert.ok(heads.length < 10)
    })

    test("a working recurse limit beneath the ceiling still stops the call", () => {
        const ast = [
            call("limitRecurse", 1),
            define("boom", [], [call("fw", 1), call("boom")]),
            call("boom"),
        ]
        const events = drainEvents(ast, mockDeps(), { recurseCeiling: 10, maxRecurseDepth: 10 })
        const heads = eventsOfType(events, "head")
        assert.ok(heads.length >= 1)
        assert.ok(heads.length < 10)
    })
})

// ---------------------------------------------------------------------------
// Integration: complex programs
// ---------------------------------------------------------------------------

describe("integration", () => {
    test("square with color change", () => {
        const ast = [
            call("beColour", "'red'"),
            loop(4, [call("fw", 100), call("rt", 90)]),
        ]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")

        // Color break at start, then continuous square
        assert.ok(paths.length >= 1)
        assert.equal(paths[0].color, "red")
    })

    test("goto preserves path continuity when pen down", () => {
        const ast = [call("fw", 50), call("goto", 100, 100)]
        const events = drainEvents(ast, mockDeps())
        const paths = eventsOfType(events, "path")
        const heads = eventsOfType(events, "head")

        // Single continuous path: [0,0] -> [50,0] -> [100,100]
        assert.equal(paths.length, 1)
        assert.equal(paths[0].points.length, 3)
        assert.ok(near(paths[0].points[2][0], 100))
        assert.ok(near(paths[0].points[2][1], 100))
        // Head must move with the frame-local place.
        assert.ok(near(heads[0].position[0], 100))
        assert.ok(near(heads[0].position[1], 100))
    })

    test("faceto aims in frame space then fw walks toward the point", () => {
        // From origin, face (0, 100), step 50 → land on +y.
        const ast = [call("faceto", 0, 100), call("fw", 50)]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")
        assert.ok(near(heads[0].position[0], 0))
        assert.ok(near(heads[0].position[1], 50))
    })

    test("faceto from an offset pose still uses birth-frame coords", () => {
        // goto (10,0), faceto (10,100), fw 40 → (10, 40)
        const ast = [call("goto", 10, 0), call("faceto", 10, 100), call("fw", 40)]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")
        assert.ok(near(heads[0].position[0], 10))
        assert.ok(near(heads[0].position[1], 40))
    })

    test("home resets position", () => {
        const ast = [call("fw", 100), call("home"), call("fw", 50)]
        const events = drainEvents(ast, mockDeps())
        const heads = eventsOfType(events, "head")

        // home jumps to origin, then fw 50
        assert.ok(near(heads[0].position[0], 50))
    })

    test("generator can be iterated manually", () => {
        const ast = [call("fw", 50), call("fw", 50)]
        const gen = execute(ast, mockDeps())
        const events = []
        for (const event of gen) {
            events.push(event)
        }
        assert.ok(events.length > 0)
        const heads = eventsOfType(events, "head")
        assert.ok(near(heads[0].position[0], 100))
    })

    test("unknown command throws", () => {
        const ast = [call("nonexistent")]
        assert.throws(
            () => drainEvents(ast, mockDeps()),
            /Function nonexistent not defined/
        )
    })
})


// --- Runtime state bindings ---

describe("runtime state", () => {
    test("x/y/z reflect position after movement", () => {
        const deps = mockDeps()
        // fw 100 moves along local x-axis → position.x = 100
        const ast = [call("fw", "100")]
        const events = drainEvents(ast, deps)

        // After execute, evaluator constants should read live state
        assert.equal(typeof deps.mathEvaluator.constants['x'], 'function')
        assert.equal(typeof deps.mathEvaluator.constants['y'], 'function')
        assert.equal(typeof deps.mathEvaluator.constants['z'], 'function')
    })

    test("x/y/z are bound as thunks on evaluator", () => {
        const deps = mockDeps()
        drainEvents([], deps)

        // Even with empty program, runtime bindings exist
        assert.equal(deps.mathEvaluator.constants['x'](), 0)
        assert.equal(deps.mathEvaluator.constants['y'](), 0)
        assert.equal(deps.mathEvaluator.constants['z'](), 0)
        assert.equal(deps.mathEvaluator.constants['time'](), 0)
    })

    test("time accumulates from wait events", () => {
        const deps = mockDeps()
        // wait 2 → 2000ms, wait 3 → 3000ms total = 5000ms
        const ast = [call("wait", "2"), call("wait", "3")]
        drainEvents(ast, deps)

        assert.equal(deps.mathEvaluator.constants['time'](), 5)
    })

    test("position readable mid-expression via evaluator", () => {
        const deps = mockDeps()
        // Make evaluator resolve 'x' from constants when referenced
        deps.mathEvaluator.run = function(tree, ctx) {
            if (tree.value in this.constants) return this.constants[tree.value]()
            return parseFloat(tree.value) || 0
        }
        deps.mathEvaluator.namespace_check = function(val) {
            return val in this.constants
        }

        // fw 100 then label using x — x should be 100
        const ast = [call("fw", "100")]
        const events = drainEvents(ast, deps)
        const head = events.find(e => e.type === "head")

        // x thunk should read final position
        assert.ok(near(deps.mathEvaluator.constants['x'](), head.position[0]))
    })
})

// ---------------------------------------------------------------------------
// Runtime provenance (specs/compiler.org id:cmp-runtime-provenance) —
// a walk error is stamped with the INNERMOST spanned statement's birth line.
// ---------------------------------------------------------------------------

describe("runtime provenance — walk errors carry node spans", () => {
    const drainAll = (ast) => {
        const gen = execute(ast, mockDeps(), {})
        while (!gen.next().done) { /* events discarded */ }
    }

    test("a top-level throw wears its statement's span", async () => {
        const { parseProgram } = await import("../../../assets/js/turtling/parse.js")
        const ast = parseProgram("fw 10\nmistake 5")
        try {
            drainAll(ast)
            assert.fail("expected the walk to crash")
        } catch (error) {
            assert.equal(error.span?.line, 2)
            assert.equal(error.kind, "walk")
        }
    })

    test("the innermost law: a throw inside a def wears the def-body line, not the call site", async () => {
        const { parseProgram } = await import("../../../assets/js/turtling/parse.js")
        const ast = parseProgram("def boom do\n  mistake\nend\nboom")
        try {
            drainAll(ast)
            assert.fail("expected the walk to crash")
        } catch (error) {
            assert.equal(error.span?.line, 2,
                "recursion unwinds without overwriting the innermost stamp")
            assert.equal(error.kind, "walk")
        }
    })

    test("let-it-crash untouched: the decorated error still propagates whole", async () => {
        const { parseProgram } = await import("../../../assets/js/turtling/parse.js")
        const ast = parseProgram("mistake")
        assert.throws(() => drainAll(ast), /mistake/)
    })
})
