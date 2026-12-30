import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { collectErrors, parseProgram, printAST } from '../../../assets/js/turtling/parse.js'

const paper = readFileSync(new URL('../../../scripts/play/rungs/six-machines.plang', import.meta.url), 'utf8')
const linked = paper.replace('let feed = separate', 'let feed = linked')
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-7, `${a} ≠ ${b}`)
const distance = (p,q) => Math.hypot(...p.map((x,i) => x-q[i]))
const point = (p,q) => near(distance(p,q), 0)
const tau = 2*Math.PI

function bench(source) {
    const s = buildWorld({ breathEvery: 0 })
    const host = s.hotSwapChild('host', fork('host', source))
    const value = name => Number(s.readScalar(name).value)
    const path = name => s.readScalar(name).value.runs[0]
    function settle() {
        drive(s)
        assert.deepEqual(s.errors, [])
        assert.equal(host.error, null)
        assert.equal(host.unresolved, null)
    }
    settle()
    const hand = host.children.get('hand')
    function slide(x) {
        assert.equal(s.requestMotion(hand, at(x,-175), s.motionRevision, 'world').kind, 'accept')
        settle()
        point(worldOf(hand), [x,-175,0])
    }
    return { slide, path, value }
}

test('the rules work without any drawing: invert a whole press and multiply its ideal advantages', () => {
    const kit = paper.split('color silver')[0]
    const { value } = bench(kit + `
let pull = inputFor(press)
let required = pull(5)
let stages = advantage(axle)*advantage(screw)*advantage(wedge)
let leverGain = advantage(lever)
let pulleyGain = advantage(pulley)
let rampGain = advantage(incline)
let backward = press(-required)
let recovered = pull(press(120))`)
    near(value('leverGain'), 2.5)
    near(value('pulleyGain'), 1)
    near(value('rampGain'), Math.sqrt(10))
    near(value('stages'), value('gain'))
    near(value('required'), 24*Math.PI)
    near(value('backward'), -5)
    near(value('recovered'), 120)
})

test('lever arms stay opposed, wheel and shaft share an angle, pulley trades equal lengths', () => {
    const { slide, path } = bench(paper)
    for (const x of [-60,0,43,60,-17,-60]) {
        slide(x)
        const [a,b] = path('beam'), pivot = path('fulcrum')[1]
        near(distance(a,pivot), 90)
        near(distance(b,pivot), 36)
        near(distance(a,b), 126)
        near((a[1]-pivot[1])/90, Math.sin(x/90))
        near(b[1]-pivot[1], -0.4*(a[1]-pivot[1]))
        near(path('load')[0][1], b[1])

        const [centre,shaft] = path('hub'), [inner,rim] = path('handle')
        point(inner, shaft)
        near(distance(centre,shaft), 16)
        near(distance(centre,rim), 48)
        near(distance(inner,rim), 32)
        const angle = Math.atan2(rim[1]-centre[1],rim[0]-centre[0])
        near(48*angle, x+60)
        near(path('box')[0][1]-19, 16*angle)
        point(path('winch')[1], [16,19+16*angle,0])

        const rope = path('rope'), wrap = path('wrap'), fall = path('fall')
        point(rope[1], wrap[0])
        point(wrap.at(-1), fall[0])
        for (const p of wrap) near(distance(p,[194,138,0]), 24)
        near(distance(...rope)+distance(...fall), 140)
        near(rope[0][1]-68, x)
        near(path('bucket')[0][1]-68, -x)
        point(path('pointer')[1], [194+24*Math.cos(x/24),138-24*Math.sin(x/24),0])
    }
})

test('the incline projects along its surface, the wedge separates both faces, the thread advances one lead per turn', () => {
    const { slide, path, value } = bench(paper)
    for (const x of [-60,0,16*tau-60,60,-60]) {
        slide(x)
        const s = x+60
        const [bottom,top] = path('ramp'), [a,,,b] = path('cargo')
        const mid = a.map((v,i) => (v+b[i])/2)
        near(distance(bottom,mid), s)
        near(distance(bottom,mid)+distance(mid,top), distance(bottom,top))
        near(distance(...path('level')), s/Math.sqrt(10))
        point(path('level')[1], mid)

        const [tip,high,low] = path('blade')
        const upper = path('upper')[0], lower = path('lower')[3]
        near(tip[0], s)
        near(distance(tip,upper)+distance(upper,high), distance(tip,high))
        near(distance(tip,lower)+distance(lower,low), distance(tip,low))
        near(upper[1]-lower[1], 2*s/3)

        const [onThread,knob] = path('crank')
        point(onThread, [194+16*Math.cos(s/16),-109+30*s/(16*tau),16*Math.sin(s/16)])
        near(distance(onThread,knob), 28)
        near(path('nut')[0][1], onThread[1])
        near(value('lift'), onThread[1]+109)
        if (x === 16*tau-60) near(value('lift'), 30)
    }
})

test('one handoff change builds a press; the shared shaft radius cancels, the lead does not', () => {
    assert.notEqual(linked, paper)
    for (const [shaft,lead] of [[16,30],[12,30],[12,15]]) {
        const ast = parseProgram(linked.replace('shaft = 16', `shaft = ${shaft}`).replace('lead = 30', `lead = ${lead}`))
        assert.deepEqual(collectErrors(ast), [])
        const { slide, path, value } = bench(printAST(ast))
        for (const x of [-60,40,60,0]) {
            slide(x)
            const s = x+60
            near(value('wind'), s*shaft/48)
            near(value('lift'), lead*s/(48*tau))
            near(value('depth'), value('lift'))
            near(value('gap'), 2*value('lift')/3)
            near(path('upper')[0][1]-path('lower')[3][1], value('opening'))
            near(value('gain')*value('opening'), s)
            near(value('gain'), 48*tau*3/(2*lead))
        }
    }
})
