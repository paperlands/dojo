// A declared place is a reading, not a second movable actor.
// Run: node --test test/js/laws/pin_test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { pinOf, pinLabelGeometry, nameBox, drawPin, drawHeldSpokes } from "../../../assets/js/turtling/laws/pin.js"
import { buildWorld, fork } from "./harness.mjs"
import { worldTransform, frameWorldTransform } from "../../../assets/js/turtling/scheduler.js"
import { projectPoint } from "../../../assets/js/turtling/view_snapshot.js"

const stub = () => {
    const calls = []
    const ctx = {
        textAlign: 'left',
        beginPath() { calls.push(['begin']) },
        arc(x, y, r) { calls.push(['arc', x, y, r]) },
        moveTo(x, y) { calls.push(['moveTo', x, y]) },
        lineTo(x, y) { calls.push(['lineTo', x, y]) },
        closePath() { calls.push(['close']) },
        setLineDash() {},
        stroke() { calls.push(['stroke', ctx.strokeStyle, ctx.globalAlpha, ctx.lineWidth]) },
        fill() { calls.push(['fill', ctx.fillStyle, ctx.globalAlpha]) },
        save() { calls.push(['save']) },
        restore() { calls.push(['restore']) },
        fillText(text, x, y) { calls.push(['text', text, x, y, ctx.textAlign, ctx.fillStyle, ctx.globalAlpha]) },
        measureText(s) { return { width: s.length * 6 } },
    }
    return { ctx, calls }
}

const texts = (calls) => calls.filter(c => c[0] === 'text').map(c => c[1])
const arcs = (calls) => calls.filter(c => c[0] === 'arc')
const fills = (calls) => calls.filter(c => c[0] === 'fill').length
const strokes = (calls) => calls.filter(c => c[0] === 'stroke').length
const paintOps = calls => calls.filter(c => c[0] === 'fill' || c[0] === 'stroke')
const fillOps = calls => calls.filter(c => c[0] === 'fill')
const strokeOps = calls => calls.filter(c => c[0] === 'stroke')
const textOps = calls => calls.filter(c => c[0] === 'text')
const paintedInks = calls => [...paintOps(calls).map(c => c[1]), ...textOps(calls).map(c => c[5])]

test('a shifted label paints from the same horizontal measurement used for clearance', () => {
    for (const kind of ['point','origin','head']) {
        const opts = {kind, cx:97, cy:50, right:100, labelDy:-13, name:'left', touchable:true, held:true, accepted:[1,2,3]}
        const ref = stub(), fresh = stub()
        drawPin(ref.ctx,opts)
        const label = pinLabelGeometry(opts)
        const box = nameBox(fresh.ctx,{ ...opts, cy:label.cy, gap:label.gap, lines:label.lines })
        fresh.ctx.measureText = () => assert.fail('label already measured')
        drawPin(fresh.ctx,opts,label,box)
        assert.deepEqual(fresh.calls,ref.calls)
    }
})
test('a held pin draws either the declaring origin or its truth spokes in screen space', () => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    const view = { status: 'ready', width: 200, height: 100, worldToView: identity, projection: identity }
    const position = [0.5, 0, 0], origin = [0, 0.5, 0]
    for (const [truthSpokes, expected] of [
        [[], [['moveTo', 100, 25], ['lineTo', 150, 50]]],
        [[[[0, -0.5, 0], position], [[-0.5, 0, 0], position]],
            [['moveTo', 100, 75], ['lineTo', 150, 50], ['moveTo', 50, 50], ['lineTo', 150, 50]]],
    ]) {
        const { ctx, calls } = stub()
        drawHeldSpokes(ctx, world => projectPoint(view, world), truthSpokes, origin, position)
        assert.deepEqual(calls.filter(([op]) => op === 'moveTo' || op === 'lineTo'), expected)
        assert.equal(strokes(calls), expected.length / 2)
    }
})

test("an empty A is a dot in its ring, and no arm the world did not give", () => {
    const { ctx, calls } = stub()
    drawPin(ctx, { cx: 100, cy: 50, name: 'A', right: 200 })
    assert.deepEqual(arcs(calls).map(c => c[3]), [9, 2.5], "the ring, then the place itself")
    assert.equal(fills(calls), 1, "a pearl is not a point; a dot is")
    assert.equal(calls.some(c => c[0] === 'close'), false, "no north was given, so no arm")
    assert.deepEqual(texts(calls), ['A'])
})

