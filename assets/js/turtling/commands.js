import { Versor } from "./mafs/versors.js"
import { SE3, AXIS_X } from "./se3.js"
import { conditionOf, demand, measure, format, FINITE } from "./numerics.js"
import { facingRotation } from "./facing.js"
import { screwPosition, screwRotation, turnRotation, screwSegments, screwVertices, shortestArcTwist } from "./flow.js"
import { requireSegments } from "./pencil.js"
import { kindOf } from "./mafs/tower.js"
import { projected, negate } from "./mafs/number.js"
import { rgbToCss } from "./color_ink.js"

const DEG_TO_RAD = Math.PI / 180
const admitted = (v) => conditionOf(v) === FINITE
const resultMeasure = (ctx, value, expr) => admitted(value) ? value : measure(value, { as: ctx.as, expr })

const refuseBadPose = (ctx, pose, expr) => {
    if (SE3.isValid({ rotation: ctx.transform.rotation, position: pose })) return
    resultMeasure(ctx, pose.find((v) => !admitted(v)), expr)
}

function fw(ctx, distance = 0) {
    return relativeTravel(ctx, distance, true, "fw position")
}

function relativeTravel(ctx, distance, ink, expr) {
    const transform = SE3.translateLocal(ctx.transform, distance, 0, 0)
    const proposal = place(ctx, transform.position, ink, expr)
    proposal.transform = transform
    proposal.advance = distance
    return proposal
}

function place(ctx, position, ink = true, expr = "position") {
    refuseBadPose(ctx, position, expr)
    const transform = { position }
    if (ink && ctx.style.down) {
        return { transform, travel: "segment", stroke: "extend", point: position }
    }
    return { transform, travel: "segment", stroke: ink && ctx.lens ? "pass" : "break" }
}

function goTo(ctx, target) { return place(ctx, target, true) }

function jmpto(ctx, target) { return place(ctx, target, false) }

function jmp(ctx, distance = 0) {
    return relativeTravel(ctx, distance, false, "jmp position")
}

function axialTurn(ctx, axis, degrees) {
    const { rotation, position } = ctx.transform
    const angle = Number(degrees)
    const omegaRad = [0, 0, 0]
    omegaRad[axis] = angle * DEG_TO_RAD
    const axial = Object.freeze({ axis, degrees })
    return {
        transform: { position, rotation: turnRotation(rotation, omegaRad, 1, axial) },
        turn: { omegaRad, angleDeg: Math.abs(angle), axial },
    }
}

function arc(ctx, radius = 0, yawAngle = 0, pitchAngle = 0, rollAngle = 0) {
    const angles = [rollAngle, pitchAngle, yawAngle]
    const active = angles.filter(angle => angle != 0).length
    if (active === 0) return axialTurn(ctx, 2, 0)
    if (!radius) {
        if (!rollAngle && !pitchAngle) return yaw(ctx, yawAngle)
        if (!rollAngle && !yawAngle) return pitch(ctx, pitchAngle)
        if (!pitchAngle && !yawAngle) return roll(ctx, rollAngle)
    }
    const numeric = angles.map(Number)
    const steeringDeg = Math.hypot(...numeric)
    const omegaRad = numeric.map(angle => angle * DEG_TO_RAD)
    const axial = active === 1
        ? Object.freeze({
            axis: rollAngle != 0 ? 0 : pitchAngle != 0 ? 1 : 2,
            degrees: rollAngle != 0 ? rollAngle : pitchAngle != 0 ? pitchAngle : yawAngle,
        })
        : null
    const distance = Number(radius) * (steeringDeg * DEG_TO_RAD)
    return screwTravel(ctx, { vDisp: [distance, 0, 0], omegaRad, axial }, steeringDeg)
}

