import { compare, skies, scoreURL } from './other_answer_study.mjs'
import { openInquiry, pack, unpack, revise, steps, view } from './sun_inquiry.mjs'
import { namedReadings } from './named_readings.mjs'
import { discern, differentiate } from './discern.mjs'

const id = key => document.getElementById(key)
const positions = Array.from({ length: 13 }, (_, i) => i)
const questions = [
    ['faithful', 'Does Rose end where following every step would take her?'],
    ['winding', 'How many net turns did the sun make?'],
]
const bearings = ['East', 'North', 'West', 'South']
const answer = v => v == null ? 'missing' : typeof v === 'boolean' ? v ? 'Yes' : 'No' : `${v} net`
const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
const node = (tag, value = '') => Object.assign(document.createElement(tag), { textContent: value })
const button = (label, onclick) => Object.assign(node('button', label), { type: 'button', onclick })
const input = key => id(key).value.startsWith('r') ? id(key).value : Number(id(key).value)
const title = key => typeof key === 'number' ? 'Step ' + key : current.page.recipes.find(r => r.id === key).name
let study, current, editing, pick = 'left'

function show(next) {
    const scene = view(next)
    const sameShelf = next.records === study?.records &&
        JSON.stringify(scene.page.recipes) === JSON.stringify(current.page.recipes)
    study = next
    current = scene
    id('status').textContent = ''
    id('back').disabled = !study.cursor
    id('forward').disabled = study.cursor === study.pages.length - 1
    id('revision').textContent = `Revision ${study.cursor + 1} of ${study.pages.length}`
    const { page, data, families, result } = current
    const { conflicts, pairs, unavailable } = result
    id('ask').replaceChildren(...[...questions, ...page.recipes.map(r => [r.id, 'Reading · ' + r.name])].map(([k, title]) => new Option(title, k)))
    id('ask').value = page.ask
    id('scopeSelect').value = page.scope
    id('shutter').value = page.shutter ?? ''
    id('totals').textContent = `${count(conflicts, 'disagreement')} among ${count(pairs, 'matching pair')}`
    const notes = []
    if (unavailable.length) notes.push(`Missing evidence for ${unavailable.length} of ${data.length} stories. Exclusion is not resolution.`)
    notes.push(!pairs ? 'Nothing left to compare. This is not confirmation.' : conflicts ?
        'These readings still allow different answers.' : 'No disagreement here. Keep the readings and change the question.')
    const alone = families.filter(g => g.length === 1).map(g => g[0].label)
    if (alone.length && pairs) notes.push(alone.length === 1 ? `Story ${alone[0]} has no peer to test it against.` : `${alone.length} stories have no peer.`)
    id('finding').textContent = notes.join(' ')
    const { audit } = current
    id('audit').hidden = !audit
    if (audit) {
        const { step, conflicts, pairs, pair } = audit
        id('omission').textContent = `Even knowing every other position: ${count(conflicts, 'disagreement')} in ${count(pairs, 'matching pair')}.`
        id('twin').textContent = pair ? pair.map(r => `${r.label} at ${step}: ${bearings[r.note]} → ${answer(r.answers[page.ask])}`).join(' · ') +
            '. Only this position differs. No rule using just the others can answer both correctly.' :
            'No opposing twin in this collection. That alone does not prove the step unnecessary elsewhere.'
    }
    for (const [key, step] of Object.entries(steps)) {
        const { active, change } = effect(key)
        const next = change.additions.filter(k => Object.hasOwn(steps, k) && discern(data, [...change.given, k], page.ask).pairs).map(k => steps[k])
        const hint = change.lost ? `${change.lost} lost to missing data` : active ? 'Remove glimpse' :
            !change.pairs ? 'No pair would remain' : next.length ? `Then try step ${next.join(' or ')}` : `${change.conflicts} would remain`
        id(key).setAttribute('aria-pressed', String(active))
        id(key).replaceChildren(node('strong', (active ? '✓ ' : '') + 'Step ' + step), node('span', change.separated + ' separated'), node('span', hint))
    }
    showFamilies()
    showPair()
    showReadings()
    if (sameShelf) {
        editing = page.recipes.find(r => r.id === editing?.id)
        preview()
    } else edit(null)
}

