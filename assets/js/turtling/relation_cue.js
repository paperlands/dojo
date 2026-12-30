import { AUTHORED, bindWorld, relationSpans } from './laws/authored.js'
import { projection } from './reading_figure.js'
import { worldTransform } from './frame_tree.js'

export function selectRelations(laws, scopes, provenance, callerMask, intent) {
    const pins = new Set(), relations = []
    if (!callerMask && !intent?.hasBindings) return { pins, relations }
    const owned = new Set(scopes)
    for (const law of laws.active()) {
        if (!owned.has(law.scope)) continue
        const line = law.owner?.line
        const cue = law.feature === 'affine' && law.cue
        if (cue) {
            if (cue.tagSpace !== provenance || !(cue.tag > 0) || callerMask?.[cue.tag] !== 1) continue
        } else if (!intent?.hasBindings || !intent.coveredLines.has(line)) continue

        const { sections, references } = law.expression ?? {}
        const selected = intent.terms?.get(line)
        const parts = sections && (selected ? selected.map(i => sections[i]).filter(Boolean) : [sections.at(-1)])
        const ids = parts?.flatMap(({ first, end }) => references.slice(first, end)) ?? law.endpoints
        for (const id of ids) pins.add(id)
        const vectors = parts?.flatMap(part => part.vectors)
        const witnesses = selected && law.feature === 'affine' && law.witnesses
            ? parts?.filter(({ first, end }) => end === first + 1 && law.witnesses.includes(references[first]))
                .map(({ first }) => references[first])
            : null
        if (vectors?.length || witnesses?.length || law.kind === 'length' || law.feature === 'coordinate')
            relations.push({ law, vectors, witnesses, whole: !selected })
    }
    return { pins, relations }
}

function shareWitnesses(law, statements, siblings, beads) {
    const { tagSpace, tag } = law.cue
    if (tagSpace.overflowed) return
    for (let branch = tag; branch; branch = tagSpace.parentOf(branch)) {
        if (!statements.has(tagSpace.ownLineOf(branch))) continue
        const parent = tagSpace.parentOf(branch)
        let seen = siblings.get(parent)
        if (!seen) siblings.set(parent, seen = new Map())
        for (const id of law.witnesses) {
            if (!law.endpoints.includes(id)) continue
            const first = seen.get(id)
            if (first === undefined) seen.set(id, branch)
            else if (first !== branch) beads.add(id)
        }
    }
}

export function relationCues(relations, scheduler, time, statements) {
    if (!relations.length) return { spans: [] }
    const poses = new Map()
    const ctx = bindWorld(id => {
        const point = scheduler.registry.get(id)
        return point && !point.error && !point.unresolved ? point : null
    }, {
        live(point) {
            if (!poses.has(point)) poses.set(point, scheduler.poseAt(point, time))
            return poses.get(point)
        },
        placement: point => worldTransform(point, time),
    })
    const spans = [], guides = [], beads = new Set()
    const siblings = statements?.size > 1 ? new Map() : null
    for (const { law, vectors, witnesses, whole } of relations) {
        if (witnesses?.length) {
            if (AUTHORED.affine.measure(law, ctx).status !== 'valid') continue
            for (const id of witnesses) beads.add(id)
            if (!vectors.length) continue
        }
        if (law.feature === 'coordinate') {
            if (law.expression?.op && law.expression.op !== '=') continue
            if (AUTHORED.coordinate.measure(law, ctx).status !== 'valid') continue
            const drop = projection(ctx.worldOf(law.endpoints[0]), law.axis)
            guides.push(drop)
            spans.push({ from: [0, 0, 0], to: drop.to, directed: true })
            continue
        }
        const lines = relationSpans(law, ctx, vectors)
        if (!lines.length) continue
        spans.push(...lines)
        if (siblings && whole && law.cue && law.witnesses?.length)
            shareWitnesses(law, statements, siblings, beads)
        if (vectors?.length === 1 && lines.length === 1) {
            const { factor, index } = vectors[0]
            if (factor > 0 && factor < 1)
                guides.push({ from: lines[0].to, to: ctx.worldOf(law.expression.references[index]) })
        }
    }
    if (!beads.size) return { spans, guides }
    const anchors = Array.from(beads, id => ({ kind: 'bead', position: ctx.worldOf(id) }))
    return { spans, guides, anchors }
}
