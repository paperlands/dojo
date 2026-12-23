import { test } from "node:test"
import assert from "node:assert/strict"
import { conic, nearest } from "../../../assets/js/turtling/laws/meet.js"
import { facingPlane, touchPlane } from "../../../assets/js/turtling/laws/handle.js"

const W = 1000, H = 1000, T = Math.tan(Math.PI / 6), UP = [0, 1, 0]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a) => { const n = Math.hypot(...a) || 1; return a.map((x) => x / n) }

// A pinhole at `eye`, looking at the origin.
const pinhole = (eye) => {
    const f = unit(sub([0, 0, 0], eye)), r = unit(cross(f, UP)), u = cross(r, f)
    const project = (w) => {
        const v = sub(w, eye), z = dot(v, f)
        return z <= 0 ? null : { x: W / 2 + (dot(v, r) / (z * T)) * (W / 2), y: H / 2 - (dot(v, u) / (z * T)) * (H / 2) }
    }
    const rayAt = (px, py) => {
        const nx = ((px - W / 2) / (W / 2)) * T, ny = -((py - H / 2) / (H / 2)) * T
        return { origin: [...eye], direction: unit([f[0] + nx * r[0] + ny * u[0], f[1] + nx * r[1] + ny * u[1], f[2] + nx * r[2] + ny * u[2]]) }
    }
    return { f, project, rayAt }
}

// An ellipse in the paper's plane, by the same quadratic the cone cut hands over.
const ellipse = (a, b) => conic("ellipse", [0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1],
    [1 / (a * a), 0, 1 / (b * b), 0, 0, -1])

const orbit = Array.from({ length: 2000 }, (_, i) =>
    [100 * Math.cos(i * Math.PI / 1000), 60 * Math.sin(i * Math.PI / 1000), 0])

const reference = (target) => {
    let best = null, bestD = Infinity
    for (const p of orbit) {
        const d = Math.hypot(...sub(p, target))
        if (d < bestD) { bestD = d; best = p }
    }
    return best
}

const sweep = (dir, span = 240, steps = 240) => {
    const co = ellipse(100, 60)
    const cam = pinhole([0, 0, 500])
    const anchor = [0, 60, 0]
    const s0 = cam.project(anchor)
    const plane = facingPlane(anchor, cam.f)
    const offset = sub(anchor, touchPlane(cam.rayAt(s0.x, s0.y), plane))
    const seen = new Set()
    let flips = 0, flipsRef = 0, maxStep = 0, maxErr = 0, prev = null, prevRef = null
    for (let i = 0; i <= steps; i++) {
        const k = (i / steps - 0.5) * span
        const request = add(touchPlane(cam.rayAt(s0.x + dir[0] * k, s0.y + dir[1] * k), plane), offset)
        const at = nearest(co, request).at
        const want = reference(request)
        seen.add(at.map((x) => x.toFixed(4)).join(","))
        const p = cam.project(at), q = cam.project(want)
        if (prev) {
            const d = Math.hypot(p.x - prev.x, p.y - prev.y)
            if (d > 20) flips += 1
            maxStep = Math.max(maxStep, d)
        }
        if (prevRef && Math.hypot(q.x - prevRef.x, q.y - prevRef.y) > 20) flipsRef += 1
        maxErr = Math.max(maxErr, Math.hypot(p.x - q.x, p.y - q.y))
        prev = p; prevRef = q
    }
    return { steps, distinct: seen.size, flips, flipsRef, maxStep, maxErr, step: span / steps }
}

test("a conic point lands on the exact locus", () => {
    const co = ellipse(100, 60)
    const at = nearest(co, [30, 40, 0]).at
    const [A, B, C, D, E, F] = co.Q
    const d = sub(at, co.origin)
    const uu = dot(d, co.u), vv = dot(d, co.v)
    assert.ok(Math.abs(A * uu * uu + B * uu * vv + C * vv * vv + D * uu + E * vv + F) < 1e-6,
        `the hand lands on the quadratic, got ${at}`)
})

test('an ellipse has the same nearest point in a shifted, rotated or rescaled chart', () => {
    const target = [30,40,8], expected = nearest(ellipse(100,60), target).at
    const a = 1/10000, b = 1/3600, x = 12, y = -17
    for (const t of [0, 1e-12, Math.PI/4, 2]) for (const k of [1e-180, 1, -1e180]) {
        const c = Math.cos(t), s = Math.sin(t)
        const Q = [a*c*c+b*s*s, 2*c*s*(b-a), a*s*s+b*c*c, 2*(a*c*x+b*s*y), 2*(b*c*y-a*s*x), a*x*x+b*y*y-1]
        const other = conic("ellipse", [x,y,0], [c,s,0], [-s,c,0], [0,0,1], Q.map(v => v*k))
        assert.ok(Math.hypot(...sub(nearest(other, target).at, expected)) < 1e-10)
    }
})

test("an ellipse follows every finger step without snapping to the drawn trace", () => {
    const m = sweep([1, 0])
    assert.equal(m.distinct, m.steps + 1)
    assert.ok(m.maxStep < 1.1 * m.step, `a ${m.step}px finger step jumps the hand ${m.maxStep}px`)
    assert.ok(m.maxErr < 0.3, `error against the fine reference: ${m.maxErr}px`)
})

test("a nearest-point hand still flips at the medial axis", () => {
    const m = sweep([0, 1])
    assert.ok(m.flips >= 1, `the hand jumped ${m.maxStep.toFixed(0)}px`)
    assert.ok(m.flipsRef >= 1, "and the fine reference jumps too — the flip is the projection, not the sampling")
})
