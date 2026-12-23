import { Versor } from "./mafs/versors.js"
import { SE3, AXIS_Y, AXIS_Z } from "./se3.js"
import { facingPlane, touchPlane } from "./laws/handle.js"
import { forwardOf, upOf, headingOf, compassOf, wrapPositive } from "./laws/relations.js"
import { cross3 } from "./vec3.js"
import { formOf, requiredSlotsOf, POINT_COMMANDS, pickMatchingParam } from "./forms.js"
import { canonicalCommandName, cleanNumber as clean, LINEAR_COMMANDS, TURN_COMMANDS, emptyRhythm, advanceRhythm } from "./command_words.js"

const ARC_SNAP = [15, 30, 45, 60, 90, 120, 180]
const TURN_SNAP = [15, 45, 90, 180]
const TILT_COMMANDS = new Set(["dive", "pitch", "roll"])
const POINTER_COMMANDS = new Set([...LINEAR_COMMANDS, ...TURN_COMMANDS, ...TILT_COMMANDS, "arc", ...POINT_COMMANDS])

const finite3 = (v) => Array.isArray(v) && v.length >= 3 &&
    Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])

const validRotation = (r) => r != null &&
    Number.isFinite(r.w) && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.z)

const validPose = (p) => p != null && finite3(p.position) && validRotation(p.rotation)


const snapDegrees = (degrees, targets, step = 5) => {
    if (!Number.isFinite(degrees)) return 0
    const sign = degrees < 0 ? -1 : 1
    const value = Math.abs(degrees)
    let best = Math.round(value / step) * step
    for (const target of targets) {
        if (Math.abs(value - target) <= 3) {
            best = target
            break
        }
    }
    return clean(sign * best)
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

const basis = (rotation) => {
    const fwd = forwardOf(rotation)
    const up = upOf(rotation)
    return { fwd, up, left: cross3(up, fwd) }
}

const beingPosition = (being) =>
    being?.pose?.position ?? being?.transform?.position ?? being?.position ?? null

const nearestBeing = (beings, position) => {
    let best = null
    let bestDistance = Infinity
    for (const being of Array.isArray(beings) ? beings : []) {
        const at = beingPosition(being)
        if (!finite3(at)) continue
        const distance = Math.hypot(at[0] - position[0], at[1] - position[1], at[2] - position[2])
        if (distance < bestDistance) {
            best = being
            bestDistance = distance
        }
    }
    return best
}

const bearingOf = (from, to, rotation) => {
    const dx = to[0] - from[0]
    const dy = to[1] - from[1]
    if (Math.hypot(dx, dy) <= 1e-9) return 0
    const heading = headingOf(rotation)
    if (heading === null) return 0
    return clean(wrapPositive(wrapPositive(compassOf(dx, dy)) - heading))
}

const tangent = (pose, target) => {
    const { fwd, left } = basis(pose.rotation)
    const v = [target[0] - pose.position[0], target[1] - pose.position[1], target[2] - pose.position[2]]
    const x = dot(v, fwd)
    const y = dot(v, left)
    const length = Math.hypot(x, y)
    if (!(length > 1e-9)) return { radius: 0, yawDeg: 0 }
    const phi = Math.max(-0.85 * Math.PI, Math.min(0.85 * Math.PI, Math.atan2(y, x)))
    const yawDeg = snapDegrees(2 * phi * 180 / Math.PI, ARC_SNAP)
    const radius = Math.abs(phi) < 1e-4
        ? Math.max(1, Math.round(length))
        : Math.max(1, clean(length / (2 * Math.sin(Math.abs(phi)))))
    return { radius, yawDeg }
}

const defaultSeedNum = (id, index, fallback) => {
    const val = Number(formOf(id)?.slots?.[index]?.seed)
    return Number.isFinite(val) ? val : fallback
}

const defaultSeedPoint = (id, z, fallback) => {
    const slots = formOf(id)?.slots
    const x = Number(slots?.[0]?.seed)
    const y = Number(slots?.[1]?.seed)
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y, z]
    return [fallback[0], fallback[1], z]
}

const coordinateText = (p, { round = false } = {}) => {
    const fit = round ? Math.round : clean
    const x = fit(p[0])
    const y = fit(p[1])
    const z = fit(p[2])
    return Math.abs(z) >= 0.5 ? `[${x}, ${y}, ${z}]` : `[${x}, ${y}]`
}

const engagedNameOf = (pointerPose) =>
    pointerPose?.engaged?.name ??
    (typeof pointerPose?.delegate === "string" ? pointerPose.delegate : pointerPose?.delegate?.name ?? null)

