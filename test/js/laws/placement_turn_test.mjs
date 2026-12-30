import test from 'node:test'
import assert from 'node:assert/strict'
import { near, walk } from './walk.mjs'
import { worldOf } from './harness.mjs'

function crossing(at, breeze, { bound = 40, depth = 0, after = '' } = {}) {
    const source = depth ? 'copy' + depth : 'clock'
    const chain = Array.from({ length: depth }, (_, i) =>
        `let copy${i+1} = (${i ? 'copy'+i : 'clock'}.x,0)`).join('\n')
    return walk(`let clock
let breeze
${chain}
let twin = (${source}.x,breeze.y)
let twin.x <= ${bound}
let wind = (breeze.x,0)
as clock do
  speed 10
  fw 40
end
as breeze do
  ${breeze}
end
wait ${at}
${after}
goto twin
as independent do
  jmpto wind
end`)
}

const east = 'speed 1\n  fw 5'

test('a landing is visible through the same chain with or without unrelated motion', () => {
    for (const depth of [0, 2]) {
        for (const [t, x] of [[3.99, 39.9], [4, 40], [4.01, 40]]) {
            for (const breeze of ['wait 5', east]) {
                const w = crossing(t, breeze, { depth })
                w.advance(5100)
                near(worldOf(w.host), [x,0,0], `${t} / ${depth} / ${breeze}`)
                near(worldOf(w.point('twin')), [40,0,0])
                near(worldOf(w.point('independent')), [breeze === east ? t : 0,0,0])
            }
        }
    }
})

test('a zero wait does not change the answer already delivered by the landing', () => {
    for (const breeze of ['wait 5', east]) {
        const w = crossing(4, breeze, { after: 'wait 0' })
        w.advance(5100)
        near(worldOf(w.host), [40,0,0])
    }
})

test('a moving bystander does not overrule a fixed upper bound', () => {
    for (const breeze of ['wait 5', east]) {
        const w = crossing(4, breeze, { bound: 20 })
        w.advance(5100)
        near(worldOf(w.host), [0,0,0])
        near(worldOf(w.point('twin')), [0,0,0])
        assert.equal(w.s.inspectPlacement(w.point('twin')).revisions[0].status, 'contradiction')
    }
})

test('a live bound can admit a reading without changing the last accepted placement', () => {
    const north = 'lt 90\n  speed 1\n  fw 5'
    for (const [bound, expected] of [['2*breeze.y+35',[40,4,0]], ['2*breeze.y+31',[0,0,0]]]) {
        const w = crossing(4, north, { bound })
        w.advance(4100)
        near(worldOf(w.host), expected, bound)
        near(worldOf(w.point('twin')), [0,0,0])
    }
})
test('the same two arguments cannot straddle two turns of their writer', () => {
    for (const args of ['clock.x twin.x', 'twin.x clock.x', '(clock.x+0*twin.x) clock.x']) {
        const w = walk(`let clock
let copy=(clock.x,0)
let twin=(copy.x,0)
as clock do
  wait 1
  jmpto 10 0
  wait 0
  jmpto 20 0
end
wait 1
jmpto ${args}`)
        w.advance(2000)
        near(worldOf(w.host), [10,10,0], args)
        near(worldOf(w.point('twin')), [20,0,0])
    }
})

test('a new gesture does not need a bystander to deliver its consequences', () => {
    for (const act of ['wait 0', 'lt 90', 'speed 1\n  fw 1']) {
        const w = walk(`let clock
let twin=(clock.x,0)
as bystander do
  wait 4
  ${act}
end
as clock do
  wait 4
  jmpto 40 0
end
wait 4
goto twin`)
        w.advance(5100)
        near(worldOf(w.host), [40,0,0], act)
    }
})

test('a refusal at rest does not blind another input still in motion', () => {
    for (const length of [4, 5]) {
        const w = walk(`let clock
let breeze
let X=(clock.x,0)
let X.x<=20
let twin=(X.x,breeze.y)
as clock do
  speed 10
  fw 40
end
as breeze do
  lt 90
  speed 1
  fw ${length}
end
wait 4
goto twin`)
        w.advance(5100)
        near(worldOf(w.point('X')), [0,0,0])
        near(worldOf(w.host), [0,4,0])
    }
})

test('a parabola is evaluated as a relation, not spliced from separately arriving axes', () => {
    for (const x of ['clock.x', 'X.x']) for (const waits of [0,1,2]) {
        const w = walk(`let clock
let breeze
let X=(clock.x,0)
let P=(${x}+breeze.y,(${x}+breeze.y)^2)
as clock do
  speed 10
  fw 40
end
as breeze do
  lt 90
  speed 1
  fw 5
end
wait 4
${'wait 0\n'.repeat(waits)}
goto P`)
        w.advance(5100)
        near(worldOf(w.host), [44,1936,0])
    }
})

test('two arrivals close together; an act after the bell can leave a memory', () => {
    const first = 'as A do\n  speed 10\n  fw 40\nend'
    for (const arrival of [true,false]) for (const reverse of [true,false]) {
        const second = `as B do
  ${arrival ? 'wait 2\n  speed 20' : 'wait 4'}
  fw 40
end`
        const w = walk(`let A
let B
let D
let D.x >= A.x-B.x
let P = (A.x-B.x,0)
${reverse ? second : first}
${reverse ? first : second}
wait 4
jmpto D.x P.x`)
        w.advance(5000)
        near(worldOf(w.point('P')), [0,0,0])
        near(worldOf(w.point('D')), [arrival ? 0 : 40,0,0])
        near(worldOf(w.host), [arrival ? 0 : 40,0,0])
    }
})

test('naming a copy cannot move the reader behind the next sibling', () => {
    for (const ref of ['clock','twin','p']) {
        const w = walk(`let clock
let reader
let other
let twin=(clock.x,0)
let p=twin
as clock do
  wait 4
  jmpto 40 0
end
as reader do
  wait 4
  jmpto ${ref}.x other.x
end
as other do
  wait 4
  jmpto 55 0
end`)
        w.advance(5100)
        near(worldOf(w.point('reader')), [40,0,0], ref)
        near(worldOf(w.point('other')), [55,0,0])
    }
})

test('a change of basis counts even when the point never steps again', () => {
    for (const [act, expected] of [['jmpto 40 0',[50,0,0]], ['lt 90',[0,10,0]]]) {
        const w = walk(`let twin
as carrier do
  as spear do
    jmpto 10 0
  end
  let twin.x=spear.x
  let twin.y=spear.y
  let twin.z=0
  wait 4
  ${act}
end
wait 4
goto twin`)
        w.advance(5100)
        near(worldOf(w.host), expected, act)
    }
})

test('an unrelated native step cannot make a lower stop remember half a turn', () => {
    for (const act of ['wait 0','jmpto 1 0','jmpto D.x P.x']) {
        const w = walk(`let A
let eye
let B
let D
let D.x>=A.x-B.x
let P=(A.x-B.x,0)
as A do
  wait 1
  fw 40
end
as eye do
  wait 1
  ${act}
end
as B do
  wait 1
  fw 40
end`)
        w.advance(2000)
        near(worldOf(w.point('D')), [0,0,0], act)
        if (act === 'jmpto D.x P.x') near(worldOf(w.point('eye')), [0,40,0])
    }
})
