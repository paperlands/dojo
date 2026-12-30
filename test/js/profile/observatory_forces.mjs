import assert from 'node:assert/strict'
import { crossings, journey } from './force_journey.mjs'

const runs = { together: journey(), separate: journey({ each: true }), question: journey({ look: true }) }
const cut = (run, action) => run.cuts.find(c => c.action === action)
const paper = '#faf7ee', ink = '#202e36', muted = '#576765', teal = '#00675f', red = '#a53e23', rule = '#cbcabb'
const label = (x, y, value, size = 16, color = ink, anchor = 'start', face = 'sans-serif') =>
    `<text x="${x}" y="${y}" font-family="${face === 'monospace' ? 'Adwaita Mono, DejaVu Sans Mono, monospace' : face}" font-size="${size}" fill="${color}" text-anchor="${anchor}">${value}</text>`
const code = (x, y, value, color = muted, size = 15) => label(x, y, value, size, color, 'middle', 'monospace')
const path = (d, color = rule, width = 1, dash = '') =>
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"${dash && ` stroke-dasharray="${dash}"`}/>`
const ring = (x, y, r, color) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${paper}" stroke="${color}" stroke-width="2"/>`

function plate(run, top, title) {
    const rows = crossings(run.capture)
    assert.equal(rows.length, run.xs.length)
    const applied = rows.filter(row => row.entry)
    assert.equal(applied.length, 1)
    const [seen] = applied
    assert.ok(cut(run, 'flush').original)
    const out = [path(`M52 ${top}H1108`), label(54, top + 39, title, 26, ink, 'start', 'serif')]
    for (const [x, name] of [[98, 'A.x'], [240, 'OBLIGATION'], [453, 'DECISION'], [663, 'SHEET'], [943, 'SCENE ENTRY']])
        out.push(code(x, top + 77, name, muted, 14))
    const centre = top + 177
    rows.forEach((row, i) => {
        const y = centre + (i - 1) * 58
        const [, action, status] = row.decisions.at(-1)
        const color = row.entry ? teal : red
        const decision = action + ': ' + status
        out.push(code(98, y + 6, run.xs[i], ink, 21), path(`M121 ${y}H215 M265 ${y}H360`, color, 1.6),
            ring(240, y, 21, color), code(240, y + 5, row.id, color, 16), code(453, y + 5, decision, color, 16))
        if (!row.mark) {
            out.push(path(`M547 ${y}h25m0 -7v14`, red, 2))
            return
        }
        out.push(path(`M547 ${y}H629`, color, 2, '4 5'), path(`M663 ${y - 22}l31 22 -31 22 -31 -22Z`, color, 2),
            code(663, y + 5, row.mark, color, 16))
        if (row.entry) out.push(path(`M694 ${y} C792 ${y} 808 ${centre} 903 ${centre}`, teal, 3))
        else out.push(path(`M694 ${y}h38m0 -7v14`, red, 2), label(746, y + 5, 'not applied', 15, red))
    })
    out.push(ring(943, centre, 40, teal), ring(943, centre, 31, teal), code(943, centre + 6, seen.entry, teal, 19),
        code(1042, centre + 6, 'y = ' + cut(run, 'flush').line, ink, 19),
        code(943, centre + 68, seen.status + ' · same line', muted))
    return out.join('\n')
}

function diagram() {
    const { together, separate, question } = runs
    const lines = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="1160" height="1120" viewBox="0 0 1160 1120" role="img" aria-labelledby="title desc">',
        '<title id="title">What survives a return?</title>',
        '<desc id="desc">Two runs of one score. Rows follow requests in order. A dotted line denotes a mark observed during that obligation. The solid curve follows that same mark to the scene entry. The final chart compares sheet and line endpoints.</desc>',
        `<rect width="1160" height="1120" fill="${paper}"/>`,
        label(54, 48, 'DOJO    /    OBSERVATORY      +      FORCE STUDY     01', 16, teal, 'start', 'monospace'),
        label(1105, 48, 'LOGICAL TIME   500 ms', 16, teal, 'end', 'monospace'),
        label(52, 112, 'What survives a return?', 52, ink, 'start', 'serif'),
        label(54, 151, 'let A  ·  let B = (A.x + 1, 3, 0)  ·  let V = [80, B.x, 0]  ·  wait 2', 19, ink, 'start', 'monospace'),
        plate(together, 182, 'I.    Move three times, then tick once.  Flush once.'),
        plate(separate, 466, 'II.   Tick after each move.  Flush once.'),
        path('M52 750H1108'),
        label(54, 784, 'III.  Can a question move the line?', 26, ink, 'start', 'serif'),
        label(54, 815, 'After the single tick, compare two ways of looking. Read the line directly from its geometry.', 17, muted),
    ]
    const columns = [['tick', question, 'settled'], ['inventory', question, 'inspect'], ['vectorNames()', question, 'ask'],
        ['flush', question, 'repeat'], ['withdraw', question, 'withdraw'], ['flush', question, 'remove']]
    lines.push(code(112, 904, 'sheet y', red), code(112, 945, 'line y', teal))
    columns.forEach(([name, run, key], i) => {
        const x = 240 + i * 156, { sheet, line } = cut(run, key)
        lines.push(code(x, 863, name), code(x, 904, sheet ?? '—', red, 21), code(x, 945, line ?? '—', teal, 21))
        if (i) lines.push(path(`M${x - 78} 845v113`))
    })
    lines.push(path('M52 981H1108'), path('M56 1015h47', teal, 3), label(118, 1021, 'Same mark applied', 16),
        path('M340 1015h47', muted, 2, '4 5'), label(402, 1021, 'Observed in this scope', 16),
        path('M670 1015h47m0 -7v14', red, 2), label(732, 1021, 'No further crossing in this run', 16),
        label(54, 1065, 'Read each row as a relationship, not elapsed time. IDs restart in each run. The scene is not a screen capture.', 16, muted),
        label(54, 1094, 'Each run keeps its original line through the update. A dash means the mark or line was checked and absent.', 16, muted), '</svg>')
    return lines.join('\n')
}

if (process.argv.includes('--json')) console.log(JSON.stringify(runs))
else console.log(diagram())
