import { meetAll, meet, sectionsOf, circle, copyLocus, dofOf, nearest, finiteChoices, conicSamples, centralSection, basisOf, ringOf, circleSamples, sphere as sphereSet, point as pointSet } from "./meet.js"
import { unionBounds } from "./fit.js"
import { sub, dot, len, unit, finite3, directionBetween } from "./vec3.js"
import { openAngle, coneLateral } from "./cone.js"
import { boundTerm, prescribedPoint, placementPoint } from "./authored.js"
import { hasBody } from "./batch.js"

function rankOf(normals) {
    const basis = []
    for (const n of normals) {
        let v = [...n]
        for (const b of basis) { const d = dot(v, b); v = [v[0] - d * b[0], v[1] - d * b[1], v[2] - d * b[2]] }
        const u = unit(v, 1e-9)
        if (u) basis.push(u)
    }
    return basis.length
}

export function stateOf({ at = null, headed = false, exposed = true, isPlace = true,
    error = null, unresolved = null, unavailable = [], constraints = [], domain = null } = {}) {
    const known = finite3(at)

    const role = headed ? 'headed' : 'point'

    let refusal = unavailable.length > 0
        ? { kind: unavailable.every((u) => u.reason === 'unreadable') ? 'unreadable' : 'unsupported',
            unavailable: unavailable.map((u) => ({ feature: u.feature, reason: u.reason })) }
        : null

    let status = (!known || error) ? 'unresolved'
        : (unresolved || refusal || !exposed || !isPlace) ? 'previous'
            : 'accepted'

    const distanceFrom = (c) => c.set?.kind === 'sphere'
        ? { other: [...c.set.center], radius: c.set.radius, held: c.otherHeld === true }
        : c.set?.kind === 'point'
            ? { other: [...c.set.at], radius: 0, held: c.otherHeld === true }
            : null
    const distances = constraints
        .filter((c) => c.feature === 'distance')
        .map(distanceFrom)
        .filter(Boolean)
    const placed = constraints.some(c => c.pinned) || prescribedPoint(constraints) !== null
    const pinned = placed || distances.some((d) => d.radius === 0 && d.held)
    const coincident = distances.some((d) => d.radius === 0 && !d.held)

    const coordinates = constraints
        .filter((c) => c.feature === 'coordinate' && c.set)
        .map((c) => c.set.kind === 'plane'
            ? { axis: c.axis, value: c.value, plane: { point: [...c.set.point], normal: [...c.set.normal] } }
            : { axis: c.axis, op: c.op, value: c.value })

    const cones = constraints
        .filter((c) => c.feature === 'tilt' && c.set?.kind === 'cone')
        .map((c) => ({ apex: [...c.set.apex], axis: [...c.set.axis], halfAngle: c.set.halfAngle }))
    const truth = { pinned, coincident, distances, coordinates, cones }
    const spans = constraints.flatMap((c) => c.spans ?? [])
    if (spans.length) truth.lengthSpans = spans

    const linked = constraints.some(c => c.feature === 'affine' && !c.set)
    const resolved = pinned || status !== 'accepted' || role === 'headed' ? [] : distances
        .filter(d => d.radius > 0 && (!linked || d.held))
        .map((d) => ({
            normal: directionBetween(d.other, at) ?? [1, 0, 0],
            locus: { kind: 'sphere', center: [...d.other], radius: d.radius },
        }))
    const normals = resolved.map((r) => r.normal)
    const coupled = coincident && !pinned
    let dof = !known || role === 'headed' || status !== 'accepted' ? 0
        : pinned ? 0
            : coupled ? 0
                : Math.max(0, 3 - rankOf(normals))

    const pointLocus = !known ? null
        : pinned
            ? (placed ? { kind: 'point', at: [...at] }
                : { kind: 'point', at: [...distances.find((d) => d.radius === 0 && d.held).other] })
            : (resolved.length === 1 ? resolved[0].locus : null)

    const sets = constraints.filter(c => !(linked && c.feature === 'distance' && !c.otherHeld && c.set?.kind === 'sphere'))
        .map(c => c.set).filter(Boolean)
    let locus = pointLocus
    if (status === 'accepted' && !pinned && (sets.length > 0 || domain && domain.kind !== 'space')) {
        const met = domain ?? meetAll(sets)
        truth.locus = copyLocus(met)
        if (truth.locus?.kind === 'points') {
            const roots = finiteChoices(truth.locus.at)
            truth.locus = roots.length ? { ...truth.locus, at: roots } : null
        }
        if (!truth.locus) {
            const problem = met.kind === 'points' ? 'unresolved' : met.kind
            truth.problem = problem
            refusal = { kind: problem }
            status = problem === 'empty' ? 'unresolved' : 'previous'
            dof = problem === 'empty' ? 0 : null
            locus = null
        } else if (role === 'point') {
            locus = truth.locus
            dof = dofOf(locus)
            if (locus.kind === 'points' && locus.at.length > 1) truth.choices = locus.at.map(p => [...p])
        }
    }
    const choices = truth.choices ?? []
    const held = finite3(at) ? [...distances.map((d) => [d.other, at]),
        ...spans.map(([other]) => [other, at]),
        ...constraints.flatMap((c) => c.spokes ?? []).map((target) => [target, at]),
        ...(locus?.foci ?? []).map((focus) => [focus, at])] : []
    const spokes = held.filter((pair) => pair.every(finite3))
    if (spokes.length) truth.spokes = spokes

    const offered = status === 'accepted' && role === 'point' && !pinned
    const interaction = {
        offered,
        movable: !offered ? 'none' : dof ? 'point' : choices.length ? 'choice' : 'none',
        partners: coupled ? distances.filter((d) => d.radius === 0 && !d.held).map((d) => [...d.other]) : [],
        choices: choices.map(p => [...p]),
        normals, dof, locus,
    }

    const tag = status !== 'accepted' ? 'unresolved'
        : role === 'headed' ? 'headed'
            : pinned ? 'pinned' : 'free'

    return { role, truth, status, interaction, tag, refusal,
        at: known ? [...at] : null, headed, pinned, normals, dof, locus }
}