function change(patch) {
    try { show(revise(study, patch)) }
    catch (error) { id('error').textContent = error.message }
}

function effect(key) {
    const { data, result } = current
    const active = result.given.includes(key)
    const parent = active ? differentiate(data, result.given.filter(k => k !== key), result.ask) : result
    return { active, change: parent.choices.find(c => c.key === key) }
}

function toggle(key) {
    const { kept } = current.page
    change({ kept: kept.includes(key) ? kept.filter(k => k !== key) : [...kept, key] })
}

function showFamilies() {
    const { page: { family, ask }, data, families } = current
    id('scope').textContent = (family ? `Looking only at ${family.join(', ')}` : `All ${data.length} stories`) +
        ` · ${families.length} ${families.length === 1 ? 'family' : 'families'}`
    id('all').hidden = !family
    id('groups').replaceChildren()
    for (const group of families) {
        const b = button('', () => change({ family: group.map(r => r.label) }))
        b.disabled = group.length < 2 || group.length === data.length
        b.title = group.map(r => r.label + ': ' + answer(r.answers[ask])).join(' · ')
        b.setAttribute('aria-label', b.title)
        for (const r of group) {
            const mark = node('i', r.label)
            if (r.answers[ask] !== group[0].answers[ask]) mark.className = 'other'
            b.append(mark)
        }
        id('groups').append(b)
    }
}

function showPair() {
    const { pair, result, page } = current
    id('key').hidden = !pair
    id('caption').textContent = !pair ? 'No comparable pair' : result.witness ? 'Two stories that disagree' : 'Two stories that agree'
    id('pair').replaceChildren()
    if (!pair) {
        id('witness').textContent = 'Remove a reading, open the shutter or broaden the family.'
        return
    }
    id('witness').textContent = 'Audit the full record. Only kept observations were used to match these stories.'
    const table = node('table')
    const head = table.createTHead().insertRow()
    head.append(node('th', 'Story'))
    for (const i of positions) {
        const th = node('th')
        const b = button(i, () => {
            id(pick).value = i
            pick = pick === 'left' ? 'right' : 'left'
            preview()
        })
        b.setAttribute('aria-label', 'Choose step ' + i)
        th.append(b)
        head.append(th)
    }
    head.append(node('th', 'Answer'))
    const body = table.createTBody()
    for (const row of pair) {
        const line = body.insertRow()
        line.insertCell().textContent = row.label
        row.record.visits.forEach((v, i) => {
            const cell = line.insertCell()
            const covered = row.hidden.includes(i)
            cell.textContent = covered ? '—' : '→↑←↓'[v]
            cell.title = covered ? 'Covered' : `${bearings[v]} · write #${row.record.writes[i]}`
            if ([1, 6, 7, 12].includes(i)) cell.dataset.letter = ''
            if (page.kept.some(k => steps[k] === i)) cell.dataset.kept = ''
            else if (pair.every(r => !r.hidden.includes(i)) && pair[0].record.visits[i] !== pair[1].record.visits[i]) cell.dataset.diff = ''
        })
        line.insertCell().textContent = answer(row.answers[page.ask])
    }
    id('pair').append(table)
}

