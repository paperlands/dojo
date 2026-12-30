import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { worldOf } from './harness.mjs'
import { distance, near, settle, walk } from './walk.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/when-the-centres-meet.plang', import.meta.url), 'utf8')
const names = [...'ABCDEF']
const ring = [1, 2, 3, 4, 5, 0]
const halves = [1, 2, 0, 4, 5, 3]
const close = (x, y) => assert.ok(Math.abs(x-y) < 1e-7, `${x} vs ${y}`)
const mean = points => [0, 1, 2].map(k => points.reduce((sum, p) => sum + p[k], 0)/points.length)
const radius = n => 10/(1-Math.cos(Math.PI/n))

function play(source, beats = 48) {
    const { point, advance, s } = walk(source)
    const actors = names.map(point)
    const read = key => s.readScalar(key).value
    const log = []
    for (let i = 0; i <= beats; i++) {
        advance(250*i)
        const points = actors.map(worldOf)
        const eyes = ['coralEye', 'tealEye'].map(key => read(key)?.map(Number))
        const gap = Number(read('disagreement'))
        if (eyes[0]) {
            close(gap, distance(...eyes))
            eyes.forEach((eye, k) => {
                const triple = points.slice(3*k, 3*k+3)
                for (const p of triple) close(distance(p, eye), distance(triple[0], eye))
            })
        }
        log.push({ points, eyes, gap })
        if (i === beats) break
        advance(250*i + 125)
        actors.forEach((actor, k) => {
            assert.equal(actor, point(names[k]))
            near(worldOf(actor), points[k], 'look before anybody lands')
        })
    }
    return log
}

function checkSteps(log, split, step = 10) {
    for (let i = 0; i < log.length-1; i++) {
        const links = i < split ? ring : halves
        log[i].points.forEach(([x, y], j) => {
            const [u, v] = log[i].points[links[j]]
            const [a, b] = log[i+1].points[j]
            const dx = a-(x+u)/2, dy = b-(y+v)/2
            const span = Math.hypot(u-x, v-y)
            assert.ok(span > 0)
            close(dx*(u-x) + dy*(v-y), 0)
            close((dx*(v-y) - dy*(u-x))/span, step)
        })
    }
}

function sameStory(a, b) {
    assert.equal(a.length, b.length)
    a.forEach(({ points }, i) => points.forEach((p, j) => near(p, b[i].points[j], `${names[j]} at beat ${i}`)))
}

test('erase both readers and all their ink: a common centre still forms, with a nonzero orbit', () => {
    const watch = score.replace('threshold = 1/4', 'threshold = 0')
    const bare = watch.replace(/fn crossing[\s\S]*?as A do/, 'as A do').replace('hinge D A', 'tend D').replace('hinge A D', 'tend A')
    const log = play(watch)
    sameStory(log, play(bare))
    checkSteps(log, Infinity)
    assert.ok(log[0].gap > 77)
    assert.ok(log[48].gap < 0.001)
    assert.ok(distance(mean(log[0].points), mean(log[48].points)) > 0.1)
    for (const p of log[48].points) assert.ok(Math.abs(distance(p, mean(log[48].points))-radius(6)) < 0.03)
    const collapse = play(bare.replace('step = 10', 'step = 0'))
    checkSteps(collapse, Infinity, 0)
    assert.ok(distance(collapse[48].points[0], collapse[48].points[3]) < 0.3)
})

test('agreement rewires only C and F once; the same six actors make two smaller orbits', () => {
    const log = play(score)
    assert.equal(log.findIndex(row => row.gap < 1/4), 23)
    checkSteps(log, 23)
    assert.ok(log[24].gap > 100)
    const last = log.at(-1)
    assert.ok(last.gap > 103)
    last.points.forEach((p, i) => assert.ok(Math.abs(distance(p, last.eyes[Math.floor(i/3)])-radius(3)) < 0.001))
    const blocks = score.match(/^as [A-F] do\n.*\nend\n/gm)
    assert.equal(blocks.length, 6)
    sameStory(log, play(score.slice(0, score.indexOf('as A do')) + blocks.reverse().join('')))
})

test('a large clock jump and many small ticks agree on both sides of the change', () => {
    const { s, point } = walk(score)
    const paced = play(score)
    for (const [time, beat] of [[5999, 23], [6000, 24], [12000, 48]]) {
        let result = settle(s, time)
        for (let i = 0; !result.settled && i < 8; i++) result = settle(s, time)
        assert.deepEqual(result.errors, [])
        assert.ok(result.settled)
        names.forEach((name, k) => near(worldOf(point(name)), paced[beat].points[k], name))
    }
})

test('agreement can be fleeting: six on one circle need not keep a common centre', () => {
    const angles = [0, 60, 120, 180, 240, 270]
    const start = score.replace(/^jmpto seed.*$/gm, () => {
        const angle = angles.shift()
        return `jmpto (70*cos(${angle})) (70*sin(${angle}))`
    })
    const watch = play(start.replace('threshold = 1/4', 'threshold = 0'), 4)
    close(watch[0].gap, 0)
    assert.ok(watch[1].gap > 23)
    checkSteps(watch, Infinity)
    checkSteps(play(start, 4), 0)
})

test('a timer can replay the first split but cannot follow a change to F', () => {
    const replay = score.replace('disagreement>=threshold', 'count<23')
    const moveF = source => source.replace('[70,-72]', '[30,-72]')
    sameStory(play(score, 25), play(replay, 25))
    const respond = play(moveF(score), 25), repeat = play(moveF(replay), 25)
    assert.equal(respond.findIndex(row => row.gap < 1/4), 21)
    checkSteps(respond, 21)
    checkSteps(repeat, 23)
    assert.ok(distance(respond[22].points[2], repeat[22].points[2]) > 20)
})

test('one twice-wound loop and two triangles tell identical stories until the twins are separated', () => {
    function twins(nudge, threshold) {
        const source = score.replace('twins = 0', 'twins = 1').replace('beats = 48', 'beats = 96')
            .replace('nudge = 0', `nudge = ${nudge}`).replace('threshold = 1/4', `threshold = ${threshold}`)
        const log = play(source, 96)
        checkSteps(log, threshold ? 0 : Infinity)
        return log
    }
    sameStory(twins(0, 0), twins(0, 200))
    const joined = twins(7, 0), parted = twins(7, 200)
    sameStory(joined.slice(0, 1), parted.slice(0, 1))
    near(mean(joined[0].points), [0, 0, 0], 'balanced disturbance')
    const span = log => distance(log.at(-1).points[0], log.at(-1).points[3])
    assert.ok(span(joined) > 149)
    assert.ok(span(parted) < 4)
})