// A fixed bond has no locus to draw, but its accepted span is still visible.
export function fixedDistanceSpans(state) {
    return state.tag === 'pinned' ? state.truth.distances.filter(d => d.held).map(d => [state.at, d.other]) : []
}

const lawList = (laws, id) => laws instanceof Map ? (laws.get(id) ?? [])
    : Array.isArray(laws) ? laws : laws.active()


function directlyFixed(frame, laws) {
    if (!frame) return true
    if (hasBody(frame)) return true
    return placementPoint(lawList(laws, frame.id), frame.id) !== null
}

export const heldFrame = (frame) => (frame?.heldAttempts?.size ?? 0) > 0

export function coincidentPartners(frame, laws) {
    const partners = []
    for (const law of lawList(laws, frame.id)) {
        if (law.feature !== 'distance') continue
        const term = boundTerm(law)
        if (!term || term.radius !== 0 || term.references[0] === term.references[1]) continue
        if (!term.references.some((r) => r === frame?.id)) continue
        partners.push(term.references.find((r) => r !== frame.id))
    }
    return partners
}

export function componentHolds(laws, registry) {
    const known = new Map()
    return id => {
        if (known.has(id)) return known.get(id)
        const component = new Set([id])
        let fixed = false
        for (const key of component) {
            const frame = registry.get(key)
            if (!frame) { fixed = true; continue }
            if (frame.id !== key) return heldIdentity(registry.get(id), laws, registry)
            fixed ||= directlyFixed(frame, laws)
            for (const other of coincidentPartners(frame, laws)) {
                if (other == null || typeof other === 'object') fixed = true
                else component.add(other)
            }
        }
        for (const key of component) known.set(key, fixed)
        return fixed
    }
}
export function heldIdentity(candidate, laws, registry, seen = new Set()) {
    if (!candidate) return true
    if (seen.has(candidate.id)) return false
    seen.add(candidate.id)
    if (directlyFixed(candidate, laws)) return true
    for (const other of coincidentPartners(candidate, laws)) {
        if (other == null || typeof other === 'object') return true
        if (heldIdentity(registry.get(other), laws, registry, seen)) return true
    }
    return false
}

export function slider({ at, other, value, min = 0, max = Infinity }) {
    const radius = Math.min(max, Math.max(min, Number.isFinite(value) ? value : min))

    const record = { feature: 'distance', otherHeld: true, set: radius > 0 ? sphereSet(other, radius) : pointSet(other) }
    const state = stateOf({ at, constraints: [record] })
    return { value: radius, bounds: { min, max }, locus: state.locus, tag: state.tag }
}

