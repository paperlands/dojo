import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, drive, fork, worldOf } from './harness.mjs'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { worldTransform } from '../../../assets/js/turtling/scheduler.js'
import { toLocalPoint, toWorldPoint } from '../../../assets/js/turtling/localize.js'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const diamond = rung('folding-diamond')
const lantern = rung('breathing-lantern')

function picture(source) {
    const s = buildWorld({ breathEvery: 0 })
    const host = s.hotSwapChild('host', fork('host', source))
    const at = name => worldOf(host.children.get(name))
    const path = name => s.readScalar(name).value.runs[0]
    const ctx = { worldOf: id => worldOf(s.registry.get(id)) }
    function check(count, current = host) {
        assert.equal(current.error, null)
        assert.equal(current.unresolved, null)
        const laws = s.laws.active()
        assert.equal(laws.length, count)
        for (const law of laws) assert.equal(AUTHORED[law.feature].measure(law, ctx).status, 'valid', law.address)
    }
    return { s, host, at, path, check }
}

test('a diamond closes to one line and reopens on its authored sides', () => {
    const { s, host, at, path, check } = picture(diamond)
    const frames = [host.children.get('B'), host.children.get('C')]
    for (const [i, [h, w]] of [[60,80], [80,60], [100,0], [60,80]].entries()) {
        s.tick(1000 * i)
        check(11)
        assert.deepEqual(at('A'), [0, h, 0])
        assert.deepEqual(at('B'), [w ? -w : 0, 0, 0])
        assert.deepEqual(at('C'), [w, 0, 0])
        assert.equal(s.readScalar('width').value, 2 * w)
        assert.deepEqual(path('rim'), [at('A'), at('B'), [0,-h,0], at('C'), at('A')])
        assert.deepEqual(path('spine'), [at('A'), [0,-h,0]])
        for (const f of frames) assert.equal(s.registry.get(f.id), f)
    }
    assert.notEqual(frames[0], frames[1])
    assert.ok(s.done)
})

test('four independent rails, one common apex and one publication per new height', () => {
    const { s, at, path, check } = picture(lantern)
    const names = ['A', 'E', 'N', 'W', 'S']
    s.tick(0)
    const revision = s.motionRevision
    const seen = []
    s.onAcceptedChange(() => seen.push(names.map(at)))
    for (const [i, [h, r]] of [[60,80], [80,60], [28,96], [60,80]].entries()) {
        seen.length = 0
        if (i) s.tick(1000 * i)
        check(19)
        const expected = [[0,0,h], [r,0,0], [0,r,0], [-r,0,0], [0,-r,0]]
        assert.deepEqual(names.map(at), expected)
        assert.equal(s.motionRevision, revision + i)
        if (i) assert.ok(seen.length > 0)
        for (const pose of seen) assert.deepEqual(pose, expected)
        const [a,e,n,w,south] = expected
        assert.deepEqual(path('belt'), [e,n,w,south,e])
        assert.deepEqual(path('arch'), [e,a,w,[0,0,-h],e])
        assert.deepEqual(path('bow'), [n,a,south,[0,0,-h],n])
    }
})

test('48 equivalent seated prefixes: vary declaration order, endpoint spelling and direction of opening', () => {
    const [birth] = diamond.split('let A.y = 60')
    const [seed, declarations] = birth.trim().split('\n\n')
    const rows = declarations.split('\n')
    for (let k = 0; k < 48; k++) {
        const h = [0,28,60,80,96,100,-60,-100][k % 8]
        const rank = row => (rows.indexOf(row) + 1) * 17 * (k + 31) % 101
        let body = rows.toSorted((a, b) => rank(a) - rank(b)).join('\n')
        if (k % 3) body = body.replace(/distance\((.),(.)\)/g, 'distance($2,$1)')
        const { s, at, check } = picture(`${seed}\n${body}\nlet A.y=${h}\nlet A.y=100\nlet A.y=${h}`)
        drive(s)
        check(11)
        const x = Math.sqrt(10000 - h * h)
        assert.deepEqual(at('A'), [0,h,0])
        assert.deepEqual(at('B'), [x ? -x : 0,0,0])
        assert.deepEqual(at('C'), [x,0,0])
    }
})

const minimum = rung('shortest-so-far')
const beforePulse = minimum.split('wait 1')[0]

