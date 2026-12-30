import { at, buildWorld, fork, worldOf } from '../../../test/js/laws/harness.mjs'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/turtling/walk_cursor.js'

export function unstartedWalk(code) {
    const s = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const walker = s.hotSwapChild('walker',fork('walker',code),{fresh:true,deferStart:true})
    return { s, walker }
}

export function paper(code, { pointer = false } = {}) {
    const s = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const hand = pointer ? s.ambients.mount('pointer', { spatial: true }) : null
    hand?.update(false)
    const source = { docId: 'paper', sourceRev: 1 }
    const page = { ...fork('host', code), source }
    const host = s.hotSwapChild('host', page)
    const index = indexWalkCursor(page.code.ast)
    const rows = code.split('\n')
    const point = name => host.children.get(name)
    const observe = query => createSeatCueObserver(s, 'host', source, resolveSelection(index, query))

    function select(phrase, part) {
        const matches = rows.flatMap((text,i) => text.includes(phrase) ? [i+1] : [])
        if (matches.length !== 1) throw Error(`Expected one line for ${phrase}`)
        const [line] = matches, text = rows[line-1]
        const column = part && text.indexOf(part)
        if (column === -1) throw Error(`Missing term: ${part}`)
        const observer = observe(part ? { line, text, column, endColumn: column + part.length } : line)
        return { line, text: text.trim(), read: observer.read }
    }

    function mark(name) {
        const m = [...host.sheet.marks.values()].find(m => m.name === name)
        const observer = observe(m.tagSpace.ownLineOf(m.tag))
        if (observer.read()?.provenance !== m.tagSpace) throw Error(`Retired mark: ${name}`)
        const inputs = s.readouts.framesOf(s.bindings.readoutId(host, name))
        return { observer, inputs: new Set(inputs.map(f => f.id)) }
    }

    function settle(t = 0) {
        for (let i = 0; i < 32; i++) {
            s.tick(t)
            for (const f of s.registry.values()) f.channel.drain()
            if (s.isSettledThrough(t)) break
        }
        if (s.errors.length || !s.isSettledThrough(t) || [...s.registry.values()].some(f => f.unresolved)) {
            throw Error(s.errors[0]?.message ?? 'The paper could not settle')
        }
    }

    function pull(name, x, y, { drag = true } = {}) {
        const f = point(name)
        const move = s.requestMotion(f, at(x,y), s.motionRevision, 'world', { drag })
        if (move.kind !== 'accept') throw Error(move.message ?? move.kind)
        settle()
        if (Math.hypot(...worldOf(f).map((v,i) => v - [x,y,0][i])) > 1e-8) throw Error(`Missed ${name}`)
    }

    settle()
    return { s, host, hand, ast:page.code.ast, point, select, observe, mark, pull, settle }
}

export function carries({cue}, reading) {
    return cue?.tagSpace === reading?.provenance && reading?.matchMask?.[cue?.tag] === 1
}