function showReadings() {
    const { page: { recipes, ask }, book, data, pair } = current
    id('readings').replaceChildren()
    id('send').disabled = !recipes.length
    for (const r of recipes) {
        const line = node('article'), rule = node('div'), actions = node('div')
        rule.className = 'rule'
        actions.className = 'actions'
        const formula = `${title(r.left)} ${r.op} ${title(r.right)}`
        const allowed = book.allowed(r.id, ask)
        const { active, change: delta } = effect(r.id)
        const text = r.id === ask ? 'Current question' : !allowed ? 'Paused · would give away the question' :
            `${delta.separated} separated · ${delta.lost} lost`
        rule.append(node('b', r.name), ' = ' + formula, node('small', `Reads steps ${book.steps(r.id).join(', ')} · ${text}`))
        if (allowed && ask === 'faithful') {
            const valid = data.filter(row => row.seen[r.id] != null)
            const equal = valid.filter(row => row.seen[r.id] === row.answers.faithful)
            rule.append(node('small', valid.length ? `Same answer as Rose’s test in ${equal.length} of ${valid.length} readable stories` : 'No readable stories'))
        }
        if (pair && (allowed || r.id === ask)) rule.append(node('small', pair.map(row => `${row.label}: ${answer(r.id === ask ? row.answers[ask] : row.seen[r.id])}`).join(' · ')))
        const keep = button(active ? '✓ Kept' : 'Keep', () => toggle(r.id))
        keep.disabled = !allowed
        keep.setAttribute('aria-pressed', String(active))
        const askIt = button('Ask', () => change({ ask: r.id }))
        askIt.disabled = ask === r.id
        const remove = button('Delete', () => change({ recipes: recipes.filter(v => v.id !== r.id),
            kept: current.page.kept.filter(k => k !== r.id), ask: ask === r.id ? 'faithful' : ask }))
        remove.disabled = recipes.some(v => v.left === r.id || v.right === r.id)
        if (remove.disabled) remove.title = 'Another reading uses this one.'
        actions.append(keep, askIt, button('Edit', () => { edit(r); id('name').focus() }), remove)
        line.append(rule, actions)
        id('readings').append(line)
    }
}

function edit(r) {
    editing = r
    pick = 'left'
    const recipes = current.page.recipes
    const prior = r ? recipes.slice(0, recipes.indexOf(r)) : recipes
    id('title').textContent = r ? 'Edit a reading' : 'Make a reading'
    id('cancel').hidden = !r
    id('create').textContent = r ? 'Apply edit' : 'Add reading'
    id('name').value = r?.name ?? ''
    id('op').value = r?.op ?? '=='
    for (const key of ['left', 'right']) {
        const choices = [...prior.map(v => v.id), ...positions]
        id(key).replaceChildren(...choices.map(k => new Option(typeof k === 'number' ? title(k) : '· ' + title(k), k)))
        id(key).value = r?.[key] ?? (key === 'left' ? 3 : 9)
    }
    preview()
}

function freshId(recipes) {
    let index = recipes.length + 1
    while (recipes.some(r => r.id === 'r' + index)) index++
    return 'r' + index
}

function draft() {
    const { recipes } = current.page
    const r = { id: editing?.id ?? freshId(recipes), name: id('name').value.trim() || 'Preview',
        op: id('op').value, left: input('left'), right: input('right') }
    return { r, recipes: editing ? recipes.map(item => item === editing ? r : item) : [...recipes, r] }
}

function preview() {
    id('value').textContent = id('error').textContent = ''
    try {
        const { r, recipes } = draft()
        const book = namedReadings(recipes)
        const pair = current.pair?.map(row => {
            const original = study.rows.find(t => t.label === row.label)
            const trial = book.apply(original, { ask: r.id, hidden: row.hidden })
            return `${row.label}: ${answer(trial.answers[r.id])}`
        }) ?? []
        id('value').textContent = [...pair, 'Reads steps ' + book.steps(r.id).join(', ')].join(' · ')
    } catch (error) { id('error').textContent = error.message }
}

