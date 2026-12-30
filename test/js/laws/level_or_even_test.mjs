import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, fork, worldOf } from './harness.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/level-or-even.plang', import.meta.url), 'utf8')

function play(source, { tight = false, slice = Infinity } = {}) {
    const letters = []
    let work = 0
    const s = buildWorld({
        capacity: tight ? 1 : 64,
        clock: () => tight ? ++work : 0,
        onShout: (who, tag, value) => letters.push([s.time.current, who, tag, value]),
    })
    const page = s.hotSwapChild('page', fork('page', source))
    let ticks = 0
    for (let t = 0; t <= 7000; t = Math.min(7000, t + slice)) {
        while (!s.isSettledThrough(t)) {
            assert.ok(++ticks < 2000, `did not settle at ${t}`)
            if (tight) s.sliceFor(4)
            s.tick(t)
            for (const frame of s.registry.values()) if (frame !== s.root) frame.channel.drain()
        }
        if (t === 7000) break
    }
    assert.deepEqual(s.errors, [])
    const events = tag => letters.filter(e => e[2] === tag)
    return {
        letters, ticks,
        values: tag => events(tag).map(e => e[3]),
        times: tag => events(tag).map(e => e[0]),
        pose: name => worldOf(page.children.get(name)),
    }
}

function pairScore(steps) {
    let total = 0
    for (let i = 0; i < steps.length; i++) {
        for (let j = i + 1; j < steps.length; j++) {
            if (steps[i] !== steps[j]) total += steps[i]
        }
    }
    return total
}

test('equal counts ring a new clock; only its readings commission the next walk', () => {
    const w = play(score)
    assert.deepEqual(w.times('together'), [1250, 2250, 3000])
    assert.deepEqual(w.values('together'), [25, -16, -9])
    assert.deepEqual(w.values('balance'), [25, 9, 0])
    assert.deepEqual(w.values('pine'), [5, -4, -3])
    const steps = w.values('step')
    assert.deepEqual([10, 18, 24].map(n => pairScore(steps.slice(0, n))), w.values('balance'))
    assert.equal(w.pose('rose')[0], w.pose('pine')[0])
    assert.deepEqual(w.pose('reader'), [120, 25, 0])
    assert.deepEqual(w.pose('judge'), [60, -95, 0])
    const cut = play(score, { tight: true, slice: 83 })
    assert.ok(cut.ticks > w.ticks)
    assert.deepEqual(cut.letters, w.letters)
})

test('change duration, even to zero, without losing the order; a slow judge delays the next start', () => {
    const compressed = play(score.replace('0.125', '0'), { tight: true })
    const delayed = play(score.replace('0.125', '0.0625*(2+side)')
        .replace('fn debt debt+letter', 'wait 0.5\n  fn debt debt+letter'))
    assert.ok(compressed.letters.every(e => e[0] === 0))
    assert.deepEqual(delayed.times('together'), [1250, 2750, 4000])
    assert.deepEqual(delayed.times('balance'), [1750, 3250, 4500])
    const story = w => w.letters.map(e => e.slice(1))
    assert.deepEqual(story(compressed), story(delayed))
    assert.deepEqual(story(compressed), story(play(score)))
})

test('two different schedules settle the same account with the same endpoints and duration', () => {
    const a = play(score)
    const b = play(score.replace('limitFor(b) 4', 'limitFor(b) 4-(b>16)'))
    assert.deepEqual(b.values('together'), [25, -9, -16])
    assert.deepEqual(b.values('balance'), [25, 16, 0])
    assert.notDeepEqual(a.values('step'), b.values('step'))
    assert.deepEqual(a.times('step'), b.times('step'))
    for (const name of ['rose', 'pine', 'reader', 'judge']) assert.deepEqual(a.pose(name), b.pose(name))
    assert.equal(pairScore(b.values('step')), 0)
})

test('counting occasions ahead instead of distance ahead changes both reading and repayment', () => {
    const w = play(score.replace('weight(g) g', 'weight(g) (g>0)-(g<0)'))
    assert.deepEqual(w.values('together'), [9, -7, -1, -1])
    assert.deepEqual(w.values('balance'), [9, 2, 1, 0])
    assert.deepEqual(w.values('pine'), [5, -4, -1, -1])
    assert.equal(pairScore(w.values('step')), 7)
})

