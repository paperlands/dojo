// A loop head names how the repetition ends, and nothing else does.
//   loop 10 do            a count
//   loop forever do       no count — deliberately spelled
//   loop until <fact> do  stop when the fact holds (checked before each body)
//   loop when  <fact> do  run while the fact holds (the same check, negated)
//   loop until touch(<a path>) do  stop at contact (the step is cut on the screen)
//   loop when  touch(<a path>) do  run while on the path (the step that would leave is cut)
// Bare `loop do` is a parse error: infinitude is never implied.
// Run: node --test test/js/laws/loop_head_test.mjs
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
    parseProgram, printAST, collectErrors
} from '../../../assets/js/turtling/parse.js'
import { buildWorld, drive, fork } from './harness.mjs'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'

const roundtrip = (src) => printAST(parseProgram(src))
const one = (src) => parseProgram(src)[0]
const errorsIn = (src) => collectErrors(parseProgram(src))

describe('the head grammar', () => {
    test('bare `loop do` no longer means infinity', () => {
        const [problem] = errorsIn('loop do\n  fw 1\nend')
        assert.ok(problem, 'the head is refused, not guessed')
        assert.match(problem.expected, /forever/)
        assert.match(problem.expected, /until/)
    })

    test('`forever` is the spelling that means no count', () => {
        const node = one('loop forever do\n  fw 1\nend')
        assert.equal(node.type, 'Loop')
        assert.equal(node.value, '')
        assert.equal(node.meta?.until, undefined)
        assert.equal(node.meta?.while, undefined)
    })

    test('a count still reads as a count', () => {
        assert.equal(one('loop 10 do\n  fw 1\nend').value, '10')
        assert.match(errorsIn('for do\n  fw 1\nend')[0].expected, /one count after 'for'/)
        // `for` counts only: it never borrows a fact and becomes an until-loop by accident.
        assert.match(errorsIn('for until x do\n  fw 1\nend')[0].expected, /one count after 'for'/)
    })

    test('`when` and `until` are the same fact, read in opposite directions', () => {
        const to = one('loop until x >= 6 do\n  fw 4\nend')
        const at = one('loop when x < 6 do\n  fw 4\nend')
        assert.equal(to.meta.until, 'x >= 6')
        assert.equal(at.meta.while, 'x < 6')
    })

    test('an event has no place in a head — the refusal says where it belongs', () => {
        const [problem] = errorsIn("loop when 'beat' do\n  fw 1\nend")
        assert.match(problem.expected, /event/)
        assert.equal(problem.found, "'beat'")
    })

    test('`when` with nothing after it is refused as a missing fact', () => {
        assert.match(errorsIn('loop when do\n  fw 1\nend')[0].expected, /condition after 'when'/)
    })

    test('every head survives print→parse→print unchanged', () => {
        for (const src of [
            'loop 10 do\n  fw 1\nend',
            'loop forever do\n  fw 1\nend',
            'loop until x >= 6 do\n  fw 4\nend',
            'loop when x < 6 do\n  fw 4\nend',
            'loop when touch(guide.path) do\n  fw 4\nend',
            'loop p in guide.path do\n  jmpto p\nend',
        ]) {
            assert.equal(roundtrip(src), src)
            assert.equal(roundtrip(roundtrip(src)), src)
        }
    })
})

const play = (source, opts = {}) => {
    const scheduler = buildWorld({ trace: true, ...opts })
    const spec = fork('host', source, opts.origin)
    scheduler.sliceFor(opts.slice ?? 5000)
    const host = scheduler.hotSwapChild('host', spec)
    const ink = drive(scheduler, { maxTicks: opts.maxTicks ?? 600 })
    return {
        ink,
        pose: () => [...frameWorldTransform(host).position],
        errors: scheduler.errors.map((error) => error.message),
        strokes: (ink.get('host') ?? []).filter((e) => e.type === 'path'),
        labels: (ink.get('host') ?? []).filter((e) => e.type === 'label').map((e) => e.text),
    }
}

