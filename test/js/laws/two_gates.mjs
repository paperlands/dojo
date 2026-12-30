import assert from 'node:assert/strict'
import { walk } from './walk.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { field, lorenzField as wind, oscillatorField as spring } from './field.mjs'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { readFlowState, hasFixedPivot } from '../../../assets/js/turtling/flow.js'
import { createHermiteFlow } from '../../../assets/js/turtling/hermite.js'
import { frameWorldTransform } from '../../../assets/js/turtling/frame_tree.js'
import { motionAt } from '../../../assets/js/turtling/motion_reading.js'
import { inFrame, velocityAt, signedHeight, position, overTime } from '../../../assets/js/turtling/quantity.js'
import { add, sub, scale, dot, cross, len, unit } from '../../../assets/js/turtling/laws/vec3.js'

const axes = [[1,0,0], [0,1,0], [0,0,1]]
const zero = [0,0,0]
const near = (a,b,tol = 1e-9) => assert.ok(Math.abs(a-b) <= tol, `${a} vs ${b} (±${tol})`)
const same = (a,b,tol) => near(len(sub(a,b)), 0, tol)
const tower = new Evaluator().tower
const product = (a,b) => tower.apply('*', a, b)
const volume = (a,b,c) => product(product(a,b),c).coefficients[3]

const along = (p,v,h) => add(p, scale(v,h))

function rk4(F,p,h) {
    const a = F(p)
    const b = F(along(p,a,h/2))
    const c = F(along(p,b,h/2))
    const d = F(along(p,c,h))
    return along(p, add(add(a,d), scale(add(b,c),2)), h/6)
}

function springMidpoint(F,p,h) {
    const u = h/2
    const q = scale(add(scale(p,1-u*u), scale(F(p),2*u)), 1/(1+u*u))
    same(sub(q,p), scale(F(scale(add(p,q),0.5)),h))
    return q
}

function knot(t,p) {
    if (!Number.isFinite(t) || !p.every(Number.isFinite)) throw RangeError('nonfinite knot')
    return Object.freeze({ t, position: Object.freeze([...p]) })
}

function carrier(step) {
    let builds = 0
    return Object.freeze({
        method: step.name,
        get builds() { return builds },
        createSystem: field => field,
        seedKnot: ({ tSec, pose }) => knot(tSec, pose.position),
        retimeKnot: (k,t) => knot(t,k.position),
        knotFromReading: ({ tSec, reading }) => knot(tSec,reading.position),
        applyIntervention() { throw Error('no intervention in the field probe') },
        integrate({ knot: initial, system: F, horizonSec, stepSec }) {
            builds++
            const count = Math.round(horizonSec/stepSec)
            assert.ok(count > 0 && Math.abs(count*stepSec-horizonSec) < 1e-12)
            const points = [initial.position]
            for (let i=0; i<count; i++) points.push(step(F,points[i],stepSec))
            const rates = points.map(p => F(p))
            const end = knot(initial.t+horizonSec,points[count])
            return Object.freeze({ end, positions: points, velocities: rates })
        },
        toFlow: ({ epoch, ...spec }) => createHermiteFlow({
            ...spec, positions: epoch.positions, velocities: epoch.velocities, suspendOwner: false,
        }),
    })
}

const span = 1/8
const center = [1,1,1], radius = 1e-4
const seeds = [center, ...axes.flatMap(a => [along(center,a,radius), along(center,a,-radius)])]
const fixed = [zero, ...[1,-1].map(sign => {
    const x = sign*Math.sqrt(72)
    return [x,x,27]
})]
function room(h) {
    const lorenz = carrier(rk4), oscillator = carrier(springMidpoint)
    const places = [...seeds,...fixed,[1,0,0],[0,1,0]]
    const children = places.map((p,i) => `as child${i} do\n jmpto ${p.join(' ')}\nend`).join('\n')
    const w = walk(`as cart do
  as table do
    ${children}
    as gate do
      jmpto 1.2 0 0
      dive 90
    end
    turnSpeed 720
    lt 720
  end
  speed 3
  fw 3
end`)
    const cart = w.point('cart'), table = cart.children.get('table')
    const actors = places.map((p,i) => {
        const child = table.children.get('child'+i)
        const [model, system] = i < seeds.length+fixed.length ? [lorenz,wind] : [oscillator,spring]
        const binding = w.s.carriers.bind(child, { model, system, chunkSec: span, stepSec: h, untilMs: span*2000 })
        assert.ok(binding.ok, binding.reason)
        const flow = child.inFlight
        assert.ok(Object.isFrozen(flow) && !hasFixedPivot(flow))
        same(readFlowState(flow,0).position,p)
        return child
    })
    const flows = actors.map(child => child.inFlight)
    const parents = [table.inFlight,cart.inFlight]
    return {
        actors, flows, table, gate: table.children.get('gate'), advance: w.advance,
        observer: ms => createObservation(w.s,ms),
        local: (i,ms) => readFlowState(flows[i],ms),
        roomAt: (i,ms) => motionAt([flows[i], ...parents],ms,true),
        chartAt: ms => motionAt(parents,ms,true),
        builds: () => [lorenz.builds,oscillator.builds],
    }
}
const endMs = 1000*span
const trace = cols => cols[0][0]+cols[1][1]+cols[2][2]
const times = (cols,x) => cols.reduce((v,col,i) => along(v,col,x[i]),zero)
const transpose = cols => axes.map((_,i) => cols.map(col => col[i]))
const shifted = (cols,a) => cols.map((v,i) => along(v,axes[i],-a))
const jacobian = p => axes.map(e => scale(sub(wind(add(p,e)),wind(sub(p,e))),0.5))

