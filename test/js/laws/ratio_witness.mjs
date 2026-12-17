import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

const direct = 'let M.position-A.position=k*(B.position-A.position)'
const figure = 'let fig=divide A M B k'
function inspectReach(input, writer, wish, B = 30, binding = figure) {
    const page = `def divide a m b q do
  let m.position-a.position=q*(b.position-a.position)
end
let A=(0,0)
jmpto ${B} 0
let B
jmpto 10 0
let M
let k=${input}
${binding}
let trail=trace B`
    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', page))
    drive(s)
    if (s.errors.length) throw new Error(JSON.stringify(s.errors))
    const point = name => host.children.get(name)
    const x = name => worldOf(point(name))[0]
    const cuts = []
    function observe(at) {
        const k = s.readScalar('k')?.value
        const row = s.laws.active().find(law => law.feature === 'affine')
        cuts.push({ at, revision: s.motionRevision, B: x('B'), M: x('M'),
            k: Number.isFinite(k) ? k : String(k), installed: row?.predicate[3] ?? null,
            run: point('fig')?.runIncarnation, trace: s.readScalar('trail').value.runs.map(run => run.map(p => p[0])) })
    }
    observe('initial')
    for (const name of ['B', 'M']) point(name).transform.watch('thirds', () => observe(name))
    const answer = s.requestMotion(point(writer), at(wish), s.motionRevision, 'world')
    observe('returned')
    s.tick(s.lastTickTime + 1)
    observe('tick')
    console.log(JSON.stringify({ binding, input, writer, wish, answer: answer.kind, cuts, errors: s.errors.map(e => e.message) }))
}

for (const input of ['1/3', '(B.x-B.x)+1/3', 'B.x/B.x/3', 'B.y/90+1/3']) inspectReach(input, 'M', 20)
for (const binding of [direct, 'divide A M B k', figure]) inspectReach('B.x/90', 'B', 60, 30, binding)
inspectReach('M.x/90', 'M', 20, 90)
inspectReach('(B.x-30)/(B.x-60)', 'B', 60, 90)
