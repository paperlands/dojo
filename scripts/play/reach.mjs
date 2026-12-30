import { readFileSync } from 'node:fs'
import { freePoint } from '../../assets/js/turtling/laws/batch.js'
import { buildWorld, drive, fork, worldOf } from '../../test/js/laws/harness.mjs'
import { project } from '../../test/js/laws/projection_ref.mjs'
import { nearestWindow } from '../../assets/js/turtling/laws/meet.js'

const show = p => '(' + p.map(n => +n.toFixed(5)).join(', ') + ')'

const rung = name => new URL(`./rungs/${name}.plang`, import.meta.url)

function expect(result, kind) {
    if (result.kind !== kind) throw Error(result.reason ?? `Expected ${kind}`)
    return result
}

function play(mode, file, anchor = 'A', ...args) {
    file ??= rung(mode === '--windows' ? 'four-clicks' : mode === '--price' ? 'which-end' : 'two-roads')
    const s = buildWorld()
    const host = s.hotSwapChild('study', fork('study', readFileSync(file, 'utf8')))
    drive(s)
    if (!s.done || host.error || host.unresolved || s.errors.length) {
        throw Error(host.error?.message ?? host.unresolved?.reason ?? 'The program did not settle')
    }
    const laws = s.laws.active()
    const ids = new Set(laws.flatMap(law => law.endpoints))
    const frames = [...host.children.values()].filter(f => ids.has(f.id))
    const a = host.children.get(anchor)
    if (frames.length !== ids.size || !frames.every(freePoint) || !ids.has(a?.id)) throw Error('Expected settled siblings')
    const positions = new Map(frames.map(f => [f.id, worldOf(f)]))
    const draw = pose => frames.map(f => f.name + '=' + show(pose.get(f.id))).join('  ')
    const movable = new Set(ids)
    if (mode === '--windows') {
        const view = expect(project(a.id, laws, { positions, movable }), 'projection')
        const rail = expect(view.windows(), 'windows')
        const { axis, intervals, base } = rail
        const places = intervals.map(([lo, hi]) => lo === hi ? `{${lo}}` : `[${lo}, ${hi}]`)
        console.log(`${anchor}.${'xyz'[axis]}: ${places.join(' ∪ ') || 'empty'}`)
        const asks = args.length ? args.map(Number) : intervals.map(([lo, hi]) => Math.max(lo, Math.min(0, hi)))
        for (const x of asks) {
            const wish = [...base]
            wish[axis] = x
            const at = nearestWindow(rail, wish)
            if (!at) throw Error(`No reachable window for request ${x}`)
            const answer = expect(expect(view.at(at), 'fibre').lift(), 'witness')
            console.log(`Ask ${x}:`, draw(answer.positions))
        }
        return
    }
    const [tip = 'B', ...coords] = args
    const b = host.children.get(tip)
    if (a === b || !ids.has(b?.id)) throw Error('Expected distinct ends')
    movable.delete(a.id)
    const picture = positions => expect(project(b.id, laws, { positions, movable }), 'projection')
    const view = picture(positions)
    const reach = view.reach(a.id)
    if (!reach) throw Error('No two-end reduction for this question')
    if (mode === '--walk') {
        const [first, last] = coords.length ? coords.map(Number) : [10, 9]
        if (coords.length && coords.length !== 2) throw Error('Expected file anchor tip intermediate final')
        const start = expect(view.rail(), 'rail')
        const step = expect(start.quote(first), 'quote')
        const direct = expect(start.quote(last), 'quote')
        const bent = expect(picture(step.positions).rail(), 'rail')
        const next = expect(bent.quote(last), 'quote')
        console.log(`${file} (hold ${anchor}, move ${tip})`)
        console.log(`  Direct to ${last}: ${direct.bends.toFixed(6)}`)
        console.log(`  To ${first}: ${step.bends.toFixed(6)}. From there to ${last}: ${next.bends.toFixed(6)}.`)
        return
    }
    if (mode === '--price') {
        const [wish, weight] = coords.length ? coords.map(Number) : [4, 2.5]
        if (coords.length && coords.length !== 2) throw Error('Expected file anchor tip wish weight')
        const rail = expect(view.rail(), 'rail')
        const answer = expect(rail.choose(wish, weight), 'priced')
        console.log(`Hold ${anchor}. Ask for ${tip} at distance ${wish}; tip weight ${weight}. Reach [${rail.min}, ${rail.max}].`)
        console.log(`Elbow cost at positive t: ${rail.c} − (${rail.m})t − (${rail.n})/t`)
        if (rail.min === 0) console.log('At coincidence:', rail.folded)
        for (const choice of answer.choices) {
            const [t, bends, penalty, total] = [choice.t, choice.bends, choice.penalty, choice.total].map(n => +n.toFixed(6))
            console.log(`t=${t}: elbows ${bends} + tip ${penalty} = ${total}   ${draw(choice.positions)}`)
        }
        return
    }
    const wish = coords.length ? coords.map(Number) : [6, 0, 0]
    if (wish.length !== 3 || !wish.every(Number.isFinite)) throw Error('Expected file anchor tip x y z')
    console.log(`Hold ${anchor} at ${show(positions.get(a.id))}. Ask for ${tip} at ${show(wish)}.`)
    console.log(`Linkage reach before endpoint cuts: [${reach.min}, ${reach.max}]`)
    const section = expect(view.near(wish), 'fibre')
    for (const dz of [1, -1]) {
        const prefer = new Map(frames.map(({ id }) => {
            const [x, y, z] = positions.get(id)
            return [id, [x, y, z + dz]]
        }))
        const answer = expect(section.lift(prefer), 'witness')
        console.log(dz > 0 ? 'Prefer +z:' : 'Prefer −z:', draw(answer.positions))
    }
}

const mode = ['--price', '--walk', '--windows'].includes(process.argv[2]) ? process.argv[2] : null
try {
    if (mode === '--walk' && process.argv.length === 3) {
        for (const name of ['first-fan', 'second-fan']) play(mode, rung(name))
    } else play(mode, ...process.argv.slice(mode ? 3 : 2))
}
catch (error) { console.error(error.message); process.exitCode = 1 }
