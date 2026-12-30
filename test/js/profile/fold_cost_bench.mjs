import assert from 'node:assert/strict'
import { Text } from '../../../priv/static/vendor/cm6.js'
import { codeCellFoldService, findCells } from '../../../assets/js/editor/plang-mode.js'
import { pressure } from './pressure.mjs'

for (const count of [8, 80, 800]) {
    const doc = Text.of(Array.from({ length: count }, () => ['###', '```', 'fw 1', '```', '###', '']).flat())
    const state = { doc }
    const cells = findCells(doc)
    assert.equal(cells.length, count)
    const viewport = Array.from({ length: 40 }, (_, i) => doc.line(doc.lines - i))
    function paint() {
        let folds = 0
        for (const line of viewport) if (codeCellFoldService(state, line.from, line.to)) folds++
        return folds
    }
    const expected = cells.filter(c => c.open >= viewport.at(-1).number).length
    for (let i = 0; i < 60; i++) assert.equal(paint(), expected)
    const stats = await pressure(250, () => { assert.equal(paint(), expected) })
    console.log(JSON.stringify({ count, lines: viewport.length, ...stats }))
}
