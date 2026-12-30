import assert from 'node:assert/strict'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { inventory } from '../../../assets/js/turtling/profile/observatory_model.js'
import { at, worldOf } from '../laws/harness.mjs'
import { stage } from './frontier.mjs'

const source = 'let A\nlet B=(A.x+1,3,0)\nlet V=[80,B.x,0]\nwait 2'

export function drawing(score = source, { record = true, capacity, local } = {}) {
    const turtle = stage(score, { clock: () => 0 })
    const { scheduler, actor } = turtle
    const scene = new Group(), materials = createMaterialCache()
    const view = createCompositor(scheduler, {
        scene, materials, camera: { position: new Vector3(0, 0, 1000) },
        requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText() { throw Error("unexpected label") } })
    const trace = record && startObservatory(turtle, { now: () => 0, capacity, local })
    function dispose() {
        if (record) trace.stop()
        view.dispose()
        materials.dispose()
    }
    return { turtle, scheduler, actor, scene, view, trace, dispose }
}

export function journey({ xs = [2, 3, 2], each = false, after = [], look = false, retire = false, record = true, capacity } = {}) {
    const { turtle, scheduler, actor, scene, view, trace, dispose } = drawing(source, { record, capacity })
    const cuts = []
    let first
    function sample(action) {
        const lines = []
        scene.traverse(object => {
            if (object.geometry?.attributes?.instanceEnd) lines.push(object)
        })
        assert.ok(lines.length <= 1)
        const [line] = lines
        first ??= line
        const end = line?.geometry.attributes.instanceEnd
        const mark = actor.sheet.marks.get('vector:V')
        cuts.push({ action, x: worldOf(actor.children.get('B'))[0], sheet: mark?.to[1] ?? null,
            line: end?.getY(0) ?? null, original: line != null && line === first,
            through: record ? trace.read().total : null })
    }
    try {
        view.seekTo(500)
        sample('initial')
        const a = actor.children.get('A')
        for (const [index, x] of xs.entries()) {
            assert.equal(scheduler.requestMotion(a, at(x), scheduler.motionRevision).kind, 'accept')
            sample('A.x=' + x)
            if (each || after.includes(index + 1)) {
                scheduler.tick(500)
                sample('tick')
            }
        }
        if (retire) scheduler.removeChild('main')
        else {
            if (!each) scheduler.tick(500)
            sample('settled')
            if (record) inventory(turtle)
            sample('inspect')
            if (look) view.vectorNames()
            else view.flush()
            sample(look ? 'ask' : 'flush')
            view.flush()
            sample('repeat')
            scheduler.readouts.release(actor.id)
            sample('withdraw')
            view.flush()
            sample('remove')
        }
        if (record) trace.stop()
        return { xs, cuts, capture: record ? trace.read() : null }
    } finally {
        dispose()
    }
}

export function crossings({ events, gaps }) {
    assert.deepEqual(gaps, [], 'cannot draw a complete journey from partial evidence')
    const pending = new Map(), marks = new Map()
    for (const e of events) {
        const { from, to, about } = e.roles ?? {}
        if (to?.obligation) pending.set(to.obligation, { id: to.obligation, queue: e.seq, decisions: [] })
        if (from?.obligation) {
            const row = pending.get(from.obligation)
            assert.ok(row, 'missing queue origin')
            row.decisions.push([e.seq, e.stage, e.status])
        }
        if (e.stage === 'mark' && about?.obligation) {
            const row = pending.get(about.obligation)
            assert.ok(row, 'missing queue origin')
            assert.ok(!row.mark, 'expected at most one V per movement')
            row.mark = to.mark
            marks.set(row.mark, row)
        }
        if (to?.entry && marks.has(from?.mark)) {
            const row = marks.get(from.mark)
            assert.ok(!row.entry, 'expected a single reconciliation for this mark')
            row.entry = to.entry
            row.applied = e.seq
            row.status = e.status
        }
    }
    return [...pending.values()]
}