function root(f, lo, hi) {
    const side = Math.sign(f(lo))
    assert.equal(side*Math.sign(f(hi)), -1)
    for (let i=0; i<60; i++) {
        const mid = (lo+hi)/2
        if (Math.sign(f(mid)) === side) lo = mid
        else hi = mid
    }
    return (lo+hi)/2
}

function eigenspaces({ local, roomAt },p,i) {
    const J = jacobian(p)
    const divergence = trace(J)
    near(divergence,-41/3)
    same(wind(p),zero)
    const centerIndex = seeds.length+i
    same(local(centerIndex,endMs).position,p)
    same(local(centerIndex,endMs).velocity,zero)
    assert.ok(len(roomAt(centerIndex,endMs).velocity) > 1)
    if (i === 0) {
        const [s,u] = [-1,1].map(sign => (-11+sign*Math.sqrt(1201))/2)
        const line = l => unit([10,10+l,0])
        for (const l of [s,u]) same(times(J,line(l)),scale(line(l),l))
        same(times(J,axes[2]),scale(axes[2],-8/3))
        return { p, stable: [line(s),axes[2]], unstable: [line(u)], eigenvalues: [s,-8/3,u] }
    }
    const l = root(x => volume(...shifted(J,x)), -15,-13)
    const A = shifted(J,l)
    const v = unit(cross(...transpose(A)))
    const normal = unit(cross(...A))
    const a = unit(cross(normal,axes[2])), b = cross(normal,a)
    same(times(J,v),scale(v,l))
    for (const e of [a,b]) near(dot(normal,times(J,e)),0)
    const real = (divergence-l)/2
    const imag = Math.sqrt(volume(...J)/l-real**2)
    assert.ok(l < 0 && real > 0 && imag > 0)
    assert.ok(Math.abs(dot(normal,v)) < 0.999 && Math.abs(volume(v,a,b)) > 0.01)
    return { p, stable: [v], unstable: [a,b], eigenvalues: [l,{real,imag},{real,imag:-imag}] }
}

function patch(ms,position) {
    return axes.map((_,i) => scale(sub(position(2*i+1,ms),position(2*i+2,ms)),1/(2*radius)))
}

function material({ local, roomAt }) {
    const position = (i,t) => local(i,t).position
    const columns = patch(endMs,position)
    const fraction = volume(...columns)
    const expected = Math.exp(trace(jacobian(center))*span)
    near(fraction,expected,1e-6)
    near(volume(...patch(endMs,(i,t) => roomAt(i,t).position)),fraction)
    const stretch = len(sub(position(1,endMs),position(0,endMs)))/radius
    assert.ok(stretch > 1 && fraction < 1)
    const [a,b,c] = columns
    const normal = cross(a,b)
    near(dot(normal,c),fraction)
    near(dot(normal,a),0)
    assert.ok(Math.abs(dot(a,c)) > 0.01)
    return { stretch, fraction, expected }
}

