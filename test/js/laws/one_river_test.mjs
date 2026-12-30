import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { worldOf } from './harness.mjs'
import { distance, near, walk } from './walk.mjs'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const river = rung('one-river')
const wave = rung('ride-the-wave')
const minus = (a, b) => a.map((x, i) => x - b[i])
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} vs ${b}`)

function voyage(source, visit) {
    const { s, advance, point } = walk(source, { trace: true })
    const read = name => s.readScalar(name).value
    const pose = name => worldOf(point(name))
    const samples = []
    for (let i = 0; i <= 64; i++) {
        advance(i * 125)
        samples.push(visit({ t: i/8, pose, read, point }))
    }
    return samples
}

test('one passing wave, two logbooks: match the crest, travel half as fast, or stay put', () => {
    for (const pace of [1, 0.5, 0]) {
        voyage(wave.replace('pace = 1', `pace = ${pace}`), ({ t, pose, point, read }) => {
            const x = 24*t - 96
            const waveHeight = (u, speed) => 24*Math.cos(Math.PI*u*(speed-1)/48)
            near(worldOf(point('swell').children.get('crest')), [x, 24, 0], 'carried mark')
            near(pose('wake'), [24*t*pace - 96, waveHeight(x+96, pace), 0], 'hull')
            close(Number(read('here')), waveHeight(x+96, 0))
            if (t !== 8) return
            for (const [name, speed] of [['logbook', pace], ['fixed', 0]]) {
                const [history] = read(name).runs
                close(history[0][0], -96)
                close(history.at(-1)[0], 96)
                for (const [u, y] of history) close(y+90, waveHeight(u+96, speed))
            }
        })
    }
})

const dyes = ['leaf', 'reed', 'seed', 'foam']
const labels = [3600, 4600, 5600, 4100]
const seats = { bank: 'stone', eye: 'eddy', boat: 'leaf' }
const screens = { bank: 'stone', hub: 'eddy', gold: 'leaf', blue: 'reed', red: 'seed', tealDot: 'foam' }

function velocity([x, y]) {
    const s = x*x + y*y
    const spin = Math.PI/2 + Math.PI/6*Math.cos(Math.PI*(s-3600)/1000)
    return [18 - 125*x/s - spin*y, spin*x - 125*y/s, 0]
}

function crossing(seat, carry) {
    const source = river.replace('boat) eye', `boat) ${seat}`).replace('carry = 0', `carry = ${carry}`)
    let originals
    voyage(source, ({ t, pose, read, point }) => {
        originals ??= dyes.map(point)
        near(pose('stone'), [0, 74, 0], 'stone')
        near(pose('eddy'), [18*(t-4), 0, 0], 'eye')
        const rel = name => minus(pose(name), pose('eddy'))
        for (const [name, body] of Object.entries(screens)) {
            near(pose(name), minus(pose(body), pose(seats[seat])), name)
        }
        dyes.forEach((name, i) => {
            assert.equal(point(name), originals[i])
            const [x, y] = rel(name)
            close(x*x + y*y + 250*t, labels[i])
            const phase = Math.PI*(labels[i]-3600)/1000
            const angle = t*Math.PI/2 + 2/3*(Math.sin(phase) - Math.sin(phase-t*Math.PI/4))
            near([x, y], [Math.cos(angle), Math.sin(angle)].map(u => u*Math.sqrt(labels[i]-250*t)), name)
        })
        close(Number(read('material')), 3600)
        const visitor = carry || t <= 2 ? 1 : t <= 6 ? 2 : 3
        assert.equal(Number(read('visitor')), visitor)
        if (t % 4 === 0) near(rel(dyes[t/4]), [60, 0, 0], 'same place, next parcel')
        const viewer = { bank: [0, 0, 0], eye: [18, 0, 0], boat: velocity(rel('leaf')) }[seat]
        const radius = Math.sqrt(3600 - carry*250*t)
        for (const [name, p] of [['Leaf', rel('leaf')], ['Stone', rel('stone')], ['Gate', [radius, 0, 0]]]) {
            const [base, tip] = read('vaneAt' + name).runs[0]
            const shown = minus(tip, base).map(v => v*6)
            near(shown, minus(velocity(p), viewer), name)
            if (name !== 'Gate') continue
            near(base, minus(p, minus(pose(seats[seat]), pose('eddy'))), 'station')
            const gateSpeed = 18 - carry*125/radius - viewer[0]
            close(2*radius*(shown[0]-gateSpeed), carry ? 0 : -250)
            close(Number(read('crossing')), 2*Math.PI*radius*(shown[0]-gateSpeed))
        }
    })
}

for (const seat of Object.keys(seats)) test(`changing seat to ${seat} preserves the crossings`, () => crossing(seat, 0))
test('the eye sees inward flow, yet no water crosses a ring carried by the current', () => crossing('eye', 1))

test('three complete histories fit both steady shear and a common pulsating spin; a fourth separates them', () => {
    const source = river.replace('pitch = 180', 'pitch = 360').replace(/color silver[\s\S]*?as clock do/, 'as clock do')
    const common = source.replace('shear = 1', 'shear = 0')
    const record = ({ pose, read }) => [...dyes.map(pose), read('atStone').map(Number)]
    const shear = voyage(source, record)
    const pulse = voyage(common, record)
    for (let i = 0; i < shear.length; i++) {
        for (let k = 0; k < 3; k++) near(shear[i][k], pulse[i][k], dyes[k])
    }
    assert.ok(distance(shear[8][3], pulse[8][3]) > 40)
    assert.ok(distance(shear[0][4], pulse[0][4]) > 1)
    near(shear[64][3], pulse[64][3], 'a last photograph misses the difference')

    const finer = source.replace('shear = 1', 'shear = 3')
    const hidden = voyage(finer, record)
    for (let i = 0; i < shear.length; i++) {
        for (let k = 0; k < 4; k++) near(shear[i][k], hidden[i][k], dyes[k])
    }
    const scout = flow => voyage(flow.replace('scout = 1/2', 'scout = 1/8'), ({ pose }) => pose('foam'))
    assert.ok(distance(scout(source)[8], scout(finer)[8]) > 25)
})