test("the free point is touch-sized; an anchored point is only a reading", () => {
    const free = stub(), anchored = stub()
    drawPin(free.ctx, { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, held: true,
        accepted: [1, 2, 0] })
    drawPin(anchored.ctx, { cx: 100, cy: 50, name: 'A', right: 200, withHead: true,
        accepted: [1, 2, 0], outcome: 'accepted' })
    assert.equal(arcs(free.calls)[0][3], 18)
    assert.equal(arcs(free.calls)[1][3], 3.5, "held, the place grows")
    assert.deepEqual(texts(free.calls), ['A', '1.00, 2.00'],
        "a held point names its position once; the pin itself is where it is")
    assert.deepEqual(arcs(anchored.calls).map(c => c[3]), [18],
        "the arrow holds that centre; the mark shows only the field around it")
    assert.equal(fills(anchored.calls), 0, "no dot where a body stands")
    assert.deepEqual(texts(anchored.calls), ['A'], "an anchored point advertises no separate gesture")
})

test("a held point shows z only once it has left the plane", () => {
    const flat = stub(), lifted = stub()
    drawPin(flat.ctx, { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, held: true,
        accepted: [1, 2, 0] })
    drawPin(lifted.ctx, { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, held: true,
        accepted: [1, 2, -3.5] })
    assert.deepEqual(texts(flat.calls), ['A', '1.00, 2.00'])
    assert.deepEqual(texts(lifted.calls), ['A', '1.00, 2.00, -3.50'])
})

test("the arm points along the facing it is given — the heading the place was born", () => {
    const east = stub(), west = stub()
    drawPin(east.ctx, { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, facing: { x: 30, y: 0 } })
    drawPin(west.ctx, { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, facing: { x: -30, y: 0 } })
    const tipOf = (calls) => calls.filter(c => c[0] === 'lineTo')[0].slice(1)
    assert.deepEqual(tipOf(east.calls), [113, 50], "the tip is radius - 5 along the facing")
    assert.deepEqual(tipOf(west.calls), [87, 50], "the shaft follows the source's direction, not a north")
    assert.equal(west.calls.filter(c => c[0] === 'close').length, 1, "the arm is a closed blade")
    assert.equal(fills(west.calls), 2, "the arm, then the dot: two fills, in that order")
    assert.ok(west.calls.findIndex(c => c[0] === 'fill') < west.calls.findIndex(c => c[0] === 'stroke'),
        "the arm is under the ring — it is drawn first")
    // The blade is the pin's size, not the projection's, so every bodyless place
    // wears the same arm however far the camera stands.
    const arm = west.calls.filter(c => c[0] === 'moveTo' || c[0] === 'lineTo')
    const [first, tip, last] = arm
    assert.deepEqual(first.slice(0, 1), ['moveTo'])
    assert.equal(Math.hypot(tip[1] - 100, tip[2] - 50), 13)
    assert.equal(Math.hypot((first[1] + last[1]) / 2 - 100, (first[2] + last[2]) / 2 - 50), 3,
        "the blade starts at the dot's edge")
    assert.ok(Math.abs(Math.hypot(first[1] - last[1], first[2] - last[2]) - 3.2) < 1e-9,
        "the base is square to the shaft, not collapsed onto it")
})

test("a facing the eye flattened opens the dot; an arm with no room is no arm", () => {
    const flattened = stub(), nub = stub(), headed = stub()
    drawPin(flattened.ctx, { cx: 100, cy: 50, name: 'A', right: 200, touchable: true,
        facing: { x: 2, y: 0 } })
    drawPin(nub.ctx, { cx: 100, cy: 50, name: 'A', right: 200, facing: { x: 0, y: -20 } })
    drawPin(headed.ctx, { cx: 100, cy: 50, name: 'A', right: 200, withHead: true,
        facing: { x: 0, y: -20 } })
    assert.equal(flattened.calls.some(c => c[0] === 'close'), false, "a flattened facing draws no blade")
    assert.equal(fills(flattened.calls), 0, "the dot OPENS rather than vanish: it points at you")
    assert.equal(strokes(flattened.calls), 2, "the ring, and the open dot")
    assert.equal(nub.calls.some(c => c[0] === 'close'), false, "a 9px ring has no room for an arm")
    assert.equal(fills(nub.calls), 1)
    assert.equal(headed.calls.some(c => c[0] === 'close'), false,
        "a place with a body already wears its facing: the arrow's")
    assert.equal(fills(headed.calls), 0)
})

