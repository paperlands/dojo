import { copyAction } from "./action.js"

const denseNames = (names) =>
    Array.isArray(names) && names.length > 0 &&
    Array.from({ length: names.length }, (_, i) => names[i])
        .every((name) => typeof name === "string" && name.length > 0)
const validRoot = (root) =>
    root === "document" ||
    (root != null && typeof root === "object" && !Array.isArray(root) &&
        typeof root.cell === "string" && root.cell.length > 0)

const validRoute = (route) =>
    route != null && typeof route === "object" && !Array.isArray(route) &&
    validRoot(route.root) &&
    denseNames(route.names)

const routeKey = (route) => JSON.stringify([
    route.root === "document" ? ["document"] : ["cell", route.root.cell],
    route.names,
])

const copyRoute = (route) => ({
    root: route.root === "document" ? "document" : { cell: route.root.cell },
    names: [...route.names],
})

export function validChoices(choices) {
    if (choices == null) return true
    if (typeof choices !== "object" || Array.isArray(choices)) return false
    if (choices.v !== 1 || !Array.isArray(choices.inputs)) return false
    const seen = new Set()
    for (const entry of choices.inputs) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false
        if (!validRoute(entry.route)) return false
        if (!copyAction(entry.action)) return false
        const key = routeKey(entry.route)
        if (seen.has(key)) return false
        seen.add(key)
    }
    return true
}

export function copyChoices(choices) {
    if (choices == null) return null
    if (!validChoices(choices)) return null
    return {
        v: 1,
        inputs: choices.inputs.map(({ route, action }) => ({
            route: copyRoute(route),
            action: copyAction(action),
        })),
    }
}

export function captureChoices(held, bindings, localOf, resident = () => true) {
    const scopes = Array.isArray(bindings) ? bindings : []
    if (!scopes.length && held == null) return null
    const base = held == null ? { v: 1, inputs: [] } : copyChoices(held)
    if (!base) return null
    const keyOf = (root) => root === "document" ? "document" : `cell:${root.cell}`

    const inputs = base.inputs.map((entry) => ({
        route: copyRoute(entry.route),
        action: copyAction(entry.action),
    }))
    const sameRoute = (entry, root, names) =>
        keyOf(entry.route.root) === keyOf(root) &&
        JSON.stringify(entry.route.names) === JSON.stringify(names)
    for (const { root, slot } of scopes) {
        if (!resident(slot)) continue
        for (const { names, action } of localOf(slot) ?? []) {
            for (let i = inputs.length - 1; i >= 0; i--) {
                if (sameRoute(inputs[i], root, names)) inputs.splice(i, 1)
            }
            if (action == null) continue
            const copied = copyAction(action)
            if (copied) inputs.push({ route: copyRoute({ root, names }), action: copied })
        }
    }
    return { v: 1, inputs }
}

const zero = (v) => v === 0 ? 0 : v

const cleanAction = (action) => {
    switch (action.kind) {
    case "translation": return { kind: "translation", by: action.by.map(zero) }
    case "sphere": return {
        kind: "sphere",
        rotation: {
            w: zero(action.rotation.w), x: zero(action.rotation.x),
            y: zero(action.rotation.y), z: zero(action.rotation.z),
        },
    }
    case "circle": return { ...copyAction(action), phaseVector: action.phaseVector.map(zero) }
    case "cone": return { kind: "cone", angle: zero(action.angle), height: zero(action.height) }
    }
}

export function choicesKey(choices) {
    if (!choices?.inputs?.length) return ""
    const rows = choices.inputs
        .map(({ route, action }) => [routeKey(route), cleanAction(action)])
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    return JSON.stringify(rows)
}
