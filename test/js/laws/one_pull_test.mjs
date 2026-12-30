import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { theatre } from '../profile/occasion.mjs'
import { at, worldOf } from './harness.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/one-pull.plang', import.meta.url), 'utf8')

async function river(source = score, capacity = 1) {
    const { s, seat, through, letters, ink } = theatre({ capacity, deferred: true })
    const host = seat('host', source)
    await through(0)
    const boat = host.children.get('boat'), reach = host.children.get('reach')
    async function offer(frame, pose, ref, intent) {
        const answer = s.requestMotion(frame, pose, s.motionRevision, ref, intent)
        assert.equal(answer.kind, 'accept')
        await through(s.time.current)
    }
    function check(x, lo, hi) {
        assert.deepEqual(worldOf(boat), [x, 0, 0])
        const berth = s.readPlace(['host', 'lock', 'berth'], 'path').value.runs
        assert.deepEqual(berth, [[[lo, 6, 0], [lo, 12, 0], [hi, 12, 0], [hi, 6, 0]]])
    }
    function landings(expected) {
        assert.deepEqual(letters.filter(([, key]) => key === 'land').map(([, , p]) => p), expected)
        const tips = ink.filter(([name]) => name === 'pen').map(([, , tip]) => tip)
        assert.deepEqual(tips, expected.map((x, i) => [x + 120, 6 * (i + 1), 0]))
    }
    return {
        seat, through, check, landings,
        pull: by => offer(boat, at(by), null),
        place: x => offer(boat, at(x), 'world'),
        width: w => offer(reach, at(w - 20), null),
        release: () => offer(boat, s.handHome(boat), null, { reset: true }),
    }
}

test('a single pull survives the lock, not the excess wish or the last narrowing', async () => {
    const r = await river()
    await r.pull(35)
    r.check(-100, -120, -100)
    await r.width(30)
    r.check(-100, -120, -90)
    await r.width(5)
    r.check(-115, -120, -115)
    await r.through(1000)
    r.check(-110, -115, -110)
    await r.width(30)
    r.check(-95, -115, -85)
    await r.release()
    await r.through(2000)
    r.check(-115, -115, -85)
    r.landings([-120, -115, -115])
})

test('one unit changes who rings the next bell: the clock or the landing itself', async () => {
    for (const capacity of [1, 64]) {
        const short = await river(score, capacity)
        await short.pull(14)
        await short.through(1000)
        short.check(-92, -106, -86)
        short.landings([-120, -106])

        const long = await river(score, capacity)
        await long.pull(15)
        await long.through(1000)
        long.check(0, -15, 5)
        long.landings([-120, -105, -90, -75, -60, -45, -30, -15])
        await long.through(2000)
        long.check(15, 0, 20)
    }
})

test('a stronger pull can finish closer to the post; the tide is necessary, the pencil is not', async () => {
    for (const source of [score, score.replace('pen = when "land"', 'pen = when "silent"')]) {
        const eight = await river(source)
        await eight.pull(17)
        await eight.through(1000)
        eight.check(16, -1, 19)

        const seven = await river(source)
        await seven.pull(18)
        await seven.through(1000)
        seven.check(6, -12, 8)
    }
    const quiet = await river(score.replace('tide = when "land"', 'tide = when "silent"'))
    await quiet.pull(17)
    await quiet.through(1000)
    quiet.check(-86, -103, -83)
    quiet.landings([-120, -103])
})

test('the same first landing without a continuing hand makes a floor, not a motor', async () => {
    const r = await river()
    await r.place(-109)
    await r.through(1000)
    r.check(-109, -109, -89)
    await r.place(-120)
    r.check(-109, -109, -89)
    await r.through(2000)
    r.landings([-120, -109, -109])
})

test('carry a handle or its position: the law and its picture change together', async () => {
    for (const live of [true, false]) {
        const r = await river(live ? score : score.replace('moor boat.x reach', 'moor boat.x reach.position'))
        await r.pull(11)
        await r.through(1000)
        r.check(-98, -109, -89)
        await r.width(5)
        if (live) r.check(-104, -109, -104)
        else r.check(-98, -109, -89)
        await r.through(2000)
        const landing = live ? -104 : -98
        r.check(landing + 5, landing, landing + 5)
        r.landings([-120, -109, landing])
    }
})

test('an author can skip bells and accept three identical letters without advancing time', async () => {
    for (const capacity of [1, 64]) {
        const r = await river(score.replace('occasion(n) 1', 'occasion(n) cos(180*n)>0'), capacity)
        await r.pull(11)
        await r.through(1000)
        r.check(-109, -120, -100)
        r.landings([-120])
        r.seat('guest', 'loop 3 do\n  shout "bell" 2\nend')
        await r.through(1000)
        r.check(-76, -87, -67)
        r.landings([-120, -109, -98, -87])
        await r.through(2000)
        r.check(-65, -76, -56)
    }
})