export function screwTravel(ctx, { vDisp, omegaRad, axial = null }, steeringDeg = 0) {
    const angleDeg = steeringDeg || Math.hypot(...omegaRad) / DEG_TO_RAD
    const distance = Math.hypot(...vDisp)
    const t = ctx.transform
    const rotation = axial ? turnRotation(t.rotation, omegaRad, 1, axial) : screwRotation(t.rotation, omegaRad, 1)
    if (distance === 0) {
        return { transform: { rotation, position: t.position }, turn: axial ? { omegaRad, angleDeg, axial } : { omegaRad, angleDeg } }
    }
    const q1 = screwPosition(t.position, t.rotation, omegaRad, vDisp, 1)
    refuseBadPose(ctx, q1, "arc position")
    const segments = requireSegments(screwSegments(omegaRad, vDisp))
    const screw = { omegaRad, vDisp, distance, angleDeg, steeringDeg, segments, ...(axial ? { axial } : {}) }
    const transform = { rotation, position: q1 }
    if (ctx.style.down || ctx.lens) {
        const points = screwVertices(t.position, t.rotation, omegaRad, vDisp, 1, segments, q1)
        return { transform, travel: "screw", screw, stroke: ctx.style.down ? "extend" : "pass", point: q1, points }
    }
    return { transform, travel: "screw", screw, stroke: "break" }
}


function yaw(ctx, angle = 0) { return axialTurn(ctx, 2, angle) }
function pitch(ctx, angle = 0) { return axialTurn(ctx, 1, angle) }
function roll(ctx, angle = 0) { return axialTurn(ctx, 0, angle) }

function right(ctx, angle = 0) {
    return yaw(ctx, negate(angle))
}

function left(ctx, angle = 0) {
    return yaw(ctx, angle)
}

function faceto(ctx, target) {

    const pos = ctx.transform.position

    refuseBadPose(ctx, [target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]], "faceto direction")

    const rotation = facingRotation(pos, target)
    if (!rotation) return {}

    return { transform: { rotation }, turn: shortestArcTwist(ctx.transform.rotation, rotation) }
}

const nonFiniteIn = (value) => {
    if (Array.isArray(value)) {
        for (const component of value) {
            const found = nonFiniteIn(component)
            if (found !== null) return found
        }
        return null
    }
    return typeof value === "number" && !Number.isFinite(value) ? value : null
}

function label(ctx, text = ".", size = 1) {
    const pos = ctx.transform.position

    const textSize = resultMeasure(ctx, size * (ctx.style.label ?? 5), "label size")

    const stray = nonFiniteIn(text)
    const shown = demand(stray ?? text, { as: "display", expr: "label" })
    const printing = {
        type: "label",
        position: [pos[0], pos[1], pos[2]],
        color: ctx.style.color,
        text: format(text),
        textSize,
        rotation: ctx.transform.rotation
    }
    return { effects: shown.notice ? [shown.notice, printing] : [printing] }
}

function grid(ctx, divisions = 100, unit = 10) {
    const pos = ctx.transform.position
    const size = resultMeasure(ctx, unit * divisions, "grid size")
    const gridRotation = ctx.transform.rotation.multiply(
        Versor.fromAxisAngle(AXIS_X, 90)
    )
    return {
        effects: [{
            type: "grid",
            position: [pos[0], pos[1], pos[2]],
            color: ctx.style.color,
            size,
            divisions: divisions,
            rotation: gridRotation
        }]
    }
}

function erase(ctx) {
    return {
        effects: [{ type: "clear" }],
        stroke: "break"
    }
}

function fill(ctx) {
    return { stroke: "fill" }
}

function wait(ctx, duration = 1) {
    const milliseconds = resultMeasure(ctx, duration * 1000, "wait duration")
    return {

        stroke: "break",
        effects: [{
            type: "wait",
            duration: milliseconds,
            position: [ctx.transform.position[0], ctx.transform.position[1], ctx.transform.position[2]],
            color: ctx.style.color,
            rotation: ctx.transform.rotation,
            headSize: ctx.style.showTurtle
        }]
    }
}

function yieldCmd(ctx) {
    return {
        effects: [{
            type: 'yield',
            position: [ctx.transform.position[0], ctx.transform.position[1], ctx.transform.position[2]],
            rotation: ctx.transform.rotation
        }]
    }
}

function bold(ctx, x = 1) {
    return { style: { thickness: resultMeasure(ctx, x * 2, "bold thickness") } }
}

function speed(ctx, rate = Infinity) {
    if (rate === Infinity) return { style: { speed: Infinity } }
    const value = resultMeasure(ctx, rate, "speed")
    if (!(value > 0)) throw new Error(`speed: rate must be positive (got ${value})`)
    return { style: { speed: value } }
}

function turnSpeed(ctx, rate = Infinity) {
    if (rate === Infinity) return { style: { turnSpeed: Infinity } }
    const value = resultMeasure(ctx, rate, "turnSpeed")
    if (!(value > 0)) throw new Error(`turnSpeed: rate must be positive (got ${value})`)
    return { style: { turnSpeed: value } }
}