test("a free point can show a refusal without turning an anchored point into a handle", () => {
    const free = stub(), anchored = stub()
    drawPin(free.ctx, { cx: 100, cy: 50, name: 'A', right: 200, touchable: true,
        ghost: { text: 'rejected', fade: 0.25 } })
    drawPin(anchored.ctx, { cx: 100, cy: 50, name: 'A', right: 200, withHead: true,
        ghost: { text: 'rejected', fade: 0.25 } })
    assert.deepEqual(texts(free.calls), ['A', 'rejected'])
    assert.deepEqual(texts(anchored.calls), ['A'])
})

test('a wait is yellow and names the reason even on the last accepted point', () => {
    const { ctx, calls } = stub()
    drawPin(ctx, { cx: 100, cy: 50, name: 'A', right: 300,
        ghost: { text: 'Waiting for the figure', uncertain: true, fade: 0.75 } })
    assert.deepEqual(texts(calls), ['A', 'Waiting for the figure'])
    assert.equal(calls.filter(c => c[0] === 'text').at(-1)[5], 'rgb(254,230,133)')
})

test("paper ink follows the plate, not a dark constant", () => {
    const priorDocument = globalThis.document
    const priorStyles = globalThis.getComputedStyle
    globalThis.document = {
        documentElement: { getAttribute: () => 'light' },
        createElement: () => ({ getContext: () => null }),
    }
    globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' })
    try {
        const { ctx, calls } = stub()
        drawPin(ctx, { cx: 100, cy: 50, name: 'A', right: 200 })
        const dot = calls.filter(c => c[0] === 'fill')[0]
        assert.equal(dot[1], 'rgb(93,78,109)', "the pin is the plate's ink, never a dark constant")

        const rim = stub()
        drawPin(rim.ctx, { cx: 100, cy: 50, name: 'A', right: 200, ghost: { text: 'wait', uncertain: true, fade: 0.5 } })
        assert.equal(rim.calls.filter(c => c[0] === 'text').at(-1)[5], 'rgb(154,116,38)',
            'a wait is the acknowledgement ink of the plate it stands on')
    } finally {
        if (priorDocument === undefined) delete globalThis.document
        else globalThis.document = priorDocument
        if (priorStyles === undefined) delete globalThis.getComputedStyle
        else globalThis.getComputedStyle = priorStyles
    }
})

test("A with a head has a ring at its pose, leaving the arrow visible", () => {
    const { ctx, calls } = stub()
    drawPin(ctx, { cx: 100, cy: 50, name: 'A', right: 200, withHead: true })
    assert.deepEqual(arcs(calls), [['arc', 100, 50, 18]])
    assert.equal(fills(calls), 0, "no dot hides the arrow")
})

test("the label stays on the visible field", () => {
    const { ctx, calls } = stub()
    drawPin(ctx, { cx: 470, cy: 50, name: 'longname', right: 500 })
    drawPin(ctx, { cx: 100, cy: 50, name: 'A', right: 500 })
    assert.equal(calls.filter(c => c[0] === 'text')[0][4], 'right')
    assert.equal(calls.filter(c => c[0] === 'text')[1][4], 'left')
})

test("the mark and its name take the ink they are given, at the state's weight", () => {
    const inked = stub(), paper = stub()
    drawPin(inked.ctx, { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, held: true,
        facing: { x: 30, y: 0 }, ink: '#123456' })
    drawPin(paper.ctx, { cx: 100, cy: 50, name: 'A', right: 200 })
    const paints = inked.calls.filter(c => c[0] === 'fill' || c[0] === 'stroke')
    assert.ok(paints.every(c => c[1] === '#123456'), "ring, arm and dot are the ink")
    assert.ok(paints.every(c => [0.75, 0.85, 0.95].includes(c[2])),
        "and the held ladder rides it — tint never flattens the weight")
    const name = inked.calls.find(c => c[0] === 'text')
    assert.equal(name[5], '#123456', "the name is the same ink")
    assert.equal(name[6], 0.52, "at the name's own weight")
    const rest = paper.calls.filter(c => c[0] === 'fill')[0]
    assert.equal(rest[1], 'rgb(243,237,223)', "without ink, the mark is paper")
    assert.equal(rest[2], 0.82, "at the resting dot's weight")
})

test("a figure's pin marks its origin, not the reach composed twice", () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host',
        `let A\nlet B\njmp 120\ndef span a b do\n  jmpto a\n  goto b\nend\nlet line = span A B\n`))
    let now = 0
    for (let i = 0; i < 40; i++) {
        scheduler.tick(now += 1000)
        for (const frame of scheduler.registry.values()) frame.channel.drain()
    }
    const line = host.children.get('line')
    const world = worldTransform(line).position
    const head = frameWorldTransform(line).position
    const pin = pinOf(line, { world: worldTransform(line), head: frameWorldTransform(line), withHead: true })

    assert.equal(pin.kind, 'origin', 'a derived figure wears the origin, not the head')
    assert.deepEqual(pin.pose.position, world, 'the pin is the 120 the definition was reached at')
    assert.notEqual(world[0], head[0], 'and that is not where its body walked to')
    assert.notEqual(pin.pose.position[0], 240, 'the reach is not counted twice')
})