const observer = score.slice(0, score.indexOf('bold 3')) +
    score.slice(score.indexOf('bold 2'), score.indexOf('def choose'))

function simultaneous(first, second) {
    return `${observer}
fn pending 0
fn sum 0
let pairs = when "step" d do
  fn sum sum+d
  fn pending pending+1
  when pending==2 do
    shout "pair" sum
    fn pending 0
    fn sum 0
  end
end
${first}
${second}`
}

test('identical personal timetables can disagree at every bell; a pair reader cannot see that order', () => {
    const rose = 'as rose do\n  walk 1 5\nend'
    const pine = 'as pine do\n  walk -1 5\nend'
    const personal = w => w.letters.filter(e => e[2] === 'step').sort((a, b) => a[3] - b[3])
    for (const tight of [false, true]) {
        const a = play(simultaneous(rose, pine), { tight })
        const b = play(simultaneous(pine, rose), { tight })
        assert.deepEqual(personal(a), personal(b))
        assert.deepEqual(a.times('together'), [125, 250, 375, 500, 625])
        assert.deepEqual(a.times('together'), b.times('together'))
        assert.deepEqual(a.values('together'), [1, 1, 1, 1, 1])
        assert.deepEqual(b.values('together'), [-1, -1, -1, -1, -1])
        assert.deepEqual(a.values('pair'), [0, 0, 0, 0, 0])
        assert.deepEqual(a.values('pair'), b.values('pair'))
    }
})

function repayments(pairs, gap = 0, steps = []) {
    if (gap < -4 || gap > 0) return []
    if (steps.length === 2*pairs) {
        return gap === 0 && pairScore(steps) === -25 ? [steps] : []
    }
    return [-1, 1].flatMap(d => repayments(pairs, gap+d, [...steps, d]))
}

function concert(word) {
    const walker = (name, side) => {
        const timing = Array.from(word, c => c === name[0]
            ? `    walk ${side} 1` : `    wait pace(${-side})`).join('\n')
        return `let ${name} = when "round" bill do
  when bill==0 do
    ${side < 0 ? 'wait 5*pace(1)' : ''}
    walk ${side} 5
  end
  when bill>0 do
${timing}
  end
end`
    }
    const judge = score.slice(score.indexOf('color goldenrod'), score.indexOf('    choose debt'))
        .replace('when debt>0 do', 'when (debt>0)*ready do\n    fn ready 0')
    return observer + 'fn ready 1\n' + judge +
        `    shout "round" debt
  end
end
jmpto -120 100
${walker('rose', 1)}
jmpto -120 90
${walker('pine', -1)}
wait 0
shout "round" 0`
}

test('37 shortest bounded repayments; 14 different walks send exactly the same two timed receipts', () => {
    for (let n = 0; n < 7; n++) assert.equal(repayments(n).length, 0)
    const plans = repayments(7)
    assert.equal(plans.length, 37)
    const receipts = new Map()
    for (const steps of plans) {
        const w = play(concert(steps.map(d => d > 0 ? 'r' : 'p').join('')))
        assert.deepEqual(w.values('step').slice(10), steps)
        assert.equal(w.values('balance').at(-1), 0)
        const key = JSON.stringify(w.letters.filter(e => e[2] === 'together').map(([t,,,a]) => [t, a]))
        receipts.set(key, (receipts.get(key) ?? 0) + 1)
    }
    assert.equal(receipts.get('[[1250,25],[3000,-25]]'), 14)
    assert.equal(receipts.size, 10)
})

test('a meeting inside an already commissioned walk is not a request for a second walk', () => {
    const plan = concert('pppprprrrrprpr')
    const once = play(plan)
    assert.deepEqual(once.values('balance'), [25, 2, 1, 0])
    const repeated = play(plan.replace('fn ready 0', 'fn ready 1'))
    assert.deepEqual(repeated.values('round'), [0, 25, 2, 1])
    assert.equal(repeated.values('balance').at(-1), -50)
})