const familyOf = (cmd) => {
    if (LINEAR_COMMANDS.has(cmd)) return "linear"
    if (TURN_COMMANDS.has(cmd)) return "turn"
    if (TILT_COMMANDS.has(cmd)) return "tilt"
    if (POINT_COMMANDS.has(cmd)) return "point"
    if (cmd === "arc") return "arc"
    return null
}

const finish = (cmd, text, readout, engagedName, mode, fillsAll = false, optional = false) => Object.freeze({
    text,
    readout,
    source: `${cmd} ${text}`.trim(),
    engagedName,
    mode,
    fillsAll,
    optional,
})

const SOLVERS = Object.freeze({
    linear({ cmd, pose, fwd, engagedName, target, rhythm, params }) {
        if (engagedName && target) {
            const distance = Math.hypot(target[0] - pose.position[0], target[1] - pose.position[1], target[2] - pose.position[2])
            return finish(cmd, `${engagedName}.distance`, `→ ${clean(distance)}`, engagedName, "engaged")
        }
        if (target) {
            const raw = dot([target[0] - pose.position[0], target[1] - pose.position[1], target[2] - pose.position[2]], fwd)
            let distance = Math.round(raw)
            if (distance === 0 && Math.abs(raw) >= 0.5) distance = Math.sign(raw)
            return finish(cmd, String(distance), `→ ${distance}`, null, "pointer")
        }
        const param = pickMatchingParam("length", params)
        if (param) return finish(cmd, param, null, null, "param")
        const hasStep = Number.isFinite(rhythm?.step)
        const step = hasStep ? clean(rhythm.step) : defaultSeedNum(cmd, 0, 50)
        return finish(cmd, String(step), `→ ${step}`, null, hasStep ? "rhythm" : "default")
    },

    turn({ cmd, pose, fwd, left, engagedName, target, rhythm, params }) {
        if (engagedName && target) {
            const right = bearingOf(pose.position, target, pose.rotation)
            const leftDeg = right === 0 ? 0 : clean(360 - right)
            const leftward = cmd !== "rt"
            const text = leftward ? (right === 0 ? "0" : `360 - ${engagedName}.bearing`) : `${engagedName}.bearing`
            return finish(cmd, text, `→ ${leftward ? leftDeg : right}°`, engagedName, "engaged")
        }
        if (target) {
            const v = [target[0] - pose.position[0], target[1] - pose.position[1], target[2] - pose.position[2]]
            const phi = Math.atan2(dot(v, left), dot(v, fwd)) * 180 / Math.PI
            const value = snapDegrees(cmd === "rt" ? -phi : phi, TURN_SNAP)
            return finish(cmd, String(value), `→ ${value}°`, null, "pointer")
        }
        const param = pickMatchingParam("angle", params)
        if (param) return finish(cmd, param, null, null, "param")
        const hasTurn = Number.isFinite(rhythm?.turn)
        const turn = hasTurn ? clean(rhythm.turn) : defaultSeedNum(cmd, 0, 30)
        return finish(cmd, String(turn), `→ ${turn}°`, null, hasTurn ? "rhythm" : "default")
    },

    tilt({ cmd, pose, engagedName, target, params }) {
        if (target) {
            const { fwd, up, left } = basis(pose.rotation)
            const v = [target[0] - pose.position[0], target[1] - pose.position[1], target[2] - pose.position[2]]
            const phi = cmd === "roll"
                ? Math.atan2(-dot(v, left), dot(v, up)) * 180 / Math.PI
                : Math.atan2(-dot(v, up), dot(v, fwd)) * 180 / Math.PI
            const value = snapDegrees(phi, TURN_SNAP)
            return finish(cmd, String(value), `→ ${value}°`, engagedName, engagedName ? "engaged" : "pointer")
        }
        const param = pickMatchingParam("angle", params)
        if (param) return finish(cmd, param, null, null, "param")
        const angle = defaultSeedNum(cmd, 0, 45)
        return finish(cmd, String(angle), `→ ${angle}°`, null, "default")
    },

    point({ cmd, pose, engagedName, target, beings }) {
        if (engagedName && target) {
            return finish(cmd, `${engagedName}.position`, `→ ${coordinateText(target)}`, engagedName, "engaged", true)
        }
        if (target) {
            const coords = coordinateText(target, { round: true })
            return finish(cmd, coords, `→ ${coords}`, null, "pointer", true)
        }
        if (cmd === "faceto") {
            const nearest = nearestBeing(beings, pose.position)
            const at = nearest ? beingPosition(nearest) : null
            if (nearest && finite3(at)) {
                return finish(cmd, `${nearest.name ?? "being"}.position`, `→ ${coordinateText(at)}`, nearest.name ?? null, "rhythm", true)
            }
        }
        const fallback = defaultSeedPoint(cmd, pose.position[2], [0, 0])
        const coords = coordinateText(fallback)
        return finish(cmd, coords, `→ ${coords}`, null, "default", true)
    },

    arc({ cmd, pose, engagedName, target }) {
        if (target) {
            const { radius, yawDeg } = tangent(pose, target)
            return finish(
                cmd,
                `${radius} ${yawDeg}`,
                engagedName ? `→ ${engagedName}` : `→ ${radius} ${yawDeg}`,
                engagedName,
                engagedName ? "engaged" : "pointer",
                true,
            )
        }
        const radius = defaultSeedNum("arc", 0, 50)
        const yawDeg = defaultSeedNum("arc", 1, 90)
        return finish(cmd, `${radius} ${yawDeg}`, `→ ${radius} ${yawDeg}`, null, "default", true)
    },
})

