import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { field } from '../../../scripts/play/chance/field.mjs'

const source = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const place = mark => mark.points[0]
const places = marks => new Set(marks.map(mark => place(mark).join(','))).size
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} ≠ ${b}`)

test('a thousand stars keep their own coordinates, light and size through the disc and the spiral', () => {
    const sky = field(source('globular'))
    const cloud = sky(0), disc = sky(-180), spiral = sky(180)
    assert.equal(cloud.length, 1000)
    assert.equal(places(cloud), 1000)
    cloud.forEach((star, i) => {
        const [x, y, z] = place(star)
        const [u, v, w] = place(disc[i])
        const [a, b, c] = place(spiral[i])
        near(u, x); near(v, y * 3 / 55); near(w, z)
        near(Math.hypot(a, b), Math.hypot(u, v))
        near(c, z * 3 / 55)
        assert.equal(spiral[i].color, star.color)
        assert.equal(spiral[i].width, star.width)
    })
    assert.deepEqual(sky(0), cloud)
})

test('changing the normal recipe into a sample collapses the cloud without losing a single mark', () => {
    const cloud = field(source('globular').replace('fn normal ', 'let normal = '))(0)
    assert.equal(cloud.length, 1000)
    assert.equal(places(cloud), 1)
})

test('one drop lands in all four bands; changing a product keeps the other three landings', () => {
    const code = source('four-rains')
    const rain = field(code)(0), edited = field(code.replace('a*b*c', 'a*b'))(0)
    assert.equal(rain.length, 4000)
    for (let i = 0; i < rain.length; i += 4) {
        const [x, y] = place(rain[i])
        const a = (x + 180) / 360
        near(place(rain[i + 3])[0], -180 - 60 * Math.log(1 - a))
        for (const k of [0, 1, 2, 3]) {
            near(place(rain[i + k])[1], y - k * 80)
            if (k !== 1) assert.deepEqual(rain[i + k], edited[i + k])
        }
        assert.ok(place(rain[i + 1])[0] <= place(edited[i + 1])[0])
    }
})

test('each grain returns from its cell with its own colour and remainder', () => {
    const grains = field(source('grains'))
    const loose = grains(0), lattice = grains(180)
    assert.equal(loose.length, 1000)
    assert.ok(places(lattice) <= 20 * 12)
    lattice.forEach((grain, i) => {
        const [x, y] = place(loose[i])
        near(place(grain)[0], 18 * Math.floor((x + 171) / 18) - 171)
        near(place(grain)[1], 18 * Math.floor((y + 99) / 18) - 99)
        assert.equal(grain.color, loose[i].color)
    })
    assert.deepEqual(grains(0), loose)
})

test('changing the step leaves the sequence of chosen corners alone', () => {
    const walk = field(source('three-corners'))
    function choices(hand, share) {
        let u = 0, v = 0
        return walk(hand).map(mark => {
            const [x, y] = place(mark)
            const a = u + (x - u) / share, b = v + (y - v) / share
            near(Math.hypot(a, b), 180)
            u = x; v = y
            return Math.round(Math.atan2(b, a) * 180 / Math.PI)
        })
    }
    const sequence = choices(0, 1 / 2)
    assert.deepEqual(new Set(sequence), new Set([90, -150, -30]))
    assert.deepEqual(choices(150, 2 / 3), sequence)
})
