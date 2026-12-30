import { test } from "node:test"
import assert from "node:assert/strict"
import { createGuideLayer } from "../../../assets/js/turtling/render/line/cue-guide-material.js"
import { kindleEnvelope, exhaleEnvelope, pulseEnvelope, readingEnvelope, restingGuideEnvelope } from "../../../assets/js/turtling/cue_light.js"
import {
    canvas2dSink,
    makeStrokeLayer,
    makeGlideLayer,
    makeHeadLayer,
    makeAnchorLayer,
    makeTurnLayer,
    composeCue,
} from "../../../assets/js/turtling/cue_primitives.js"
import {
    makeWalkHighlightCue,
    makeChangeFlashCue,
    makeProposalCue,
    makeAuditionCue,
} from "../../../assets/js/turtling/play_cue_paint.js"

function mockCtx() {
    const calls = []
    return {
        calls,
        save() { calls.push("save") },
        restore() { calls.push("restore") },
        beginPath() { calls.push("beginPath") },
        closePath() { calls.push("closePath") },
        moveTo(x, y) { calls.push(["moveTo", x, y]) },
        lineTo(x, y) { calls.push(["lineTo", x, y]) },
        arc(x, y, r) { calls.push(["arc", x, y, r]) },
        setLineDash(d) { calls.push(["dash", d]) },
        stroke() { calls.push("stroke") },
        fill() { calls.push("fill") },
    }
}

const ortho = {
    projectPoint: ([x, y]) => [100 + x, 100 - y],
    project: (a, b) => [[100 + a[0], 100 - a[1]], [100 + b[0], 100 - b[1]]],
}

test("envelopes rise gently, settle to zero RAF, and respect reduced motion", () => {
    const k = kindleEnvelope(100, { riseMs: 240 })
    assert.equal(k.active(100), true)
    assert.equal(k.animating(100), true)
    assert.ok(k.intensity(100) >= 0.17 && k.intensity(100) < 0.25)
    assert.ok(k.intensity(220) > k.intensity(100) && k.intensity(220) < 1)
    assert.equal(k.intensity(340), 1)
    assert.equal(k.animating(340), false)

    const kReduced = kindleEnvelope(100, { riseMs: 240, reducedMotion: true })
    assert.equal(kReduced.intensity(100), 1)
    assert.equal(kReduced.animating(100), false)

    const fractional = exhaleEnvelope(300.000012)
    const end = fractional.startedAt + fractional.durationMs
    assert.equal(fractional.active(end - .001), true)
    assert.equal(fractional.active(end), false)
    assert.equal(fractional.intensity(end), 0)

    const e = exhaleEnvelope(100, { fadeMs: 220, from: 0.8 })
    assert.equal(e.active(100), true)
    assert.equal(e.animating(100), true)
    assert.ok(Math.abs(e.intensity(100) - 0.8) < 1e-6)
    assert.ok(e.intensity(210) < 0.8 && e.intensity(210) > 0)
    assert.equal(e.active(320), false)
    assert.equal(e.animating(320), false)

    const p = pulseEnvelope(100, { durationMs: 700 })
    assert.equal(p.active(100), true)
    assert.ok(p.intensity(190) > p.intensity(100), "pulse kindles smoothly toward its crest")
    assert.ok(p.intensity(500) < p.intensity(190), "pulse exhales smoothly after crest")
    assert.equal(p.active(800), false)
    assert.equal(p.animating(800), false)
})

test("composeCue composes stroke, glide, head, and 3D turn layers cleanly on dark and paper themes", () => {
    const seg = { from: [0, 0, 0], to: [40, 0, 0] }
    const glide = { from: [40, 0, 0], to: [60, 0, 0] }
    const head = { position: [60, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] }
    const turn = {
        position: [40, 0, 0],
        start: [1, 0, 0],
        tangent: [0, 1, 0],
        end: [0, 1, 0],
        forward: [0, 1, 0],
        up: [0, 0, 1],
        angleRad: Math.PI / 2,
        rollOnly: false,
    }
    const env = kindleEnvelope(0)
    const cue = composeCue([
        makeGlideLayer({ glides: [glide], envelope: env }),
        makeStrokeLayer({ segments: [seg], tone: "hearth", envelope: env }),
        makeHeadLayer({ heads: [head], tone: "hearth", envelope: env }),
        makeTurnLayer({ turns: [turn], envelope: env }),
    ])

    for (const light of [false, true]) {
        const ctx = mockCtx()
        cue.paint({
            ...ortho,
            drawCtx: () => ctx,
            now: 300,
            palette: { light, sun: "#f5a552", moon: "#fce8d4", ack: "#fee685", ink: "#5d4e6d" },
        })
        assert.ok(ctx.calls.includes("stroke"))
        assert.ok(ctx.calls.includes("fill"))
    }
})

