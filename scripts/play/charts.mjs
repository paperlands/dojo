import { readFileSync } from 'node:fs'
import { relationship } from '../../assets/js/turtling/laws/section.js'
import { captureProgram, pullback } from '../../test/js/laws/pullback.mjs'
import { reciprocalCharts } from '../../test/js/laws/charts.mjs'

const definitions = readFileSync(new URL('./charts.plang', import.meta.url), 'utf8')
const chart = expr => captureProgram(`${definitions}\nfn flight(t) ${expr}`, 'flight', 3)
const show = ({ chart, input, place }) => `${chart}=${input} → (${place.join(', ')})`

function local(hit, chart) {
    if (hit.visits) return hit.visits.map(v => show({ chart, ...v })).join('; ') || 'none'
    if (hit.kind === 'finite') return `${hit.count} visits (unnamed)`
    if (hit.kind !== 'family') return 'unresolved'
    if (!hit.except) return `all except ${hit.exceptCount} unnamed inputs`
    return hit.except.length ? `all except ${hit.except.join(', ')}` : 'all'
}

function play(equation = 'p.y = 0', left = 'q(t)', right = 'alt(t)') {
    const gate = relationship(`def gate p do\n  let ${equation}\nend`)
    const u = chart(left), v = chart(right)
    console.log(`Gate: ${equation}   Overlap: u·v = 1`)
    console.log(`u: ${left}   ${local(pullback(gate, [null], u), 'u')}`)
    console.log(`v: ${right}   ${local(pullback(gate, [null], v), 'v')}`)
    const world = reciprocalCharts(u, v)
    if (world.kind === 'incompatible') {
        const where = world.witness ? ` at u=${world.witness}` : ''
        return console.log(`Cannot glue: ${world.axis ?? world.reason} differs on the overlap${where}.`)
    }
    if (world.kind !== 'charts') return console.log('Overlap unresolved.')
    const hit = world.pullback(gate, [null])
    if (hit.kind === 'unresolved') return console.log('Gate unresolved.')
    if (hit.kind === 'finite') console.log(`Distinct visits: ${hit.count}`)
    console.log(`Glued: [u] ${local(hit.affine, 'u')}; ${hit.seam ? show(hit.seam) : 'v=0 absent'}`)
}

try { play(...process.argv.slice(2)) }
catch (error) { console.error(error.message); process.exitCode = 1 }
