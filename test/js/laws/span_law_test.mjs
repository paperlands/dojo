import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { collectErrors, parseProgram, printAST } from '../../../assets/js/turtling/parse.js'
import { AUTHORED, bindWorld } from '../../../assets/js/turtling/laws/authored.js'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'
import { fixedDistanceSpans } from '../../../assets/js/turtling/laws/constraints.js'

const words = ['distance', 'length']
const dist = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} ≠ ${b}`)

function play(src, origin) {
    const ast = parseProgram(src)
    assert.deepEqual(collectErrors(ast), [])
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', printAST(ast), origin))
    drive(scheduler)
    const point = name => host.children.get(name)
    const where = name => worldOf(point(name))
    return { scheduler, host, point, where }
}

for (const word of words) {
    test(`${word}: one span has the same free placement and authored spelling`, () => {
        const law = `let ${word}(A, B)=200`
        assert.equal(printAST(parseProgram(law)), law)
        const { scheduler, host, where } = play(`let A\nlet B\n${law}`)
        assert.equal(host.unresolved ?? null, null)
        assert.deepEqual(scheduler.errors, [])
        assert.deepEqual(['A', 'B'].map(where), [[-100, 0, 0], [100, 0, 0]])
        assert.equal(scheduler.laws.active()[0]?.feature, 'distance')
    })

    test(`${word}: an exact self-span cannot be a positive length, even below tolerance`, () => {
        const { scheduler, host } = play(`let A\nlet ${word}(A,A)=0\nlet ${word}(A,A)=0.000000001`)
        assert.equal(host.error?.kind, 'contradiction')
        assert.equal(host.error?.span?.line, 3)
        assert.deepEqual(scheduler.laws.active().map(law => [law.feature, law.predicate]), [['distance', 0]])
    })

    test(`${word}: a hand and a source reseat can both carry the same free link`, () => {
        const source = `let A\njmp 5\nlet B\nlet ${word}(A,B)=5`
        const hand = play(source)
        assert.equal(hand.scheduler.requestMotion(hand.point('B'), at(8), hand.scheduler.motionRevision, 'world').kind, 'accept')
        const reseat = play(`${source}\njmp 3\nlet B`)
        assert.deepEqual(reseat.scheduler.errors, [])
        assert.deepEqual(['A', 'B'].map(hand.where), [[3, 0, 0], [8, 0, 0]])
        assert.deepEqual(['A', 'B'].map(reseat.where), ['A', 'B'].map(hand.where))
    })

    test(`${word}: literal endpoints still work in either order`, () => {
        for (const args of ['A, (10,0)', '(10,0), A']) {
            const { scheduler, where } = play(`let A\nlet ${word}(${args})=5`)
            assert.deepEqual(scheduler.errors, [])
            assert.deepEqual(where('A'), [5, 0, 0])
        }
    })

    test(`${word}: a fixed mismatch marks the measured span until repair`, () => {
        const measured = Math.hypot(100, 100)
        const source = `let A=(100,0)\nlet B=(0,100)\nlet M\nlet ${word}(A,B)=`
        const { scheduler, host, where } = play(source + '250')
        assert.equal(host.error?.kind, 'contradiction')
        assert.equal(host.error?.span?.line, 4)
        assert.match(host.error.message, /141\.42.*250/)
        near(scheduler.root._lastAttempt.residual, measured - 250)
        assert.deepEqual(scheduler.laws.active().map(law => law.feature), ['position', 'position'])
        assert.deepEqual(['A', 'B', 'M'].map(where), [[100, 0, 0], [0, 100, 0], [0, 0, 0]])
        assert.deepEqual(scheduler.contradictionGuides, [[[100, 0, 0], [0, 100, 0]]])
        const repaired = scheduler.hotSwapChild('host', fork('host', source + 'sqrt[100^2+100^2]'))
        drive(scheduler)
        assert.deepEqual(scheduler.errors, [])
        assert.deepEqual(scheduler.contradictionGuides, [])
        const spans = name => fixedDistanceSpans(pointStateOf(repaired.children.get(name), scheduler))
        assert.deepEqual(spans('A'), [[[100, 0, 0], [0, 100, 0]]])
        assert.deepEqual(spans('B'), [[[0, 100, 0], [100, 0, 0]]])
        assert.deepEqual(spans('M'), [])
    })

    test(`${word}: translating the room does not translate a world pin twice`, () => {
        const origin = at(42, 7)
        for (const tail of [`let ${word}(A,(0,0))=100`, `let B\nlet ${word}(A,B)=200`]) {
            const { scheduler, host, where } = play(`let A=(100,0)\n${tail}`, origin)
            assert.deepEqual(scheduler.errors, [])
            assert.equal(host.unresolved ?? null, null)
            assert.deepEqual(where('A'), [100, 0, 0])
            assert.equal(scheduler.laws.active().at(-1).feature, 'distance')
            if (host.children.has('B')) near(dist(where('A'), where('B')), 200)
        }
    })
}

for (const [first, last] of [words, [...words].reverse()]) {
    test(`${last} replaces ${first} over the reversed pair, retiring the old driver`, () => {
        const { scheduler, host, where } = play(`jmp 200\nlet R\njmp -200\nlet A\nlet B\nlet ${first}(A,B)=R.x\nlet ${last}(B,A)=210`)
        assert.deepEqual(scheduler.errors, [])
        assert.equal(host.unresolved ?? null, null)
        assert.deepEqual(scheduler.laws.active().map(law => [law.feature, law.predicate, law.owner.line]), [['distance', 210, 7]])
        assert.equal(scheduler.readouts.size, 0)
        near(dist(where('A'), where('B')), 210)
    })
}

test('a route back to its start counts the same span twice, not as a single bond', () => {
    const { scheduler, where } = play('let A=(0,0)\njmp 70\nlet B\nlet length(A,B,A)=100')
    assert.deepEqual(scheduler.errors, [])
    assert.equal(scheduler.laws.active().find(law => law.feature === 'length')?.expression.references.length, 4)
    near(dist(where('A'), where('B')), 50)
})

test('a fixed multi-span route reports the whole measured length', () => {
    const { scheduler, host } = play('let A=(0,0)\nlet B=(4,0)\nlet C=(8,0)\nlet length(A,B,C)=7')
    assert.equal(host.error?.kind, 'contradiction')
    assert.match(host.error.message, /8.*7/)
    assert.equal(scheduler.root._lastAttempt.residual, 1)
    assert.equal(scheduler.laws.count(), 3)
    assert.deepEqual(scheduler.contradictionGuides, [[[0, 0, 0], [4, 0, 0]], [[4, 0, 0], [8, 0, 0]]])
})

test('the same perimeter can judge different submissions without selecting a placement', () => {
    const { scheduler, point, where } = play('let A=(0,0)\nlet B=(3,0)\nlet C=(3,4)\nlet length(A,B,C,A)=12')
    const rule = scheduler.laws.active().find(law => law.feature === 'length')
    assert.ok(rule)
    const revision = scheduler.motionRevision
    const c = point('C')
    const measure = position => AUTHORED.length.measure(rule, bindWorld(id => scheduler.registry.get(id), {
        live: frame => ({ position: frame === c ? position : worldOf(frame) }),
        placement: () => null,
    }))
    assert.equal(measure([3, 4, 0]).status, 'valid')
    assert.equal(measure([0, 4, 0]).status, 'valid', 'length can be shared among the sides differently')
    const missed = measure([3, 3, 0])
    assert.equal(missed.status, 'violation')
    near(missed.residual, 6 + Math.sqrt(18) - 12)
    assert.deepEqual(where('C'), [3, 4, 0])
    assert.equal(scheduler.motionRevision, revision)
})

test('a route of only self-spans is exactly zero, not merely close to it', () => {
    const { scheduler, host } = play('let A\nlet B\nlet distance(A,A) + distance(B,B)=0.000000001')
    assert.equal(host.error?.kind, 'contradiction')
    assert.equal(scheduler.laws.count(), 0)
})
