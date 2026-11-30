import { Versor } from "./mafs/versors.js"
import { SE3, AXIS_X, AXIS_Y, AXIS_Z } from "./se3.js"
import { conditionOf, demand, measure, format, FINITE } from "./numerics.js"
import { directionBetween } from "./laws/vec3.js"

const admitted = (v) => conditionOf(v) === FINITE
const resultMeasure = (ctx, value, expr) => admitted(value) ? value : measure(value, { as: ctx.as, expr })

const refuseBadPose = (ctx, pose, expr) => {
    if (SE3.isValid({ rotation: ctx.transform.rotation, position: pose })) return
    resultMeasure(ctx, pose.find((v) => !admitted(v)), expr)
}

function fw(ctx, distance = 0) {
    return relativeTravel(ctx, distance, "segment", "fw position")
}

function relativeTravel(ctx, distance, travel, expr) {
    const t = ctx.transform
    const [dx, dy, dz] = t.rotation.rotateVec(distance, 0, 0)
    const position = [t.position[0] + dx, t.position[1] + dy, t.position[2] + dz]
    const proposal = place(ctx, position, travel, expr)
    proposal.transform.rotation = t.rotation
    return proposal
}

function place(ctx, position, travel, expr = "position") {
    refuseBadPose(ctx, position, expr)
    const transform = { position }
    if (travel === "segment" && ctx.style.down) {
        return { transform, travel, stroke: "extend", point: position }
    }
    return { transform, travel, stroke: "break" }
}

function goTo(ctx, target) { return place(ctx, target, "segment") }

function jmpto(ctx, target) { return place(ctx, target, "jump") }

function jmp(ctx, distance = 0) {
    return relativeTravel(ctx, distance, "jump", "jmp position")
}

function yaw(ctx, angle = 0) {
    return {
        transform: SE3.rotateLocal(ctx.transform, AXIS_Z, angle)
    }
}

function pitch(ctx, angle = 0) {
    return {
        transform: SE3.rotateLocal(ctx.transform, AXIS_Y, angle)
    }
}

function roll(ctx, angle = 0) {
    return {
        transform: SE3.rotateLocal(ctx.transform, AXIS_X, angle)
    }
}

function right(ctx, angle = 0) {
    return yaw(ctx, -angle)
}

function left(ctx, angle = 0) {
    return yaw(ctx, angle)
}

function faceto(ctx, target) {

    const pos = ctx.transform.position

    refuseBadPose(ctx, [target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]], "faceto direction")

    const dir = directionBetween(pos, target)
    if (dir === null) return {}
    const yawAngle = Math.atan2(dir[1], dir[0]) * (180 / Math.PI)
    const pitchAngle = -Math.atan2(dir[2], Math.hypot(dir[0], dir[1])) * (180 / Math.PI)

    const yawRotation = Versor.fromAxisAngle(AXIS_Z, yawAngle)
    const pitchRotation = Versor.fromAxisAngle(AXIS_Y, pitchAngle)
    const rotation = yawRotation.multiply(pitchRotation)

    return { transform: { rotation } }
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

function beColour(ctx, color = "silver") {
    let resolved = color
    if (color === "invisible") resolved = "#00000000"
    if (conditionOf(color) === FINITE) resolved = `hsla(${~~(360 * color)}, 70%,  72%)`
    if (color === "random") resolved = `hsla(${~~(360 * (ctx.random ?? Math.random)())}, 70%,  72%)`
    if (/^([0-9a-f]{3}){1,2}$/i.test(color)) resolved = "#" + color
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
        stroke: "break"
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
    def(fw, ["fw", "forward", "fd"], "finite"),
    def(right, ["rt", "right"], "finite"),
    def(left, ["lt", "left"], "finite"),
    def(yaw, ["yaw"], "finite"),
    def(pitch, ["pitch", "dive"], "finite"),
    def(roll, ["roll"], "finite"),
    def(show, ["show"], "finite"),
    def(hide, ["hide", "hd"]),
    def(jmp, ["jmp", "jump"], "finite"),
    def(bold, ["bold"], "finite"),
    def(grid, ["grid"], "finite", "finite"),
    def(goTo, ["goto"], "target"),
    def(faceto, ["faceto"], "target"),
    def(jmpto, ["jmpto", "jumpto"], "target"),
    def(label, ["label"], "word", "finite", { display: true }),
    def(erase, ["erase"]),
    def(home, ["home"]),
    def(fill, ["fill"]),
    def(wait, ["wait"], "finite"),
    def(speed, ["speed"], "measure"),
    def(yieldCmd, ["yield"]),
    def(limitRecurse, ["limitRecurse"], "measure"),
    def(limitCommand, ["limitCommand"], "measure"),
    def(limitMessage, ["limitMessage"], "measure"),
    def(beColour, ["beColour", "color", "colour"], "word"),
    def(null, ["shout"], "word", "measure"),
    def(null, ["stop"]),
]

export const COMMANDS = new Map()
export const CONTRACTS = new Map()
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
    speed: Infinity
})
