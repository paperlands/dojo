import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, fork, nz, settleThrough } from './harness.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/two-springs.plang', import.meta.url), 'utf8')
const pair = score.slice(0, score.indexOf('as together')) + `fn r 1-trim

def echo topic tr det a b n do
  when n > 0 do
    wait 0.4
    report topic tr det b (tr*b-det*a) n
  end
end

def report topic tr det b c n do
  shout topic [b,c-r*b,0]
  echo topic tr det b c (n-1)
end

as together do
  echo "coral" (2*r) (r*r+1) start (r*start) 6
end

as inTurn do
  echo "blue" (2*r-1) (r*r) start (r*start) 6
end`

function play(source, capacity, { trace = true, start = 14, last = 2400 } = {}) {
    const calls = { coral: [], blue: [] }
    const s = buildWorld({
        clock: () => 0, capacity, strokeMax: capacity, trace, breathEvery: capacity === 1 ? 1 : 0,
        onShout(_, topic, point) { calls[topic].push([s.time.current, nz(point)]) },
    })
    const host = s.hotSwapChild('host', fork('host', source))
    for (let i = 0; i < 6 && !s.isSettledThrough(last); i++) settleThrough(s, last)
    assert.equal(s.isSettledThrough(last), true)
    assert.deepEqual(s.errors, [])
    for (const [topic, reports] of Object.entries(calls)) {
        assert.equal(reports.length, 6)
        if (trace) {
            const pen = host.children.get(topic + 'Pen')
            const paper = (pen.batch ?? pen.actorState).traceBuilder.materializeRuns()
            assert.deepEqual(paper.map(run => run.map(nz)), [[[start,0,0], ...reports.map(([,p]) => p)]])
        }
    }
    return calls
}

test('two successive x readings and the update rule reproduce both springs at every bell', () => {
    for (const trim of [0, 0.5, 1]) {
        const set = source => source.replace('fn trim 0', 'fn trim ' + trim)
        const byHand = play(set(score), 1)
        const byPair = play(set(pair), 64)
        assert.deepEqual(byHand, byPair)
        assert.deepEqual(play(set(score), 64, { trace: false }), byHand)
    }
})

test('a zero-duration wait between the two moves changes which x the second move can use', () => {
    const { coral, blue } = play(score, 1)
    assert.deepEqual(coral[0], blue[0])
    for (let i = 0; i < 6; i++) {
        const [t, [x,y]] = coral[i], [u, [a,b]] = blue[i]
        assert.equal(t, 400*(i+1))
        assert.equal(t, u)
        assert.equal(x*x + y*y, 196 * 2**(i+1))
        assert.equal(a*a + a*b + b*b, 196)
    }
    assert.deepEqual(blue.at(-1)[1], [14,0,0])
    const published = play(score.replace('jmp (my.y-trim*my.x)', '$&\n    wait 0'), 1)
    assert.deepEqual(published.coral, blue)
    const instant = play(score.replaceAll('wait 0.4', 'wait 0'), 1, { last: 0 })
    for (const [color, beats] of Object.entries({ coral, blue })) {
        assert.deepEqual(instant[color], beats.map(([,p]) => [0,p]))
    }
})

test('changing which x is available can discard a whole dimension', () => {
    const square = score.replace('fn trim 0', 'fn trim 1')
    const first = play(square, 1)
    const second = play(square.replace('fn start 14', 'fn start 9'), 1, { start: 9 })
    assert.deepEqual(first.coral[3][1], [14,0,0])
    assert.deepEqual(second.coral[3][1], [9,0,0])
    assert.deepEqual(first.blue, second.blue)
    for (const [,p] of first.blue) assert.deepEqual(p, [0,0,0])
})
