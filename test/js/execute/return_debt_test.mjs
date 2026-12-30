import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { buildWorld, fork, settleThrough, worldOf } from '../laws/harness.mjs'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { sightingsAtLine } from '../../../assets/js/turtling/witness.js'

for (const owe of [false, true]) {
    test(`at the leaf, ${owe ? 'every caller still owes a step' : 'only the next argument is needed'}`, async () => {
        const s = buildWorld({ clock: () => 0, breathEvery: 0 })
        const f = s.hotSwapChild('ear', fork('ear', `def relay k old do
  when k == 0 do
    wait 1
    fw old
  end
  when k > 0 do
    relay (k-1) (old+1)${owe ? '\n    fw old' : ''}
  end
end
relay 48 1`), { deferStart: true })
        const scopes = new Map()
        const ev = f.deps.mathEvaluator
        const compute = ev.compute
        ev.compute = function (ast, scope, ...args) {
            if (typeof scope?.k === 'number') scopes.set(scope.k, new WeakRef(scope))
            return compute.call(this, ast, scope, ...args)
        }
        assert.deepEqual(settleThrough(s, 0), { settled: true, errors: [] })
        assert.equal(f.resumeAt, 1000)
        assert.equal(scopes.size, 49)
        if (global.gc) {
            for (let i = 0; i < 3; i++) { await setImmediate(); global.gc() }
            const live = [...scopes.values()].filter(r => r.deref())
            assert.equal(live.length, owe ? 49 : 1)
        }
        assert.deepEqual(settleThrough(s, 1000), { settled: true, errors: [] })
        assert.deepEqual(worldOf(f), [owe ? 1225 : 49, 0, 0])
    })
}

test('eliding empty returns preserves loop re-entry, source tags, depth and requested return poses', () => {
    const score = `def hop n do
  fw 1
  when n > 1 do
    hop (n-1)
  end
end
loop 2 do
  hop 3
  fw 10
end`
    const plain = evaluateCandidate(score, { witness: { terms: false } })
    const detailed = evaluateCandidate(score, { witness: { terms: true } })
    const path = run => run.witness.sightings.map(e => [e.line, e.stmtTag, e.callDepth])
    assert.deepEqual(plain.terminalPose.position, [26,0,0])
    assert.deepEqual(path(plain), path(detailed))
    assert.deepEqual(sightingsAtLine(plain.witness, 2).map(e => e.callDepth), [1,2,3,1,2,3])
    assert.deepEqual(sightingsAtLine(detailed.witness, 4).map(e => e.returnPose.position[0]), [3,3,16,16])
    assert.deepEqual(sightingsAtLine(detailed.witness, 8).map(e => e.returnPose.position[0]), [3,16])
})

test('identical last two letters can leave different work on return to a standing listener', () => {
    for (const middle of [5,8]) for (const undo of [false,true]) {
        const heard = []
        const s = buildWorld({ clock: () => 0, capacity: 1, breathEvery: 0,
            onShout(who, key, value) { if (who === 'ear') heard.push([key, value]) },
        })
        const host = s.hotSwapChild('host', fork('host', `def next prior do
  when prior == 3 do
    wait 1
  end
  when "sample" v do
    when v > 0 do
      next v${undo ? '\n      shout "undo" (prior-v)' : ''}
    end
  end
end
let ear = when "sample" first do
  shout "start" first
  next first
end`))
        function send(name, values) {
            s.hotSwapChild(name, fork(name, values.map(v => `shout "sample" ${v}`).join('\n')))
            assert.deepEqual(settleThrough(s, 0), { settled: true, errors: [] })
        }
        send('prefix', [2,middle,2,3])
        send('suffix', [0,7,0])
        assert.deepEqual(heard, [['start',2]])
        assert.deepEqual(settleThrough(s, 1000), { settled: true, errors: [] })
        const owed = undo ? [-1,middle-2,2-middle].map(v => ['undo',v]) : []
        assert.deepEqual(heard, [['start',2], ...owed, ['start',7]])
        assert.equal(host.children.get('ear').suspension.kind, 'mail')
    }
})
