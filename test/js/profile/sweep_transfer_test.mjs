import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { captureConditions, createSourceSnapshot, createTrialFrontier, observeTrial } from '../../../assets/js/turtling/trial_reading.js'
import { writeFlow } from '../../../assets/js/turtling/profile/information_flow.js'

const rail = 'let rail=path(edge,steps(0..1,8))'
const page = `fn edge(t) (t,t*t)\n${rail}\nfw @`

function instrument(t, options = {}) {
    const { conditions } = captureConditions(options)
    const frontier = createTrialFrontier(conditions)
    t.after(() => frontier.close())
    const original = Evaluator.prototype.expression
    let paths
    t.mock.method(Evaluator.prototype, 'expression', function (ast, ...args) {
        const result = original.call(this, ast, ...args)
        if (paths && ast.type === 'function' && ast.value === 'path') paths.push(result)
        return result
    })
    function ask(source, witness = { witness: true, terms: true }) {
        const snapshot = createSourceSnapshot(source)
        const request = frontier.ask(snapshot, witness)
        const timing = { sliceMs: null }
        paths = []
        const answer = request.run(timing).next().value
        const seen = paths
        paths = null
        const cold = observeTrial(snapshot, conditions, witness, timing).next().value
        assert.deepEqual(answer, cold)
        if (answer.witness) assert.deepEqual(writeFlow(answer.witness), writeFlow(cold.witness))
        return { answer, seen }
    }
    return { ask, frontier }
}

test('the curve can travel without its readings, caller, style or helper names', t => {
    const { ask } = instrument(t)
    const first = ask(page.replace('@', 3), {})
    const next = ask(`fn sq(x) x*x\nfn edge(x) (x,sq(x))\n${rail}\nfw 4`)
    const renamed = ask(`fn mul(a) a*a\nfn edge(u) (u,mul(u))\nbold 4\n${rail}\nfw 5`)
    assert.equal(first.seen.length, 1)
    assert.notEqual(next.seen[0], first.seen[0])
    assert.equal(renamed.seen[0], next.seen[0])
    assert.ok(renamed.answer.witness.sightings.find(row => row.line === 4).terms.length > 0)
})

test('the keeper changes one rival, not the two independent constructions before it', t => {
    const { ask } = instrument(t)
    const source = readFileSync(new URL('../../../scripts/play/rungs/the-keepers-choice.plang', import.meta.url), 'utf8').split('\nfn available')[0]
    const before = ask(source), after = ask(source.replace('fn rival 3', 'fn rival 4'))
    assert.equal(before.seen.length, 3)
    assert.deepEqual(after.seen.map((p,i) => p === before.seen[i]), [true, true, false])
})

test('typed captures, helper bodies, eager unused arguments and ordered stops can each veto a loan', t => {
    const { ask } = instrument(t)
    for (const source of [
        `fn eye (0,0,5)\nwhen @>3 do\n fn eye [0,0,5]\nend\nfn edge(t) cast(eye,(t,0,1))\n${rail}`,
        `fn gain @\nfn edge(t) (t,gain*t)\n${rail}`,
        `fn gain(t) t*@\nfn edge(t) (t,gain(t))\n${rail}`,
        `let gain=@\nfn edge(t) (t,gain*t)\n${rail}`,
        `fn gain(x) x*@\ndef install f do\n fn edge(t) (t,f(t))\nend\ninstall gain\n${rail}`,
        'fn keep(a,b) a\nfn edge(t) keep((t,0),1/(t-@))\nlet rail=path(edge,stops(1,2,3,4,5))',
        'fn edge(t) (t,t)\nlet rail=path(edge,stops(3,3,@,4,4))',
    ]) {
        const [a, b] = [3,4].map(n => ask(source.replace('@', n)))
        assert.equal(a.answer.status, 'ready', source)
        assert.equal(b.answer.status, 'ready', source)
        assert.notDeepEqual(a.seen.at(-1).runs, b.seen.at(-1).runs, source)
    }
})

test('independent readers can join, split on a late revision and rejoin without rewriting old ink', t => {
    const { ask } = instrument(t)
    const rounds = [2,3,2].map((gain,i) => ask(`fn slow(a) a*2
fn fast(b) b*2
fn red(x) (x,slow(x))
fn blue(y) (y,fast(y))
bold ${i+1}
let A=path(red,stops(0,1,2))
let B=path(blue,steps(0..2,2))
fn fast(b) b*${gain}
fw 2`))
    const shared = rounds[0].seen[0]
    for (const { seen } of rounds) {
        assert.equal(seen[0], shared)
        assert.equal(seen[1], shared)
    }
    assert.deepEqual(rounds.map(({ answer }) => answer.cue.segments.map(s => s.to[1])), [
        [0,2,4,2,4], [0,2,4,3,6], [0,2,4,2,4],
    ])
    assert.equal(rounds[1].seen.at(-1).runs[0].at(-1)[1], 6)
    assert.equal(rounds[2].seen.at(-1), shared)
    assert.deepEqual(shared.runs[0].at(-1), [2,4,0])
})