test('a distance instead of a centre command: one moving assembly, one revision, one changed owner', () => {
    const { s, host, check, at, path } = picture(minimum + 'wait 1\nlet distance(A,B)=19')
    const pose = () => ['A','B','C'].map(at)
    const seen = []
    s.tick(0)
    const start = s.motionRevision
    const laws = () => s.laws.active()
    const [a,b,c] = ['A','B','C'].map(id => host.children.get(id).id)
    assert.ok(laws().every(law => law.feature !== 'coordinate' || !law.endpoints.includes(a)))
    const edge = id => laws().find(law => law.feature === 'distance' && law.endpoints.includes(id))
    const constant = edge(c)
    s.onAcceptedChange(() => seen.push(pose()))
    const lengths = [100,50,90,30,80,20,100]
    for (const [i,r] of lengths.entries()) {
        seen.length = 0
        if (i) s.tick(1000*i)
        check(8)
        assert.equal(s.motionRevision, start + i)
        if (i) assert.ok(seen.length)
        for (const p of seen) assert.deepEqual(p, pose())
        const [centre,left,right] = pose()
        assert.deepEqual(path('arms'), [left,centre,right])
        assert.deepEqual(edge(c), constant)
        const changed = edge(b)
        assert.equal(changed.predicate, r)
        assert.deepEqual(new Set(changed.endpoints), new Set([a,b]))
        const low = Math.min(...lengths.slice(0,i+1))
        assert.ok(Math.abs(s.readScalar('shortest').value-low) < 1e-8)
        assert.ok(Math.abs(path('gauge')[1][0]-low) < 1e-8)
        if (r === 50) {
            assert.deepEqual(centre, [30,24,32])
            assert.ok(Math.abs(right[0] - 30 - Math.sqrt(8400)) < 1e-8)
        }
        if (r === 30) {
            const x = (120**2 + 30**2 - 100**2) / 240
            const h = Math.sqrt(30**2 - x**2)
            assert.ok(Math.hypot(centre[0]-x, centre[1]-0.6*h, centre[2]-0.8*h) < 1e-9)
        }
        if (r === 20) assert.deepEqual(centre, [20,0,0])
    }
    const owners = laws()
    const last = [[20,0,0],[-80,0,0],[120,0,0]]
    assert.deepEqual(pose(), last)
    s.tick(7000)
    assert.equal(host.error, null)
    assert.match(host.unresolved.reason, /no shared reach/)
    assert.equal(s.motionRevision, start + 6)
    assert.deepEqual(pose(), last)
    assert.deepEqual(laws(), owners)
})

test('deleting a past compression changes the reading without changing the final rods', () => {
    const without20 = minimum.replace('let distance(B,A) = 20', '')
    const without30 = without20.replace('let distance(B,A) = 30', '')
    for (const [text, low] of [[minimum,20],[without20,30],[without30,50],[beforePulse,100]]) {
        const { s, check } = picture(text)
        drive(s)
        check(8)
        assert.deepEqual(s.laws.active().filter(l => l.feature === 'distance').map(l => l.predicate), [100,100])
        assert.ok(Math.abs(s.readScalar('shortest').value-low) < 1e-8)
    }
})

test('either endpoint order and either first arm: mixed pulses read the same running minimum', () => {
    let seed = 217
    const next = () => ((seed = Math.imul(seed,1664525)+1013904223 >>> 0) >>> 8) % 801 / 10 + 20
    for (let trial = 0; trial < 8; trial++) {
        const prefix = trial%2 ? beforePulse.replace('let distance(A,B) = 100\nlet distance(C,A) = 100',
            'let distance(A,C) = 100\nlet distance(B,A) = 100') : beforePulse
        const lengths = [100, ...Array.from({ length: 16 }, next), 44, 20, 100]
        const source = prefix + lengths.slice(1).map(r =>
            `wait 1\nlet distance(${next() > 60 ? 'A,B' : 'B,A'}) = ${r}\n`).join('')
        const { s, check } = picture(source)
        let low = 100
        for (const [i, r] of lengths.entries()) {
            s.tick(i*1000)
            check(8)
            low = Math.min(low, r)
            assert.ok(Math.abs(s.readScalar('shortest').value-low) < 1e-8)
        }
    }
})

test('a new arm finds the hub by incidence, even when its name comes last', () => {
    const prefix = beforePulse.replace('let distance(A,B) = 100', '')
    for (const ends of ['A,B','B,A']) {
        const { s, at, check } = picture(prefix + 'let distance(' + ends + ')=50')
        drive(s)
        check(8)
        assert.deepEqual(at('A'), [30,24,32])
        assert.deepEqual(at('B'), [0,0,0])
        assert.ok(Math.abs(at('C')[0] - 30 - Math.sqrt(8400)) < 1e-8)
    }
})

