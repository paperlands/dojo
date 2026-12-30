import { methodEpoch, methodTable } from './authority.js'
import { isEquality } from './equality.js'
import { circleFold } from './fold.js'
import { placement, sharedEquation } from './freedom.js'
import { affineResidual, affineProject, affineCoefficients, balancedWeights } from "./affine.js"
import { AXES, wrapDegrees, realizeBearing } from "./relationships.js"
import { forwardOf, DEG, headingOf, compassOf, wrapPositive, upOf } from "./relations.js"
import { realizeDistance, realizeFreeDistance, validateDistance, realizeTilt, ACCEPT_TOL } from "./realize.js"
import { nearest as meetNearest, plane as planeSet, axisBound, radialBound, sphere as sphereSet, point as pointSet, cone as coneSet, halfplane as halfplaneSet, twoFocus, meetAll, EMPTY, SPACE, UNRESOLVED } from "./meet.js"
import { SE3 } from "../se3.js"
import { add, sub, scale, dot, len, finite3 } from "./vec3.js"

const AXIS_IDX = { x: 0, y: 1, z: 2 }
export const axisMask = property => Object.hasOwn(AXIS_IDX, property) ? 1 << AXIS_IDX[property] : 7
const axisOk = (axis) => AXES.includes(axis)

const missing = (law, what) => ({ status: "cannot-measure", law, reason: `the ${law.feature} has a missing bound ${what}` })
const unreadable = (law) => ({ status: "cannot-measure", law, reason: `cannot measure the ${law.feature}` })
const violation = (law, residual) => ({ status: "violation", law, residual })

const VALID = Object.freeze({ status: "valid" })
const verdict = (law, residual) => !Number.isFinite(residual) ? unreadable(law)
    : Math.abs(residual) > ACCEPT_TOL ? violation(law, residual) : VALID
const residualOf = (row, law, got, want) => row.residual ? row.residual(got, want, law) : got - want
const assess = (row, law, got, want) => (got == null || want == null)
    ? unreadable(law) : verdict(law, residualOf(row, law, got, want))

const payloadSlot = (field) => ({
    payload: (term) => term[field],
    replacePayload: (term, payload) => ({ ...term, [field]: payload }),
})

const one = (endpoints) => [endpoints[0]]
const coordinateOp = law => law?.expression?.op === undefined ? "=" : law.expression.op
function boundResidual(got, want, law) {
    const op = law.expression.op
    if (op === "<=") return Math.max(0, got - want)
    if (op === ">=") return Math.min(0, got - want)
    return got - want
}
const oneAxis = (endpoints, law) => {
    const op = coordinateOp(law)
    return op === "=" ? [endpoints[0], law.axis] : [endpoints[0], law.axis, op]
}
const targetObserver = ({ target, observer }) => [target.id, observer.installation ? observer.receiver.id : observer.id]
const targetOnly = ({ target }) => [target.id]

function tiltAngle(world, pose) {
    if (!finite3(world) || !pose || !finite3(pose.position)) return { ok: false, reason: "non-finite position" }
    const d = sub(world, pose.position)
    const r = len(d)
    if (r <= 1e-9) return { ok: false, reason: "the point is at the apex" }
    const nose = forwardOf(pose.rotation)
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(d, nose) / r))) * DEG
    return Number.isFinite(angle) ? { ok: true, angle } : { ok: false, reason: "cannot measure the tilt" }
}

function normalizeTilt(deg) {
    if (!Number.isFinite(deg)) return deg
    const turn = ((deg % 360) + 360) % 360
    return turn > 180 ? 360 - turn : turn
}

function tiltResidual(got, want) {
    const w = normalizeTilt(want)
    return Math.min(Math.abs(got - w), Math.abs(got - (180 - w)))
}

function coneOf(pose, halfAngle) {
    if (!pose || !finite3(pose.position) || !(Number.isFinite(halfAngle))) return null
    const axis = forwardOf(pose.rotation)
    return axis ? coneSet(pose.position, axis, halfAngle) : null
}

function asLaw(row, spec) {
    const endpoints = row.endpoints(spec)
    const binding = { endpoints, frame: spec.observer.id, axis: spec.axis, op: spec.op, predicate: spec.value, source: spec.expression ?? null }
    return { feature: row.name, ...binding, expression: normalizeExpression(row.name, binding) }
}

const boundLaw = (row, spec) => spec.law ?? asLaw(row, spec)

function measureValue(row, law, ctx, term, sampledAt) {
    if (!term) return { status: "cannot-measure", law, reason: `the ${law.feature} has no bound term` }
    const at = ctx.worldOf(term.references[0])
    if (!at) return missing(law, "reference")
    const got = row.read(law, at, ctx)
    const want = sampledAt === methodEpoch ? term.value : expectedOf(row, law, ctx)
    return assess(row, law, got, want)
}

function defaults(row) {
    return {
        ...row,
        measure: row.measure ?? ((law, ctx) => measureValue(row, law, ctx, boundTerm(law))),
        propose: row.propose ?? ((spec, candidates) => {
            const bound = boundLaw(row, spec)

            const value = payloadOf(row.name, boundTerm(bound)) ?? spec.value
            if (row.guard?.finite && !Number.isFinite(value)) {
                return { ok: false, kind: "relation", reason: `a ${row.name} needs a finite value` }
            }
            const set = candidates?.length > 1
                ? meetAll(candidates.map(law => row.set(law, spec)))
                : row.set(bound, spec)
            if (!set) return { ok: false, kind: "unresolved", reason: `no ${row.name} locus` }
            const near = meetNearest(set, spec.worldOf(spec.target))
            return near.ok ? { ok: true, world: near.at,
                ...(near.selection ? { selection: near.selection } : {}) }
                : { ok: false, kind: "unresolved", reason: near.reason ?? `no point on the ${row.name}` }
        }),
        validate: row.validate ?? ((spec) => {
            const law = boundLaw(row, spec)
            const got = row.read(law, spec.world, spec)
            const want = expectedOf(row, law, spec)
            const check = assess(row, law, got, want)
            const expected = law.expression?.op && law.expression.op !== "=" ? `${law.expression.op} ${want}` : want
            return check.status === "valid"
                ? { ok: true, residual: residualOf(row, law, got, want) }
                : { ok: false, reason: got == null ? `cannot read the ${row.name}` : `the ${row.name} is ${got}, not ${expected}` }
        }),
    }
}

function bearingOf(at, pose) {
    if (!finite3(at) || !pose || !finite3(pose.position)) return null
    const d = sub(at, pose.position)
    const h = headingOf(pose.rotation)
    if (h === null || Math.hypot(d[0], d[1]) <= 1e-9) return null
    return wrapPositive(compassOf(d[0], d[1]) - h)
}

function bearingHalf(pose, value) {
    if (!pose || !finite3(pose.position) || !Number.isFinite(value)) return null
    const h = headingOf(pose.rotation)
    if (h === null) return null
    const c = (h + value) * (Math.PI / 180)
    const dir = [Math.sin(c), Math.cos(c), 0]
    return halfplaneSet(pose.position, [-dir[1], dir[0], 0], dir)
}

const identityToken = (id) => (typeof id === 'string' && id.length > 0) ||
    (typeof id === 'number' && Number.isFinite(id))

function isFramedInput(input) {
    return input != null && typeof input === 'object' && !Array.isArray(input) &&
        identityToken(input.frame) && finite3(input.value)
}

const isPointInput = (input) => input != null && typeof input === 'object' &&
    !Array.isArray(input) && input.frame == null && input.relative !== true && finite3(input.value)

export const isLiveInput = (input) => identityToken(input)