describe('each place in a drawing', () => {
    test('each visit can draw its own stroke, including repeated places', () => {
        const result = play(`loop p in path((1,2,0),(3,4,0),(1,2,0)) do
  jmpto p
  fw p.y+count
end`)
        assert.deepEqual(result.errors,[])
        assert.deepEqual(result.strokes.map(stroke=>stroke.points.at(-1)),[[3,2,0],[8,4,0],[5,2,0]])
    })

    test('a place keeps its coordinates through a recipe and a same-named function input', () => {
        const result = play(`def mark q do
  fw q.x
end
loop p in path((1,2,0),(3,4,0)) do
  fn first(p) (p.x)
  mark p
  fw first([20,0,0])
end`)
        assert.deepEqual(result.errors,[])
        assert.deepEqual(result.pose(),[44,0,0])
    })
    test('nested visits restore the outer place and stop only the inner loop', () => {
        const result = play(`let p = 3
loop p in path((10,0,0),(20,0,0)) do
  loop p in path((4,0,0),(5,0,0)) do
    fw p.x
    stop
  end
  fw p.x
end
fw p`)
        assert.deepEqual(result.errors,[])
        assert.deepEqual(result.pose(),[41,0,0])
    })

    test('a visit needs a name and a path; for still counts', () => {
        for (const head of ['loop p in', 'loop 2 in ink', 'for p in ink']) {
            assert.ok(errorsIn(head+' do\n  fw 1\nend').length)
        }
        const result = play('loop p in 5 do\n  fw 1\nend')
        assert.match(result.errors[0],/needs a path/)
        assert.deepEqual(result.pose(),[0,0,0])
    })
})
describe('the fact is asked before the body', () => {
    test('while the fact holds, the body runs; then it stops short', () => {
        const run = play('loop when x < 6 do\n  fw 4\nend\nlabel after')
        assert.deepEqual(run.errors, [])
        assert.deepEqual(run.pose(), [8, 0, 0])
        assert.equal(run.strokes.length, 2, 'one stroke per iteration, and no phantom third')
        assert.deepEqual(run.strokes.map((s) => s.points.at(-1)), [[4, 0, 0], [8, 0, 0]])
        assert.deepEqual(run.labels, ['after'], 'the walk continues past the loop')
    })

    test('a fact false on entry buys no iteration at all', () => {
        const run = play('loop when x > 5 do\n  fw 4\nend\nlabel after')
        assert.deepEqual(run.errors, [])
        assert.deepEqual(run.pose(), [0, 0, 0])
        assert.deepEqual(run.strokes, [])
        assert.deepEqual(run.labels, ['after'])
    })

    test('`until` and `when` land in the same place on the same fact', () => {
        const stopped = play('loop until x >= 6 do\n  fw 4\nend')
        const continued = play('loop when x < 6 do\n  fw 4\nend')
        assert.deepEqual(stopped.errors, [])
        assert.deepEqual(continued.errors, [])
        assert.deepEqual(continued.pose(), stopped.pose())
    })

    test('`forever` repeats until the body closes it', () => {
        const run = play('loop forever do\n  fw 1\n  stop\nend\nlabel after')
        assert.deepEqual(run.errors, [])
        assert.deepEqual(run.pose(), [1, 0, 0])
        assert.deepEqual(run.labels, ['after'])
    })
})

describe('touch is a guard, read in either direction', () => {
    test('`when touch(…)` is one balanced screen, like `until touch(…)`', () => {
        assert.match(errorsIn('loop when touch(guide.path) rubbish do\n  fw 1\nend')[0].expected,
            /one balanced touch/)
        assert.match(errorsIn('loop when touch() do\n  fw 1\nend')[0].expected,
            /one balanced touch/)
        const node = one('loop when touch(guide.path) do\n  fw 1\nend')
        assert.equal(node.meta.touch, 'guide.path')
        assert.equal(node.meta.touchMode, 'while')
        assert.equal(one('loop until touch(guide.path) do\n  fw 1\nend').meta.touchMode, 'until',
            'both heads name their direction, so the reader has one discriminator')
    })

})
