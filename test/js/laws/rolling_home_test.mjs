import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { instrument } from '../../../scripts/play/footprints/mirror.mjs'
import { walk, near } from './walk.mjs'
import { at } from './harness.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/rolling-home.plang',import.meta.url),'utf8')
const proof = `
let ex = path((0,0),ball.carry([1,0,0]))
let ey = path((0,0),ball.carry([0,1,0]))
let ez = path((0,0),ball.carry([0,0,1]))
`
const axes = [[1,0,0],[0,1,0],[0,0,1]]
const end = (w,name) => w.runs(name)[0].at(-1)
const frame = w => ['ex','ey','ez'].map(name=>end(w,name))
const radians = degrees => degrees*Math.PI/180
const neg = p => p.map(x=>-x)
const dot = (a,b) => a.reduce((sum,x,i)=>sum+x*b[i],0)

function advance(p,a,b) {
    let [x,y,z] = p
    for (const [dx,dy] of [[a,0],[0,b],[-a,0],[0,-b]]) {
        const c = Math.cos(radians(dx+dy)), s = Math.sin(radians(dx+dy))
        if (dx) [x,z] = [c*x+s*z,c*z-s*x]
        else [y,z] = [c*y+s*z,c*z-s*y]
    }
    return [x,y,z]
}

test('one area, several answers: compare all three material axes before projecting', () => {
    const w = instrument(score+proof)
    for (const a of [90,180,360,45,53,110.25,150,265,359.8,90]) {
        w.move({hand:[a,0]})
        const [road] = w.runs('road')
        const b = 8100/a
        near(road[2],[a,b,0])
        near(road.at(-1),road[0])
        const returned = frame(w)
        axes.forEach((p,i)=>near(returned[i],advance(p,a,b)))
        const trace = returned.reduce((t,p,i)=>t+p[i],0)
        const scalar = 1-2*(Math.sin(radians(a)/2)*Math.sin(radians(b)/2))**2
        assert.ok(Math.abs(trace-(4*scalar**2-1))<1e-10)
        const marks = [returned[0],returned[1],neg(returned[2])]
        const names = ['red','green','goldTip']
        names.forEach((name,i)=>{
            const [x,y,z] = marks[i]
            near(end(w,name),[-100+36*Math.sqrt(3)*(x-y),90-36*(x+y+2*z),0])
        })
    }
})

test('an uncoloured triad, a single fixed mark and a returned frame are different witnesses', () => {
    const w = instrument(score+proof)
    const [x,y,z] = axes
    const [east,north,down] = ['east','north','down'].map(name=>end(w,name))
    near(end(w,'red'),down)
    near(end(w,'green'),east)
    near(end(w,'goldTip'),north)
    frame(w).forEach((p,i)=>near(p,[neg(z),x,neg(y)][i]))
    w.move({hand:[180,0]})
    frame(w).forEach((p,i)=>near(p,[x,z,neg(y)][i]))
    w.move({hand:[45,0]})
    frame(w).forEach((p,i)=>near(p,[neg(z),y,x][i]))
    w.move({hand:[360,0]})
    frame(w).forEach((p,i)=>near(p,axes[i]))
})

test('reversing the walk inverts its action, while splitting, pausing and retracing cost nothing', () => {
    const w = instrument(score+proof+`
let backwards = travel path((0,0),(0,height),(hand.x,height),(hand.x,0),(0,0))
let split = travel path((0,0),(hand.x/2,0),(hand.x,0),(hand.x,0),(hand.x,height),(0,height),(0,0))
let backtrack = travel path((0,0),(hand.x,0),(hand.x,height),(hand.x,0),(0,0))
let triad = path((1,0,0),(0,1,0),(0,0,1))
let first = travel path((0,0),(hand.x,0),(hand.x,height))
let second = travel path((0,0),(0,height),(hand.x,height))
let third = travel path((0,0),(hand.x,height))
fn gap(p,q) inverse(q.g)*p.g
let difference = gap(first,second)
let via = act(gap(second,third)*gap(first,second),triad)
let direct = act(gap(first,third),triad)
let residue = act(difference,triad)
let oneWay = act(first.g,triad)
let otherWay = act(second.g,residue)
let original = act(ball.g,triad)
let undo = act(backwards.g,original)
let divided = act(split.g,triad)
let erased = act(backtrack.g,triad)`)
    for (const a of [90,71,180,277,360]) {
        w.move({hand:[a,0]})
        for (const name of ['undo','erased']) w.runs(name)[0].forEach((p,i)=>near(p,axes[i]))
        w.runs('divided')[0].forEach((p,i)=>near(p,frame(w)[i]))
        w.runs('residue')[0].forEach((p,i)=>near(p,frame(w)[i]))
        w.runs('via')[0].forEach((p,i)=>near(p,w.runs('direct')[0][i]))
        w.runs('otherWay')[0].forEach((p,i)=>near(p,w.runs('oneWay')[0][i]))
    }
})

const freeSquare = score.replace('let hand.x >= 45','let hand.x >= 0').replace('8100/hand.x','hand.x')

test('a half-circumference square returns the frame but negates the lifted product', () => {
    const w = walk(freeSquare+'let product = ball.g\n'+proof,{trace:true})
    for (const side of [180,360,0,90]) {
        assert.equal(w.s.requestMotion(w.point('hand'),at(side,0),w.s.motionRevision,'world').kind,'accept')
        w.advance(0)
        const product = w.s.readScalar('product').value
        if (!side) assert.equal(product,1)
        else {
            const [scalar,...plane] = product.coefficients
            const expect = 1-2*Math.sin(radians(side)/2)**4
            assert.ok(Math.abs(scalar-expect)<1e-12)
            assert.ok(Math.abs(scalar**2+dot(plane,plane)-1)<1e-12)
        }
        if (side!==90) ['ex','ey','ez'].forEach((name,i)=>near(w.s.readScalar(name).value.runs[0][1],axes[i]))
    }
})

test('signed area emerges locally in radians, not as an exact law for large rectangles', () => {
    const w = instrument(freeSquare+proof)
    let error = Infinity
    for (const side of [30,15,7.5,3.75,1.875]) {
        w.move({hand:[side,0]})
        const [x,y] = frame(w)
        const ratio = (y[0]-x[1])/(2*radians(side)**2)
        assert.ok(Math.abs(1-ratio)<error/3)
        error = Math.abs(1-ratio)
    }
    assert.ok(error<0.001)
})
