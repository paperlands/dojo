import assert from 'node:assert/strict'
import { isDeepStrictEqual as equal } from 'node:util'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { Rule } from '../../../assets/js/turtling/mafs/rule.js'
import { captureConditions, createSourceSnapshot, createTrialFrontier } from '../../../assets/js/turtling/trial_reading.js'
import { parseProgram, reparseProgram } from '../../../assets/js/turtling/parse.js'
import { writeFlow } from '../../../assets/js/turtling/profile/information_flow.js'

const rail = 'let rail=path(edge,steps(0..1,8))'
const square = 'fn edge(t) (t,t*t)'
const cases = {
    tail: `${square}\n${rail}\nfw @`,
    earlier: `let unused=@\n${square}\n${rail}\nfw 2`,
    style: `${square}\nbold @\n${rail}\nfw 2`,
    traversal: `${square}\nlet rail=path(edge,steps(0..@,8))\nfw 2`,
    body: `fn edge(t) (t,t*@)\n${rail}\nfw 2`,
    captured: `fn gain @\nfn edge(t) (t,t*gain)\n${rail}\nfw 2`,
    external: `let gain=@\nfn edge(t) (t,t*gain)\n${rail}\nfw 2`,
    point: `let B=(@,1)\nfn edge(t) (t,t*B.x)\n${rail}\nfw 2`,
    helper: `fn gain(t) t*@\nfn edge(t) (t,gain(t))\n${rail}\nfw 2`,
    sameHelper: `fn gain(t) t*t\nfn edge(t) (t,gain(t))\n${rail}\nfw @`,
    light: `fn eye (0,0,5)
when @>3 do
    fn eye [0,0,5]
end
fn edge(t) cast(eye,(t,0,1))
${rail}`,
    lifts: 'fn gain @\nfn edge(t) (t,1/(t-gain))\nlet rail=path(edge,stops(1,2,2,3,4,5,6))\nfw 2',
    revision: `${square}\n${rail}\nfn edge(t) (t,t+@)\nfw 2`,
    adaptive: `${square}\nlet rail=path(edge,-1..1)\nfw @`,
}
const trial = { witness: true, terms: true }
const conditions = captureConditions().conditions


function series(page, mode, edits = 5) {
    const frontier = createTrialFrontier(conditions)
    const original = Evaluator.prototype.expression
    let previous, last, reused = 0
    Evaluator.prototype.expression = function (ast, ...args) {
        if (ast.type !== 'function' || ast.value !== 'path' || ast.children[0].value !== 'edge')
            return original.call(this, ast, ...args)
        if (mode === 'skip' && previous) return previous.answer
        if (mode !== 'frontier') this.sweeps = null
        const site = this.pathSite
        const first = !this.paths.get(ast)?.has(site)
        if (previous && first && (mode === 'name' || mode === 'structural')) {
            const entry = this.userFunctions.get('edge:1')
            const [rule, ...rest] = previous.question
            assert.ok(rule instanceof Rule && !rule.operands)
            if (mode === 'name' || equal(rule.entry, entry)) {
                if (!this.paths.has(ast)) this.paths.set(ast, new WeakMap())
                this.paths.get(ast).set(site, { question: [new Rule('edge', entry), ...rest], answer: previous.answer })
            }
        }
        const result = original.call(this, ast, ...args)
        last = this.paths.get(ast).get(site)
        if (first && previous?.answer === result) reused++
        return result
    }
    try {
        const answers = []
        const start = performance.now()
        for (let i = 0; i < edits; i++) {
            previous = last
            const source = createSourceSnapshot(page.replace('@', String(i + 3)))
            const request = frontier.ask(source, trial)
            assert.equal(request.known, false)
            const { done, value } = request.run({ sliceMs: null }).next()
            assert.ok(done)
            assert.equal(value.status, 'ready', value.reason)
            answers.push(value)
        }
        return { answers, reused, ms: performance.now() - start }
    } finally {
        Evaluator.prototype.expression = original
        frontier.close()
    }
}

function compare(control, experiment) {
    let ink = 0, records = 0
    experiment.answers.forEach((answer, i) => {
        const before = control.answers[i]
        if (!equal(answer.cue, before.cue)) ink++
        if (!equal(answer.witness, before.witness) || !equal(writeFlow(answer.witness), writeFlow(before.witness))) records++
        for (const key of ['basis', 'extent', 'terminalPose']) assert.deepEqual(answer[key], before[key])
    })
    return { ink, records }
}

function study([name, page]) {
    const control = series(page, 'fresh')
    const byName = compare(control, series(page, 'name'))
    const structural = compare(control, series(page, 'structural'))
    const checked = series(page, 'frontier')
    assert.deepEqual(compare(control, checked), { ink: 0, records: 0 }, name)
    if (name === 'tail') {
        assert.equal(checked.reused, 4)
        const bypass = series(page, 'skip')
        assert.deepEqual(compare(control, bypass), { ink: 0, records: 4 })
        const terms = run => run.answers[1].witness.sightings.find(row => row.line === 2).terms?.length ?? 0
        assert.deepEqual([terms(control), terms(bypass)], [5, 0])
    }
    if (name === 'captured') assert.equal(byName.ink, 4)
    if (name === 'light') {
        assert.deepEqual(control.answers.slice(0,2).map(r => r.cue.segments.at(-1).to[0]), [1.25, 1])
        assert.ok(structural.ink > 0)
    }
    return { name, wrongByName: byName.ink, wrongByStructure: structural.ink, reused: checked.reused }
}

function earlierReader() {
    const page = 'as early do\n wait 1\n fw B.x\nend\nas B do\n speed @\n fw 20\nend'
    const [a, b] = [3, 4].map(n => page.replace('@', String(n)))
    const before = parseProgram(a)
    assert.equal(reparseProgram(b, a, before)[0], before[0])
    const visits = series(page, 'fresh', 2).answers.map(r => r.witness.sightings.find(s => s.line === 3))
    assert.deepEqual(visits.map(s => [s.atMs, s.scalar]), [[1000, 3], [1000, 4]])
}

function bench(n) {
    const page = `fn edge(t) (t,cos(t*360)+sin(t*720)*sin(t*360))\nlet rail=path(edge,steps(0..1,${n}))\nfw @`
    const times = { fresh: [], frontier: [] }
    for (let i = 0; i < 8; i++) {
        const modes = i % 2 ? ['frontier', 'fresh'] : ['fresh', 'frontier']
        const pair = modes.map(mode => series(page, mode, 8))
        assert.deepEqual(compare(...pair), { ink: 0, records: 0 })
        if (i) modes.forEach((mode, j) => times[mode].push(pair[j].ms))
    }
    const median = xs => +xs.sort((a, b) => a - b)[3].toFixed(1)
    return { points: n + 1, freshMs: median(times.fresh), transferMs: median(times.frontier) }
}

earlierReader()
console.table(Object.entries(cases).map(study))
if (process.argv.includes('--bench')) console.table([32, 256, 2048].map(bench))