export function resolvePointerPose({ ray, eyeFacing, anchorPose, engaged = null, onCanvas = false }) {
    if (!onCanvas) return null
    const pose = validPose(anchorPose) ? anchorPose : SE3.identity()
    if (validPose(engaged?.pose)) {
        return Object.freeze({
            present: true,
            position: Object.freeze([...engaged.pose.position]),
            rotation: engaged.pose.rotation,
            engaged: Object.freeze({
                name: engaged.name ?? null,
                frame: engaged.frame ?? null,
            }),
        })
    }
    if (!ray || !finite3(ray.origin) || !finite3(ray.direction) || !finite3(eyeFacing)) return null
    const plane = facingPlane(pose.position, eyeFacing)
    const hit = touchPlane(ray, plane)
    if (!hit) return null
    const direction = [
        hit[0] - pose.position[0],
        hit[1] - pose.position[1],
        hit[2] - pose.position[2],
    ]
    const distance = Math.hypot(direction[0], direction[1], direction[2])
    let rotation = pose.rotation
    if (distance > 1e-6) {
        const yaw = Math.atan2(direction[1], direction[0]) * 180 / Math.PI
        const pitch = -Math.atan2(direction[2], Math.hypot(direction[0], direction[1])) * 180 / Math.PI
        rotation = Versor.fromAxisAngle(AXIS_Z, yaw).multiply(Versor.fromAxisAngle(AXIS_Y, pitch))
    }
    return Object.freeze({
        present: true,
        position: Object.freeze([hit[0], hit[1], hit[2]]),
        rotation,
        engaged: null,
    })
}


export function extractRhythm(docText, line) {
    const lines = String(docText ?? "").split(/\r\n|\r|\n/)
    const limit = Math.min(Number.isInteger(line) ? line - 1 : lines.length, lines.length)
    let rhythm = emptyRhythm
    for (let i = 0; i < limit; i++) rhythm = advanceRhythm(rhythm, lines[i])
    return rhythm
}

const RAY_OCCURRENCE_COMMANDS = new Set([...TURN_COMMANDS, ...LINEAR_COMMANDS])

export function supportsPointer(command) {
    return POINTER_COMMANDS.has(canonicalCommandName(String(command ?? "")).toLowerCase())
}

export function supportsRayOccurrence(command) {
    return RAY_OCCURRENCE_COMMANDS.has(canonicalCommandName(String(command ?? "")).toLowerCase())
}

