import { AUTHORED } from './laws/authored.js'
import { finite3 } from './laws/vec3.js'
import { SPACE, toSpace } from './space.js'
import { asKind } from './mafs/tower.js'

export function projectionDomain(parts = new WeakMap()) {
    let cells = new Set()
    const include = source => { if (source) for (const cell of source) cells.add(cell) }
    const push = (...cell) => cells.add(cell)
    function tuple(ast, evaluate) {
        const outer = cells
        const lanes = []
        const value = asKind(ast.children.map(element => {
            cells = new Set()
            const result = evaluate(element)
            lanes.push(cells)
            return result
        }), ast.type)
        cells = outer
        parts.set(value, lanes)
        return value
    }
    function components(result, args, measure) {
        const outer = cells
        parts.set(result, result.map((_, i) => {
            cells = new Set()
            for (const arg of args) include(parts.get(arg)?.[i])
            measure(i, { push })
            return cells
        }))
        cells = outer
    }
    function consume(args, count = Infinity) {
        for (const arg of args) {
            const lanes = parts.get(arg)
            if (lanes) for (let i = 0; i < Math.min(lanes.length, count); i++) include(lanes[i])
        }
    }
    return { cells, include, push, tuple, components, consume }
}

export function readConfiguration(readings, supplied) {
    const poses = new Map(supplied)
    for (const [key, pose] of poses) {
        if (typeof key !== 'number' && !finite3(pose?.position)) poses.delete(key)
    }
    const get = key => poses.get(key)
    const regions = new Map(), denied = new Set(), clearance = new Map()
    const parts = new WeakMap()

    function read({ target, position, projection, scalar, guards, unsupported, upstream }) {
        if (position) return { position }
        if (unsupported || upstream.some(input => denied.has(input.target) || !poses.has(input.target))) {
            denied.add(target)
            return null
        }
        for (const input of projection.inputs) if (get(input) == null) return null
        const domain = projectionDomain(parts)
        const value = projection.project(input => {
            domain.include(regions.get(input))
            return get(input)
        }, domain)
        if (!scalar) domain.consume([value], SPACE)
        const { cells } = domain
        if (cells.size) regions.set(target, cells)
        if (scalar) return value
        const at = toSpace(value)
        if (!at) return null
        for (const { law, driver } of guards) {
            const want = driver == null ? law.predicate : get(driver)
            const ok = law.feature === 'position'
                ? AUTHORED.position.agrees(at, toSpace(want))
                : AUTHORED.coordinate.measureAt(law, at, want, clearance).status === 'valid'
            if (!ok) {
                denied.add(target)
                return null
            }
        }
        return { position: at, region: cells.size ? Array.from(cells).flat() : null }
    }

    for (const reading of readings) poses.set(reading.target, read(reading))
    return { poses, denied, clearance }
}
