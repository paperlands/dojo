import {
    BufferGeometry,
    Float32BufferAttribute,
    GridHelper,
    Group,
    Mesh,
    MeshBasicMaterial,
    Vector3,
} from '../utils/three-entry.js'
import { followPosition } from './view.js'
import { ColorConverter } from '../utils/color.js'

import { createLabelPool } from './render/label-pool.js'
import { Line2 } from '../utils/three-addons/lines/Line2.js'
import { LineGeometry } from '../utils/three-addons/lines/LineGeometry.js'
import { GrowLine } from './render/line/GrowLine.js'

export { createMaterialCache } from './render/line/material-cache.js'

const LABEL_FONT = '/fonts/paperLang.ttf'

export function createLabels(group, opts = {}) {
    if (typeof opts.createText !== "function") {
        throw new TypeError("createLabels: opts.createText is required (the stage owns the Text constructor)")
    }
    return createLabelPool(group, { createText: opts.createText, font: opts.font ?? LABEL_FONT })
}

export const MATERIALIZERS = {
    pathmark: (event, groups, ctx) => materializePathMark(event, groups, ctx),
    path: (event, groups, ctx) => materializePath(event, groups.pathGroup, ctx.shapist, undefined, ctx.materials),
    head: (event, _groups, ctx) => materializeHead(event, ctx),
    vector: (event, _groups, ctx) => materializeVector(event, _groups, ctx),
    view: (event, _groups, ctx) => materializeView(event, ctx),
    label: (event, _groups, ctx) => materializeLabel(event, ctx),
    grid: (event, groups) => materializeGrid(event, groups.gridGroup),

    wait: () => {},
}

export function materialize(event, groups, ctx, frame = null) {
    MATERIALIZERS[event.type]?.(event, groups, ctx, frame)
}

function polyline(points, material) {
    const positions = new Float32Array(points.length * 3)
    for (let i = 0; i < points.length; i++) {
        positions[i * 3] = points[i][0]
        positions[i * 3 + 1] = points[i][1]
        positions[i * 3 + 2] = points[i][2]
    }
    const geometry = new LineGeometry()
    geometry.setPositions(positions)
    const mesh = new Line2(geometry, material)
    mesh.computeLineDistances()
    return mesh
}

function materializePath(event, pathGroup, shapist, sourceId, materials) {
    try {
        if (!event.points || event.points.length === 0) return

        const mesh = polyline(event.points, materials.get(event.color, event.thickness))

        if (sourceId !== undefined) mesh._sourceId = sourceId
        pathGroup.add(mesh)

        if (event.filled && shapist) {
            const polyPoints = event.points.map(p => ({ x: p[0], y: p[1], z: p[2] }))
            const fill = shapist.addPolygon(polyPoints, {
                color: event.color,
                forceTriangulation: true
            })
            if (fill && sourceId !== undefined) fill._sourceId = sourceId
        }
    } catch (error) {
        console.warn('Error drawing path:', error)
    }
}

const SELF_SOURCE = 'self'

function newRun(event, source, layer, materials) {
    const line = new GrowLine(materials.getInk(event.thickness))
    line.mesh._sourceId = source
    layer.group.add(line.mesh)
    return { runId: event.runId, source, line }
}

export function accumulateTrail(event, layer, materials) {
    if (!event.points || event.points.length === 0) return layer

    const source = event.sourceId != null ? event.sourceId : SELF_SOURCE

    if (event.filled) {
        const open = layer.trails.get(source)
        if (open) { open.line.sync(); layer.trails.delete(source) }
        materializePath(event, layer.group, layer.shapist, source, materials)
        return layer
    }

    let tr = layer.trails.get(source)
    if (!(tr && tr.runId === event.runId)) {
        if (tr) tr.line.sync()
        tr = newRun(event, source, layer, materials)
        layer.trails.set(source, tr)
    }
    tr.line.append(event.points, ColorConverter.toRGBArray(event.color))
    return layer
}

export function flushTrail(layer) {
    for (const run of layer.trails.values()) run.line.sync()
}

export function hideLiveTip(layer) {
    if (layer?.tip) {
        layer.tip.mesh.visible = false
        layer.tip.active = null
    }
}

export function syncLiveTip(layer, from, to, color, thickness, materials) {
    if (from[0] === to[0] && from[1] === to[1] && from[2] === to[2]) {
        hideLiveTip(layer)
        return
    }
    const mat = materials.get(color, thickness)
    if (!layer.tip) {
        const coords = new Float32Array(6)
        const geometry = new LineGeometry()
        const mesh = new Line2(geometry, mat)
        mesh._ephemeralTip = true
        layer.group.add(mesh)
        layer.tip = { coords, geometry, mesh, active: null }
    }
    const c = layer.tip.coords
    c[0] = from[0]; c[1] = from[1]; c[2] = from[2]
    c[3] = to[0];   c[4] = to[1];   c[5] = to[2]
    layer.tip.geometry.setPositions(c)
    if (layer.tip.mesh.material !== mat) layer.tip.mesh.material = mat
    layer.tip.mesh.computeLineDistances()
    layer.tip.mesh.visible = true
    layer.tip.active = {
        from: [from[0], from[1], from[2]],
        to: [to[0], to[1], to[2]],
        color,
        thickness,
    }
}

