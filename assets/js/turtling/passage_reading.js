import { AUTHORED } from './laws/authored.js'
import { finite3 } from './laws/vec3.js'
import { SPACE, toSpace } from './space.js'
import { numericDomain, projectedPosition } from './mafs/projection.js'

export function readConfiguration(readings, supplied, onProject) {
    const poses = new Map(supplied)
    for (const [key, pose] of poses) {
        if (typeof key !== 'number' && !finite3(pose?.position)) poses.delete(key)
    }
    const get = key => poses.get(key)
    const regions = new Map(), denied = new Set(), clearance = new Map()
    const parts = new WeakMap()

    function read(reading) {
        const { target, position, projection, scalar, guards, unsupported, upstream } = reading
        if (position) return { position }
        if (unsupported || upstream.some(input => denied.has(input.target) || !poses.has(input.target))) {
            denied.add(target)
            return null
        }
        for (const input of projection.inputs) if (get(input) == null) return null
        const domain = numericDomain(parts)
        onProject?.(reading)
        const value = projection.project(input => {
            domain.include(regions.get(input))
            return get(input)
        }, domain)
        if (scalar) {
            if (domain.cells.size) regions.set(target, domain.cells)
            return value
        }
        const at = toSpace(value)
        if (!at) return null
        domain.require(value, SPACE)
        if (domain.cells.size) regions.set(target, new Set(domain.cells))
        domain.carry(value, at)
        domain.consume([value], SPACE)
        for (const { law, driver } of guards) {
            const want = driver == null ? law.predicate : get(driver)
            const ok = law.feature === 'position'
                ? AUTHORED.position.agrees(at, toSpace(want))
                : AUTHORED.coordinate.measureAt(law, at, want, clearance).status === 'valid'
            if (!ok) {
                denied.add(target)
                onProject?.(reading, law)
                return null
            }
        }
        return projectedPosition(domain, at)
    }

    for (const reading of readings) poses.set(reading.target, read(reading))
    return { poses, denied, clearance }
}