export const hasTwoLiveInputs = (term) => term?.references?.length === 2 && term.references.every(isLiveInput)
const distanceInputOk = (input) => identityToken(input) || isPointInput(input) || isFramedInput(input)

export function inputPosition(input, ctx) {
    if (identityToken(input)) return ctx.worldOf(input)
    if (isPointInput(input)) return [...input.value]
    if (!isFramedInput(input)) return null
    const pose = input.relative ? ctx.livePoseOf(input.frame) : ctx.placementOf(input.frame)
    return pose ? SE3.apply(pose, input.value) : null
}

export function inputFrames(law) {
    const refs = law?.expression?.references
    return Array.isArray(refs) ? refs.filter(isFramedInput).map((r) => r.frame) : []
}

function checkedDistanceTerm(law) {
    const term = law?.expression
    return term?.type === 'distance' && Array.isArray(term.references) && term.references.length === 2 &&
        distanceInputOk(term.references[0]) && distanceInputOk(term.references[1]) &&
        Number.isFinite(term.radius) && term.radius >= 0 ? term : null
}

export function makeDistanceTerm(references, radius, source = null) {
    return { type: 'distance', references: Array.isArray(references) ? [...references] : [], radius, source }
}

function makeValueTerm(type, { references, axis = null, value, source = null }) {
    return { type, references: Array.isArray(references) ? [...references] : [], axis, value, source }
}
function makeFramedTerm(type, binding) {
    return { ...makeValueTerm(type, binding), frame: binding.frame }
}
function checkedValueTerm(law, type, payloadOk) {
    const t = law?.expression
    if (t?.type !== type || !Array.isArray(t.references) || t.references.length !== 1) return null
    return identityToken(t.references[0]) && payloadOk(t.value) ? t : null
}
function checkedFramedTerm(law, type, payloadOk) {
    const t = checkedValueTerm(law, type, payloadOk)
    return t && identityToken(t.frame) ? t : null
}

export function normalizeExpression(feature, binding) {
    return AUTHORED[feature]?.normalizeTerm?.(binding) ?? null
}

export function payloadOf(feature, term) {
    if (term == null) return null
    return AUTHORED[feature]?.payload?.(term) ?? null
}

function expectedOf(row, law, ctx) {
    return row.expected ? row.expected(law, ctx) : payloadOf(row.name, boundTerm(law))
}

export function boundTerm(law) {
    const row = catalog.read(law?.feature)
    const term = methodOf(row, 'term')
    return term == null ? null : Reflect.apply(term, row, [law]) ?? null
}

export function boundParticipants(law) {
    return AUTHORED[law?.feature]?.participants?.(law) ?? []
}

export function boundReferences(law) {
    return AUTHORED[law?.feature]?.references?.(law) ?? []
}


const distance = {
    name: "distance",
    family: "relational", kind: "length",

    drive: true,
    guard: { finite: true, nonNegative: true }, bounds: { min: 0, max: Infinity },
    properties: ["distance"], bound: "radial",
    reachPolicies: ["target-only", "balanced"],
    reachPolicy: ({ participants }) => participants?.length === 2 ? "balanced" : "target-only",

    symmetric: true,
    address: (endpoints, law) => checkedDistanceTerm(law)?.references ?? endpoints,
    endpoints: (spec) => spec.participants?.map((f) => f.id) ?? targetObserver(spec),
    participants: (law) => (checkedDistanceTerm(law)?.references ?? []).filter(identityToken),
    references: (law) => (checkedDistanceTerm(law)?.references ?? []).flatMap((r) => identityToken(r)
        ? [{ id: r, aspect: "position" }]
        : isFramedInput(r) ? [{ id: r.frame, aspect: r.relative ? "position" : "placement" }] : []),
    term: checkedDistanceTerm,
    fixedVerdict: fixedDistanceVerdict,
    ...payloadSlot("radius"),
    normalizeTerm: ({ endpoints, predicate, source }) => makeDistanceTerm(endpoints, predicate, source ?? null),

    staticVerdict: staticSpanVerdict,
    tautology: spanTautology,
    variation: spanVariation,
    measure(law, ctx) {
        const term = checkedDistanceTerm(law)
        if (!term) return { status: 'cannot-measure', law, reason: 'the original distance expression is outside its domain' }
        const a = inputPosition(term.references[0], ctx)
        const b = inputPosition(term.references[1], ctx)
        if (!a || !b) return missing(law, 'participant')
        const residual = spanDistance(a, b) - term.radius
        return term.references[0] === term.references[1] ? spanVerdict(law, term, residual) : verdict(law, residual)
    },
    propose({ law, reachPolicy, operation, pinWorld, tie, ...ctx }) {
        const term = checkedDistanceTerm(law)
        if (!term) return { ok: false, kind: "unresolved", reason: "the distance has no bound term" }
        const [first, second] = term.references
        if (reachPolicy === 'balanced' && hasTwoLiveInputs(term)) {
            const result = realizeFreeDistance(ctx.worldOf(first), ctx.worldOf(second), term.radius, tie)
            return result.ok ? { ok: true, worlds: new Map([[first, result.positions[0]], [second, result.positions[1]]]) } : result
        }
        if (reachPolicy !== 'target-only') return { ok: false, kind: "relation", reason: `unknown reach policy '${reachPolicy}'` }

        const moving = operation?.movable[0] ?? (identityToken(first) ? first : second)
        const centre = first === moving ? second : first
        if (!identityToken(moving) || moving === undefined) {
            return { ok: false, kind: "unresolved", reason: "the distance has no live endpoint to move" }
        }
        const o = inputPosition(centre, ctx)
        const pin = pinWorld?.(moving)
        if (pin) {
            return validateDistance(pin, o, term.radius).ok
                ? { ok: true, world: pin }
                : { ok: false, reason: "the pinned position conflicts with the distance", kind: "obstructed" }
        }
        const r = realizeDistance(ctx.worldOf(moving), o, term.radius)
        return r.ok ? { ok: true, world: r.pose } : { ok: false, reason: r.reason }
    },
    validate({ law, reachPolicy, operation, world, worlds, ...ctx }) {
        const term = checkedDistanceTerm(law)
        if (!term) return { ok: false, reason: "the distance has no bound term" }
        const [first, second] = term.references
        if (reachPolicy === 'balanced') return validateDistance(worlds.get(first), worlds.get(second), term.radius)
        if (reachPolicy !== 'target-only') return { ok: false, reason: `unknown reach policy '${reachPolicy}'` }
        const moving = operation?.movable[0] ?? (identityToken(first) ? first : second)
        const centre = first === moving ? second : first
        return validateDistance(world, inputPosition(centre, ctx), term.radius)
    },
    set(law, { writerId, ...ctx }) {
        const term = checkedDistanceTerm(law)
        if (!term) return null
        const other = term.references.find((r) => r !== writerId)
        const centre = inputPosition(other, ctx)

        return finite3(centre) && Number.isFinite(term.radius)
            ? (term.radius === 0 ? pointSet(centre) : sphereSet(centre, term.radius)) : null
    },
    constraint(law, { writerId, heldOf, ...ctx }) {
        const term = checkedDistanceTerm(law)
        if (!term) return null
        const other = term.references.find((r) => r !== writerId)
        const centre = inputPosition(other, ctx)
        if (!finite3(centre)) return null

        const otherHeld = !identityToken(other) || heldOf?.(other) === true

        const c = { feature: "distance", otherHeld }
        c.set = term.radius > 0 ? sphereSet(centre, term.radius) : pointSet(centre)
        return c
    },
    points: (law) => (checkedDistanceTerm(law)?.references ?? []).filter(identityToken),
}