export function project(state, target, { keep = state?.at } = {}) {
    const locus = state?.locus
    if (!locus) return [...target]
    const hit = nearest(locus, target, keep == null ? {} : { keep })
    return hit.ok ? hit.at : [...target]
}

export function silhouette(locus, viewDir, segments = 48, eye = null) {
    if (!locus || locus.kind !== 'sphere') return null
    const { center, radius } = locus
    if (!(radius > 0)) return null
    if (finite3(eye)) {
        const oc = sub(center, eye)
        const d = len(oc)
        if (d > radius) {
            const axis = unit(oc)
            const shift = (radius * radius) / d
            const rim = radius * Math.sqrt(1 - (radius * radius) / (d * d))
            const mid = [center[0] - axis[0] * shift, center[1] - axis[1] * shift, center[2] - axis[2] * shift]
            return ringOf(mid, axis, rim, segments)
        }
    }
    return ringOf(center, unit(viewDir) ?? [0, 0, 1], radius, segments)
}

export function axesOf(state) {
    if (!state || state.tag !== 'free' || !(state.dof > 0) || state.normals.length === 0) return null
    const b = basisOf(state.normals[0])
    return b ? { normal: b.n, tangent: [b.u, b.v] } : null
}

export function sphereCurves(locus, at, segments = 48) {
    if (!locus || locus.kind !== 'sphere' || !finite3(at)) return null
    const { center, radius } = locus
    if (!(radius > 0)) return null
    const d = sub(at, center)
    const r = len(d)
    if (r < 1e-12) return null
    const el = Math.asin(Math.max(-1, Math.min(1, d[2] / r)))
    const az = Math.atan2(d[1], d[0])
    const pt = (a, e) => [
        center[0] + radius * Math.cos(e) * Math.cos(a),
        center[1] + radius * Math.cos(e) * Math.sin(a),
        center[2] + radius * Math.sin(e),
    ]
    const parallel = []
    for (let i = 0; i <= segments; i++) parallel.push(pt(az + (i / segments) * Math.PI * 2, el))
    const meridian = []
    for (let i = 0; i <= segments; i++) meridian.push(pt(az, -Math.PI / 2 + (i / segments) * Math.PI))
    return { parallel, meridian }
}

export function circleCurve(locus, segments = 72) {
    if (!locus || locus.kind !== 'circle') return null
    return circleSamples(locus, segments)
}

export function coneCurve(cone, at, segments = 48) {
    const axis = unit(cone.axis)
    if (!axis || !finite3(cone.apex) || !finite3(at)) return null
    const h = dot(sub(at, cone.apex), axis)

    const open = openAngle(cone.halfAngle)

    if (open <= 1e-9) {
        const reach = Math.abs(h) > 1e-9 ? h : 1
        const tip = [0, 1, 2].map((k) => cone.apex[k] + axis[k] * reach)
        return { ring: null, generators: [[[...cone.apex], tip]] }
    }
    if (!(open < 90) || Math.abs(h) <= 1e-9) return null
    const radius = coneLateral(h, open)
    const centre = [0, 1, 2].map((k) => cone.apex[k] + axis[k] * h)

    const ring = circleCurve({ kind: 'circle', center: centre, normal: axis, radius }, segments)
    if (!ring) return null
    const pick = (i) => ring[Math.round((i / 4) * segments)]
    return { ring, generators: [pick(0), pick(1), pick(2), pick(3)].map((p) => [[...cone.apex], p]) }
}

export function planePatch(locus, at, size = 3.5) {
    if (!locus || locus.kind !== 'plane' || !finite3(at)) return null
    const b = basisOf(locus.normal)
    if (!b) return null
    const r = Number.isFinite(size) ? size : 3.5
    const corner = (s, t) => [0, 1, 2].map((k) => at[k] + r * (s * b.u[k] + t * b.v[k]))
    const along = (d) => [
        [0, 1, 2].map((k) => at[k] - r * d[k]),
        [0, 1, 2].map((k) => at[k] + r * d[k]),
    ]
    return {
        corners: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)],
        axes: [{ from: along(b.u)[0], to: along(b.u)[1] }, { from: along(b.v)[0], to: along(b.v)[1] }],
    }
}

const RIM_AXIS_COS = Math.cos((25 * Math.PI) / 180)
const POLE = [0, 0, 1]