test("turn guides spread out on zoom and change flash illuminates the head instead of pulsing a point ring", () => {
    const manyTurns = Array.from({ length: 120 }, (_, i) => ({
        position: [i, 0, 0],
        start: [1, 0, 0],
        tangent: [0, 1, 0],
        end: [0, 1, 0],
        forward: [0, 1, 0],
        up: [0, 0, 1],
        angleRad: Math.PI / 60,
        rollOnly: false,
    }))
    const layer = makeTurnLayer({ turns: manyTurns, envelope: kindleEnvelope(0) })
    assert.equal(layer.turns.length, 120)
    const record = (target, projectPoint) => {
        const seen = { guides: 0, pools: 0 }
        const sink = {
            strokePolyline() {},
            fillDisc() { seen.pools++ },
            fillPoly(_pts, opts) { if (opts?.fullTurn !== undefined) seen.guides++ },
        }
        target.paint({ projectPoint, view: {}, drawCtx: () => mockCtx(), now: 300, sink })
        return seen
    }
    assert.equal(record(layer, ([x, y]) => [x / 8, -y / 8]).guides, 1, "nearby origins share a guide")
    assert.equal(record(layer, ([x, y]) => [x * 64, -y * 64]).guides, 120, "zoom separates all the retained turns")
    assert.equal(record(layer, ([x, y]) => x < 59.5 ? null : [x * 64, -y * 64]).guides, 60, "clipped origins reserve no screen space")
    assert.equal(record(layer, ([x, y]) => [x * 64, -y * 64]).pools, 0, "a turn guide annotates; it never claims a stop")

    const hl = makeWalkHighlightCue({
        segments: [{ from: [0, 0, 0], to: [10, 0, 0] }],
        turns: [manyTurns[0]],
        heads: [
            { position: [0, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] },
            { position: [10, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] },
        ],
        startedAt: 100,
        exhaling: { segments: [{ from: [10, 0, 0], to: [20, 0, 0] }], fromIntensity: 1 },
    })
    assert.equal(hl.layers.length, 4, "exhaling stroke + active stroke + free head + active turn compose cleanly")
    const headLayer = hl.layers.find(l => l.kind === "head-layer")
    assert.equal(headLayer.heads.length, 1, "head coinciding with a turn vertex is owned by the turn layer")

    const arrival = hl.layers.find(l => l.kind === "turn-layer")
    const bloom = record(arrival, ([x, y]) => [x * 64, -y * 64])
    assert.equal(bloom.guides, 1)
    assert.equal(bloom.pools, 1, "the one guide that owns the arrival carries the bloom")

    const free = record(hl.layers.find(l => l.kind === "head-layer"), ([x, y]) => [x * 64, -y * 64])
    assert.equal(free.pools, 1, "a free arrival head blooms too")
    const still = record(layer, ([x, y]) => [x * 64, -y * 64])
    assert.equal(still.pools, 0, "and nothing else does")
    assert.equal(hl.animating(150), true)
    assert.equal(hl.animating(400), false)

    const glideFlash = makeChangeFlashCue({
        pose: {
            status: "ready",
            changed: true,
            moved: true,
            turned: false,
            rollOnly: false,
            before: { position: [0, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] },
            after: { position: [20, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] },
        },
        startedAt: 0,
    })
    assert.deepEqual(glideFlash.layers.map(l => l.kind), ["stroke-layer", "head-layer"], "glide flash lights the destination head instead of a point ring")

    const flash = makeChangeFlashCue({
        coverage: {
            status: "ready",
            changed: true,
            added: [{ from: [10, 0, 0], to: [15, 0, 0] }],
            removed: [{ from: [0, 0, 0], to: [5, 0, 0] }],
        },
        pose: {
            status: "ready",
            changed: true,
            moved: false,
            turned: true,
            rollOnly: true,
            before: { position: [15, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] },
            after: { position: [15, 0, 0], forward: [1, 0, 0], up: [0, -1, 0] },
        },
        startedAt: 0,
    })
    assert.equal(flash.layers.length, 3, "removed ghost + added kindle + roll turn compose cleanly")
    const ctx = mockCtx()
    flash.paint({ ...ortho, drawCtx: () => ctx, now: 120 })
    assert.ok(ctx.calls.includes("stroke"))
    assert.ok(!ctx.calls.some(c => Array.isArray(c) && c[0] === "arc"), "no circular point-pulse rings painted on turn flash")
})