export function makeLengthTerm(refs, value, source, paired = false) {
    const references = paired ? refs : refs.slice(1).flatMap((b, i) => [refs[i], b])
    return makeValueTerm('length', { references, value, source })
}

function* pairs(refs) {
    for (let i = 0; i < refs.length; i += 2) yield [refs[i], refs[i + 1]]
}
function lengthTerm(law) {
    const t = law?.expression
    return t?.type === 'length' && Array.isArray(t.references) && t.references.length >= 4 && t.references.length % 2 === 0 &&
        t.references.every(distanceInputOk) && Number.isFinite(t.value) && t.value >= 0 ? t : null
}

function spanDistance(a, b) {
    return finite3(a) && finite3(b) ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) : NaN
}

function spanLength(refs, read) {
    let total = 0
    for (const [a, b] of pairs(refs)) {
        total += spanDistance(read(a), read(b))
        if (!Number.isFinite(total)) return NaN
    }
    return total
}

// A sum of self-spans is exactly zero, regardless of numeric tolerance. (D058)
function staticSpanVerdict(law, term = boundTerm(law)) {
    if (!term) return null
    const refs = term.references
    for (let i = 0; i < refs.length; i += 2)
        if (refs[i] !== refs[i + 1] || !identityToken(refs[i])) return null
    const want = payloadOf(law.feature, term)
    if (want === 0) return { status: 'tautology' }
    const reason = law.feature === 'distance' ? 'self-distance is zero, not a positive radius'
        : 'self-spans total zero, not a positive length'
    return { status: 'contradiction', residual: -want, reason }
}

function spanTautology(law) {
    return staticSpanVerdict(law)?.status === 'tautology'
}

function spanVerdict(law, term, residual) {
    return Number.isFinite(residual) && staticSpanVerdict(law, term)?.status === 'contradiction'
        ? violation(law, residual) : verdict(law, residual)
}

// Unlike a temporarily held point, a pin supplies evidence for contradiction. (D058)
function fixedSpanVerdict(law, pinOf) {
    const term = boundTerm(law)
    if (!term) return null
    const want = payloadOf(law.feature, term)
    const fixedPoints = new Map(term.references.map(ref => [ref, isPointInput(ref) ? ref.value : pinOf(ref)]))
    const read = ref => fixedPoints.get(ref)
    const fixed = spanLength(term.references, read)
    const check = verdict(law, fixed - want)
    return check.status === 'violation' ? { status: 'contradiction', residual: check.residual,
        guides: [...pairs(term.references)].map(([a, b]) => [read(a), read(b)]),
        reason: `the fixed length is ${fixed}; this law asks for ${want}` } : null
}

export function spanGeometry(law, ctx) {
    const t = boundTerm(law), moving = ctx.writerId
    if (!t?.references.includes(moving)) return null
    const refs = t.references
    const arms = []
    let fixed = 0
    for (const [a, b] of pairs(refs)) {
        if (a === moving && b === moving) continue
        if (a === moving || b === moving) {
            arms.push(inputPosition(a === moving ? b : a, ctx))
        } else {
            const p = inputPosition(a, ctx), q = inputPosition(b, ctx)
            if (!finite3(p) || !finite3(q)) return null
            fixed += len(sub(p, q))
        }
    }
    if (!arms.every(finite3) || !Number.isFinite(fixed)) return null
    return { arms, fixed, budget: payloadOf(law.feature, t) - fixed }
}

function spanVariation(law, ctx, at, velocity) {
    const geometry = spanGeometry(law, ctx)
    if (!geometry) return null
    let gradient = [0, 0, 0], second = 0
    for (const centre of geometry.arms) {
        const offset = sub(at, centre)
        const radius = len(offset)
        if (!(radius > 0)) return null
        const normal = scale(offset, 1 / radius)
        const across = sub(velocity, scale(normal, dot(normal, velocity)))
        gradient = add(gradient, normal)
        second += dot(across, across) / radius
    }
    return { gradient, second }
}

function lengthSet(law, ctx) {
    const geometry = spanGeometry(law, ctx)
    if (!geometry) return null
    const { arms, budget } = geometry
    if (budget < -ACCEPT_TOL) return EMPTY
    if (arms.length === 0) return budget <= ACCEPT_TOL ? SPACE : EMPTY
    if (arms.length === 1) return budget <= 0 ? pointSet(arms[0]) : sphereSet(arms[0], budget)
    if (arms.length !== 2) return UNRESOLVED
    return twoFocus(arms[0], arms[1], budget)
}

function independentSpans(t, spec, movers) {
    if (!t) return null
    let fixed = 0
    const bars = new Map()
    const moving = new Set(movers)
    for (const [a, b] of pairs(t.references)) {
        if (a === b && identityToken(a)) continue
        const p = inputPosition(a, spec), q = inputPosition(b, spec)
        if (!finite3(p) || !finite3(q)) return null
        const first = moving.has(a), second = moving.has(b)
        const r = len(sub(p, q))
        if (!first && !second) { fixed += r; continue }
        const id = first ? a : b
        if (first && second || bars.has(id)) return null
        const base = first ? q : p, arm = sub(first ? p : q, base)
        bars.set(id, { base, arm, r })
    }
    const available = t.value - fixed
    if (bars.size !== movers.length || !Number.isFinite(available) || available < 0) return null
    const radii = [...bars.values()].map(({ r }) => r).sort((a, b) => b - a)
    if (radii.some((r) => !Number.isFinite(r))) return null
    let shift = 0, total = 0
    for (let i = 0; i < radii.length; i++) {
        total += radii[i]
        shift = (available - total) / (i + 1)
        if (i + 1 === radii.length || radii[i + 1] + shift <= 0) break
    }
    return new Map([...bars].map(([id, { base, arm, r }]) =>
        [id, add(base, scale(r > 0 ? scale(arm, 1 / r) : spec.tie, Math.max(0, r + shift)))]))
}

const pictured = (spec) => typeof spec.acceptedOf === 'function'
    ? { ...spec, worldOf: spec.acceptedOf }
    : spec