test('a ceiling, crossbar or dependent reading prevents a rod from borrowing the other end', () => {
    for (const extra of ['', 'let distance(B,C)=120', 'let D\nlet D.x=C.x']) {
        const s = buildWorld({ breathEvery: 0 })
        const source = fork('host', beforePulse + extra + '\nwait 1\nlet distance(B,A)=50')
        if (!extra) {
            const change = source.code.ast.filter(node => node.type === 'Law' && node.value === 'distance').at(-1)
            change.meta.movers = ['A','B']
            change.meta.reachPolicy = 'balanced'
        }
        const host = s.hotSwapChild('host', source)
        s.tick(0)
        assert.equal(host.unresolved, null)
        const before = s.motionRevision, laws = s.laws.active()
        s.tick(1000)
        assert.match(host.unresolved.reason, /free-pair initialization/)
        assert.equal(s.motionRevision, before)
        assert.deepEqual(s.laws.active(), laws)
        assert.deepEqual(['A','B','C'].map(k => worldOf(host.children.get(k))), [[60,48,64],[0,0,0],[120,0,0]])
    }
})

test('four removable caps, sixteen subsets, ten distinct centre positions in a volume', () => {
    const source = rung('lift-the-caps')
    const tips = ['B','C','D','E']
    const centres = new Set()
    for (let mask = 0; mask < 16; mask++) {
        const capped = tips.filter((_, i) => mask & (1 << i))
        const text = source.replace(/^let ([BCDE])\.z <= 40$/gm, (line, name) => capped.includes(name) ? line : '')
        const { s, at, check, path } = picture(text)
        s.tick(0)
        check(16 + capped.length)
        const revision = s.motionRevision
        const seen = []
        s.onAcceptedChange(() => seen.push(['A',...tips].map(at)))
        s.tick(1000)
        check(17 + capped.length)
        assert.equal(s.motionRevision, revision + 1)
        const pose = ['A',...tips].map(at)
        assert.ok(seen.length)
        for (const reading of seen) assert.deepEqual(reading, pose)
        const [a,b,c,d,e] = pose
        assert.deepEqual(path('eastwest'), [b,a,c])
        assert.deepEqual(path('northsouth'), [d,a,e])
        assert.equal(s.readScalar('rise').value, a[2])
        centres.add(a.map(x => x.toFixed(6)).join())

        const opposite = (mask & 3) === 3 || (mask & 12) === 12
        if (opposite) assert.deepEqual(a, [0,0,40])
        else if (!mask) assert.deepEqual(a, [0,0,0])
        else {
            const mid = [0,1].map(i => capped.reduce((sum, id) => sum + at(id)[i], 0) / capped.length)
            const radius = capped.length === 2 ? Math.sqrt(8200) : 100
            const factor = radius / Math.hypot(...mid, 40) - 1
            assert.ok(Math.hypot(a[0]+factor*mid[0], a[1]+factor*mid[1], a[2]-factor*40) < 1e-8)
        }
        for (const name of capped) assert.ok(Math.abs(at(name)[2] + 40) < 1e-8)
    }
    assert.equal(centres.size, 10)
})

test('the boundary alone misses every lift; stepping beyond all four arms changes no owner', () => {
    const source = rung('lift-the-caps')
    for (const [cut, shape] of [['= 0','plane'], ['>= 121','volume']]) {
        const { s, host, at } = picture(source.replace('>= 0', cut))
        s.tick(0)
        const before = s.laws.active(), revision = s.motionRevision
        s.tick(1000)
        assert.equal(host.error, null)
        assert.ok(host.unresolved.reason.includes(shape))
        assert.equal(s.motionRevision, revision)
        assert.deepEqual(s.laws.active(), before)
        assert.deepEqual(at('A'), [0,0,-80])
        for (const id of ['B','C','D','E']) assert.equal(at(id)[2], 0)
    }
})

test('a plane meets two capped sliders: the same height twice, two different openings', () => {
    const source = rung('sliding-arch')
    const reversed = source.replace('let distance(A,B) = 125\nlet distance(C,A) = 125',
        'let distance(A,C) = 125\nlet distance(B,A) = 125')
    assert.notEqual(source, reversed)
    for (const text of [source, reversed]) {
        const { s, at, path, check } = picture(text)
        const seen = []
        s.tick(0)
        const start = s.motionRevision
        const pose = () => ['B','A','C'].map(at)
        s.onAcceptedChange(() => seen.push(pose()))
        const steps = [[-20,100,-20], [80,60,0], [100,0,0], [80,0,-20], [-20,0,-120]]
        for (const [i, [z, opening, foot]] of steps.entries()) {
            seen.length = 0
            if (i) s.tick(1000 * i)
            check(9)
            assert.equal(s.motionRevision, start + i)
            assert.deepEqual(at('B'), [-75,0,foot])
            assert.deepEqual(at('C'), [75,0,foot])
            const [x,y,h] = at('A')
            assert.ok(Math.hypot(x, y-opening, h-z) < 1e-9)
            assert.equal(s.readScalar('opening').value, y)
            assert.deepEqual(path('arch'), pose())
            assert.deepEqual(path('shadow'), [[-75,0,0],[x,y,0],[75,0,0]])
            if (i) assert.ok(seen.length)
            for (const snapshot of seen) assert.deepEqual(snapshot, pose())
        }
    }
})