test("turn layer reuses one view's solve across snapshots and re-solves a moved camera", () => {
    const turns = [0, 400].map(x => ({
        position: [x, 0, 0],
        start: [1, 0, 0],
        tangent: [0, 1, 0],
        end: [0, 1, 0],
        forward: [0, 1, 0],
        up: [0, 0, 1],
        angleRad: Math.PI / 2,
        rollOnly: false,
    }))
    const layer = makeTurnLayer({ turns, envelope: kindleEnvelope(0, { reducedMotion: true }), frameId: 1 })
    const snapshot = dx => ({
        status: "ready", width: 320, height: 240, dpr: 1,
        worldToView: Object.freeze([1, 0, 0, dx, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
        projection: Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    })
    let projections = 0
    const projectPoint = ([x, y]) => {
        projections++
        return [160 + x, 120 - y]
    }
    const paint = (view, headScaleOf = null) => {
        layer.paint({ projectPoint, drawCtx: () => mockCtx(), now: 300, view, headScaleOf })
        return projections
    }

    const first = paint(snapshot(0))
    assert.ok(first > 0)
    assert.equal(paint(snapshot(0)), first, "a fresh snapshot of the same camera reuses the solve")
    assert.ok(paint(snapshot(1)) > first, "a moved camera re-solves")

    const beforeLive = projections
    paint(snapshot(0), () => null)
    paint(snapshot(0), () => null)
    assert.ok(projections - beforeLive > 0, "a live head scale keeps the solve out of the cache")
})

test("ghost tone paints a tapered incised silverpoint hairline, hollow ghost silhouettes, tether breath, and magnet-docked anchors", () => {
    const env = kindleEnvelope(0, { reducedMotion: true })
    const head = { position: [20, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] }

    const recordSink = () => {
        const ops = { polylines: [], polys: [], discs: [] }
        return {
            ops,
            sink: {
                strokePolyline(runs, bands, opts) { ops.polylines.push({ runs, bands, opts }) },
                fillPoly(pts, opts) { ops.polys.push({ pts, opts }) },
                fillDisc(center, radius, opts) { ops.discs.push({ center, radius, opts }) },
            },
        }
    }

    const palette = { light: false, sun: "#f5a552", moon: "#fce8d4", ack: "#fee685", ink: "#5d4e6d" }

    const strokeRec = recordSink()
    const walk = []
    for (let i = 0; i <= 40; i++) walk.push({ from: [i * 10, 0, 0], to: [(i + 1) * 10, 0, 0] })
    makeStrokeLayer({ segments: walk, tone: "ghost", envelope: env })
        .paint({ ...ortho, sink: strokeRec.sink, now: 100, palette })
    const ghostOps = strokeRec.ops.polylines
    assert.ok(ghostOps.length >= 2, "ghost paints the hairline in tapered spans")
    assert.ok(ghostOps.length <= 8, "spans bucket into one call per taper step, never one call per chunk")
    assert.ok(ghostOps.every((p) => p.opts?.dash === undefined), "every ghost mark is solid silverpoint, never dashed")
    assert.ok(ghostOps.some((p) => p.bands.some((b) => b.width === 3.5)), "dark ground carries the whisper haze band")
    assert.ok(ghostOps.some((p) => p.bands.some((b) => b.width === 1.0)), "1px incised hairline rides the haze")
    const hairAlphas = ghostOps
        .filter((p) => p.bands.some((b) => b.width === 1.0))
        .map((p) => p.bands.find((b) => b.width === 1.0).paint.alpha)
    assert.ok(Math.max(...hairAlphas) >= 0.3, "hairline is present near the cut")
    assert.ok(Math.min(...hairAlphas) <= 0.1, "hairline dissolves toward the horizon instead of reading as a flat grey line")

    const close = recordSink()
    makeStrokeLayer({ segments: [
        { from: [0, 0, 0], to: [96, 0, 0] },
        { from: [96.0005, 0, 0], to: [192, 0, 0] },
    ], tone: "ghost", envelope: env }).paint({ ...ortho, sink: close.sink, now: 100, palette })
    assert.deepEqual(close.ops.polylines[0].runs.map(run => run[0][0]), [100, 196.0005],
        "disjoint subpixel neighbors both start at full strength")
    const tetherRec = recordSink()
    makeStrokeLayer({ segments: [{ from: [0, 0, 0], to: [40, 20, 0] }], tone: "ghost-tether", envelope: env })
        .paint({ ...ortho, sink: tetherRec.sink, now: 100, palette })
    assert.equal(tetherRec.ops.polylines.length, 1)
    assert.ok(Array.isArray(tetherRec.ops.polylines[0].opts?.dash))

    const ghostHeadDefault = recordSink()
    makeHeadLayer({ heads: [head], tone: "ghost", envelope: env })
        .paint({ ...ortho, sink: ghostHeadDefault.sink, now: 100, palette })
    assert.equal(ghostHeadDefault.ops.discs.length, 0, "ghost head defaults to pool: false")
    assert.equal(ghostHeadDefault.ops.polys.length, 1, "unpooled ghost head renders hollow outline without nose fill stack")

    const ghostHeadBead = recordSink()
    makeHeadLayer({ heads: [head], tone: "ghost", envelope: env, pool: true })
        .paint({ ...ortho, sink: ghostHeadBead.sink, now: 100, palette })
    assert.equal(ghostHeadBead.ops.discs.length, 1, "explicit pool: true illuminates a bead head")
    assert.ok(ghostHeadBead.ops.polys.length >= 2, "pooled bead head retains full nose lighting")

    const hearthHead = recordSink()
    makeHeadLayer({ heads: [head], tone: "hearth", envelope: env })
        .paint({ ...ortho, sink: hearthHead.sink, now: 100, palette })
    assert.equal(hearthHead.ops.discs.length, 1, "hearth head keeps default arrival bloom")

    for (const light of [false, true]) {
        const anchorRec = recordSink()
        const ctx = mockCtx()
        const anchors = makeAnchorLayer({
            anchors: [
                { position: [0, 0, 0], kind: "from-here" },
                { position: [50, 0, 0], kind: "from-birth" },
                { position: [100, 0, 0], kind: "bead" },
                { position: [140, 0, 0], kind: "magnet-docked" },
            ],
            envelope: env,
        })
        anchors.paint({ ...ortho, sink: anchorRec.sink, now: 100, palette: { ...palette, light } })
        assert.equal(anchorRec.ops.polylines.length, 8, "cut and bead each have a rim and a limb; birth and dock have double rings")
        const beadRim = anchorRec.ops.polylines.find(p => p.opts?.closed && p.runs[0].every(([x]) => Math.abs(x - 200) < 5))
        assert.ok(beadRim, "the small time bead has a readable lower edge even on paper")
        assert.equal(anchorRec.ops.discs.length, light ? 3 : 5, "eclipse plum cores; radial auras only on the dark ground")
        assert.equal(
            anchorRec.ops.polylines.filter(p => p.opts?.closed === true).length,
            6,
            "rings stay closed; the eclipse diamond-ring limbs are open arcs",
        )

        anchors.paint({ ...ortho, drawCtx: () => ctx, now: 100, palette: { ...palette, light } })
        assert.ok(ctx.calls.includes("stroke"))
        assert.ok(ctx.calls.includes("fill"))
    }
})

test("ghost runs are admitted as a whole and their cached cuts survive changes of theme and intensity", () => {
    const segments = Array.from({ length: 400 }, (_, i) => ({ from: [i, 0, 0], to: [i + 1, 0, 0] }))
    const layer = makeStrokeLayer({ segments, tone: "ghost", envelope: kindleEnvelope(0) })
    const view = { width: 800, height: 400 }
    const paint = (light, now, left = 0) => {
        const bands = []
        const sink = { strokePolyline(runs, paints) { bands.push({ runs, paints }) } }
        layer.paint({ ...ortho, view, overlay: { left }, now, sink, palette: { light } })
        return bands
    }
    const dark = paint(false, 300)
    assert.equal(dark.length, 8)
    assert.deepEqual(dark.map(b => b.runs[0].at(-1)[0]), [150, 200, 250, 300, 350, 400, 450, 500])
    assert.ok(dark.every(b => b.runs[0].length === 51), "cuts on vertices do not introduce zero-length edges")
    const rising = paint(false, 0)
    const paper = paint(true, 300)
    assert.equal(rising[0].runs, dark[0].runs)
    assert.ok(rising[0].paints.at(-1).paint.alpha < dark[0].paints.at(-1).paint.alpha)
    assert.equal(paper[0].runs, dark[0].runs)
    assert.ok(paper.every(b => b.paints.length === 1))
    assert.ok(paper.at(-1).paints[0].paint.alpha > 0.12, "the tail remains legible without haze")
    assert.notEqual(paint(true, 300, 1)[0].runs, paper[0].runs)
})

test("ghost taper never draws a bridge over a rejected projection or a clipped corner", () => {
    const points = [0, 104, 208, 312, 416].map(x => [x, 0, 0])
    const segments = points.slice(1).map((to, i) => ({ from: points[i], to }))
    const layer = makeStrokeLayer({ segments, tone: "ghost", envelope: kindleEnvelope(0, { reducedMotion: true }) })
    const spans = []
    layer.paint({
        now: 100,
        project: (a, b) => {
            if (a[0] === 104) return null
            return [[a[0], 0], [a[0] === 208 ? 260 : b[0], 0]]
        },
        sink: { strokePolyline(runs) { spans.push(runs) } },
    })
    assert.deepEqual(spans[0].map(run => run[0][0]), [0, 208, 312])
    assert.equal(spans.length, 4, "short paths keep the minimum physical fade pitch")
    assert.ok(spans.flat().every(run => run.at(-1)[0] - run[0][0] === 26))
})
test("one head per stop: turns stacked on an arrival vertex bloom once, facing the arrival pose", () => {
    const palette = { light: false, sun: "#f5a552", moon: "#fce8d4", ack: "#fee685", ink: "#5d4e6d" }
    const swing = (seq, position, start, end, angleRad) => ({
        seq, position, start, tangent: end, end,
        forward: end, up: [0, 0, 1], angleRad, rollOnly: false,
    })
    const turns = [
        swing(1, [10, 0, 0], [1, 0, 0], [0, -1, 0], -Math.PI / 2),
        swing(2, [10, 0, 0], [0, -1, 0], [1, 0, 0], -Math.PI / 4),
        swing(3, [40, 0, 0], [1, 0, 0], [0, 1, 0], Math.PI / 2),
    ]
    const heads = [{ position: [10, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] }]
    const cue = makeWalkHighlightCue({ segments: [], turns, heads, startedAt: 0, reducedMotion: true })

    const contours = []
    const sink = {
        fillPoly(pts, opts) { if (pts.length === 8 && opts?.fanOrigin) contours.push(pts) },
        fillDisc() {},
        strokePolyline() {},
    }
    cue.paint({ projectPoint: ([x, y]) => [100 + x, 100 - y], drawCtx: () => mockCtx(), now: 0, palette, sink })

    assert.equal(contours.length, 2, "two guides, and the stop's vertex claims exactly one head")
    const stopHeads = contours.filter(c => Math.abs(c[4][0] - 110) < 1e-6 && Math.abs(c[4][1] - 100) < 1e-6)
    assert.equal(stopHeads.length, 1, "the rt 90 and the rt 45 sharing the vertex do not each bloom a head")
    const [nose, , , , notch] = stopHeads[0]
    const heading = [nose[0] - notch[0], nose[1] - notch[1]]
    const len = Math.hypot(heading[0], heading[1])
    assert.ok(Math.abs(heading[0] / len - 1) < 1e-6 && Math.abs(heading[1] / len) < 1e-6,
        "the head wears the arrival pose, past the last turn at that vertex")
})

test("the rested guide releases its glow once without stretching the stroke, turn or arrow", () => {
    const head = { position: [70, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] }
    const turn = { ...head, position: [0, 0, 0], start: [0, 1, 0], tangent: head.forward,
        end: head.forward, angleRad: -Math.PI / 2, rollOnly: false }
    const guideLight = restingGuideEnvelope(100)
    const cue = makeWalkHighlightCue({
        accent: 'moon', segments: [{ from: turn.position, to: head.position }], heads: [head], turns: [turn], guideLight,
    })
    function sample(now) {
        const bands = [], points = []
        const sink = {
            strokePolyline(lines, layers) {
                if (layers.length > 1) { points.push(lines); bands.push(layers) }
            },
            fillDisc() {},
            fillPoly(contour, { beforeStrokes, afterStrokes }) {
                if (beforeStrokes?.length) { points.push(contour); bands.push([...beforeStrokes, ...afterStrokes]) }
            },
        }
        cue.paint({ ...ortho, now, sink, palette: { light: false, sun: '#ff9900', moon: '#ffeedd' } })
        return { bands, points }
    }
    const early = sample(160), peak = sample(100 + 1000 * Math.PI / 15), settled = sample(500)
    assert.ok(settled.bands.length >= 3)
    assert.deepEqual(early.points, settled.points)
    assert.deepEqual(peak.points, settled.points)
    for (const [i, bands] of settled.bands.entries()) {
        assert.ok(early.bands[i][0].width < bands[0].width)
        assert.ok(Math.abs(peak.bands[i][0].width / bands[0].width - 1.055) < .001)
        assert.equal(peak.bands[i].at(-1).width, bands.at(-1).width)
        assert.ok(peak.bands[i].at(-1).paint.alpha < bands.at(-1).paint.alpha)
    }
    assert.equal(cue.animating(500), false)
    assert.deepEqual(sample(700), settled)
    const still = restingGuideEnvelope(100, true)
    assert.equal(still.animating(100), false)
    assert.equal(still.intensity(100), 1)
    assert.equal(still.spread, undefined)
})
test("Watch starts legible and settles without fading its stroke or keeping the clock awake", () => {
    let measurements = 0
    const leg = { from: [0, 0, 0], to: [50, 0, 0] }
    const cue = makeWalkHighlightCue({
        accent: 'watch', segments: [leg], measure: { ...leg, value: 50 },
        reducedMotion: true, measureLight: readingEnvelope(100),
    })
    const alpha = [], stroke = []
    const ctx = {
        ...mockCtx(), measureText() { measurements++; return { width: 18 } }, roundRect() {},
        fillText() { alpha.push(this.globalAlpha) },
    }
    const sink = { strokePolyline(_, bands) { stroke.push(bands.at(-1).paint.alpha) } }
    for (const now of [100, 190, 280, 1200]) {
        cue.paint({ ...ortho, now, drawCtx: () => ctx, sink,
            overlay: { left: 0, top: 0, right: 300 }, view: { height: 200 } })
        assert.equal(cue.animating(now), now < 280)
    }
    assert.deepEqual(alpha, [.75, .875, 1, 1])
    assert.equal(measurements, 1)
    assert.ok(stroke[0] > 0 && stroke.every(a => a === stroke[0]))
    const still = readingEnvelope(100, true)
    assert.equal(still.animating(100), false)
    assert.equal(still.intensity(100), 1)
})
test("a covered Watch keeps one steady box through zero and pending input, without replaying the guide", () => {
    const labels = [], widths = []
    const ctx = {
        ...mockCtx(), measureText: text => ({ width: text.length * 9 }),
        roundRect(x, y, width) { widths.push(width) },
        fillText(text) { labels.push([text, this.fillStyle, this.globalAlpha]) },
    }
    for (const [value, lastValue] of [[192], [99], [0], [null, 0], [null]]) {
        const leg = { from: [0, 0, 0], to: [value ?? 99, 0, 0] }
        const cue = makeWalkHighlightCue({
            accent: 'watch', segments: [leg], measure: { ...leg, value, lastValue }, reducedMotion: true,
        })
        cue.paintCallout({ ...ortho, now: 100, drawCtx: () => ctx, palette: { sun: '#ff9900', moon: '#ffeedd' },
            overlay: { left: 0, top: 0, right: 400 }, view: { height: 200 },
            sink: { strokePolyline() { assert.fail('covered guide') } } })
    }
    assert.deepEqual(labels, ['192', '99', '0', '0', '…'].map(text => [text, '#ff9900', 1]))
    assert.deepEqual(widths, [41, 41, 41, 41, 41])
})
test("Watch lights the canvas value and its outline together", () => {
    const palette = { moon: '#ffeedd', sun: '#ff9900', base: '#050009' }
    const leg = { from: [0, 0, 0], to: [50, 0, 0] }
    for (const accent of ['moon', 'watch']) {
        const labels = []
        const ctx = {
            ...mockCtx(), measureText: () => ({ width: 18 }), roundRect() {},
            fillText(text) { labels.push([text, this.fillStyle, this.strokeStyle]) },
        }
        const cue = makeWalkHighlightCue({
            accent, segments: [leg], measure: { ...leg, value: 50 }, reducedMotion: true,
        })
        cue.paint({ ...ortho, palette, now: 0, drawCtx: () => ctx, sink: { strokePolyline() {} },
            overlay: { left: 0, top: 0, right: 300 }, view: { height: 200 } })
        const ink = accent === 'watch' ? palette.sun : palette.moon
        assert.deepEqual(labels, [['50', ink, ink]])
    }
})
test("a witnessed read keeps the response visible without outshining the spark", () => {
    const heads = [{ position: [0, -65, 0], forward: [0, -1, 0], up: [0, 0, 1] }]
    const segments = [{ from: [0, 0, 0], to: heads[0].position }]
    const spark = { position: [65, 0, 0], atMs: 1300 }
    const visit = makeWalkHighlightCue({ heads, segments, spark, reducedMotion: true })
    const plain = makeWalkHighlightCue({ heads, segments, reducedMotion: true })
    for (const kind of ['head-layer', 'stroke-layer']) {
        const level = cue => cue.layers.find(layer => layer.kind === kind).envelope.intensity(0)
        assert.ok(level(visit) > 0 && level(visit) < visit.envelope.intensity(0))
        assert.equal(level(plain), plain.envelope.intensity(0))
    }
})

test("peer tone paints calm diaphanous tint with zero bloom on paper and full GPU cue-sink parity", () => {
    const env = kindleEnvelope(0, { reducedMotion: true })
    const head = { position: [20, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] }
    const segs = [{ from: [0, 0, 0], to: [40, 0, 0] }]
    const peerColor = "#38bdf8"
    const peerRgb = [56, 189, 248]
    const darkPalette = { light: false, sun: "#f5a552", moon: "#fce8d4", ack: "#fee685", ink: "#f3eddf" }
    const paperPalette = { light: true, sun: "#a86924", moon: "#7b6b5d", ack: "#9a7426", ink: "#5d4e6d" }

    const recordSink = () => {
        const ops = { polylines: [], polys: [], discs: [] }
        return {
            ops,
            sink: {
                strokePolyline(runs, bands, opts) { ops.polylines.push({ runs, bands, opts }) },
                fillPoly(pts, opts) { ops.polys.push({ pts, opts }) },
                fillDisc(center, radius, opts) { ops.discs.push({ center, radius, opts }) },
            },
        }
    }

    const paperStroke = recordSink()
    makeStrokeLayer({ segments: segs, tone: "peer", color: peerColor, envelope: env })
        .paint({ ...ortho, sink: paperStroke.sink, now: 100, palette: paperPalette })
    assert.equal(paperStroke.ops.polylines.length, 1)
    assert.equal(paperStroke.ops.polylines[0].bands.length, 1, "peer stroke emits zero bloom on paper")
    assert.deepEqual(paperStroke.ops.polylines[0].bands[0].paint.rgb, peerRgb)
    assert.equal(paperStroke.ops.polylines[0].bands[0].paint.color, peerColor)

    const darkStroke = recordSink()
    makeStrokeLayer({ segments: segs, tone: "peer", halo: peerColor, envelope: env })
        .paint({ ...ortho, sink: darkStroke.sink, now: 100, palette: darkPalette })
    assert.equal(darkStroke.ops.polylines.length, 1)
    assert.equal(darkStroke.ops.polylines[0].bands.length, 2, "peer stroke keeps subtle dark halo + crisp core")
    assert.deepEqual(darkStroke.ops.polylines[0].bands[1].paint.rgb, peerRgb)

    const untintedPaperStroke = recordSink()
    makeStrokeLayer({ segments: segs, tone: "peer", envelope: env })
        .paint({ ...ortho, sink: untintedPaperStroke.sink, now: 100, palette: paperPalette })
    assert.deepEqual(untintedPaperStroke.ops.polylines[0].bands[0].paint.rgb, [114, 85, 138], "paper keeps a muted violet distinct from hearth")

    const paperHead = recordSink()
    makeHeadLayer({ heads: [head], tone: "peer", color: peerColor, envelope: env })
        .paint({ ...ortho, sink: paperHead.sink, now: 100, palette: paperPalette })
    assert.equal(paperHead.ops.discs.length, 0, "peer head defaults to pool: false")
    assert.equal(paperHead.ops.polys[0].opts.beforeStrokes.length, 0, "peer head emits zero outer bloom on paper")
    assert.deepEqual(paperHead.ops.polys[0].opts.afterStrokes[0].paint.rgb, peerRgb)

    const paperHeadPooled = recordSink()
    makeHeadLayer({ heads: [head], tone: "peer", halo: peerColor, pool: true, envelope: env })
        .paint({ ...ortho, sink: paperHeadPooled.sink, now: 100, palette: paperPalette })
    assert.equal(paperHeadPooled.ops.discs.length, 0, "peer head emits zero radial bloom disc on paper even with pool: true")

    const darkHeadPooled = recordSink()
    makeHeadLayer({ heads: [head], tone: "peer", halo: peerColor, pool: true, envelope: env })
        .paint({ ...ortho, sink: darkHeadPooled.sink, now: 100, palette: darkPalette })
    assert.equal(darkHeadPooled.ops.discs.length, 1, "peer head with pool: true emits soft peer disc on dark")
    assert.deepEqual(darkHeadPooled.ops.discs[0].opts.paint.rgb, peerRgb)

    const anchorSpecs = [
        { position: [0, 0, 0], kind: "from-here" },
        { position: [50, 0, 0], kind: "from-birth" },
        { position: [100, 0, 0], kind: "bead" },
        { position: [140, 0, 0], kind: "magnet-docked" },
    ]
    const paperAnchors = recordSink()
    makeAnchorLayer({ anchors: anchorSpecs, tone: "peer", color: peerColor, envelope: env })
        .paint({ ...ortho, sink: paperAnchors.sink, now: 100, palette: paperPalette })
    assert.ok(paperAnchors.ops.discs.every(d => !d.opts.paint.radial), "peer anchors emit zero radial bloom on paper")
    assert.ok(paperAnchors.ops.polylines.every(p => p.bands.length === 1), "peer anchor rings emit zero wide bloom band on paper")
    assert.ok(paperAnchors.ops.discs.every(d => d.opts.paint.color === peerColor))

    const darkAnchors = recordSink()
    makeAnchorLayer({ anchors: anchorSpecs, tone: "peer", halo: peerColor, envelope: env })
        .paint({ ...ortho, sink: darkAnchors.sink, now: 100, palette: darkPalette })
    assert.equal(darkAnchors.ops.discs.length, 4, "dark peer anchors include soft bead halo + core + from-here + magnet-docked dots")
    assert.ok(darkAnchors.ops.discs.every(d => d.opts.paint.rgb[0] === peerRgb[0] && d.opts.paint.rgb[1] === peerRgb[1] && d.opts.paint.rgb[2] === peerRgb[2]))

    const gpuLayer = createGuideLayer({ initialCapacity: 64 })
    let drawCtxCalls = 0
    const drawCtx = () => { drawCtxCalls++; return mockCtx() }
    const gpuSink = gpuLayer.createSink(canvas2dSink(drawCtx))
    for (const palette of [darkPalette, paperPalette]) {
        gpuLayer.reset()
        drawCtxCalls = 0
        composeCue([
            makeStrokeLayer({ segments: segs, tone: "peer", color: peerColor, envelope: env }),
            makeHeadLayer({ heads: [head], tone: "peer", color: peerColor, envelope: env }),
            makeAnchorLayer({ anchors: anchorSpecs, tone: "peer", color: peerColor, envelope: env }),
        ]).paint({ ...ortho, drawCtx, sink: gpuSink, now: 100, palette })
        assert.equal(drawCtxCalls, 0, `peer cue emits zero Canvas2D fallback calls on ${palette.light ? "paper" : "dark"}`)
        assert.ok(gpuLayer.count > 20, `peer cue emits GPU instances on ${palette.light ? "paper" : "dark"}`)
    }
    gpuLayer.dispose()
})

test("a scrub and a slot project the same change, not the whole unedited prefix", () => {
    const fixed = { from: [0,0,0], to: [10,0,0] }
    const moved = { from: [10,0,0], to: [10,10,0] }
    const old = { from: [10,0,0], to: [20,0,0] }
    const cue = { segments: [fixed, moved] }
    const previewTails = { segments: [moved], turns: [], glides: [], heads: [] }
    const diff = { status: "ready", ink: { status: "ready", removed: [old] }, previewTails }
    const options = { cue, candidate: cue, diff, reducedMotion: true }
    const proposal = makeProposalCue(options)
    const stale = makeProposalCue({ ...options, stale: true })
    assert.deepEqual(stale.removed, [])
    assert.deepEqual(proposal.snapshotForExhale(100).segments, [moved])
    for (const view of [proposal, makeAuditionCue(options)]) {
        assert.deepEqual(view.segments, cue.segments)
        assert.deepEqual(view.layers.map(layer => layer.tone), ["ash", "wet"])
        const lines = []
        const sink = { strokePolyline(runs) { lines.push(...runs) } }
        view.paint({ ...ortho, sink, now: 300, palette: { light: true, moon: "#778899", sun: "#f5a552" } })
        assert.deepEqual(lines, [ortho.project(old.from, old.to), ortho.project(moved.from, moved.to)])
    }
})
test("makeProposalCue paints strokes, glides, turns with directional beam, heads, quieter stale ink, and gentle exhale", () => {
    const palette = { light: false, sun: "#f5a552", moon: "#fce8d4", ack: "#fee685", ink: "#5d4e6d" }
    const cueData = {
        segments: [{ from: [0, 0, 0], to: [30, 0, 0] }],
        glides: [{ from: [30, 0, 0], to: [50, 20, 0] }],
        turns: [{
            seq: 1,
            position: [50, 20, 0],
            start: [1, 0, 0],
            tangent: [0, 1, 0],
            end: [0, 1, 0],
            forward: [0, 1, 0],
            up: [0, 0, 1],
            angleRad: Math.PI / 2,
            rollOnly: false,
        }],
        heads: [{ position: [50, 20, 0], forward: [0, 1, 0], up: [0, 0, 1] }],
    }

    const recordSink = () => {
        const ops = { polylines: [], polys: [], discs: [] }
        return {
            ops,
            sink: {
                strokePolyline(runs, bands, opts) { ops.polylines.push({ runs, bands, opts }) },
                fillPoly(pts, opts) { ops.polys.push({ pts, opts }) },
                fillDisc(center, radius, opts) { ops.discs.push({ center, radius, opts }) },
            },
        }
    }

    const fresh = makeProposalCue({ cue: cueData, startedAt: 0, immediate: true })
    assert.equal(fresh.kind, "proposal")
    assert.equal(fresh.tone, "wet")
    assert.equal(fresh.animating(0), false, "immediate proposal starts settled with zero flicker")

    const freshRec = recordSink()
    fresh.paint({ ...ortho, sink: freshRec.sink, drawCtx: () => mockCtx(), now: 0, palette })
    assert.ok(freshRec.ops.polylines.some(p => Array.isArray(p.opts?.dash)), "glide renders dashed")
    assert.ok(freshRec.ops.polylines.some(p => !p.opts?.dash), "stroke and turn beam render continuous")
    assert.ok(freshRec.ops.polys.length >= 2, "turn sector and terminal head render")

    const stale = makeProposalCue({ cue: cueData, stale: true, startedAt: 0, reducedMotion: true })
    assert.equal(stale.tone, "wet")
    assert.ok(stale.envelope.intensity(0) < fresh.envelope.intensity(0))

    const snap = fresh.snapshotForExhale(100)
    assert.ok(snap)
    assert.equal(snap.tone, "wet")
    assert.equal(snap.fromIntensity, 1)

    const exhaling = makeProposalCue({ cue: null, exhaling: snap, startedAt: 100 })
    assert.equal(exhaling.kind, "proposal")
    assert.equal(exhaling.animating(110), true)
    assert.equal(exhaling.animating(1000), false)
    assert.equal(exhaling.active(1000), false)

    const empty = makeProposalCue({ cue: { segments: [], glides: [], turns: [], heads: [] } })
    assert.equal(empty.active(0), false)
})