const sourcePlacement = (spec) => {
    const only = spec.operation?.movable?.length === 1 ? spec.operation.movable[0] : null
    const base = only == null ? null : spec.worldOf(only)
    return { ok: true, worlds: finite3(base) ? new Map([[only, base]]) : new Map() }
}
const length = {
    name: 'length', family: 'relational', kind: 'length', spanSum: true, autoMovers: true,
    drive: true,
    guard: { finite: true, nonNegative: true },
    address: (endpoints, law) => lengthTerm(law)?.references ?? endpoints,
    endpoints: (spec) => spec.participants?.map((f) => f.id) ?? targetOnly(spec),
    normalizeTerm: ({ endpoints, predicate, source }) => makeLengthTerm(endpoints, predicate, source),
    term: lengthTerm,
    fixedVerdict: fixedSpanVerdict,
    staticVerdict: staticSpanVerdict,
    tautology: spanTautology,
    variation: spanVariation,
    ...payloadSlot('value'),
    participants: (law) => [...new Set((lengthTerm(law)?.references ?? []).filter(identityToken))],
    references(law) {
        return (lengthTerm(law)?.references ?? []).flatMap((r) => identityToken(r)
            ? [{ id: r, aspect: 'position' }]
            : isFramedInput(r) ? [{ id: r.frame, aspect: r.relative ? 'position' : 'placement' }] : [])
    },
    points: (law) => length.participants(law),
    set: lengthSet,
    constraint(law, ctx) {
        const t = lengthTerm(law)
        if (t && ctx.heldOf && length.participants(law).some((id) => id !== ctx.writerId && !ctx.heldOf(id))) {
            const spans = [...pairs(t.references)].filter(([a, b]) => a !== b && (a === ctx.writerId || b === ctx.writerId))
                .map(([a, b]) => [inputPosition(a === ctx.writerId ? b : a, ctx), ctx.worldOf(ctx.writerId)])
                .filter((pair) => pair.every(finite3))
            return { feature: 'length', spans }
        }
        const set = lengthSet(law, ctx)
        return set ? { feature: 'length', set } : null
    },
    measure(law, ctx) {
        const t = lengthTerm(law)
        if (!t) return unreadable(law)
        const residual = spanLength(t.references, ref => inputPosition(ref, ctx)) - t.value
        return spanVerdict(law, t, residual)
    },
    propose(spec) {
        if (length.measure(spec.law, spec).status === 'valid') return sourcePlacement(spec)
        const movers = spec.operation.movable
        if (movers.length !== 1) {
            const worlds = movers.length > 1 ? independentSpans(lengthTerm(spec.law), spec, movers) : null
            if (worlds) return { ok: true, worlds }
            return { ok: false, kind: 'unresolved', reason: 'length placement needs one adjustable point or independent adjustable tips' }
        }
        const writerId = movers[0]
        const ctx = { ...spec, writerId }
        const geometry = spanGeometry(spec.law, ctx)

        if (geometry?.arms.length === 2 &&
            spec.operation.held.every((r) => isLiveInput(r) ? finite3(spec.pinWorld?.(r)) : !r.relative)) {
            const minimum = geometry.fixed + len(sub(...geometry.arms))
            const t = lengthTerm(spec.law)
            if (Number.isFinite(minimum) && minimum - t.value > ACCEPT_TOL) {
                const guides = [...pairs(t.references)].map((span) => span.map((r) => inputPosition(r, spec)))
                return { ok: false, kind: 'contradiction', guides,
                    reason: `length ${t.value} is too short; these spans need at least ${minimum}` }
            }
        }
        const q = pointQuery(writerId, spec.retained, { ...spec, writerId })
        const set = q.complete ? meetAll(q.sets) : UNRESOLVED
        const near = meetNearest(set, spec.worldOf(writerId), { keep: spec.worldOf(writerId) })
        return near.ok ? { ok: true, world: near.at } : { ok: false, kind: 'unresolved',
            reason: set.kind === 'empty' ? 'no point can meet the length with the other points held' : 'no supported placement for this route' }
    },
    validate(spec) {
        const t = lengthTerm(spec.law)
        const moving = spec.operation?.movable[0]
        const moved = spec.worlds ?? (spec.world == null ? null : new Map([[moving, spec.world]]))
        const residual = t ? spanLength(t.references, ref => moved?.get(ref) ?? inputPosition(ref, spec)) - t.value : NaN
        return spanVerdict(spec.law, t, residual).status === 'valid' ? { ok: true, residual }
            : { ok: false, reason: 'the candidate does not keep the route length' }
    },
}

function affineTerm(law) {
    const t = law?.expression
    return t?.type === 'affine' && Array.isArray(t.references) && Array.isArray(t.value) &&
        t.references.length > 0 && t.references.length <= 64 && t.value.length === t.references.length &&
        [...t.references].every(identityToken) && balancedWeights(t.value) ? t : null
}

export function makeAffineTerm(references, value, source, sections, live = null) {
    const term = makeValueTerm('affine', { references, value, source })
    if (sections) term.sections = sections
    if (live) term.live = live
    return term
}

export function freeAxes(laws, ids) {
    const axes = new Map(ids.map((id) => [id, new Set([0, 1, 2])]))
    for (const law of laws) {
        const id = law.endpoints[0]
        if (law.feature === 'coordinate' && coordinateOp(law) === '=') axes.get(id)?.delete(AXIS_IDX[law.axis])
        if (law.feature === 'position') axes.delete(id)
    }
    for (const [id, free] of axes) {
        if (!free.size) axes.delete(id)
    }
    return axes
}
export function affinePlan(laws, seeds, movable) {
    const pending = laws.filter((law) => law.feature === 'affine').map((law) => [affineTerm(law), law.endpoints, law.witnesses ?? []])
    const island = new Set(seeds), rows = []
    const witnesses = new Set()
    for (let grew = true; grew;) {
        grew = false
        for (let i = pending.length - 1; i >= 0; i--) {
            const [term, ids, locals] = pending[i]
            if (!term || !ids.some((id) => island.has(id))) continue
            for (const id of ids) island.add(id)
            rows.push(term)
            for (const id of locals) witnesses.add(id)
            if (rows.length > 32 || island.size > 32) return null
            pending.splice(i, 1)
            grew = true
        }
    }
    if (!rows.length) return null
    const axes = freeAxes(laws, [...island].filter(movable))
    const project = (ctx, responds) => affineProject(rows, ctx.worldOf,
        id => responds && !responds(id) ? [] : [...(axes.get(id) ?? [])], witnesses)
    return { axes, project }
}

export function clipAffineDrag(laws, proposed, start) {
    const travel = [1, 1, 1]
    for (const law of laws) {
        if (law.feature === 'affine' || law.feature === 'position') continue
        if (law.feature !== 'coordinate') return null
        const id = law.endpoints[0]
        if (!proposed.has(id) || coordinateOp(law) === '=') continue
        const axis = AXIS_IDX[law.axis], limit = boundTerm(law).value
        const to = proposed.get(id)[axis]
        if (Math.abs(coordinate.residual(to, limit, law)) <= ACCEPT_TOL) continue
        const from = start(id)[axis]
        if (from === to) return null
        travel[axis] = Math.min(travel[axis], Math.max(0, (limit - from) / (to - from)))
    }
    if (travel.every(t => t === 1)) return null
    const clipped = new Map()
    for (const [id, to] of proposed) {
        const from = start(id)
        clipped.set(id, travel.map((t, i) => t === 1 ? to[i] : from[i] + t * (to[i] - from[i])))
    }
    return clipped
}