test("only a point or a head wears the ring; an origin wears a crosshair", () => {
    assert.equal(pinOf({ profile: null }, { withHead: false }).kind, 'point')
    assert.equal(pinOf({ profile: null }, { withHead: true }).kind, 'head')
    assert.equal(pinOf({ profile: 'derived', birthPose: {} }, { world: { position: [1, 2, 3] } }).pose.position[0], 1)

    const rest = stub(), reborn = stub()
    drawPin(rest.ctx, { cx: 100, cy: 50, name: 'line', right: 200, kind: 'origin' })
    assert.deepEqual(arcs(rest.calls), [], 'no ring, no pearl')
    assert.equal(rest.calls.some(c => c[0] === 'close'), false, 'no arm')
    assert.deepEqual(texts(rest.calls), ['line'])
    assert.equal(rest.calls.filter(c => c[0] === 'moveTo' || c[0] === 'lineTo').length, 4, 'a crosshair is two ticks')

    drawPin(reborn.ctx, { cx: 100, cy: 50, name: 'line', right: 200, kind: 'origin', active: true })
    const weight = (calls) => calls.find(c => c[0] === 'stroke')[2]
    assert.ok(weight(reborn.calls) > weight(rest.calls), 'a rebuild is louder than a resting origin')
})

test("zero is exact; lit contour/blade/dot mix .30 and name .72 toward lamp", () => {
    const custom = '#123456', lamp = 'rgb(245,165,82)'
    const args = { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, facing: { x: 30, y: 0 }, ink: custom }
    const base = stub(), zero = stub(), lit = stub()
    drawPin(base.ctx, args)
    drawPin(zero.ctx, { ...args, lampIntensity: 0, lampColor: lamp })
    drawPin(lit.ctx, { ...args, lampIntensity: 0.5, lampColor: lamp })
    assert.deepEqual(zero.calls, base.calls)
    assert.deepEqual(arcs(lit.calls).map(a => a[3]), [18, 2.5])
    const paints = paintOps(lit.calls)
    assert.ok(paints.every(op => op[1] === 'rgb(52,69,85)'))
    const name = textOps(lit.calls)[0]
    assert.equal(name[5], 'rgb(100,93,85)')
    assert.ok(Math.abs(name[6] - 0.74) < 1e-9)
    assert.ok(strokeOps(lit.calls)[0][3] > strokeOps(base.calls)[0][3])
    paintOps(base.calls).forEach((op, i) => assert.ok(paints[i][2] > op[2]))
})

test("lit sun keeps hue; held stays strongest and composition is not flattened", () => {
    const sun = 'rgb(245,165,82)', ink = '#123456'
    const args = { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, facing: { x: 30, y: 0 } }
    const sb = stub(), sl = stub(), rb = stub(), rl = stub(), hb = stub(), hl = stub()
    drawPin(sb.ctx, { ...args, ink: sun })
    drawPin(sl.ctx, { ...args, ink: sun, lampIntensity: 1, lampColor: sun })
    assert.ok(paintedInks(sl.calls).every(c => c === sun))
    assert.ok(textOps(sl.calls)[0][6] <= 0.96 + 1e-9 && textOps(sl.calls)[0][6] > textOps(sb.calls)[0][6])
    for (const [ctx, extra] of [[rb, {}], [rl, { lampIntensity: 1, lampColor: sun }],
        [hb, { held: true }], [hl, { held: true, lampIntensity: 1, lampColor: sun }]])
        drawPin(ctx.ctx, { ...args, ink, ...extra })
    const parts = c => ({ arm: fillOps(c)[0], ring: strokeOps(c)[0], dot: fillOps(c)[1], name: textOps(c)[0] })
    const RB = parts(rb.calls), RL = parts(rl.calls), HB = parts(hb.calls), HL = parts(hl.calls)
    for (const [b, l] of [[RB, RL], [HB, HL]])
        assert.ok(l.arm[2] > b.arm[2] && l.dot[2] > b.dot[2] && l.ring[2] > b.ring[2] && l.ring[3] > b.ring[3] && l.name[6] > b.name[6])
    assert.ok(HL.arm[2] > RL.arm[2] && HL.dot[2] > RL.dot[2] && HL.ring[2] > RL.ring[2] && HL.ring[3] > RL.ring[3])
    assert.ok(HL.arm[2] < 1 && HL.dot[2] < 1 && HL.ring[2] < 1)
    assert.ok(Math.abs((HL.ring[3] - RL.ring[3]) - (HB.ring[3] - RB.ring[3])) < 1e-12)
})