test('a plane past tangency: both arms reach separately, but not at the same centre', () => {
    const source = rung('sliding-arch').split('wait 1')[0] + 'wait 1\nlet A.z=101'
    const { s, host, at } = picture(source)
    s.tick(0)
    const before = s.laws.active(), revision = s.motionRevision
    s.tick(1000)
    assert.equal(host.error, null)
    assert.match(host.unresolved.reason, /no shared reach.*plane/)
    assert.deepEqual(s.laws.active(), before)
    assert.equal(s.motionRevision, revision)
    assert.deepEqual(['B','A','C'].map(at), [[-75,0,-20],[0,100,-20],[75,0,-20]])
})

test('the first arm can reach but the second cannot: no partial drawing or new owner', () => {
    const { s, host, at, check } = picture(`let A
jmpto -5 0
let B
jmpto 3 0
let C
let A.x=0
let A.z=0
let B.y=0
let B.z=0
let C.y=0
let C.z=0
let distance(A,B)=5
let distance(A,C)=3
let A.y=1
wait 1
let A.y=4`)
    s.tick(0)
    check(9)
    const names = ['A','B','C'], before = names.map(at)
    const laws = s.laws.active(), revision = s.motionRevision
    const seen = []
    s.onAcceptedChange(() => seen.push(names.map(at)))
    s.tick(1000)
    assert.equal(host.error, null)
    assert.match(host.unresolved.reason, /'C'.*distance 3.*line 13/)
    assert.equal(s.motionRevision, revision)
    for (const pose of seen) assert.deepEqual(pose, before)
    assert.deepEqual(names.map(at), before)
    assert.deepEqual(s.laws.active(), laws)
})

test('a hand turns one circular end; its phase survives the collapse but never turns the other arm', () => {
    const source = diamond.split('color silver')[0].replace('let B.x <= 0', '').replace('let B.z = 0', '')
    const { s, host, check } = picture(source)
    drive(s)
    const b = host.children.get('B')
    const position = toLocalPoint(worldTransform(b), [0,0,80])
    const answer = s.requestMotion(b, { ...b.transform.deref(), position }, s.motionRevision)
    assert.equal(answer.kind, 'accept')
    drive(s)
    check(9)
    const choices = s.handChoices(host)
    assert.equal(choices[0].action.kind, 'circle')
    for (const [height, radius] of [[80,60], [100,0], [60,80]]) {
        const next = s.hotSwapChild('host', fork('host', source.replace('A.y = 60', 'A.y = ' + height)), { fresh: true })
        drive(s)
        check(9, next)
        const peer = next.children.get('B')
        const [x,y,z] = worldOf(peer)
        assert.ok(Math.hypot(x, y, z - radius) < 1e-8)
        assert.deepEqual(toWorldPoint(worldTransform(peer), s.handHome(peer).position), [radius ? -radius : 0,0,0])
        assert.deepEqual(worldOf(next.children.get('C')), [radius,0,0])
        assert.deepEqual(s.handChoices(next), choices)
    }
})

test('a plane tangent is attainable, even alongside a zero-length spoke', () => {
    const { s, host, at, check } = picture(`let A
let C
jmp 5
let B
let distance(A,C)=0
let distance(B,A)=5
let B.y=0
let A.x=0
let A.z=0
let A.y=5`)
    drive(s)
    check(6)
    assert.deepEqual(at('B'), [0,0,0])
    assert.deepEqual(at('A'), [0,5,0])
    assert.deepEqual(at('C'), at('A'))
    assert.notEqual(host.children.get('A'), host.children.get('C'))
})

test('a crossbar prevents independent recovery even when the hub is fully specified', () => {
    const prefix = diamond.split('let A.y = 60')[0]
    const { s, host, at } = picture(prefix + 'let distance(B,C)=200\nlet A.y=60')
    drive(s)
    assert.ok(host.error || host.unresolved)
    assert.deepEqual(at('A'), [0,0,0])
    assert.deepEqual(at('B'), [-100,0,0])
    assert.deepEqual(at('C'), [100,0,0])
    assert.equal(s.laws.active().filter(law => law.feature === 'distance').length, 3)
})