function rimReads(locus, viewDir, eye) {
    if (locus?.kind !== 'sphere' || !finite3(eye)) return true
    const sight = Array.isArray(viewDir) ? unit(viewDir) : null
    return !sight || Math.abs(dot(sight, POLE)) < RIM_AXIS_COS
}

function boxFaces({ min, max }, at, size) {
    if (!finite3(at)) return []
    const lo = min.map((x, i) => Number.isFinite(x) ? x : at[i] - size)
    const hi = max.map((x, i) => Number.isFinite(x) ? x : at[i] + size)
    const faces = []
    for (const axis of [0, 1, 2]) {
        const u = (axis + 1) % 3, v = (axis + 2) % 3
        if (min[u] === max[u] || min[v] === max[v]) continue
        for (const edge of new Set([min[axis], max[axis]])) {
            if (!Number.isFinite(edge)) continue
            const corner = (a, b) => at.map((_, i) => i === axis ? edge : i === u ? a[i] : b[i])
            faces.push([corner(lo, lo), corner(hi, lo), corner(hi, hi), corner(lo, hi), corner(lo, lo)])
        }
    }
    return faces
}

export function marksOf(locus, { at = null, size = 3.5, viewDir = null, eye = null, segments } = {}) {
    const empty = { curves: [], traces: [], axes: [], ghosts: [], rings: [], spokes: [] }
    if (!locus) return empty
    switch (locus.kind) {
        case 'intersection': {
            const { support, guard } = locus
            const edges = sectionsOf(locus)
            if (support.kind === 'sphere') {
                const { center, radius } = support
                const dir = finite3(at) ? unit(sub(at, center)) : null
                const basis = dir && basisOf(dir)
                for (const normal of basis ? [basis.u, basis.v] : [[0,0,1], [0,1,0]]) {
                    edges.push(meet(guard, circle(center, normal, radius)))
                }
                if (finite3(at)) empty.spokes.push([center, at])
            }
            for (const edge of edges) {
                const base = edge.support ?? edge
                const anchor = base.kind === 'sphere' || base.kind === 'line' || base.kind === 'ray'
                    ? nearest(edge, at ?? base.center ?? base.point).at : at
                const marks = marksOf(edge, { at: anchor, size, viewDir, eye, segments })
                empty.curves.push(...marks.curves)
                empty.axes.push(...marks.axes)
                empty.rings.push(...marks.rings)
                empty.ghosts.push(...marks.ghosts)
                if (edge.kind === 'point') empty.ghosts.push(edge.at)
            }
            return empty
        }
        case 'ellipsoid': {
            const basis = basisOf(locus.axis)
            const traces = basis ? [basis.u, basis.v].flatMap((normal) => {
                const section = centralSection(locus, { point: locus.center, normal })
                return section.kind === 'conic' ? conicSamples(section) : []
            }) : []
            return { ...empty, traces, spokes: finite3(at) ? locus.foci.map((f) => [f, at]) : [] }
        }
        case 'conic':

            return { ...empty, traces: conicSamples(locus),
                spokes: finite3(at) && locus.foci ? [[locus.foci[0], at], [at, locus.foci[1]]] : [] }
        case 'circle': {
            const parts = locus.parts ?? [locus]
            const curves = parts.map(part => circleCurve(part, segments ?? 72)).filter(Boolean)
            const ghosts = parts.filter(part => part.kind === 'point').map(part => part.at)
            const spokes = at && finite3(locus.center) ? [[[...locus.center], [...at]]] : []
            return { ...empty, curves, ghosts, spokes }
        }
        case 'angle': {

            const r = finite3(at) ? len(sub(at, locus.apex)) : size
            const rad = (locus.degrees * Math.PI) / 180
            const band = r * Math.sin(rad)
            const ring = Math.abs(band) > 1e-9
                ? ringOf(locus.apex.map((c, i) => c + locus.axis[i] * r * Math.cos(rad)), locus.axis, band, segments ?? 72)
                : null
            const spokes = finite3(at) ? [[[...locus.apex], [...at]]] : []
            return ring ? { ...empty, curves: [ring], spokes } : { ...empty, spokes }
        }
        case 'cone': {

            const open = openAngle(locus.halfAngle)
            if (open >= 90 - 1e-9) {
                const patch = planePatch({ kind: 'plane', point: locus.apex, normal: locus.axis }, at, size)
                return patch
                    ? { ...empty, curves: [patch.corners], axes: patch.axes.map((ax) => [ax.from, ax.to]) }
                    : empty
            }
            const cc = coneCurve(locus, at, segments ?? 48)
            return cc ? { ...empty, curves: cc.ring ? [cc.ring] : [], axes: cc.generators } : empty
        }
        case 'plane':
        case 'halfplane': {
            const patch = planePatch({ kind: 'plane', point: locus.point, normal: locus.normal }, at, size)
            return patch
                ? { ...empty, curves: [patch.corners], axes: patch.axes.map((ax) => [ax.from, ax.to]) }
                : empty
        }
        case 'box': return { ...empty, curves: boxFaces(locus, at, size) }
        case 'segment': return { ...empty, curves: [[locus.from, locus.to]] }
        case 'line': {
            if (!finite3(at) || !locus.dir) return empty
            const half = Number.isFinite(size) ? size : 3.5
            const a = [0, 1, 2].map((k) => at[k] - locus.dir[k] * half)
            const b = [0, 1, 2].map((k) => at[k] + locus.dir[k] * half)
            return { ...empty, axes: [[a, b]] }
        }
        case 'ray': {
            if (!finite3(at) || !locus.dir) return empty
            const half = Number.isFinite(size) ? size : 3.5
            const b = [0, 1, 2].map((k) => at[k] + locus.dir[k] * half)
            return { ...empty, axes: [[locus.point, b]] }
        }
        case 'points':
            return { ...empty, ghosts: locus.at ?? [] }
        case 'sphere': {

            const ring = (eye || viewDir) && rimReads(locus, viewDir, eye)
                ? silhouette(locus, viewDir, segments ?? 48, eye)
                : null
            const curves = at ? sphereCurves(locus, at, segments ?? 48) : null
            return {
                ...empty,

                curves: [curves?.parallel, curves?.meridian].filter(Boolean),
                rings: ring ? [ring] : [],
                spokes: at && finite3(locus.center) ? [[[...locus.center], [...at]]] : [],
            }
        }
        default:
            return empty
    }
}