test("ghost, coordinate and wait lines stay untouched while paper and name warm", () => {
    const lamp = 'rgb(245,165,82)'
    const gargs = { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, ghost: { text: 'rejected', fade: 0.5 } }
    const gb = stub(), gl = stub()
    drawPin(gb.ctx, gargs)
    drawPin(gl.ctx, { ...gargs, lampIntensity: 0.5, lampColor: lamp })
    assert.ok(paintOps(gl.calls).every(op => op[1] === 'rgb(243,226,202)'))
    const gt = textOps(gl.calls), gbt = textOps(gb.calls)
    assert.equal(gt[0][5], 'rgb(244,211,172)')
    assert.ok(gt[0][6] > 0.52 && gt[0][6] <= 0.96)
    assert.deepEqual(gt[1], gbt[1]); assert.equal(gt[1][5], 'rgb(243,237,223)')
    const held = { cx: 100, cy: 50, name: 'A', right: 300, touchable: true, held: true,
        accepted: [1, 2, 0], cue: { text: 'Move refused', uncertain: true }, ink: '#123456' }
    const hb = stub(), hl = stub()
    drawPin(hb.ctx, held); drawPin(hl.ctx, { ...held, lampIntensity: 0.8, lampColor: lamp })
    assert.deepEqual(textOps(hl.calls).slice(1), textOps(hb.calls).slice(1))
    assert.notEqual(textOps(hl.calls)[0][5], textOps(hb.calls)[0][5])
    assert.ok(textOps(hl.calls)[0][6] > textOps(hb.calls)[0][6])
})

test("origin and hollow dot warm own pieces; no invented ring, arm or fill", () => {
    const lamp = 'rgb(245,165,82)', custom = '#123456'
    const origin = { cx: 100, cy: 50, name: 'line', right: 200, kind: 'origin', active: true, ink: custom }
    const ob = stub(), ol = stub()
    drawPin(ob.ctx, origin); drawPin(ol.ctx, { ...origin, lampIntensity: 0.75, lampColor: lamp })
    assert.deepEqual(arcs(ol.calls), []); assert.equal(fills(ol.calls), 0)
    assert.equal(ol.calls.some(c => c[0] === 'close'), false)
    const os = strokeOps(ol.calls)[0], obs = strokeOps(ob.calls)[0]
    assert.ok(os[2] > obs[2] && os[3] > obs[3] && os[1] !== custom)
    assert.ok(textOps(ol.calls)[0][6] > textOps(ob.calls)[0][6] && textOps(ol.calls)[0][6] <= 0.96)
    const hollow = { cx: 100, cy: 50, name: 'A', right: 200, touchable: true, facing: { x: 2, y: 0 }, ink: custom }
    const hb = stub(), hl = stub()
    drawPin(hb.ctx, hollow); drawPin(hl.ctx, { ...hollow, lampIntensity: 0.5, lampColor: lamp })
    assert.equal(fills(hl.calls), 0); assert.equal(strokes(hl.calls), 2)
    const [hr, hd] = strokeOps(hl.calls), [bhr, bhd] = strokeOps(hb.calls)
    assert.ok(hr[2] > bhr[2] && hd[2] > bhd[2] && hr[3] > bhr[3] && hd[3] > bhd[3])
    assert.equal(hr[1], 'rgb(52,69,85)'); assert.equal(hd[1], 'rgb(52,69,85)')
})

test("an unlit authored pin does not probe the palette", () => {
    const priorDocument = globalThis.document, priorStyles = globalThis.getComputedStyle
    let probes = 0
    globalThis.document = { documentElement: { getAttribute: () => 'dark' } }
    globalThis.getComputedStyle = () => { probes += 1; return { getPropertyValue: () => '' } }
    try {
        drawPin(stub().ctx, { cx: 100, cy: 50, name: 'A', right: 200, touchable: true,
            facing: { x: 30, y: 0 }, ink: '#123456', lampIntensity: 0, lampColor: '#f5a552' })
        assert.equal(probes, 0)
    } finally {
        if (priorDocument === undefined) delete globalThis.document
        else globalThis.document = priorDocument
        if (priorStyles === undefined) delete globalThis.getComputedStyle
        else globalThis.getComputedStyle = priorStyles
    }
})
