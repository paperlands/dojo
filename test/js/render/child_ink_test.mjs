import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group } from '../../../assets/js/utils/three-entry.js'
import { materialize, createMaterialCache, flushTrail } from '../../../assets/js/turtling/materializer.js'
import Shape from '../../../assets/js/turtling/render/shape.js'
import { createScheduler, metaRoot } from '../../../assets/js/turtling/scheduler.js'
import { deps, fork, IDENT } from '../laws/harness.mjs'

function draw(source, execOpts = {}, channelCapacity = 64) {
    const scheduler = createScheduler(metaRoot(), { createDeps: deps, execOpts, channelCapacity, clock: () => 0 })
    const frame = scheduler.hotSwapChild('pen', {
        ...fork('pen', source), source: { docId: 'walk', sourceRev: 1 },
    })
    const events = frame.channel.drain()
    for (let tick = 0; !frame.done && tick < 64; tick++) {
        scheduler.tick(tick * 1000)
        events.push(...frame.channel.drain())
    }
    assert.deepEqual(scheduler.errors, [])
    assert.ok(frame.done)
    const paths = events.filter(e => e.type === 'path')
    const faces = events.filter(e => e.type === 'face')
    const layer = { group: new Group(), trails: new Map() }
    const materials = createMaterialCache()
    const shapist = new Shape(layer.group)
    const ctx = { layer, materials, shapist }
    for (const event of events) {
        if (event.type === 'path' || event.type === 'face') materialize(event, {}, ctx)
    }
    flushTrail(layer)
    const meshes = layer.group.children.filter(mesh => mesh._inkStroke)
    const edges = meshes.flatMap(({ geometry, material }) => {
        const { instanceStart: a, instanceEnd: b } = geometry.attributes
        return Array.from({ length: geometry.instanceCount }, (_, i) =>
            [a.getX(i), a.getY(i), b.getX(i), b.getY(i), material.linewidth])
    })
    assert.equal(frame.ink.resident, edges.length)
    return { ledger: frame.actorState.cueLedger, paths, faces, meshes, materials, edges, polygons: shapist.getMeshes() }
}

const line = 'fw 100\nbold 10\nfw 100'
const expected = [[0, 0, 100, 0, 2], [100, 0, 200, 0, 20]]

for (const [name, source, options] of [
    ['default', line],
    ['general executor', 'turnSpeed 30\n' + line],
    ['paced', 'speed 100\n' + line],
    ['one edge per path', line, { strokeMax: 2 }],
    ['breath', line, { flushOnBreath: true, breathEvery: 1 }],
    ['world destination', 'fw 100\nbold 10\ngoto [200,0,0]'],
]) {
    test(`each leg keeps its own pen: ${name}`, () => {
        const { edges, paths, ledger } = draw(source, options, 1)
        assert.deepEqual(edges, expected)
        assert.equal(new Set(paths.map(path => path.runId)).size, 2)
        assert.notEqual(paths[0].tags[0], paths[1].tags[0])
        for (const path of paths) {
            const segments = []
            ledger.collectSelectedSegments({ [path.tags[0]]: true }, IDENT, segments)
            assert.deepEqual(segments, [{ from: path.points[0], to: path.points[1] }])
        }
    })
}

test('at either side of the default buffer cut, the author chooses the width transition', () => {
    for (const n of [510, 511, 512]) {
        const { edges } = draw(`loop ${n} do\n fw 1\nend\nbold 10\nfw 1\nfw 1`)
        assert.equal(edges.length, n + 2)
        assert.ok(edges.every(([x, , end, , width], i) => x === i && end === i + 1 && width === (i < n ? 2 : 20)))
    }
})

test('changing the pen without drawing cannot partition a line', () => {
    const { paths, edges } = draw('fw 100\nbold 10\ncolor red\nbold 1\ncolor "#000000"\nfw 100')
    assert.equal(paths.length, 1)
    assert.deepEqual(edges, [[0, 0, 100, 0, 2], [100, 0, 200, 0, 2]])
})

test('24 opaque colours share one material and mesh but retain their edge colours', () => {
    const { paths, meshes, materials, edges } = draw('loop 24 do\n color count/24\n fw 10\nend')
    assert.equal(paths.length, 24)
    assert.equal(new Set(paths.map(path => path.runId)).size, 1)
    assert.equal(meshes.length, 1)
    assert.equal(materials.size, 1)
    assert.equal(edges.length, 24)
    const { instanceColorStart: a, instanceColorEnd: b } = meshes[0].geometry.attributes
    assert.notEqual(a.getY(0), a.getY(12))
    for (let i = 0; i < 24; i++) assert.equal(a.getY(i), b.getY(i))
})

test('the first edge of a sampled arc owns the new pen, even across path cuts', () => {
    const source = 'fw 10\nbold 4\narc 10 90\nfw 5'
    const { edges } = draw(source)
    assert.ok(edges.length > 3)
    assert.deepEqual(edges[0], [0, 0, 10, 0, 2])
    assert.ok(edges.slice(1).every(e => e[4] === 8))
    assert.deepEqual(draw(source, { strokeMax: 3 }).edges, edges)
})

const square = 'fw 10\nrt 90\ncolor red\nbold 5\nfw 10\nrt 90\nfw 10\nrt 90\nfw 10\ncolor blue\nfill'
for (const [name, source, options] of [
    ['instant', square],
    ['flushed', square, { strokeMax: 2 }],
    ['paced', 'speed 100\n' + square],
    ['mixed', square.replace('color red', 'wait 0.1\nspeed 100\ncolor red')],
]) {
    test(`fill paints the whole boundary without restroking it: ${name}`, () => {
        const { faces, edges, polygons } = draw(source, options, 1)
        assert.deepEqual(edges.map(e => e[4]), [2, 10, 10, 10])
        assert.equal(faces.length, 1)
        assert.equal(faces[0].color, 'blue')
        assert.equal(polygons.length, 1)
        assert.equal(polygons[0].material.color.getHex(), 0x0000ff)
        assert.deepEqual(faces[0].points.map(p => p.map(x => Math.round(x) || 0)),
            [[0, 0, 0], [10, 0, 0], [10, -10, 0], [0, -10, 0], [0, 0, 0]])
    })
}

test('a zero-distance jump lifts the pen even at a shared endpoint', () => {
    for (const pace of ['', 'speed 100\n']) {
        const { paths, faces } = draw(pace + 'fw 10\njmp 0\nfw 10\nrt 90\nfw 10\nfill\nfill')
        assert.notEqual(paths[0].runId, paths[1].runId)
        assert.equal(faces.length, 1)
        assert.deepEqual(faces[0].points[0], [10, 0, 0])
    }
})