export function solveRayOnOccurrencePose({
    command,
    ray,
    pose,
    pivotDeadzone = 1e-3,
    precision = 1,
} = {}) {
    const cmd = canonicalCommandName(String(command ?? "")).toLowerCase()
    if (!RAY_OCCURRENCE_COMMANDS.has(cmd)) return null
    if (!validPose(pose)) return null
    if (!ray || !finite3(ray.origin) || !finite3(ray.direction)) return null
    const { fwd, up, left } = basis(pose.rotation)
    const hit = touchPlane(ray, { origin: pose.position, normal: up })
    if (!hit) return null
    const v = [
        hit[0] - pose.position[0],
        hit[1] - pose.position[1],
        hit[2] - pose.position[2],
    ]
    const x = dot(v, fwd)
    const y = dot(v, left)
    const digits = Number.isInteger(precision) && precision >= 0 && precision <= 4 ? precision : 1
    const factor = 10 ** digits
    const roundClean = (raw) => {
        const rounded = Math.round(raw * factor) / factor
        return Object.is(rounded, -0) || Math.abs(rounded) < 1e-9 ? 0 : rounded
    }
    if (TURN_COMMANDS.has(cmd)) {
        if (Math.hypot(x, y) <= pivotDeadzone) return null
        const phi = Math.atan2(y, x) * 180 / Math.PI
        const value = roundClean(cmd === "rt" ? -phi : phi)
        const text = String(value)
        return Object.freeze({
            command: cmd,
            value,
            text,
            readout: `→ ${text}°`,
            source: `${cmd} ${text}`,
            hit: Object.freeze([hit[0], hit[1], hit[2]]),
            mode: "audition",
        })
    }
    const value = roundClean(x)
    const text = String(value)
    return Object.freeze({
        command: cmd,
        value,
        text,
        readout: `→ ${text}`,
        source: `${cmd} ${text}`,
        hit: Object.freeze([hit[0], hit[1], hit[2]]),
        foot: Object.freeze(pose.position.map((p, i) => p + x * fwd[i])),
        mode: "audition",
    })
}

export function solveSpatialGhost({
    command,
    argIndex = 0,
    anchorPose,
    pointerPose = null,
    beings = [],
    rhythm = null,
    params = [],
} = {}) {
    if (argIndex !== 0) return null
    const cmd = canonicalCommandName(String(command ?? "")).toLowerCase()
    const family = familyOf(cmd)
    if (!family) return null
    const pose = validPose(anchorPose) ? anchorPose : SE3.identity()
    const { fwd, left } = basis(pose.rotation)
    const engagedName = engagedNameOf(pointerPose)
    const hasPoint = pointerPose?.present === true && finite3(pointerPose.position)
    const target = hasPoint ? pointerPose.position : null
    return SOLVERS[family]({
        cmd,
        pose,
        fwd,
        left,
        engagedName: target ? engagedName : null,
        target,
        beings,
        rhythm,
        params,
    })
}

const solveOptionalGhost = ({ resolved, filled = [], needsLeadingSpace, slot }) => {
    if (resolved.wrap) return null
    const lead = needsLeadingSpace === true ? " " : ""
    if (resolved.id === "let") {
        const name = String(filled?.[0] ?? "")
        if (!name) return null
        if (/^[A-Z]/.test(name)) {
            if (needsLeadingSpace === false) return null
            return finish(resolved.id, ".distance = 50", null, null, "optional", true, true)
        }
        const eqLead = needsLeadingSpace === false ? "" : " "
        return finish(resolved.id, `${eqLead}= 50`, null, null, "optional", true, true)
    }
    const seed = slot?.seed
    if (seed === undefined || seed === null || seed === "" || seed === "?") return null
    return finish(resolved.id, `${lead}${seed}`, null, null, "optional", true, true)
}

export function solveSlotGhost({
    form,
    argIndex = 0,
    filled = [],
    anchorPose,
    pointerPose = null,
    beings = [],
    rhythm = null,
    params = [],
    optional = false,
    needsLeadingSpace = undefined,
    slot = null,
} = {}) {
    const resolved = typeof form === "string" ? formOf(form) : form
    if (!resolved) return null
    if (optional) {
        return solveOptionalGhost({ resolved, filled, needsLeadingSpace, slot })
    }
    if (resolved.shape === "law") {
        if (slot?.kind !== "scalar") return null
        return finish(resolved.id, (needsLeadingSpace ? " " : "") + slot.seed, null, null, "default", true)
    }
    const slots = requiredSlotsOf(resolved)
    if (argIndex < 0 || argIndex >= slots.length) return null
    if (argIndex === 0) {
        const spatial = solveSpatialGhost({
            command: resolved.id,
            argIndex: 0,
            anchorPose,
            pointerPose,
            beings,
            rhythm,
            params,
        })
        if (spatial) return spatial
    }
    const hasPoint = pointerPose?.present === true && finite3(pointerPose.position)
    if (POINT_COMMANDS.has(resolved.id) && argIndex === 1 && hasPoint) {
        const y = Math.round(pointerPose.position[1])
        return finish(resolved.id, String(y), `→ ${y}`, null, "pointer", true)
    }
    const activeSlot = slot ?? slots[argIndex]
    const param = pickMatchingParam(activeSlot?.kind, params)
    if (param) return finish(resolved.id, param, null, null, "param", false)
    const seed = activeSlot?.seed
    if (seed === undefined || seed === null || seed === "" || seed === "?") return null
    const text = String(seed)
    return finish(resolved.id, text, null, null, "default", false)
}
