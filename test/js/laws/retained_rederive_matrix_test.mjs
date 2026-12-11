import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, fork, worldOf } from './harness.mjs'
import { worldTransform } from '../../../assets/js/turtling/scheduler.js'
import { toLocalPoint, toWorldPoint } from '../../../assets/js/turtling/localize.js'

const cases = [
    { name: 'sphere', source: `let B=(0,0,0)
goto 5 0
let a
def rule a B do
  let distance(a,B)=5
  jmpto a
end
let r = rule a B`, target: [0, 5, 0], kind: 'sphere' },
    { name: 'circle', source: `let B=(0,0,0)
goto 5 0
let a
def rule a B do
  let a.z=0
  let distance(a,B)=5
  jmpto a
end
let r = rule a B`, target: [0, 5, 0], kind: 'circle' },
    { name: 'length', source: `let F=(-5,0,0)
let G=(5,0,0)
goto 0 3
let a
def rule a F G do
  let length(F,a,G)=12
  jmpto a
end
let r = rule a F G`, target: [0, -Math.sqrt(11), 0], kind: 'translation' },
    { name: 'affine', source: `jmp -100
let A
jmp 200
let B
jmp 0
let a
def rule A B a do
  let a.position-A.position=B.position-a.position
  jmpto a
end
let r = rule A B a`, target: [0, 60, 0], kind: 'translation' },
]

const near = (actual, expected, tolerance = 1e-5) => assert.ok(
    Math.hypot(...actual.map((value, i) => value - expected[i])) < tolerance,
    `${actual} != ${expected}`)

function setup(source) {
    const scheduler = buildWorld()
    let host = scheduler.hotSwapChild('host', fork('host', source))
    let now = 0
    const pump = () => {
        for (let i = 0; i < 40; i++) {
            scheduler.tick(now += 1000)
            for (const frame of scheduler.registry.values()) frame.channel.drain()
        }
        assert.deepEqual(scheduler.errors, [])
    }
    pump()
    const point = () => host.children.get('a')
    const home = () => toWorldPoint(worldTransform(point()), scheduler.handHome(point()).position)
    const replay = () => {
        host = scheduler.hotSwapChild('host', fork('host', source), { fresh: true })
        pump()
    }
    return { scheduler, pump, point, home, replay, host: () => host }
}

for (const fixture of cases) {
    test(`${fixture.name}: retained input survives a live recipe rewire and fresh replay`, () => {
        const p = setup(fixture.source)
        const sourceHome = p.home()
        const figure = p.host().children.get('r')
        const incarnation = figure.runIncarnation
        const a = p.point()
        const position = toLocalPoint(worldTransform(a), fixture.target)
        assert.equal(p.scheduler.requestMotion(a, { ...a.transform.deref(), position },
            p.scheduler.motionRevision).kind, 'accept')
        p.pump()
        p.pump()
        assert.ok(figure.runIncarnation > incarnation, 'the recipe actually rewired')
        near(worldOf(p.point()), fixture.target)
        near(p.home(), sourceHome)
        const choices = p.scheduler.handChoices(p.host())
        assert.equal(choices.length, 1)
        assert.deepEqual(choices[0].names, ['a'])
        assert.equal(choices[0].action.kind, fixture.kind)
        if (fixture.name === 'affine') {
            const A = worldOf(p.host().children.get('A'))
            const B = worldOf(p.host().children.get('B'))
            near(worldOf(p.point()).map((v, i) => 2 * v - A[i] - B[i]), [0, 0, 0])
        }
        const accepted = worldOf(p.point())
        p.replay()
        assert.deepEqual(p.scheduler.handChoices(p.host()), choices)
        if (fixture.name === 'affine') {
            const A = worldOf(p.host().children.get('A'))
            const B = worldOf(p.host().children.get('B'))
            near(worldOf(p.point()).map((v, i) => 2 * v - A[i] - B[i]), [0, 0, 0])
        } else {
            near(worldOf(p.point()), accepted)
            near(p.home(), sourceHome)
        }
    })

    test(`${fixture.name}: a world-reference request does not record a hand choice`, () => {
        const p = setup(fixture.source)
        const source = worldOf(p.point())
        const a = p.point()
        assert.equal(p.scheduler.requestMotion(a, { ...a.transform.deref(), position: fixture.target },
            p.scheduler.motionRevision, 'world').kind, 'accept')
        p.pump()
        assert.deepEqual(p.scheduler.handChoices(p.host()), [])
        p.replay()
        near(worldOf(p.point()), source)
        assert.deepEqual(p.scheduler.handChoices(p.host()), [])
    })
}
