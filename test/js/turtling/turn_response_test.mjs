import test from 'node:test'
import assert from 'node:assert/strict'
import { turnResponse } from '../../../assets/js/turtling/turn_response.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'

const trial = (source, opts) => evaluateCandidate(source, { witness: true, ...opts })
const near = (a, b) => assert.ok(Math.hypot(...a.map((x, i) => x - b[i])) < 1e-8, `${a} vs ${b}`)

test('varying a source turn substitutes at all of its occurrences, not just at the selected pivot', () => {
    const cases = [
        ['fw 100\nrt ?\nfw 80\nrt 120\nfw 40', 1],
        ['loop 5 do\n fw 100\n right ?\nend', 5],
        ['loop 2 do\n loop 3 do\n fw count*15\n lt ?\n end\nend', 6],
        ['dive 20\nloop 3 do\n yaw ?\n roll 40\n arc (70/(sqrt(45*45+20*20)*pi/180)) 45 20\nend', 3],
        ['pitch ?\nfw 35\nrt 30\nfw 10', 1],
        ['roll ?\nlt 90\nfw 20', 1],
    ]
    for (const [src, count] of cases) {
        const line = src.split('?')[0].split('\n').length
        const response = turnResponse(trial(src.replace('?', '37')), line)
        assert.equal(response?.occurrences, count, src)
        for (const angle of [-270, -180, -1.2, 0, 37, 72, 90, 144, 180, 450]) {
            const expected = trial(src.replace('?', String(angle))).terminalPose
            const actual = response.at(angle)
            near(actual.position, expected.position)
            for (const v of [[1,0,0], [0,0,1]]) near(actual.rotation.rotateVec(...v), expected.rotation.rotateVec(...v))
        }
    }
})

test('the five-side response passes through the origin more than once; one closure cannot stand for another', () => {
    const draw = a => trial(`loop 5 do\n fw 100\n rt ${a}\nend`)
    const base = draw(60)
    const response = turnResponse(base, 3)
    for (const angle of [72,144,216,288]) near(response.at(angle).position, [0,0,0])
    near(response.at(0).position, [500,0,0])
    near(response.at(360).position, [500,0,0])
    assert.equal(turnResponse({ ...base, status: 'unavailable' }, 3), null)
    assert.equal(turnResponse({ ...base, extent: 'in-flight' }, 3), null)
    assert.equal(turnResponse({ ...base, cue: { segmentsOverflow: true } }, 3), null)
})

test('a local turn can change orientation alone; unknown displacements cannot be borrowed', () => {
    const stationary = trial('fw 100\nrt 40')
    const response = turnResponse(stationary, 2)
    near(response.at(90).position, response.at(0).position)
    near(response.at(90).rotation.rotateVec(1,0,0), [0,-1,0])
    for (const src of [
        'rt 30\ngoto 10 20',
        'rt 30\nfw x',
        'rt 30\nfw random',
        'rt 30+20\nfw 40',
        'rt 30\nhome\nfw 50',
        'as pen do\n rt 30\n fw 50\nend',
        'loop 0 do\n rt 30\n fw 50\nend',
        'loop 17 do\n rt 30\n fw 50\nend',
    ]) {
        const line = src.split('rt ')[0].split('\n').length
        assert.equal(turnResponse(trial(src), line), null, src)
    }
    assert.equal(turnResponse(trial('rt 30\nfw random', { allowRandom: true }), 1), null)
    assert.equal(turnResponse(trial('rt 30\nfw 10', { witness: { maxSightings: 1 } }), 1), null)
})
