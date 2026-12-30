import { check } from './other_answer_study.mjs'
import { namedReadings, glimpses as steps } from './named_readings.mjs'
import { discern, differentiate } from './discern.mjs'

export { steps }
const base = ['letters', 'poses', 'steps']
const format = 'sun-inquiry/1'
const requireValid = (ok, message) => { if (!ok) throw Error(message) }
const inScope = (row, scope) => scope === 'all' || row.record.sample || scope === 'challenge' && row.record.extra
const distinct = list => Array.isArray(list) && new Set(list).size === list.length

function pageOf(rows, { recipes, ask, kept, scope, family, shutter }) {
    const book = namedReadings(recipes)
    const names = new Set(book.recipes.map(r => r.id))
    requireValid(['faithful', 'winding'].includes(ask) || names.has(ask), 'Unknown question')
    requireValid(distinct(kept) && kept.every(k => typeof k === 'string' && (Object.hasOwn(steps, k) || names.has(k))), 'Unknown reading')
    requireValid(['sample', 'challenge', 'all'].includes(scope), 'Unknown collection')
    requireValid(shutter === null || shutter === 'north' || Number.isInteger(shutter) && shutter >= 0 && shutter <= 12, 'Unknown shutter')
    const included = rows.filter(row => inScope(row, scope))
    requireValid(included.length, 'No stories in this collection')
    requireValid(family === null || distinct(family) && family.length >= 2 && family.every(id => included.some(r => r.label === id)), 'Unknown family')
    return { recipes: book.recipes, ask, kept: [...kept], scope, family, shutter }
}

export function openInquiry(records, saved) {
    requireValid(Array.isArray(records) && records.length && records.length <= 64, 'Expected 1–64 sun histories')
    const trials = records.flatMap(check)
    requireValid(distinct(trials.map(row => row.label)), 'Repeated story; use distinct histories')
    const rows = trials.map((row, i) => ({ ...row, label: (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + i % 26) }))
    const fresh = { recipes: [], ask: 'faithful', kept: [], scope: rows.some(r => r.record.sample) ? 'sample' : 'all', family: null, shutter: null }
    const pages = saved?.pages ?? [fresh]
    const cursor = saved?.cursor ?? 0
    requireValid(!saved || saved.format === format && Array.isArray(saved.pages) && Number.isInteger(saved.cursor), 'Unknown notebook format')
    requireValid(Array.isArray(pages) && pages.length <= 128 && Number.isInteger(cursor) && cursor >= 0 && cursor < pages.length, 'Invalid notebook history')
    return { rows, records, cursor, pages: pages.map(page => pageOf(rows, page)) }
}

export function unpack(text) {
    const lines = text.trim().split(/\r?\n/)
    const first = JSON.parse(lines[0])
    if (lines.length === 1 && first.format) return openInquiry(first.records, first)
    const study = openInquiry(lines.map(line => JSON.parse(line)))
    study.pages[0].scope = 'all'
    return study
}

export const pack = ({ records, pages, cursor }) => JSON.stringify({ format, records, pages, cursor })

export function revise(study, changes) {
    const page = pageOf(study.rows, { ...study.pages[study.cursor], ...changes })
    if (JSON.stringify(page) === JSON.stringify(study.pages[study.cursor])) return study
    const pages = [...study.pages.slice(0, study.cursor + 1), page].slice(-128)
    return { ...study, pages, cursor: pages.length - 1 }
}

function omit(data, book, ask, step, originals) {
    const rows = data.map(({ label }) => {
        const row = originals.find(r => r.label === label)
        const value = book.apply(row, { ask }).answers[ask]
        const rest = row.record.visits.filter((_, i) => i !== step)
        return { label, seen: { rest }, answers: { [ask]: value }, note: row.record.visits[step] }
    })
    const anchor = originals.find(r => r.record.visits.every((v, i) => v === i % 4))
    const first = rows.find(r => r.label === anchor?.label)
    const twin = first && rows.find(r => r.answers[ask] !== first.answers[ask] &&
        r.seen.rest.every((v, i) => v === first.seen.rest[i]))
    const result = discern(rows, ['rest'], ask)
    const pair = twin ? [first, twin] : result.witness?.map(w => rows.find(r => r.label === w.label))
    return { step, pairs: result.pairs, conflicts: result.conflicts, pair }
}
export function view(study) {
    const page = study.pages[study.cursor]
    const { ask, kept, scope, family, shutter } = page
    const book = namedReadings(page.recipes)
    const selected = study.rows.filter(row => inScope(row, scope))
    const data = selected.filter(row => !family || family.includes(row.label)).map(row => {
        const hidden = shutter === 'north' ? row.seen.dusk === 1 ? [9] : [] : shutter === null ? [] : [shutter]
        return { ...book.apply(row, { ask, hidden }), hidden }
    })
    const given = [...base, ...kept.filter(k => book.allowed(k, ask))]
    const result = differentiate(data, given, ask)
    const groups = new Map()
    for (const row of data) {
        if (result.unavailable.some(u => u.label === row.label)) continue
        const key = JSON.stringify(given.map(k => row.seen[k]))
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(row)
    }
    const families = [...groups.values()]
    const pair = result.witness?.map(w => data.find(r => r.label === w.label)) ?? families.find(g => g.length > 1)?.slice(0, 2)
    const audit = Number.isInteger(shutter) ? omit(data, book, ask, shutter, study.rows) : null
    return { page, book, selected, data, result, families, pair, audit }
}
