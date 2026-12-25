import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ferry, trips } from '../../../scripts/play/challenges/ferry.mjs'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { checkAffineCombination } from '../../../assets/js/turtling/laws/affine_proof.js'
import { collectErrors, parseProgram, printAST } from '../../../assets/js/turtling/parse.js'
import { near, walk } from './walk.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/firefly-ferry.plang', import.meta.url), 'utf8')
const heights = world => [...'ABMDPQ'].map(world.height)

test('the two echoes follow exactly from four installed knots, not just the starting picture', () => {
    const ast = parseProgram(source)
    assert.deepEqual(collectErrors(ast), [])
    const { s, point } = walk(printAST(ast), { breathEvery: 0 })
    const laws = s.laws.active().filter(law => law.feature === 'affine')
    assert.equal(new Set(laws.map(law => law.scope)).size,4)
    assert.equal(new Set(laws.map(law => law.owner.line)).size,1)
    function prove(names,predicate,weights) {
        const endpoints = [...names].map(name => point(name).id)
        const goal = bindLaw({ feature:'affine', endpoints, predicate })
        assert.equal(checkAffineCombination(goal,laws,{ weights }).status,'derived')
    }
    prove('PBO',[2,-1,-1],[0,-1,1,0])
    prove('QAO',[2,1,-3],[-1,-1,-1,-2])
})

test('any bead or firefly can lead; replay from either end, including a stop', () => {
    const world = ferry(source,0)
    for (const [key,y,expected] of [
        ['M',30,[30,30,30,0,15,-15]],
        ['D',30,[0,60,30,30,30,0]],
        ['Q',-60,[90,60,75,-15,30,-45]],
        ['P',0,[90,0,45,-45,0,-45]],
        ['A',-60,[-60,0,-30,30,0,30]],
        ['B',60,[-60,60,0,60,30,30]],
    ]) {
        assert.equal(world.pull(key,y),'accept')
        near(heights(world),expected)
    }
})

test('every trip is playable in five-unit steps and reads its goal back from the paper', () => {
    const solutions = [[['M',60]],[['D',60]],[['P',30]],[['Q',-30]],[['P',-15],['Q',-30]]]
    assert.equal(solutions.length,trips.length)
    for (const [i,solution] of solutions.entries()) {
        const world = ferry(source,i)
        assert.deepEqual(['A','B'].map(world.target),trips[i].slice(0,2))
        for (const [key,y] of solution) {
            assert.equal(world.home(),false)
            for (let step = 1; step <= Math.abs(y)/5; step++) {
                assert.equal(world.pull(key,5*step*Math.sign(y)),'accept')
            }
        }
        assert.equal(world.home(),true)
    }
})

test('changing only the second link changes the first pair’s response, not its obligations', () => {
    const world = ferry(source,0,'twice')
    assert.equal(world.pull('M',30),'accept')
    const [a,b,m,d,p,q] = heights(world)
    assert.ok(Math.abs(d)>1)
    near([m-a,b-m,p-m,d-p],[b-m,d,2*(d-p),2*q])
    near([a,b,m,d],[31.68,28.32,30,-1.68])
})