export function boundsOf(locus, at = null) {
    if (!locus) return null
    switch (locus.kind) {
        case 'point':
            return finite3(locus.at) ? { center: [...locus.at], radius: 0 } : null
        case 'points':
            return unionBounds((locus.at ?? []).map((p) => ({ center: [...p], radius: 0 })))
        case 'intersection': {
            const { support } = locus
            const pieces = sectionsOf(locus).map(edge => boundsOf(edge, at))
            if (support.kind !== 'sphere') {
                if (finite3(at)) pieces.push({ center: at, radius: 0 })
                return unionBounds(pieces)
            }
            const whole = boundsOf(support), rim = unionBounds(pieces)
            if (!rim || rim.radius >= whole.radius) return whole
            const opposite = whole.center.map((x,i) => x + (x - rim.center[i]))
            const far = nearest(locus, opposite)
            if (!far.ok) return whole
            const radius = Math.max(rim.radius, len(sub(far.at, rim.center)))
            return radius < whole.radius ? { center: rim.center, radius } : whole
        }
        case 'box': {
            if (!finite3(at)) return null
            return unionBounds([locus.min, locus.max].map(end => ({
                center: end.map((x, i) => Number.isFinite(x) ? x : at[i]), radius: 0,
            })))
        }
        case 'segment': return unionBounds([locus.from, locus.to].map((center) => ({ center, radius: 0 })))
        case 'line':
        case 'ray':
        case 'plane':
        case 'halfplane':
            return finite3(locus.point) ? { center: [...locus.point], radius: 0 } : null
        case 'circle':
        case 'sphere':
            return finite3(locus.center) ? { center: [...locus.center], radius: Math.abs(locus.radius) } : null
        case 'cone': {

            const axis = unit(locus.axis)
            if (!axis || !finite3(locus.apex) || !(locus.halfAngle > 0 && locus.halfAngle < 90)) {
                return finite3(locus.apex) ? { center: [...locus.apex], radius: 0 } : null
            }
            const h = at ? dot(sub(at, locus.apex), axis) : 0
            const radius = coneLateral(h, locus.halfAngle)
            return { center: locus.apex.map((a, k) => a + axis[k] * h), radius }
        }
        case 'ellipsoid': return { center: [...locus.center], radius: locus.a }
        case 'conic': {
            const pts = conicSamples(locus).flat()
            return pts.length ? unionBounds(pts.map((p) => ({ center: [...p], radius: 0 }))) : null
        }
        default:
            return null
    }
}