function twoGates(w,t) {
    const { local, chartAt, roomAt } = w
    const [actor,frame,gate] = w.observer(t).motions([w.actors[0],w.table,w.gate])
    const point = position(actor)
    const { value, rate } = point
    same(rate,roomAt(0,t).velocity)
    same(frame.position,chartAt(t).position)
    const riding = inFrame(point,frame)
    same(riding.value,local(0,t).position)
    same(riding.rate,local(0,t).velocity)
    same(value,frameWorldTransform(w.actors[0],t).position)
    const gateVelocity = velocityAt(point,frame).value
    const [normal,a,b] = axes.map(e => frame.rotation.rotateVec(...e))
    const ridingGate = signedHeight(point,gate)
    const roomGate = signedHeight(point,{ ...gate, velocity: zero, angularVelocity: zero })
    near(ridingGate.value,0)
    near(roomGate.value,0)
    const carried = ridingGate.rate, fixed = roomGate.rate
    near(carried,volume(a,b,sub(rate,gateVelocity)))
    near(fixed,volume(a,b,rate))
    near(carried,riding.rate[0])
    near(fixed,dot(normal,rate))
    assert.ok(carried > 0 && fixed < 0)
    const dt = 0.001
    for (const side of [-1,1]) {
        const ms = t+side*dt
        const next = frameWorldTransform(w.actors[0],ms).position
        const table = frameWorldTransform(w.table,ms)
        const [x,y,z] = axes.map(e => table.rotation.rotateVec(...e))
        const origin = along(table.position,x,1.2)
        assert.equal(Math.sign(volume(y,z,sub(next,origin))),side)
        assert.equal(Math.sign(volume(a,b,sub(next,value))),-side)
    }
    const world = ms => frameWorldTransform(w.actors[0],ms).position
    same(scale(sub(world(t+dt),world(t-dt)),500/dt),rate,1e-6)
    return { seconds: t/1000, carried, fixed, defect: len(sub(riding.rate,wind(riding.value))) }
}

function springArea({ flows }) {
    const pair = flows.slice(-2).map(f => readFlowState(f,endMs).position)
    const area = volume(...pair,axes[2])
    near(area,1,1e-12)
    for (const v of pair) near(dot(v,v)/2,0.5,1e-12)
    const wrong = volume(...axes.slice(0,2).map(p => rk4(spring,p,0.25)),axes[2])
    assert.ok(wrong < 1-1e-7)
    return { area, oneCoarseRK4Step: wrong }
}

export function study(stepSec = 1/512, looks = 97) {
    const w = room(stepSec)
    const { roomAt, local, flows, actors, builds } = w
    const spaces = fixed.map((p,i) => eigenspaces(w,p,i))
    const meeting = root(ms => local(0,ms).position[0]-1.2, 0,endMs)
    const before = builds()
    let gates, maxDefect = 0
    const visits = Array.from({length: looks}, (_,i) => endMs*(i+1)/(looks+1))
    for (const ms of [...visits,meeting].sort((a,b) => a-b)) {
        w.advance(ms)
        if (ms === meeting) {
            gates = twoGates(w,meeting)
            continue
        }
        const [child, parent] = w.observer(ms).motions([actors[0],w.table])
        const point = inFrame(position(child),parent)
        maxDefect = Math.max(maxDefect,len(sub(wind(point.value),point.rate)))
        same(child.position,frameWorldTransform(actors[0],ms).position)
        same(child.velocity,roomAt(0,ms).velocity)
    }
    const contact = roomAt(0,meeting)
    assert.deepEqual(builds(),before)
    const cloud = material(w), spring = springArea(w)
    w.advance(endMs)
    actors.forEach((actor,i) => {
        assert.notEqual(actor.inFlight,flows[i])
        same(readFlowState(actor.inFlight,endMs).position,local(i,endMs).position)
    })
    w.advance(2*endMs)
    const [past,pastGate] = w.observer(2*endMs).histories([actors[0],w.gate])
    const height = overTime(signedHeight,overTime(position,past),pastGate)
    const arrived = height.observe(gates.seconds)
    near(arrived.value,0)
    near(arrived.rate,gates.carried)
    same(past.observe(gates.seconds).position,contact.position)
    same(past.observe(gates.seconds).velocity,contact.velocity)
    same(past.observe(span).velocity,roomAt(0,endMs).velocity)
    for (const actor of actors) assert.ok(!actor.inFlight)
    assert.deepEqual(builds(),before.map(n => 2*n))
    const replay = roomAt(0,gates.seconds*1000)
    same(replay.position,contact.position)
    same(replay.velocity,contact.velocity)
    near(volume(...patch(endMs,(i,t) => local(i,t).position)),cloud.fraction)
    return { gates, cloud, spring, spaces, maxDefect, epochs: builds() }
}

export function rings() {
    const vortex = field('[y/(x*x+y*y),-x/(x*x+y*y),0]')
    return [1,2].map(radius => {
        const count = 64, da = 2*Math.PI/count
        let solid = 0, hollow = 0
        for (let i=0; i<count; i++) {
            const p = [radius*Math.cos(i*da),-radius*Math.sin(i*da),0]
            const tangent = [p[1],-p[0],0]
            const a = spring(p), b = vortex(p)
            same(unit(a),unit(b))
            solid += da*dot(a,tangent)
            hollow += da*dot(b,tangent)
        }
        near(solid,2*Math.PI*radius**2)
        near(hollow,2*Math.PI)
        return { radius, solid, hollow }
    })
}