function materializeHead(event, ctx) {
    const pos = event.position

    const eye = ctx.camera?.position ?? null
    const target = ctx.controls?.target ?? null
    if (ctx.camera && eye && target) {
        switch (ctx.camera.desire) {
        case 'track': {

            const next = followPosition([eye.x, eye.y, eye.z], [target.x, target.y, target.z], pos)
            eye.set(next[0], next[1], next[2])
            target.set(pos[0], pos[1], pos[2])
            break
        }
        case 'pan':
            target.set(pos[0], pos[1], pos[2])
            break
        }
    }

    if (event.headSize) {

        ctx.head?.show?.()
        ctx.head?.update?.(pos, event.rotation, event.color, event.headSize)
    } else {
        ctx.head?.hide?.()
    }
}

const ARROW_SEGMENTS = 12
const ARROW_RADIUS = 0.45
const _up = new Vector3(0, 1, 0)
const _dir = new Vector3()

function arrowGeometry() {
    const positions = []
    for (let i = 0; i < ARROW_SEGMENTS; i++) {
        const a = (i / ARROW_SEGMENTS) * Math.PI * 2
        const b = ((i + 1) / ARROW_SEGMENTS) * Math.PI * 2
        positions.push(0, 0.5, 0,
            ARROW_RADIUS * Math.cos(a), -0.5, ARROW_RADIUS * Math.sin(a),
            ARROW_RADIUS * Math.cos(b), -0.5, ARROW_RADIUS * Math.sin(b))
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    return geometry
}

function placeArrow(head, from, to) {
    if (!head) return
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2]
    const len = Math.hypot(dx, dy, dz)
    head.visible = len > 1e-9
    if (!head.visible) return
    head.position.set(to[0], to[1], to[2])
    head.quaternion.setFromUnitVectors(_up, _dir.set(dx / len, dy / len, dz / len))
}

function materializePathMark(event, groups, ctx) {
    const store = ctx.paths
    if (!store || !event.key) return

    const runs = (event.runs ?? []).filter((run) => Array.isArray(run) && run.length > 1)
    let entry = store.get(event.key)
    if (!entry) {
        entry = { lines: [], event }
        store.set(event.key, entry)
    }
    const material = ctx.materials?.get(event.color, event.thickness)
    for (let i = 0; i < runs.length; i++) {
        const fresh = polyline(runs[i], material)
        const prior = entry.lines[i]
        if (prior) {

            const stale = prior.geometry
            prior.geometry = fresh.geometry
            prior.material = fresh.material ?? prior.material
            stale?.dispose?.()
        } else {
            groups.pathGroup?.add?.(fresh)
            entry.lines.push(fresh)
        }
    }
    for (const stale of entry.lines.slice(runs.length)) {
        groups.pathGroup?.remove?.(stale)
        stale.traverse?.(disposeMarkMesh)
    }
    entry.lines.length = runs.length
    entry.event = event
    ctx.requestRender?.()
}

function disposeMarkMesh(object) {
    object.geometry?.dispose?.()
}
function materializeVector(event, groups, ctx) {
    const store = ctx.vectors
    if (!store || !event.from || !event.to) return
    const geometry = new LineGeometry()
    geometry.setPositions(new Float32Array([...event.from, ...event.to]))
    let entry = store.get(event.name)
    if (!entry) {
        const line = new Line2(geometry, ctx.materials?.get(event.color, event.thickness))
        line.computeLineDistances()
        groups.pathGroup?.add?.(line)
        const head = new Group()
        const cone = new Mesh(arrowGeometry(), new MeshBasicMaterial({ color: event.color }))
        cone.position.y = -0.5
        head.add(cone)
        groups.pathGroup?.add?.(head)
        entry = { line, head, cone, event }
        store.set(event.name, entry)
    } else {
        const stale = entry.line.geometry
        entry.line.geometry = geometry
        entry.line.computeLineDistances()
        stale?.dispose?.()

        entry.line.material = ctx.materials?.get(event.color, event.thickness) ?? entry.line.material
        entry.cone?.material?.color?.set?.(event.color)
        entry.event = event
    }
    placeArrow(entry.head, event.from, event.to)

    ctx.requestRender?.()
}

function materializeView(event, ctx) {

    ctx.head?.hide?.()

    if (!ctx.camera) return

    if (typeof event.fov === 'number' && event.fov > 0) {
        ctx.camera.fov = event.fov
        ctx.camera.updateProjectionMatrix()
    }
}

function materializeLabel(event, ctx) {
    try {
        ctx.labels?.write(event, ctx.requestRender)
    } catch (error) {
        console.warn('Error writing text:', error)
    }
}

function materializeGrid(event, gridGroup) {
    const gridHelper = new GridHelper(
        event.size,
        event.divisions,
        event.color,
        ColorConverter.toHex(ColorConverter.adjust(event.color, 0.25))
    )
    gridHelper.position.set(event.position[0], event.position[1], event.position[2])
    gridHelper.quaternion.copy(event.rotation)
    gridGroup.add(gridHelper)
}