const affine = {
    name: 'affine', kind: 'vector', guard: {}, autoMovers: true,
    address: (endpoints, law) => [law.owner?.line ?? null, ...(affineTerm(law)?.references ?? endpoints),
        ...(affineTerm(law)?.value ?? [])],
    endpoints: (spec) => spec.participants?.map((f) => f.id) ?? targetOnly(spec),
    normalizeTerm: ({ endpoints, predicate, source }) => makeAffineTerm(endpoints, predicate, source),
    term: affineTerm,
    ...payloadSlot('value'),
    inputs: (term) => affineTerm({ expression: term }) ? [...affineCoefficients(term).keys()] : [],
    participants: (law) => affine.inputs(affineTerm(law)),
    references: (law) => [...new Set(affineTerm(law)?.references ?? [])].map((id) => ({ id, aspect: 'position' })),
    points: (law) => affine.participants(law),
    tautology: (law) => {
        const t = affineTerm(law)
        return t != null && affine.inputs(t).length === 0
    },
    set(law, { writerId, worldOf }) {
        const t = affineTerm(law)
        if (!t) return null
        const terms = affineCoefficients(t)
        const c = terms.get(writerId)
        if (!c) return SPACE
        const at = [0, 0, 0]
        for (const [id, k] of terms) {
            if (id === writerId || k === 0) continue
            const p = worldOf(id)
            if (!finite3(p)) return null
            for (let j = 0; j < 3; j++) at[j] -= k / c * p[j]
        }
        return finite3(at) ? pointSet(at) : null
    },
    constraint(law, ctx) {
        const participants = affine.participants(law)
        const spokes = participants.filter((id) => id !== ctx.writerId)
            .map((id) => ctx.worldOf(id)).filter(finite3)
        if (participants.some((id) => id !== ctx.writerId && !ctx.heldOf?.(id))) return { feature: 'affine', spokes }
        const set = affine.set(law, ctx)
        return set ? { feature: 'affine', spokes, set } : null
    },
    measure(law, ctx) {
        const t = affineTerm(law)
        return t ? verdict(law, affineResidual(t, ctx.worldOf)) : unreadable(law)
    },
    propose(spec) {
        const picture = pictured(spec)
        if (!spec.provisional && !spec.law.witnesses?.length &&
            affine.measure(picture.law, picture).status === 'valid')
            return sourcePlacement(picture)
        const plan = affinePlan(spec.retained, spec.law.endpoints, id =>
            spec.operation.movable.includes(id) || spec.privateMovers?.includes(id))
        if (!plan) return { ok: false, kind: 'unresolved', reason: 'no bounded affine placement' }
        const liveLaws = spec.retained.filter(law => law.feature === 'affine' && law.expression?.live)
        if (spec.law.expression?.live && !liveLaws.includes(spec.law)) liveLaws.push(spec.law)
        const inputs = new Set()
        for (const law of liveLaws) {
            for (const id of law.expression.live.readIds()) inputs.add(id)
        }
        for (const law of spec.retained) {
            if (['position', 'coordinate', 'affine'].includes(law.feature)) continue
            for (const id of law.endpoints) if (plan.axes.has(id)) inputs.add(id)
        }
        const responds = id => plan.axes.has(id) && !inputs.has(id)
        const source = { worldOf: id => responds(id) ? spec.worldOf(id) : picture.worldOf(id) }
        let worlds = plan.project(source, responds)
        if (!worlds && inputs.size) {
            const fallback = plan.project(picture)
            if (fallback) {
                const worldAt = id => fallback.get(id) ?? picture.worldOf(id)
                const stable = liveLaws.every(law => {
                    const live = law.expression.live
                    const touched = live.readIds().some(id => {
                        const next = fallback.get(id)
                        if (!next) return false
                        const prev = picture.worldOf(id)
                        return !prev || next.some((v, i) => v !== prev[i])
                    })
                    return !touched || live.stableAt(worldAt)
                })
                if (stable) worlds = fallback
            }
        }
        return worlds ? { ok: true, worlds, plan }
            : { ok: false, kind: 'unresolved', reason: 'no bounded affine placement' }
    },
    validate(spec) {
        const picture = pictured(spec)
        const t = affineTerm(picture.law)
        const worldAt = id => picture.worlds?.get(id) ?? picture.worldOf(id)
        const residual = t ? affineResidual(t, worldAt) : NaN
        if (!(residual <= ACCEPT_TOL)) {
            return { ok: false, kind: 'unresolved', reason: 'the candidate does not satisfy the affine equality' }
        }
        const liveLaws = (spec.retained ?? []).filter(law => law.feature === 'affine' && law.expression?.live)
        if (t?.live && !liveLaws.includes(picture.law)) liveLaws.push(picture.law)
        for (const law of liveLaws) {
            const live = law.expression.live
            const touched = live.readIds().some(id => {
                const next = picture.worlds?.get(id)
                if (!next) return false
                const prev = picture.worldOf(id)
                return !prev || next.some((v, i) => v !== prev[i])
            })
            if (touched && !live.stableAt(worldAt)) {
                return { ok: false, kind: 'unresolved', reason: 'the placement would change a live affine factor' }
            }
        }
        return { ok: true, residual }
    },
}

function fixedCoordinateVerdict(candidate, _pinOf, surviving = []) {
    const term = boundTerm(candidate)
    if (!term) return null
    for (const prior of surviving) {
        if (prior.endpoints?.[0] !== term.references[0]) continue
        if (prior.feature !== 'position' && prior.feature !== 'coordinate') continue
        if (coordinateOp(candidate) === '=' && coordinateOp(prior) === '=') continue
        const sets = [candidate, prior].map(law => AUTHORED[law.feature].set(law))
        if (meetAll(sets) !== EMPTY) continue
        const axis = term.axis ?? prior.axis
        const describe = law => {
            const value = law.feature === 'position' ? law.expression.value[AXIS_IDX[axis]] : law.expression.value
            return `${axis} ${coordinateOp(law)} ${value}`
        }
        const where = prior.owner?.line != null ? ` at line ${prior.owner.line}` : ''
        return { status: 'contradiction', reason: `${describe(candidate)} conflicts with ${describe(prior)}${where}` }
    }
    return null
}

const bindingKeys = ['address', 'payload', 'inputs', 'reference', 'spanSum', 'symmetric']
const revisionKeys = [...bindingKeys, 'replacePayload']
const pinKeys = ['measure', 'term', 'propose', 'validate', 'fixedVerdict', 'staticVerdict', 'proposalSnapshot',
    'name', 'payload', 'reachPolicy', 'reachPolicies']

const positionDefinition = {
    name: "position",
    proposalSnapshot: 'participants',
    family: "spatial", kind: "point",
    guard: { finite3: true }, bounds: null,
    properties: ["position"],

    drive: true,

    fixedVerdict: fixedCoordinateVerdict,
    mayEstablish: true,
    address: one,
    endpoints: targetOnly,

    participants: (law) => [law.endpoints[0]],
    references: (law) => [{ id: law.endpoints[0], aspect: "position" }],
    term: (law) => checkedValueTerm(law, "position", finite3),
    ...payloadSlot("value"),
    normalizeTerm: ({ endpoints, predicate, source }) => makeValueTerm("position", { references: endpoints, value: predicate, source: source ?? null }),

    read(law, at) {
        return finite3(at) ? [...at] : null
    },
    expected(law) {
        const t = boundTerm(law)
        return t ? [...t.value] : null
    },
    agrees: (a, b) => !!a && !!b && a.every((x, i) => x === b[i]),
    residual: (got, want) => Math.hypot(got[0] - want[0], got[1] - want[1], got[2] - want[2]),
    propose({ law, target, conflictAt, ownerOf, value }) {

        const t = boundTerm(law)
        const payload = t ? t.value : value

        if (!finite3(payload)) {
            return { ok: false, reason: "a position needs three finite coordinates" }
        }
        const world = [...payload]
        const conflict = conflictAt?.(target, world)
        const at = conflict ? (ownerOf?.(conflict.law) ?? "source") : null
        return conflict
            ? (conflict.domain
                ? { ok: false, reason: `cannot measure the pin against the ${conflict.law.feature} at ${at}`, kind: "unresolved" }
                : { ok: false, reason: `the pin conflicts with the ${conflict.law.feature} at ${at}`, kind: "obstructed", conflict: conflict.law, residual: conflict.residual, world })
            : { ok: true, world }
    },
    set(law) {
        const t = boundTerm(law)
        return t ? pointSet(t.value) : null
    },

    constraint(law, ctx) {
        const set = position.set(law, ctx)
        return { pinned: true, ...(set ? { set } : {}) }
    },
    points: (law) => [law.endpoints[0]],
}

const positionMethods = methodTable(defaults(positionDefinition), {
    binding: bindingKeys, revision: revisionKeys, gate: pinKeys, reading: ['measure', 'term'],
})
const position = positionMethods.api

