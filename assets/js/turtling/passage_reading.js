import { AUTHORED } from './laws/authored.js'
import { finite3 } from './laws/vec3.js'
import { toSpace } from './space.js'

export function readConfiguration(readings, supplied) {
    const poses = new Map(supplied)
    for (const [key, pose] of poses) {
        if (typeof key !== 'number' && !finite3(pose?.position)) poses.delete(key)
    }
    const get = key => poses.get(key)
    const regions = new Map(), denied = new Set(), clearance = new Map()

    function read({ target, position, projection, scalar, guards, unsupported, upstream }) {
        if (position) return { position }
        if (unsupported || upstream.some(input => denied.has(input.target) || !poses.has(input.target))) {
            denied.add(target)
            return null
        }
        const cells = new Set()
        for (const input of projection.inputs) {
            if (get(input) == null) return null
            const inherited = regions.get(input)
            if (inherited) for (const cell of inherited) cells.add(cell)
        }
        const domain = []
        const value = projection.project(get, domain)
        if (domain.length) cells.add(domain)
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
