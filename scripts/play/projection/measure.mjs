import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk } from '../../../test/js/laws/walk.mjs'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { beingView, windowView } from '../../../assets/js/turtling/optics.js'
import { projectPoint, unprojectRay } from '../../../assets/js/turtling/view_snapshot.js'
import { add, dot, len, scale, sub } from '../../../assets/js/turtling/laws/vec3.js'

const score = readFileSync(new URL('../rungs/project-world.plang', import.meta.url), 'utf8')
const setup = score.slice(0, score.indexOf('beColour steelblue'))
const image = w => w.s.readScalar('image', 'host').value.runs
const pin = w => w.s.readPlace(['host','Q'], 'position').value
const film = { width: 800, height: 600, halfWidth: 100, halfHeight: 75 }
const circle = walk(score)
circle.advance(7000)
const [run] = image(circle)
assert.ok(run.length > 8 && run.every(p => Math.abs(p[2] - 100) < 1e-9))
assert.ok(len(sub(run[0], run.at(-1))) < 1e-9)
console.log('Tilted circle:', run.length, 'visits, all on z=100; closed')

let worstPixel = 0, worstRay = 0, worstPlane = 0, worstCast = 0
for (let i = 0; i < 48; ++i) {
    const rotation = Versor.fromAxisAngle({ x: 2, y: -3, z: 5 }, i * 7.5)
    const paper = { position: [12, -4, 17], rotation }
    const at = p => SE3.apply(paper, p)
    const eye = at([31, -17, 180])
    const point = at([90*Math.sin(i), 72*Math.cos(i), -25-7*i])
    const normalMark = at([0, 0, i % 2 ? 8 : -8])
    const src = setup.replace('(0,0,300)', `(${eye})`).replace('(0,0,100)', `(${paper.position})`)
        .replace('(0,0,101)', `(${normalMark})`)
    const w = walk(`${src}goto (${point})\nlet C = cast(E, (${point}), W, N-W)`)
    const q = pin(w)
    const cast = w.s.readPlace(['host','C'], 'position').value
    worstCast = Math.max(worstCast, len(sub(cast,q)))
    const [x,y,z] = SE3.unapply(paper, q)
    const view = windowView(eye, paper, film)
    const pixel = projectPoint(view, point)
    assert.ok(pixel)
    worstPixel = Math.max(worstPixel, Math.hypot(pixel.x-(400+4*x), pixel.y-(300-4*y)))
    worstPlane = Math.max(worstPlane, Math.abs(z))
    const ray = unprojectRay(view, pixel.x, pixel.y)
    const distance = dot(sub(point, ray.origin), ray.direction)
    assert.ok(distance > 0)
    worstRay = Math.max(worstRay, len(sub(point, add(ray.origin, scale(ray.direction, distance)))))
}
console.log('48 off-axis windows, worst errors:', { worstCast, worstPlane, worstPixel, worstRay })
assert.ok(Math.max(worstCast, worstPlane, worstPixel, worstRay) < 1e-7)

function span(options) {
    const view = beingView(SE3.identity(), { width: 800, height: 600, ...options })
    return 400 - projectPoint(view, [400,40,0]).x
}
const automatic = [100,200].map(focal => span({ focal }))
const fixed = [100,200].map(focal => span({ ...film, focal }))
console.log('Pixel offset at focal 100 and 200:', { automatic, fixed })
assert.ok(Math.abs(automatic[0]-automatic[1]) < 1e-9 && Math.abs(fixed[1]-2*fixed[0]) < 1e-9)

for (const z of [200,300,400,600]) {
    const w = walk(`${setup}goto (30,0,${z})\nlet divisor = h(E)-h(world)`)
    const divisor = w.s.readScalar('divisor', 'host').value
    console.log({ z, divisor, stored: pin(w), runs: image(w).length })
    if (z === 600) assert.equal(image(w).length, 2)
}

for (const subject of ['world','free','fixed']) {
    const src = setup.replace('let E = (0,0,300)', 'let E\nlet E.z = 300\nlet free\nlet fixed = (0,0,0)')
        .replace('project(world)', `project(${subject})`)
    const w = walk(`${src}as E do\n  speed 90\n  fw 90\nend`)
    w.advance(1000)
    assert.ok(len(sub(pin(w), [30,0,100])) < 1e-8)
    console.log('Moving E past', subject, 'at the origin:', image(w).map(r => r.length), 'visits per run')
}
