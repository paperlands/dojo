import {
    BufferGeometry,
    Float32BufferAttribute,
    GridHelper,
    Group,
    DynamicDrawUsage,
    InstancedBufferAttribute,
    Mesh,
    MeshBasicMaterial,
    Vector3,
} from '../utils/three-entry.js'
import { followPosition } from './view.js'
import { ColorConverter } from '../utils/color.js'

import { createLabelPool } from './render/label-pool.js'
import { Line2 } from '../utils/three-addons/lines/Line2.js'
import { LineGeometry } from '../utils/three-addons/lines/LineGeometry.js'
import { LineSegmentsGeometry } from '../utils/three-addons/lines/LineSegmentsGeometry.js'
import { GrowLine } from './render/line/GrowLine.js'

export { createMaterialCache } from './render/line/material-cache.js'

function labelFont() {
    return globalThis.document?.querySelector?.('meta[name="dojo-label-font"]')?.content ?? '/fonts/paperLang.ttf'
}

export function createLabels(group, opts = {}) {
    if (typeof opts.createText !== "function") {
        throw new TypeError("createLabels: opts.createText is required (the stage owns the Text constructor)")
    }
    return createLabelPool(group, { createText: opts.createText, font: opts.font ?? labelFont() })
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

function polyline(points, material, tags = null, tagSpace = null) {
    const geometry = new LineGeometry()
    const positions = new Float32Array(points.length * 3)
    for (let i = 0; i < points.length; i++) {
        positions[i * 3] = points[i][0]
        positions[i * 3 + 1] = points[i][1]
        positions[i * 3 + 2] = points[i][2]
    }
    geometry.setPositions(positions)
    if (tags && points.length > 1) {
        const segCount = geometry.instanceCount
        const tagBuf = new Float32Array(segCount)
        for (let i = 0; i < segCount; i++) tagBuf[i] = tags[i] ?? tags[0] ?? 0
        geometry.setAttribute('instanceTag', new InstancedBufferAttribute(tagBuf, 1))
    }
    const mesh = new Line2(geometry, material)
    if (tagSpace) mesh._tagSpace = tagSpace
    mesh.computeLineDistances()
    return mesh
}

function materializePath(event, pathGroup, shapist, sourceId, materials, tagSpace = null) {
    try {
        if (!event.points || event.points.length === 0) return
        const alpha = ColorConverter.toAlpha(event.color)
        if (alpha <= 0.001) return

        const mesh = polyline(event.points, materials.get(event.color, event.thickness, alpha), event.tags, tagSpace)
        mesh._inkStroke = true

        if (sourceId !== undefined) mesh._sourceId = sourceId
        pathGroup.add(mesh)

        if (event.filled && shapist) {
            const polyPoints = (event.fillContour ?? event.points).map(p => ({ x: p[0], y: p[1], z: p[2] }))
            const fill = shapist.addPolygon(polyPoints, {
                color: ColorConverter.toHex(event.color),
                transparent: alpha < 0.995,
                opacity: alpha,
                forceTriangulation: true
            })
            if (fill && sourceId !== undefined) fill._sourceId = sourceId
        }
    } catch (error) {
        console.warn('Error drawing path:', error)
    }
}

const SELF_SOURCE = 'self'

function newRun(event, source, layer, materials, tagSpace = null, alpha = 1) {
    const line = new GrowLine(materials.getInk(event.thickness, alpha))
    line.mesh._inkStroke = true
    line.mesh._sourceId = source
    if (tagSpace) line.mesh._tagSpace = tagSpace
    layer.group.add(line.mesh)
    return { runId: event.runId, source, tagSpace, line }
}

export function accumulateTrail(event, layer, materials, tagSpace = null) {
    if (!event.points || event.points.length === 0) return layer
    const alpha = ColorConverter.toAlpha(event.color)
    if (alpha <= 0.001) {
        const source = event.sourceId != null ? event.sourceId : SELF_SOURCE
        const open = layer.trails.get(source)
        if (open) { open.line.sync(); layer.trails.delete(source) }
        return layer
    }

    const source = event.sourceId != null ? event.sourceId : SELF_SOURCE

    if (event.filled) {
        const open = layer.trails.get(source)
        if (open) { open.line.sync(); layer.trails.delete(source) }
        materializePath(event, layer.group, layer.shapist, source, materials, tagSpace)
        return layer
    }

    let tr = layer.trails.get(source)
    if (!(tr && tr.runId === event.runId && tr.tagSpace === tagSpace)) {
        if (tr) tr.line.sync()
        tr = newRun(event, source, layer, materials, tagSpace, alpha)
        layer.trails.set(source, tr)
    }
    tr.line.append(event.points, ColorConverter.toRGBArray(event.color), event.tags)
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

export function syncLiveTip(layer, from, to, color, thickness, materials, tag = 0, tagSpace = null, points = null) {
    const alpha = ColorConverter.toAlpha(color)
    if (alpha <= 0.001) {
        hideLiveTip(layer)
        return
    }
    const curved = Array.isArray(points) && points.length > 2
    if (!curved && (!from || !to)) return hideLiveTip(layer)
    if (!curved && from[0] === to[0] && from[1] === to[1] && from[2] === to[2]) {
        hideLiveTip(layer)
        return
    }
    const count = curved ? points.length : 2
    const segCount = count - 1
    const mat = materials.get(color, thickness, alpha)
    if (!layer.tip || layer.tip.capacity < segCount) {
        let capacity = layer.tip?.capacity ?? 1
        while (capacity < segCount) capacity *= 2
        const coords = new Float32Array(capacity * 6)
        const tags = new Float32Array(capacity)
        const geometry = new LineSegmentsGeometry().setPositions(coords)
        const pbuf = geometry.attributes.instanceStart.data.setUsage(DynamicDrawUsage)
        const tbuf = new InstancedBufferAttribute(tags, 1).setUsage(DynamicDrawUsage)
        geometry.setAttribute('instanceTag', tbuf)
        const mesh = layer.tip?.mesh ?? new Line2(geometry, mat)
        if (layer.tip) {
            layer.tip.geometry.dispose()
            mesh.geometry = geometry
        } else {
            mesh._ephemeralTip = layer.event?.type !== 'pathmark'
            mesh.frustumCulled = false
            layer.group.add(mesh)
        }
        layer.tip = { capacity, coords, tags, pbuf, tbuf, geometry, mesh, active: null }
    }
    const { coords, tags, pbuf, tbuf, geometry, mesh } = layer.tip
    let drawn = 0
    for (let i = 0; i < segCount; i++) {
        const a = curved ? points[i] : from, b = curved ? points[i + 1] : to
        if (!a || !b) continue
        const j = drawn * 6
        coords[j] = a[0]; coords[j + 1] = a[1]; coords[j + 2] = a[2]
        coords[j + 3] = b[0]; coords[j + 4] = b[1]; coords[j + 5] = b[2]
        tags[drawn++] = tag
    }
    if (!drawn) return hideLiveTip(layer)
    geometry.instanceCount = drawn
    pbuf.needsUpdate = true
    tbuf.needsUpdate = true
    mesh._tagSpace = tagSpace
    if (mesh.material !== mat) mesh.material = mat
    layer.tip.mesh.visible = true
    if (!mesh._ephemeralTip) return
    layer.tip.active = {
        from: [from[0], from[1], from[2]],
        to: [to[0], to[1], to[2]],
        ...(curved ? { points: points.map(p => [p[0], p[1], p[2]]) } : null),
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

function markLine(mesh, points, dots, event, material, materials) {
    const count = dots ? points.length / 2 : points.length - 1
    let geometry = mesh?.geometry
    if (!geometry || geometry.attributes.instanceStart.count < count ||
        !!geometry.attributes.instanceTag !== !!event.tag) {
        const capacity = 2 ** Math.ceil(Math.log2(count))
        geometry = new LineSegmentsGeometry().setPositions(new Float32Array(capacity * 6))
        geometry.attributes.instanceStart.data.setUsage(DynamicDrawUsage)
        if (event.tag) geometry.setAttribute('instanceTag',
            new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage))
        if (mesh) {
            mesh.geometry.dispose()
            mesh.geometry = geometry
        } else mesh = new Line2(geometry, material)
        mesh.computeLineDistances()
        geometry.attributes.instanceDistanceStart.data.setUsage(DynamicDrawUsage)
    }
    if (material && mesh.material !== material && materials?.baseOf?.(mesh.material) !== material) {
        materials?.release?.(mesh)
        mesh.material = material
    }
    mesh._tagSpace = event.tagSpace
    geometry.instanceCount = count
    const { instanceStart, instanceEnd, instanceTag, instanceDistanceStart } = geometry.attributes
    const positions = instanceStart.data, distances = instanceDistanceStart.data
    const box = geometry.boundingBox.makeEmpty()
    let length = 0
    for (let i = 0; i < count; i++) {
        const j = dots ? i*2 : i
        const a = points[j], b = points[j+1]
        instanceStart.setXYZ(i, a[0], a[1], a[2] ?? 0)
        instanceEnd.setXYZ(i, b[0], b[1], b[2] ?? 0)
        _start.fromBufferAttribute(instanceStart, i)
        _end.fromBufferAttribute(instanceEnd, i)
        box.expandByPoint(_start).expandByPoint(_end)
        distances.array[i*2] = length
        length = Math.fround(length + _start.distanceTo(_end))
        distances.array[i*2+1] = length
    }
    box.getBoundingSphere(geometry.boundingSphere)
    if (instanceTag) {
        instanceTag.array.fill(event.tag, 0, count)
        instanceTag.needsUpdate = true
    }
    positions.needsUpdate = true
    distances.needsUpdate = true
    return mesh
}

const _start = new Vector3(), _end = new Vector3()
function materializePathMark(event, groups, ctx) {
    const store = ctx.paths
    if (!store || !event.key) return

    const runs = [], dots = []
    for (const run of event.runs ?? []) {
        if (!Array.isArray(run) || !run.length) continue
        if (run.length === 1) dots.push(run[0], run[0])
        else runs.push(run)
    }
    if (dots.length) runs.push(dots)
    let entry = store.get(event.key)
    if (!entry) {
        entry = { lines: [], event, group: groups.pathGroup, tip: null }
        store.set(event.key, entry)
    }
    const material = ctx.materials?.get(event.color, event.thickness)
    for (let i = 0; i < runs.length; i++) {
        const prior = entry.lines[i]
        const line = markLine(prior, runs[i], runs[i] === dots, event, material, ctx.materials)
        if (!prior) {
            groups.pathGroup?.add?.(line)
            entry.lines.push(line)
        }
    }
    for (const stale of entry.lines.slice(runs.length)) {
        groups.pathGroup?.remove?.(stale)
        ctx.materials?.release?.(stale)
        stale.traverse?.(disposeMarkMesh)
    }
    entry.lines.length = runs.length
    hideLiveTip(entry)
    entry.event = event
    ctx.requestRender?.()
}

function disposeMarkMesh(object) {
    object.geometry?.dispose?.()
}
function materializeVector(event, groups, ctx) {
    const store = ctx.vectors
    if (!store || !event.from || !event.to) return
    const material = ctx.materials?.get(event.color, event.thickness)
    let entry = store.get(event.name)
    const line = markLine(entry?.line, [event.from, event.to], false, event, material, ctx.materials)
    if (!entry) {
        groups.pathGroup?.add?.(line)
        const head = new Group()
        const cone = new Mesh(arrowGeometry(), new MeshBasicMaterial({ color: event.color }))
        cone.position.y = -0.5
        head.add(cone)
        groups.pathGroup?.add?.(head)
        entry = { line, head, cone, event }
        store.set(event.name, entry)
    } else {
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