function download(name, text) {
    const link = node('a')
    link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function seat(next, origin) {
    const { rows, records } = next
    const sample = rows.filter(r => r.record.sample).length
    const challenge = rows.some(r => r.record.extra)
    const options = []
    if (sample && (sample < rows.length || next.pages.some(p => p.scope === 'sample'))) {
        options.push(new Option(`Original ${sample}`, 'sample'))
    }
    if (challenge && sample || next.pages.some(p => p.scope === 'challenge')) {
        options.push(new Option('With ' + (rows.find(r => r.record.extra)?.label ?? 'challenge') + ' · ' + (sample + Number(challenge)), 'challenge'))
    }
    options.push(new Option(`All ${rows.length}`, 'all'))
    id('scopeSelect').replaceChildren(...options)
    id('source').textContent = `${origin} · ${rows.length} stories · ${records.reduce((n, r) => n + r.capture.total, 0)} events`
    id('save').disabled = id('export').disabled = false
    document.querySelector('main').hidden = false
    show(next)
}

for (const key of Object.keys(steps)) {
    const b = button('', () => toggle(key))
    b.id = key
    id('cards').append(b)
}
for (const step of positions) id('shutter').add(new Option('Hide step ' + step, step))
id('back').onclick = () => show({ ...study, cursor: study.cursor - 1 })
id('forward').onclick = () => show({ ...study, cursor: study.cursor + 1 })
id('clear').onclick = () => change({ family: null, kept: [], ask: 'faithful', shutter: null })
id('all').onclick = () => change({ family: null })
id('scopeSelect').onchange = e => change({ scope: e.target.value, family: null })
id('shutter').onchange = ({ target: { value } }) => change({ shutter: value === '' ? null : value === 'north' ? value : Number(value) })
id('ask').onchange = e => change({ ask: e.target.value })
id('cancel').onclick = () => edit(null)
id('maker').oninput = preview
id('maker').onsubmit = event => {
    event.preventDefault()
    if (!id('name').value.trim()) { id('error').textContent = 'Name this reading first.'; return }
    change({ recipes: draft().recipes })
}
id('example').onclick = async () => {
    try {
        const sample = await (await fetch('./turns.json')).json()
        const recipes = [...current.page.recipes], ids = new Map()
        for (const r of sample) {
            const key = freshId(recipes)
            ids.set(r.id, key)
            recipes.push({ ...r, id: key, left: ids.get(r.left) ?? r.left, right: ids.get(r.right) ?? r.right })
        }
        change({ recipes })
    } catch (error) { id('error').textContent = error.message }
}
id('save').onclick = () => download('sun-inquiry.json', pack(study))
id('export').onclick = () => download('sun.jsonl', study.records.filter((_, i) => current.selected.includes(study.rows[i])).map(r => JSON.stringify(r) + '\n').join(''))
id('send').onclick = () => download('readings.json', JSON.stringify(current.page.recipes, null, 2))
id('open').onclick = () => id('file').click()
id('take').onclick = () => id('recipes').click()
for (const key of ['file', 'recipes']) id(key).onchange = async event => {
    const file = event.target.files[0]
    if (!file) return
    try {
        if (file.size > 12_000_000) throw Error('Expected a small sun study or reading list.')
        const text = await file.text()
        if (key === 'file') seat(unpack(text), 'Replayed')
        else change({ recipes: JSON.parse(text), kept: [], ask: 'faithful' })
    } catch (error) { id('status').textContent = `Not opened: ${error.message}` }
    event.target.value = ''
}
if (location.hash === '#replay') id('status').textContent = 'Open a saved inquiry (.json) or sun records (.jsonl). No world has run.'
else {
    id('open').disabled = true
    try {
        const score = await (await fetch(scoreURL)).text()
        const records = []
        for (const spec of skies()) {
            if (records.length % 4 === 0) {
                id('status').textContent = `Recording story ${records.length + 1} of 64…`
                await new Promise(resolve => requestAnimationFrame(resolve))
            }
            records.push(compare(spec, score).history)
        }
        seat(openInquiry(records), 'Recorded')
    } catch (error) { id('status').textContent = `Not recorded: ${error.message}` }
    id('open').disabled = false
}
