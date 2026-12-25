import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, worldOf } from './harness.mjs'
import { walk, distance } from './walk.mjs'
import { collectErrors, parseProgram, printAST } from '../../../assets/js/turtling/parse.js'

const rail = readFileSync(new URL('../../../scripts/play/rungs/invisible-rail.plang', import.meta.url), 'utf8')
const diamond = `let P
jmpto 30 40
let A
jmpto 30 -40
let B
jmpto 60 0
let X
let P.z = 0
let A.z = 0
let B.z = 0
let X.z = 0
let distance(P,A) = 50
let distance(X,A) = 50
let A.position-P.position = X.position-B.position`
const pin = '\nlet X.x = 60\nlet X.y = 0'
const close = (a,b,tol=1e-6) => assert.ok(Math.abs(a-b) <= tol, `${a} ≠ ${b}`)
const near = (a,b,tol) => close(distance(a,b),0,tol)

function drawing(source) {
    const ast = parseProgram(source)
    assert.deepEqual(collectErrors(ast), [])
    const { s, point, advance } = walk(printAST(ast), { breathEvery: 0 })
    const pos = n => worldOf(point(n))
    const corners = () => [...'PAXB'].map(pos)
    function check() {
        const ring = corners()
        for (const [i,p] of ring.entries()) {
            close(p[2],0)
            close(distance(p,ring[(i+1)%4]),50)
        }
        const [p,a,x,b] = ring
        near(a.map((v,i) => v-p[i]),x.map((v,i) => v-b[i]))
    }
    function pull(n,x,y,z=0) {
        const result = s.requestMotion(point(n),{ ...at(x,y), position: [x,y,z] },s.motionRevision,'world',{ drag:true })
        assert.equal(result.kind,'accept',result.message)
        advance(0)
        check()
    }
    check()
    return { s, pos, corners, check, pull, point }
}

test('two rods and a shared displacement: any corner can lead, including the one touching neither rod', () => {
    for (const [n,x,y] of [['P',10,0],['A',30,55],['B',30,-25],['X',80,10]]) {
        const w = drawing(diamond)
        const publications = []
        const stop = w.s.onAcceptedChange(() => { w.check(); publications.push(w.corners()) })
        w.pull(n,x,y,30)
        stop()
        near(w.pos(n),[x,y,0])
        assert.equal(publications.length,1)
        assert.deepEqual(publications[0],w.corners())
    }
})

test('reversing rods, declaration order and the closing arrows leaves the hand response unchanged', () => {
    const a = drawing(diamond)
    const b = drawing(diamond.replace('distance(P,A) = 50\nlet distance(X,A)','distance(A,X) = 50\nlet distance(A,P)')
        .replace('A.position-P.position = X.position-B.position','B.position-X.position = P.position-A.position'))
    for (const drag of [['P',20,10],['B',25,-28],['X',80,0]]) {
        a.pull(...drag)
        b.pull(...drag)
        a.corners().forEach((p,i) => near(p,b.corners()[i]))
    }
})

test('pinning the far corner gives even the unbarred corner a circular reach', () => {
    for (const [n,sign] of [['A',1],['B',-1]]) {
        const w = drawing(diamond+pin)
        w.pull(n,30,sign*20)
        near(w.pos(n),[60-150/Math.sqrt(13),sign*100/Math.sqrt(13),0],0.0001)
        near(w.pos('X'),[60,0,0])
    }
    const w = drawing(diamond+pin)
    w.pull('P',-70,0)
    near(w.pos('P'),[-40,0,0],0.001)
})

test('inversion makes a straight track without a rail, and the pen can drive the crank', () => {
    const w = drawing(rail)
    const trace = () => w.s.readScalar('visits').value.runs.flat()
    const mechanism = () => {
        for (const node of ['A','B']) close(distance(w.pos('O'),w.pos(node)),Math.sqrt(9700))
        close(distance(w.pos('P'),w.pos('C')),30)
        close(distance(w.pos('P'),w.pos('O'))*distance(w.pos('X'),w.pos('O')),7200,1e-5)
        close(w.pos('X')[0],120)
        assert.ok(w.pos('A')[1]>w.pos('B')[1])
        near(trace().at(-1),w.pos('X'))
    }
    for (const angle of [65,30,0,-45,-20,0]) {
        const t = angle*Math.PI/180
        w.pull('P',30+30*Math.cos(t),30*Math.sin(t))
        near(w.pos('X'),[120,120*Math.tan(t/2),0])
        mechanism()
    }
    for (const y of [1,10,30,50,20,-10,0]) {
        w.pull('X',135,y)
        near(w.pos('X'),[120,y,0])
        mechanism()
    }
    for (const p of trace()) close(p[0],120)
})

test('successive sideways misses do not accumulate into a stuck pen', () => {
    const w = drawing(rail)
    for (let i = 0; i <= 36; i++) {
        const y = 60*Math.sin(i*Math.PI/18)
        w.pull('X',120+12*Math.sin(17*i),y)
        near(w.pos('X'),[120,y,0])
    }
})

test('move the pivot: the old prediction fails, the rod relationships remain', () => {
    for (const c of [24,36]) {
        const w = drawing(rail.replace('let c = 30', `let c = ${c}`))
        const theta = Math.PI/5
        const p = [c+(60-c)*Math.cos(theta),(60-c)*Math.sin(theta),0]
        w.pull('P',...p)
        near(w.pos('P'),p)
        near(w.pos('X'),p.map(v => v*7200/Math.hypot(...p)**2))
        assert.ok((w.pos('X')[0]-120)*(c-30)>0)
    }
})

test('a stop still vetoes an otherwise lawful closure, and stale requests cannot write', () => {
    const w = drawing(rail+'\nlet X.y <= 0')
    const before = w.corners(), revision = w.s.motionRevision
    const answer = w.s.requestMotion(w.point('X'),at(120,30),revision,'world')
    assert.notEqual(answer.kind,'fault')
    assert.deepEqual(w.corners(),before)
    w.pull('X',120,-20)
    near(w.pos('X'),[120,-20,0])
    assert.equal(w.s.requestMotion(w.point('X'),at(120,-40),revision,'world').kind,'stale')
    near(w.pos('X'),[120,-20,0])
})