function fixedDistanceVerdict(candidate, pinOf, surviving = []) {
    const term = boundTerm(candidate)
    if (!term) return null
    const [a, b] = term.references
    const describe = t => `distance ${t.op ?? '='} ${t.radius}`
    const limits = t => [t.op === '<=' ? 0 : t.radius, t.op === '>=' ? Infinity : t.radius]
    const [lo, hi] = limits(term)
    for (const prior of surviving) {
        if (prior.feature !== 'radial' && !(prior.feature === 'distance' && term.op)) continue
        const other = boundTerm(prior)
        if (!other) continue
        const [x, y] = other.references
        if (!(a === x && b === y || a === y && b === x)) continue
        const [min, max] = limits(other)
        if (lo <= max && hi >= min) continue
        const where = prior.owner?.line != null ? ` at line ${prior.owner.line}` : ''
        return { status: 'contradiction', reason: `${describe(term)} conflicts with ${describe(other)}${where}` }
    }
    return term.op ? null : fixedSpanVerdict(candidate, pinOf)
}
const radial = defaults({
    name: "radial", family: "relational", kind: "length",
    drive: true, meet: true, property: "distance",
    fixedVerdict: fixedDistanceVerdict,
    guard: distance.guard, bounds: distance.bounds,
    endpoints: targetObserver,
    address: (endpoints, law) => [...endpoints, law.expression?.op],
    participants: law => law.endpoints,
    references: law => law.endpoints.map(id => ({ id, aspect: "position" })),
    points: law => law.endpoints,
    ...payloadSlot("radius"),
    normalizeTerm: ({ endpoints, predicate, op, source }) =>
        ({ type: "radial", references: endpoints, radius: predicate, op, source }),
    term(law) {
        const t = law?.expression
        return t?.type === "radial" && Array.isArray(t.references) && t.references.length === 2 &&
            t.references.every(identityToken) && Number.isFinite(t.radius) && t.radius >= 0 &&
            (t.op === "<=" || t.op === ">=") ? t : null
    },
    residual: boundResidual,
    read(law, at, ctx) {
        const t = boundTerm(law)
        return t ? spanDistance(at, ctx.worldOf(t.references[1])) : null
    },
    set(law, { writerId, worldOf }) {
        const t = boundTerm(law)
        if (!t) return null
        const [a, b] = t.references
        const center = worldOf(writerId === b ? a : b)
        return finite3(center) ? radialBound(center, t.op, t.radius) : null
    },
    constraint(law, ctx) {
        if (radial.tautology(law)) return null
        const set = radial.set(law, ctx)
        return set ? { feature: "radial", set } : null
    },
    tautology(law) {
        const t = boundTerm(law)
        return t?.op === '>=' && t.radius === 0
    },
    variation: () => ({ guard: true }),
})
export function pairSections(writer, laws, follows, ctx) {
    const shared = laws.filter(sharedEquation)
    if (shared.length !== 1 || shared[0].endpoints.length !== 2 || !shared[0].endpoints.includes(writer)) return null
    const partner = shared[0].endpoints.find(id => id !== writer)
    if (partner == null || !follows(partner)) return null
    const local = laws.filter(l => l !== shared[0])
    if (local.some(l => l.feature === 'affine' || l.endpoints.includes(writer) && l.endpoints.includes(partner) ||
        l.endpoints.some(id => id !== writer && id !== partner && follows(id)))) return null
    const a = pointQuery(writer, local, { ...ctx, writerId: writer })
    const b = pointQuery(partner, local, { ...ctx, writerId: partner })
    if (!a.complete || !b.complete || a.unavailable.length || b.unavailable.length) return null
    const term = shared[0].expression
    const first = meetAll(a.sets), second = meetAll(b.sets)
    const fold = first.kind === 'circle' ? circleFold(term, writer, partner, first, second)
        : circleFold(term, partner, writer, second, first)
    return { fold, term, partner, cuts: a.sets, other: second }
}

function seatFold(spec, joint) {
    const ids = spec.operation.movable
    if (ids.length !== 2) return null
    const fold = pairSections(ids[0], joint, id => ids.includes(id), spec)?.fold
    if (!fold) return null
    const at = spec.worldOf(fold.ring)
    return fold.project(fold.ring, at, at)
}
const equationMethods = methodTable(defaults({
    name: 'equation', kind: 'scalar', guard: {}, meet: true, autoMovers: true,
    endpoints: targetOnly,
    address: (ids, law) => [ids, law.owner?.line, ...(law.expression?.source?.calls ?? [])],
    participants: law => law.endpoints,
    points: law => law.endpoints,
    references: law => law.endpoints.map(id => ({ id, aspect: 'position' })),
    normalizeTerm: ({ endpoints, predicate, source }) =>
        makeValueTerm('equation', { references: endpoints, value: predicate, source }),
    term(law) {
        const t = law?.expression
        return t?.type === 'equation' && isEquality(t.value) && Array.isArray(t.references) &&
            t.references.length === t.value.blocks.length && [...t.references].every(identityToken) ? t : null
    },
    ...payloadSlot('value'),
    read(law, at, ctx) {
        const t = boundTerm(law)
        if (!t) return null
        const positions = t.references.map((id,i) => i === 0 && at ? at : ctx?.worldOf(id))
        return positions.every(finite3) ? t.value.residual(positions) : null
    },
    measure(law, ctx) {
        const residual = equation.read(law, null, ctx)
        return residual == null ? unreadable(law) : verdict(law, residual)
    },
    propose(spec) {
        const { law, operation, retained, worldOf } = spec
        if (!sharedEquation(law)) {
            const near = meetNearest(equation.set(law), worldOf(spec.target))
            return near.ok ? { ok: true, world: near.at } : { ok: false, kind: 'unresolved', reason: 'no equation locus' }
        }
        const joint = retained.filter(row => row.endpoints.some(id => operation.movable.includes(id)))
        const together = spec.separateInputs && seatFold(spec, joint)
        if (!together && !spec.provisional && equation.measure(law, pictured(spec)).status === 'valid')
            return { ok: true, worlds: new Map() }
        const plan = { joint, project: (ctx, responds = () => true) =>
            placement(joint, operation.movable.filter(responds), ctx.worldOf) }
        const worlds = together || (equation.measure(law, spec).status === 'valid'
            ? new Map(operation.movable.map(id => [id, worldOf(id)]))
            : plan.project(spec) ?? seatFold(spec, joint))
        return worlds ? { ok: true, worlds, plan }
            : { ok: false, kind: 'unresolved', reason: 'no bounded joint placement for this equality' }
    },
    validate(spec) {
        const { law, world, worlds, worldOf } = spec
        const fallback = spec.acceptedOf ?? worldOf
        const result = equation.measure(law, { worldOf: id => worlds?.get(id) ?? world ?? fallback(id) })
        return result.status === 'valid' ? { ok: true }
            : { ok: false, kind: 'unresolved', reason: 'the proposal does not satisfy the equality' }
    },
    set(law, ctx) {
        const t = boundTerm(law)
        return t?.value.locus ?? (t && ctx ? t.value.slice(t.references, ctx) : null)
    },
    tautology: law => equation.set(law) === SPACE,
    staticVerdict(law) {
        const set = equation.set(law)
        if (set === EMPTY) return { status: 'contradiction', reason: 'the two sides differ by a nonzero constant' }
        return set === SPACE ? { status: 'tautology' } : null
    },
    constraint(law, ctx) {
        if (sharedEquation(law)) {
            if (!ctx) return null
            const others = law.endpoints.filter(id => id !== ctx.writerId)
            const spokes = others.map(ctx.worldOf).filter(finite3)
            const set = others.every(id => ctx.heldOf?.(id)) ? equation.set(law, ctx) : null
            return { feature: 'equation', shared: true, spokes, set }
        }
        const set = equation.set(law)
        return set?.kind === 'plane' ? { feature: 'equation', set } : null
    },
    variation(law) {
        const set = equation.set(law)
        return set?.kind === 'plane' ? { gradient: set.normal, second: 0 } : null
    },
}), { reading: ['measure', 'read', 'term'] })
const equation = equationMethods.api

