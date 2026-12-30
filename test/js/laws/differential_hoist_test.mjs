import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, worldOf } from './harness.mjs'
import { near, walk } from './walk.mjs'
import { collectErrors, parseProgram, printAST } from '../../../assets/js/turtling/parse.js'

const page = readFileSync(new URL('../../../scripts/play/rungs/differential-hoist.plang', import.meta.url), 'utf8')
const shaft = 'let (L.position-A.position)/left = (B.position-R.position)/right'
const close = (a,b) => near([a],[b])

function hoist(source) {
    const ast = parseProgram(source)
    assert.deepEqual(collectErrors(ast), [])
    const { s, point, advance } = walk(printAST(ast), { breathEvery: 0 })
    const place = name => worldOf(point(name))
    const path = name => s.readScalar(name).value.runs[0]
    function drag(name, y, kind = 'accept') {
        const aim = at(place(name)[0],y)
        assert.equal(s.requestMotion(point(name),aim,s.motionRevision,'world').kind,kind)
        advance(0)
    }
    return { place, path, drag }
}

test('either rope mark or the lower axle can drive the pen, up to the same stops', () => {
    const { place, path, drag } = hoist(page)
    for (const [name,y,t] of [['L',72,2],['R',36,-2],['M',-126,1],['M',-20,Math.PI],['L',-150,-Math.PI]]) {
        drag(name,y)
        near(place('L'),[-36,36*t,0])
        near(place('R'),[18,-18*t,0])
        near(place('M'),[-9,-135+9*t,0])
        near(path('strand')[1],path('sling')[0])
        near(path('returnSide')[0],path('sling').at(-1))
        near(place('nib'),[-9+9*Math.cos(t),-135+9*(t-Math.sin(t)),0])
        near(path('record').at(-1),place('copy'))
    }
    assert.equal(path('record').length,6)
})

test('the same superposition predicts a smooth arc, cusp, loop and circle without choosing a curve family', () => {
    for (const r of [9,18,27,36]) {
        const { place, path, drag } = hoist(page.replace('right = 18', `right = ${r}`))
        const forecast = path('paper')
        assert.equal(forecast.length,97)
        for (const [i,p] of forecast.entries()) {
            const t = Math.PI*(i-48)/48
            near(p,[150+36*Math.cos(t),2*(36-r)*t-36*Math.sin(t),0])
        }
        for (const i of [96,72,48,24,0]) {
            drag('L',36*Math.PI*(i-48)/48)
            near(place('copy'),forecast[i])
            near(path('record').at(-1),forecast[i])
        }
        if (r === 36) {
            near(forecast[0],forecast.at(-1))
            const record = structuredClone(path('record'))
            drag('M',-125,'refuse')
            near(place('M'),[0,-135,0])
            assert.deepEqual(path('record'),record)
            drag('R',0)
            near(place('copy'),forecast[48])
        }
    }
})

test('a loop crossing has two different lifts and turns for the same pen position', () => {
    const { place, drag } = hoist(page.replace('right = 18','right = 27'))
    const t = 1.895494267033981
    close(Math.sin(t),t/2)
    drag('L',36*t)
    const first = place('copy')
    close(place('M')[1],-135+4.5*t)
    drag('L',-36*t)
    close(place('M')[1],-135-4.5*t)
    near(place('copy'),first)
})

test('cut only the shaft: moving the axle now translates both strands without turning the pen', () => {
    assert.ok(page.includes(shaft))
    const { place, path, drag } = hoist(page.replace(shaft,''))
    const start = place('copy'), guide = structuredClone(path('paper'))
    drag('M',-106)
    near(place('M'),[-9,-106,0])
    near(place('L'),[-36,56,0])
    near(place('R'),[18,2,0])
    near(place('copy'),[start[0],start[1]+80,0])
    assert.deepEqual(path('paper'),guide)
    for (const [name,y] of [['L',-42],['R',50],['M',-135]]) {
        drag(name,y)
        close(place(name)[1],y)
        close(place('L')[1]+place('R')[1],2*(place('M')[1]+135))
        near(path('record').at(-1),place('copy'))
    }
})