function beColour(ctx, color = "silver") {
    color = projected(color)
    let resolved = color
    if (color === "invisible") resolved = "#00000000"
    else if (conditionOf(color) === FINITE) resolved = `hsla(${~~(360 * color)}, 70%,  72%)`
    else if (color === "random") resolved = `hsla(${~~(360 * (ctx.random ?? Math.random)())}, 70%,  72%)`
    else if (Array.isArray(color) && kindOf(color) !== "point" && (color.length === 3 || color.length === 4)) {
        resolved = rgbToCss(...color.map(projected))
    }
    else if (typeof color === "string" && /^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) resolved = "#" + color
    return {
        style: { color: resolved },
        stroke: "break"
    }
}

function show(ctx, size = 10) {
    return { style: { showTurtle: resultMeasure(ctx, size, "show size") } }
}

function hide(ctx) {
    return { style: { showTurtle: false } }
}

function home(ctx) {

    return {
        transform: { rotation: SE3.identity().rotation, position: [0, 0, 0] },
        travel: "jump",
        stroke: "break",
    }
}

function limitRecurse(ctx, limit = 361) {
    return { limits: { maxRecurseDepth: limit + 1 } }
}

function limitCommand(ctx, limit = 100000) {
    return { limits: { maxCommands: limit } }
}

function limitMessage(ctx, limit = 8192) {
    return {
        effects: [{ type: 'limitMailbox', limit }]
    }
}

const def = (fn, names, ...holes) => {
    const opts = holes.length && typeof holes[holes.length - 1] === 'object' ? holes.pop() : null
    return { fn, names, holes: Object.freeze(holes), ...(opts ?? {}) }
}

const SPECS = [
    def(fw, ["fw", "forward", "fd"], "finite", { strokeSpace: 'local', walk: true, relative: true }),
    def(arc, ["arc"], "finite", "angle", "angle", "angle", { strokeSpace: 'local' }),
    def(right, ["rt", "right"], "angle", { strokeSpace: 'local' }),
    def(left, ["lt", "left"], "angle", { strokeSpace: 'local' }),
    def(yaw, ["yaw"], "angle", { strokeSpace: 'local' }),
    def(pitch, ["pitch", "dive"], "angle", { strokeSpace: 'local' }),
    def(roll, ["roll"], "angle", { strokeSpace: 'local' }),
    def(show, ["show"], "finite", { appearance: true }),
    def(hide, ["hide", "hd"], { appearance: true }),
    def(jmp, ["jmp", "jump"], "finite", { relative: true }),
    def(bold, ["bold"], "finite", { appearance: true }),
    def(grid, ["grid"], "finite", "finite"),
    def(goTo, ["goto"], "target", { strokeSpace: 'world', walk: true }),
    def(faceto, ["faceto"], "target", { strokeSpace: 'world' }),
    def(jmpto, ["jmpto", "jumpto"], "target"),
    def(label, ["label"], "word", "finite", { display: true }),
    def(erase, ["erase"]),
    def(home, ["home"]),
    def(fill, ["fill"]),
    def(wait, ["wait"], "finite"),
    def(speed, ["speed"], "measure"),
    def(turnSpeed, ["turnSpeed", "turnspeed"], "measure"),
    def(yieldCmd, ["yield"]),
    def(limitRecurse, ["limitRecurse"], "measure"),
    def(limitCommand, ["limitCommand"], "measure"),
    def(limitMessage, ["limitMessage"], "measure"),
    def(beColour, ["beColour", "color", "colour"], "word", { appearance: true }),
    def(null, ["shout"], "word", "payload"),
    def(null, ["stop"]),
]
export const COMMAND_SPECS = Object.freeze(SPECS)

export const COMMANDS = new Map()
const CONTRACTS = new Map()
for (const spec of SPECS) {
    for (const name of spec.names) {
        if (spec.fn) COMMANDS.set(name, spec.fn)
        CONTRACTS.set(name, spec)
    }
}
export const contractOf = (name) => CONTRACTS.get(name)

export const DEFAULT_STYLE = Object.freeze({
    down: true,
    color: "silver",

    label: 5,
    thickness: 2,
    showTurtle: 10,
    speed: Infinity,
    turnSpeed: Infinity,
})