const coordinateMethods = methodTable(defaults({
    name: "coordinate",
    family: null, kind: "scalar",
    drive: true,
    guard: { finite: true }, bounds: null,
    properties: ["x", "y", "z"], bound: "coordinate",
    form: (property) => ({ feature: "coordinate", axis: property }),
    fixedVerdict: fixedCoordinateVerdict,
    address: oneAxis,
    endpoints: targetOnly,
    participants: (law) => [law.endpoints[0]],
    references: (law) => [{ id: law.endpoints[0], aspect: "position" }],
    term: (law) => ["=", "<=", ">="].includes(coordinateOp(law))
        ? checkedValueTerm(law, "coordinate", Number.isFinite) : null,
    ...payloadSlot("value"),
    normalizeTerm: ({ endpoints, axis, op = "=", predicate, source }) => ({
        ...makeValueTerm("coordinate", { references: endpoints, axis, value: predicate, source }),
        op,
    }),
    residual: boundResidual,
    meet: true,
    measure(law, { worldOf }) {
        const t = boundTerm(law)
        if (!t) return { status: "cannot-measure", law, reason: "the coordinate has no bound term" }
        if (!axisOk(t.axis)) return { status: "cannot-measure", law, reason: `the ${law.feature} has an unknown axis '${t.axis}'` }
        const at = worldOf(t.references[0])
        if (!at) return missing(law, "reference")
        return coordinate.measureAt(law, at, t.value)
    },
    measureAt(law, at, value, clearance) {
        const got = coordinate.read(law, at)
        if (got == null || !Number.isFinite(value)) return unreadable(law)
        if (clearance && coordinateOp(law) !== '=') {
            clearance.set(law, coordinateOp(law) === '<=' ? value - got : got - value)
        }
        const residual = coordinate.residual(got, value, law)
        return Number.isFinite(residual) ? verdict(law, residual) : violation(law, null)
    },
    read(law, at) {
        const t = boundTerm(law)
        return t && axisOk(t.axis) && finite3(at) ? at[AXIS_IDX[t.axis]] : null
    },
    set(law) {
        const t = boundTerm(law)
        if (!t || !axisOk(t.axis)) return null
        if (coordinateOp(law) !== "=") return axisBound(AXIS_IDX[t.axis], t.op, t.value)
        const point = [0, 0, 0], normal = [0, 0, 0], index = AXIS_IDX[t.axis]
        point[index] = t.value
        normal[index] = 1
        return planeSet(point, normal)
    },
    constraint(law) {
        const t = boundTerm(law), set = coordinate.set(law)
        return set ? { feature: "coordinate", axis: t.axis, value: t.value, op: coordinateOp(law), set } : null
    },
    variation(law) {
        const set = coordinate.set(law)
        if (!set) return null
        return coordinateOp(law) === '=' ? { gradient: set.normal, second: 0 } : { guard: true }
    },
    points: (law) => [law.endpoints[0]],
}), { binding: bindingKeys, revision: revisionKeys, reading: ['measure', 'measureAt', 'read', 'term', 'residual'] })
const coordinate = coordinateMethods.api

const tilt = defaults({
    name: "tilt",
    drive: true,
    reference: "live",
    family: null, kind: "angle",
    guard: { finite: true }, bounds: { min: 0, max: 180 },
    properties: ["tilt"],
    address: one,
    endpoints: targetOnly,

    inputs: term => [term.references[0], term.frame],
    participants: law => law.endpoints,
    references: (law) => [
        { id: law.endpoints[0], aspect: "position" },
        { id: law.frame, aspect: "position" },
        { id: law.frame, aspect: "orientation" },
    ],
    term: (law) => checkedFramedTerm(law, "tilt", Number.isFinite),
    ...payloadSlot("value"),
    normalizeTerm: ({ endpoints, frame, predicate, source }) => makeFramedTerm("tilt", { references: endpoints, frame, value: predicate, source: source ?? null }),
    meet: true,
    residual: tiltResidual,
    read(law, at, { livePoseOf }) {
        const t = boundTerm(law)
        if (!t) return null
        const reading = tiltAngle(at, livePoseOf(t.frame))
        return reading.ok ? reading.angle : null
    },
    set(law, { livePoseOf }) {
        const t = boundTerm(law)
        return t ? coneOf(livePoseOf(t.frame), normalizeTilt(t.value)) : null
    },

    propose({ law, target, observer, value, worldOf, livePoseOf }) {
        const t = boundTerm(law)
        if (law && !t) return { ok: false, kind: "unresolved", reason: "the tilt has no bound term" }
        const pose = livePoseOf(t ? t.frame : observer)
        if (!pose || !finite3(pose.position)) return { ok: false, kind: "unresolved", reason: "the declaring frame has no pose" }
        const nose = forwardOf(pose.rotation)
        const up = upOf(pose.rotation)
        const moving = worldOf(target)
        if (!finite3(moving)) return { ok: false, kind: "unresolved", reason: "the point has no position" }
        if (law && tilt.measure(law, { worldOf, livePoseOf }).status === 'valid')
            return { ok: true, world: moving }
        const r = realizeTilt(pose.position, nose, up, moving, normalizeTilt(t ? t.value : value))
        return r.ok ? { ok: true, world: r.pose } : { ok: false, reason: r.reason }
    },
    constraint(law, ctx) {
        const set = this.set(law, ctx)
        return set ? { feature: "tilt", set } : null
    },
    points: (law) => [law.endpoints[0]],
})

const bearing = defaults({
    name: "bearing",
    reference: "placement",
    family: "relational", kind: "angle",
    drive: true,
    guard: { finite: true }, bounds: null,
    properties: ["bearing"],
    address: one,
    endpoints: targetOnly,

    participants: (law) => [law.endpoints[0]],
    references: (law) => [
        { id: law.endpoints[0], aspect: "position" },
        { id: law.frame, aspect: "placement" },
    ],
    term: (law) => checkedFramedTerm(law, "bearing", Number.isFinite),
    ...payloadSlot("value"),
    normalizeTerm: ({ endpoints, frame, predicate, source }) => makeFramedTerm("bearing", { references: endpoints, frame, value: predicate, source: source ?? null }),
    meet: true,
    residual: (got, want) => wrapDegrees(got - want),
    read(law, at, { placementOf }) {
        const t = boundTerm(law)
        return t ? bearingOf(at, placementOf(t.frame)) : null
    },
    set(law, { placementOf }) {
        const t = boundTerm(law)
        return t ? bearingHalf(placementOf(t.frame), t.value) : null
    },

    propose({ law, target, observer, value, worldOf, placementOf }) {
        const t = boundTerm(law)
        if (law && !t) return { ok: false, kind: "unresolved", reason: "the bearing has no bound term" }
        const pose = placementOf(t ? t.frame : observer)
        if (!pose || !finite3(pose.position)) return { ok: false, kind: "unresolved", reason: "the declaring frame has no pose" }
        const heading = headingOf(pose.rotation)
        if (heading === null) return { ok: false, kind: "unresolved", reason: "the declaring frame has no heading" }
        const moving = worldOf(target)
        if (!finite3(moving)) return { ok: false, kind: "unresolved", reason: "the point has no position" }
        const r = realizeBearing({ vertex: pose.position, moving }, heading + (t ? t.value : value))
        return r.ok ? { ok: true, world: r.pose } : { ok: false, reason: r.reason }
    },
    constraint(law, { placementOf }) {
        const t = boundTerm(law)
        if (!t) return null
        const pl = bearingHalf(placementOf(t.frame), t.value)
        return pl ? { feature: "bearing", set: pl } : null
    },
    points: (law) => [law.endpoints[0]],
})