test('the positions of helper parameters matter more than their spelling', t => {
    const { ask } = instrument(t)
    const formula = params => `fn pair(${params}) (a,b)
fn edge(t) pair(t,1-t)
${rail}`
    const [a,b] = ['a,b','b,a'].map(args => ask(formula(args)))
    assert.deepEqual(a.seen[0].runs[0].at(-1), [1,0,0])
    assert.deepEqual(b.seen[0].runs[0].at(-1), [0,1,0])
})

test('a refused trial cannot promote a path computed before the refusal', t => {
    const { ask } = instrument(t)
    const failed = ask(page.replace('fw @','fw [1,2]+[1,2,3]'))
    assert.equal(failed.answer.status, 'refused')
    assert.ok(failed.seen[0])
    assert.notEqual(ask(page.replace('@', 1)).seen[0], failed.seen[0])
})

test('identical small questions cannot crowd the next independent sweep out of the batch', t => {
    const { ask } = instrument(t)
    const copies = Array.from({ length: 12 }, (_,i) => `let a${i}=path(edge,steps(0..1,4+0*${i}))`)
    const src = ['fn edge(t) (t,t*t)', ...copies, 'let wide=path(edge,steps(0..1,1024))', 'fw @'].join('\n')
    const [before, after] = [3,4].map(n => ask(src.replace('@', n)))
    assert.equal(before.seen.at(-1).runs[0].length, 1025)
    assert.equal(after.seen.at(-1), before.seen.at(-1))
})

test('a different completed drawing displaces the old generation; a cancelled one cannot replace it', t => {
    const { ask, frontier } = instrument(t)
    const before = ask(page.replace('@', 1)).seen[0]
    let now = 0
    const snapshot = createSourceSnapshot(page.replace('t*t','t*9').replace('@', 2) + '\nloop 150 do\n fw 1\nend')
    const pending = frontier.ask(snapshot).run({ clock: () => now += 10, sliceMs: 1, prefixes: false })
    assert.equal(pending.next().done, false)
    pending.return()
    assert.equal(ask(page.replace('@', 3)).seen[0], before)
    ask('fw 99')
    assert.notEqual(ask(page.replace('@', 4)).seen[0], before)
})

test('a completed trial with live inputs, a lifted rule or a path as route is deliberately re-evaluated', t => {
    const { ask } = instrument(t)
    for (const template of [
        `let k=3\nfn edge(t) (t,k*t)\n${rail}`,
        `as A do\n fw 3\nend\nfn edge(t) A+[t,1,0]\n${rail}`,
        'fn edge(t) (t,t*t)\nlet rail=path(edge+[1,2],steps(0..1,8))',
        'fn edge(p) (p.x,p.y)\nlet base=path((0,0),(1,1))\nlet rail=path(edge,base)',
    ]) {
        const [a,b] = [3,4].map(n => ask(template + '\nfw ' + n))
        assert.equal(b.answer.status, 'ready', template)
        assert.ok(a.seen.length && b.seen.length)
        assert.notEqual(a.seen.at(-1), b.seen.at(-1), template)
    }
})

test('only a comparable completed trial lends a curve; closing ends the loan', t => {
    const { ask, frontier } = instrument(t)
    const source = page.replace('@', 1)
    const failed = ask(source + '\nwait 9999')
    assert.equal(failed.answer.status, 'partial')
    const before = ask(page.replace('@', 2))
    assert.notEqual(before.seen[0], failed.seen[0])
    assert.equal(ask(page.replace('@', 3)).seen[0], before.seen[0])
    frontier.close()
    assert.notEqual(ask(page.replace('@', 4)).seen[0], before.seen[0])
})

for (const option of ['allowRandom', 'allowSideEffects']) test(`${option} excludes lending`, t => {
    const { ask } = instrument(t, { [option]: true })
    const [a, b] = [3,4].map(n => ask(page.replace('@', n)))
    assert.equal(a.answer.status, 'ready')
    assert.notEqual(a.seen[0], b.seen[0])
})
