import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compare, skies } from './other_answer_study.mjs'
import { openInquiry, pack, revise, unpack, view } from './sun_inquiry.mjs'

const recipes = JSON.parse(readFileSync(new URL('./turns.json', import.meta.url)))
const records = [...skies()].map(spec => compare(spec).history)
const start = openInquiry(records)
const full = revise(start, { scope: 'all', recipes, kept: ['r7'] })
const tally = ({ result }) => [result.conflicts, result.pairs]

test('a construction made from the actual 64 strokes matches every endpoint without identifying each story', () => {
    assert.equal(start.rows.length, 64)
    const scene = view(full)
    assert.deepEqual(tally(scene), [0, 1056])
    assert.deepEqual(scene.families.map(g => g.length).sort((a, b) => a - b), [24, 40])
    assert.ok(scene.data.every(r => r.seen.r7 === r.answers.faithful))
    assert.deepEqual(tally(view(revise(full, { ask: 'winding' }))), [221, 1056])
    const inverted = recipes.map(r => r.id === 'r7' ? { ...r, op: '!=' } : r)
    const other = view(revise(full, { recipes: inverted }))
    assert.deepEqual(tally(other), [0, 1056])
    assert.ok(other.data.every(r => r.seen.r7 !== r.answers.faithful))
})

test('the seventeenth story breaks a reading; opening the family supplies it with peers', () => {
    const echo = revise(start, { recipes: [{ id: 'r1', name: 'Echo', left: 3, right: 9 }], kept: ['r1'] })
    assert.deepEqual(tally(view(echo)), [0, 56])
    assert.deepEqual(tally(view(revise(echo, { scope: 'challenge' }))), [8, 64])
    assert.deepEqual(tally(view(revise(echo, { scope: 'all' }))), [448, 992])
    const kept = ['early', 'dawn', 'late', 'dusk']
    assert.deepEqual(tally(view(revise(echo, { scope: 'challenge', kept }))), [1, 1])
    assert.deepEqual(tally(view(revise(echo, { scope: 'all', kept }))), [48, 96])
})

test('unavailable recipe and impossibility of a substitute are distinct findings', () => {
    const peers = new Set()
    for (const shutter of [2, 3, 4, 8, 9, 10]) {
        const { result, audit } = view(revise(full, { shutter }))
        assert.equal(result.unavailable.length, 64)
        assert.equal(result.pairs, 0)
        assert.deepEqual([audit.conflicts, audit.pairs], [16, 32])
        const [a, b] = audit.pair
        assert.equal(a.label, 'A')
        assert.deepEqual(a.seen, b.seen)
        assert.notEqual(a.answers.faithful, b.answers.faithful)
        peers.add(b.label)
    }
    assert.equal(peers.size, 6)
    const { result, audit } = view(revise(full, { shutter: 1 }))
    assert.equal(result.unavailable.length, 64)
    assert.equal(audit.conflicts, 0)
    assert.equal(audit.pair, undefined)
})

test('a saved inquiry replays the question, dependencies, family and undo cursor, not computed answers', () => {
    const family = view(full).families[0].map(r => r.label)
    const narrow = revise(full, { ask: 'r1', family, shutter: 'north' })
    const more = revise(narrow, { ask: 'winding' })
    const saved = pack({ ...more, cursor: narrow.cursor })
    const opened = unpack(saved)
    assert.equal(opened.pages.length, 4)
    assert.deepEqual(view(opened).result, view(narrow).result)
    assert.equal(view(opened).data.length, family.length)
    assert.ok(!view(opened).result.given.includes('r7'))
    assert.ok(view(opened).page.kept.includes('r7'))
    const branch = revise(opened, { ask: 'faithful' })
    assert.equal(branch.pages.length, 4)
    assert.ok(view(branch).result.given.includes('r7'))
    assert.equal(view(more).page.ask, 'winding')
    assert.equal(view(full).data.length, 64)
    const raw = unpack(records.slice(0, 17).map(r => JSON.stringify(r)).join('\n'))
    assert.equal(view(raw).data.length, 17)
    assert.deepEqual(view(raw).page.recipes, [])
})

test('invalid page, unreadable history and unknown notebook versions fail before replacement', () => {
    const small = openInquiry(records.slice(0, 2))
    for (const patch of [{ ask: 'lost' }, { scope: 'other' }, { shutter: 13 }, { family: ['A', 'Z'] },
        { kept: ['__proto__'] }, { kept: ['dusk', 'dusk'] }, { recipes: [recipes[2]] }]) {
        assert.throws(() => revise(small, patch))
    }
    const saved = JSON.parse(pack(small))
    for (const patch of [{ format: 'unknown' }, { cursor: 1 }, { pages: [] }, { records: [records[0], records[0]] },
        { pages: [...saved.pages, { ...saved.pages[0], ask: 'r15' }] }]) {
        assert.throws(() => unpack(JSON.stringify({ ...saved, ...patch })))
    }
    assert.equal(small.pages.length, 1)
})