const catalog = methodTable({ distance, radial, position, coordinate, equation, tilt, bearing, length, affine },
    { position: ['position'], coordinate: ['coordinate'], equation: ['equation'] })
export const AUTHORED = catalog.api

function methodOf(row, key) {
    if (row === position) return positionMethods.read(key)
    if (row === coordinate) return coordinateMethods.read(key)
    if (row === equation) return equationMethods.read(key)
    return row?.[key]
}

export function measureBound(law, ctx, sampleOf) {
    const sample = sampleOf?.(law)
    if (sample && catalog.position() && positionMethods.reading())
        return measureValue(positionDefinition, law, ctx, sample, methodEpoch)
    const row = catalog.read(law.feature)
    if (!methodOf(row, 'measure')) return null
    return Reflect.apply(methodOf(row, 'measure'), row, [law, ctx])
}

export function nativePlacement(feature, revision = false) {
    const methods = feature === 'position' ? positionMethods : feature === 'coordinate' ? coordinateMethods : null
    return !!methods && catalog[feature]() && (revision ? methods.revision() : methods.binding())
}

export const nativePin = () => catalog.position() && positionMethods.gate()

export const nativePointReadings = () => catalog.position() && positionMethods.reading() &&
    catalog.coordinate() && coordinateMethods.reading() && catalog.equation() && equationMethods.reading()

export function relationSpans(law, ctx, vectors = []) {
    const directed = law.kind === 'vector'
    if (!directed && law.kind !== 'length') return []
    const term = boundTerm(law)
    if (!term || AUTHORED[law.feature].measure(law, ctx).status !== 'valid') return []
    const refs = term.references
    if (!directed) return [...pairs(refs)].map(([a, b]) => ({ from: inputPosition(a, ctx), to: inputPosition(b, ctx), directed }))
    return vectors.flatMap(({ index, factor }) => {
        const from = ctx.worldOf(refs[index + 1]), tip = ctx.worldOf(refs[index])
        const to = factor === 1 ? tip : add(from, scale(sub(tip, from), factor))
        return finite3(to) ? [{ from, to, directed }] : []
    })
}

export const placementTerm = law => law.feature === 'position' || law.feature === 'coordinate'

export const pointCut = law => law.feature === 'coordinate' || (law.feature === 'equation' && !law.shared && !sharedEquation(law))
export function prescribedPoint(constraints) {
    const sets = constraints.filter(c => (c.pinned || pointCut(c)) && c.set).map(c => c.set)
    const locus = sets.length && meetAll(sets)
    return locus?.kind === 'point' ? locus.at : null
}

export function placementPoint(laws, id) {
    const constraints = []
    for (const law of laws) {
        if (!(law.feature === 'position' || pointCut(law)) || law.endpoints[0] !== id) continue
        const constraint = AUTHORED[law.feature].constraint(law)
        if (constraint) constraints.push(constraint)
    }
    return prescribedPoint(constraints)
}

export function placementCoordinate(laws, axis) {
    const sets = laws.filter(law => law.feature === 'coordinate' && law.axis === axis)
        .map(law => coordinate.set(law))
    if (!sets.length || !sets.every(Boolean)) return null
    const locus = meetAll(sets)
    return locus.kind === 'plane' ? locus.point[AXIS_IDX[axis]] : null
}
export function samePlacementFrame(a, b) {
    const world = law => law.frame === law.scope && law.expression?.frame == null
    return (a.scope === b.scope && a.frame === b.frame) || (world(a) && world(b))
}
export const driveOf = (feature) => AUTHORED[feature]?.drive ?? null

export const mayEstablishOf = (feature) => AUTHORED[feature]?.mayEstablish === true

export function withPayload(term, payload) {
    if (term == null) return null
    return AUTHORED[term.type]?.replacePayload?.(term, payload) ?? null
}

export function parseProperty(property, op = '=') {
    for (const row of Object.values(AUTHORED)) {
        if (!row.properties?.includes(property)) continue
        const form = row.form ? row.form(property) : { feature: row.name }
        if (op === '=') return form
        return row.bound ? { ...form, feature: row.bound } : null
    }
    return null
}

export function propertyOf(feature, axis = null) {
    const row = AUTHORED[feature]
    if (!row) return feature
    const properties = row.properties ?? []
    if (axis != null) {
        for (const property of properties) {
            const form = row.form ? row.form(property) : { feature: row.name }
            if (form.axis === axis) return property
        }
        return axis
    }
    return properties[0] ?? row.property ?? feature
}

export function parseSupport() {
    const names = Object.values(AUTHORED).flatMap((row) => row.properties ?? [])
    if (names.length === 0) return "a supported relation"
    if (names.length === 1) return `a supported relation (${names[0]})`
    return `a supported relation (${names.slice(0, -1).join(", ")} or ${names[names.length - 1]})`
}

export function addressShape(feature) {
    return AUTHORED[feature]?.address ?? null
}

export function symmetricOf(feature) {
    return AUTHORED[feature]?.symmetric === true
}

export function bindWorld(getFrame, { live, placement, position, ...extras } = {}) {
    if (typeof live !== 'function' || typeof placement !== 'function') {
        throw new Error('bindWorld needs a live and a placement reader')
    }
    const frameOf = (frameOrId) => {
        if (frameOrId == null) return null
        return typeof frameOrId === 'object' && frameOrId.id != null ? frameOrId : getFrame(frameOrId)
    }
    const read = (reader, frameOrId) => {
        const f = frameOf(frameOrId)
        return f ? reader(f) : null
    }
    return {
        livePoseOf: (frameOrId) => read(live, frameOrId),

        worldOf: position ? id => read(position, id) : id => read(live, id)?.position ?? null,
        placementOf: (frameOrId) => read(placement, frameOrId),
        frameOf,
        ...extras,
    }
}

export const pointSubjects = (law) => AUTHORED[law?.feature]?.points?.(law) ?? []

export function indexByIdentities(laws, selector) {
    const index = new Map()
    for (const law of laws) {
        for (const id of new Set(selector(law))) {
            if (!index.has(id)) index.set(id, [])
            index.get(id).push(law)
        }
    }
    return index
}

export function pointQuery(id, laws, ctx) {
    const contributions = []
    for (const law of laws instanceof Map ? (laws.get(id) ?? []) : laws) {
        const row = AUTHORED[law.feature]
        if (!pointSubjects(law).includes(id)) continue

        const neutral = row.tautology?.(law) === true
        const constraint = row.constraint ? row.constraint(law, ctx) : null
        const set = neutral || !row.set ? null : row.set(law, ctx)

        const missing = boundTerm(law) == null ? 'unreadable' : 'unsupported'
        const reason = neutral ? null
            : row.set != null && set == null ? missing
                : constraint == null && row.constraint ? missing
                    : null
        contributions.push({ law, feature: law.feature, neutral, set, constraint, ...(reason ? { reason } : {}) })
    }
    const setBearing = contributions.filter((c) => AUTHORED[c.feature]?.set && !c.neutral)
    return {
        contributions,
        laws: contributions.map((c) => c.law),
        constraints: contributions.map((c) => c.constraint).filter(Boolean),
        unavailable: contributions.filter((c) => c.reason),
        meets: contributions.some((c) => AUTHORED[c.feature]?.meet === true),
        setBearing,
        sets: setBearing.map((c) => c.set),
        complete: setBearing.every((c) => c.set != null),
    }
}

export function constraintsView(id, laws, ctx) {
    const q = pointQuery(id, laws, ctx)
    return { constraints: q.constraints, unavailable: q.unavailable, complete: q.complete }
}

export function constraintsOn(id, laws, ctx) {
    return pointQuery(id, laws, ctx).constraints
}
