import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPeerCues, peerGhostSpecs } from '../../../assets/js/hooks/shell/peer-cues.js'
import { createOuterPlayback } from '../../../assets/js/hooks/shell/outer-playback.js'
import { createScenePlayback } from '../../../assets/js/hooks/shell/scene-playback.js'
import { PEER } from '../../../assets/js/kernel/witness.js'
import { createCuePick } from '../../../assets/js/turtling/cue_pick.js'
import { readCuePalette } from '../../../assets/js/turtling/cue_primitives.js'
import { polylineEpoch } from '../../../assets/js/turtling/epoch.js'
import { reparseProgram } from '../../../assets/js/turtling/parse.js'
import { buildWorld, drive } from '../laws/harness.mjs'

const seg = (from, to) => ({ from, to })
const who = { addr: 'peer-7', line: 3, name: 'Ada' }

test('contiguous segments coalesce into one run, and the run is the terminal voice', () => {
    const specs = peerGhostSpecs({ segments: [seg([0, 0, 0], [10, 0, 0]), seg([10, 0, 0], [20, 0, 0])] }, who)
    assert.equal(specs.length, 1)
    assert.equal(specs[0].origin, 'peer', 'the only run carries the single terminal head')
    assert.deepEqual(specs[0].meta, who)
})

test('a pen-up gap is never bridged: two runs, one calm and one terminal', () => {
    const specs = peerGhostSpecs({
        segments: [seg([0, 0, 0], [10, 0, 0]), seg([40, 0, 0], [50, 0, 0])],
    }, who)
    assert.equal(specs.length, 2, 'a jmp between strokes must not become a chord')
    assert.deepEqual(specs.map(spec => spec.origin), ['trace', 'peer'])
})

test('a truncated walk falls back to an honest point, never a partial polyline', () => {
    const specs = peerGhostSpecs({
        segments: [seg([0, 0, 0], [10, 0, 0])],
        segmentsOverflow: true,
        heads: [{ position: [10, 0, 0] }],
    }, who)
    assert.equal(specs.length, 1)
    assert.equal(specs[0].origin, 'point')
    assert.equal(specs[0].anchor, 'from-here')
})

test('a pure turn with no travel still leaves a clickable gaze', () => {
    const specs = peerGhostSpecs({ segments: [], glides: [], turns: [{ position: [5, 5, 0] }] }, who)
    assert.equal(specs.length, 1)
    assert.equal(specs[0].origin, 'point')
})

test('travel without strokes (a jmp) coalesces from glides', () => {
    const specs = peerGhostSpecs({ segments: [], glides: [seg([0, 0, 0], [30, 0, 0])] }, who)
    assert.equal(specs.length, 1)
    assert.equal(specs[0].origin, 'peer')
})

test('nothing to point at means no ghost at all', () => {
    assert.deepEqual(peerGhostSpecs({ segments: [], glides: [], heads: [], turns: [] }, who), [])
    assert.deepEqual(peerGhostSpecs(null, who), [])
})

test('a zero-length run falls through to an honest point instead of throwing', () => {
    const specs = peerGhostSpecs({ segments: [seg([5, 0, 0], [5, 0, 0])], heads: [{ position: [5, 0, 0] }] }, who)
    assert.equal(specs.length, 1, 'polylineEpoch returns null for degenerate travel; the point carries the gaze')
    assert.equal(specs[0].origin, 'point')
})

test('a walk that is only a zero-length run and nothing else emits no ghost', () => {
    assert.deepEqual(peerGhostSpecs({ segments: [seg([5, 0, 0], [5, 0, 0])] }, who), [])
})

function makeDoc(text) {
    const lines = text.split('\n')
    const starts = []
    let pos = 0
    for (const line of lines) {
        starts.push(pos)
        pos += line.length + 1
    }
    return {
        toString: () => text,
        lineAt(offset) {
            let idx = 0
            for (let i = 0; i < starts.length; i++) {
                if (starts[i] <= offset) idx = i
            }
            return { number: idx + 1, from: starts[idx] }
        },
        offsetOfLine(lineNumber) {
            return starts[Math.max(0, Math.min(starts.length - 1, lineNumber - 1))]
        },
    }
}

function outerBench({ hasGpuCue = false } = {}) {
    let scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const parseMemo = new Map()
    const cues = new Map()
    const passWatchers = new Set()
    const acceptedWatchers = new Set()
    const selectionWatchers = new Set()
    let clock = 1000
    let held = true
    let offAccepted = null

    const attachScheduler = (next) => {
        offAccepted?.()
        scheduler = next
        offAccepted = scheduler.onAcceptedChange(() => {
            for (const fn of [...acceptedWatchers]) fn()
        })
    }
    attachScheduler(scheduler)

    const cuePick = createCuePick({
        pickTime: (_pt, _radius, filter) => {
            const tracks = scheduler.ghosts.sampleSpan(0, 1000)
            for (const track of tracks) {
                const candidate = {
                    ghostId: track.id,
                    tMs: track.samples?.[0]?.tMs ?? 0,
                    voice: track.voice,
                    pick: track.pick,
                    group: track.group,
                    meta: track.meta,
                }
                if (!filter || filter(candidate)) return candidate
            }
            return null
        },
        hasGhosts: () => scheduler.ghosts.size > 0,
        isHeld: () => held,
        isHandGrabbing: () => false,
        setGhostHover: () => {},
    })

    const turtle = {
        get scheduler() { return scheduler },
        hasGpuCue,
        upsertAmbient(slot, name, code, options = {}) {
            const heldDoc = parseMemo.get(slot)
            const ast = options.nodes ?? reparseProgram(code, heldDoc?.text ?? null, heldDoc?.ast ?? null)
            parseMemo.set(slot, { text: code, ast })
            scheduler.hotSwapChild(slot, {
                name,
                source: options.source ?? null,
                code: { ast, functions: null },
                style: { color: 'silver' },
            }, { deferStart: true, fresh: options.fresh === true })
            options.preparePlay?.()
            drive(scheduler)
            return { success: true }
        },
        removeAmbient(slot) {
            scheduler.removeChild(slot)
            parseMemo.delete(slot)
        },
        programFor(slot) { return parseMemo.get(slot)?.ast ?? null },
        light() {},
        reflectGate() {},
        handLocalChoices() { return [] },
        setCue(key, cue) {
            if (cue == null) cues.delete(key)
            else cues.set(key, cue)
        },
        onPass(fn) {
            passWatchers.add(fn)
            return () => passWatchers.delete(fn)
        },
        onAcceptedChange(fn) {
            acceptedWatchers.add(fn)
            return () => acceptedWatchers.delete(fn)
        },
        setGhostPickHandler(voice, handler, opts) {
            return cuePick.setHandler(voice, handler, opts)
        },
    }

    const law = {
        seatOf: (addr, place) => `${place}/${addr}`,
        bindingsOf: (addr, place) => [{ root: 'document', slot: `${place}/${addr}` }],
    }
    const playback = createScenePlayback(turtle, { law, grantOf: () => null })
    const controls = selected => playback.controls('outer', selected, { peerCues: true })

    let doc = makeDoc('')
    const mount = {
        shell: {
            state: {
                get doc() { return doc },
                selection: { ranges: [{ from: 0, to: 0 }] },
            },
        },
        selectionBridge: {
            sub(fn) {
                selectionWatchers.add(fn)
                return () => selectionWatchers.delete(fn)
            },
        },
    }

    const outer = createOuterPlayback(turtle, {
        terminals: { get: () => mount, watch: () => () => {} },
        controls,
        treeOf: addr => turtle.programFor(`outer/${addr}`),
        now: () => clock,
    })

    const admitOuter = (addr, code, { line = 1 } = {}) => {
        playback.perform({
            gone: [],
            source: code,
            runs: [{ slot: `outer/${addr}`, name: addr, code }],
        }, { addr, witness: PEER })
        doc = makeDoc(code)
        const offset = doc.offsetOfLine(line)
        mount.shell.state.selection = { ranges: [{ from: offset, to: offset }] }
        outer.onAdmitted()
    }

    const moveCaretLine = (line) => {
        const offset = doc.offsetOfLine(line)
        mount.shell.state.selection = { ranges: [{ from: offset, to: offset }] }
        for (const fn of [...selectionWatchers]) fn()
    }

    const firePass = () => {
        for (const fn of [...passWatchers]) fn()
    }

    return {
        turtle,
        get scheduler() { return scheduler },
        swapScheduler(next) {
            parseMemo.clear()
            attachScheduler(next)
        },
        cues,
        cuePick,
        playback,
        controls,
        mount,
        outer,
        admitOuter,
        moveCaretLine,
        firePass,
        passWatcherCount: () => passWatchers.size,
        now: () => clock,
        advanceClock: (ms) => { clock += ms },
    }
}

test('settled peer gaze produces zero ghosts.revision or lamp churn across repeated refreshes and passes', () => {
    const b = outerBench()
    const attend = { line: 1, attention: 'peer', name: 'Ada', drafting: false }
    b.admitOuter('Ada', 'fw 20\nrt 90\nfw 15')
    const binding = b.outer.port.bind({ addr: 'Ada', mount: b.mount, readPeerAttend: () => attend })

    assert.equal(b.scheduler.ghosts.hasGroup('peer:Ada'), true)
    const rev = b.scheduler.ghosts.revision
    const lamp = b.cues.get('outer-walk-lamp')

    binding.onPeerAttend()
    binding.onPeerAttend()
    b.firePass()
    b.firePass()
    assert.equal(b.scheduler.ghosts.revision, rev, 'settled gaze must not bump ghosts.revision or schedule idle renders')
    assert.strictEqual(b.cues.get('outer-walk-lamp'), lamp, 'settled gaze must not rebuild the live lamp either')

    attend.line = 3
    binding.onPeerAttend()
    assert.ok(b.scheduler.ghosts.revision > rev, 'moving the peer line must actually republish')
    const tracks = b.scheduler.ghosts.sampleSpan(0, 1000).filter(t => t.group === 'peer:Ada')
    assert.equal(tracks.length, 1)
    assert.equal(tracks[0].meta.line, 3)

    b.outer.close()
})

test('swapping turtle.scheduler clears abandoned s1 ghosts, keeps picking alive on s2, and unsubscribes on dispose', () => {
    const b = outerBench()
    const s1 = b.scheduler
    const inspected = []
    const attend = { line: 1, attention: 'peer', name: 'Ada', drafting: false }
    b.admitOuter('Ada', 'fw 25')
    const binding = b.outer.port.bind({
        addr: 'Ada',
        mount: b.mount,
        readPeerAttend: () => attend,
        onInspectPeer: meta => inspected.push(meta),
    })

    assert.equal(s1.ghosts.hasGroup('peer:Ada'), true)
    assert.equal(b.passWatcherCount(), 2)

    const s2 = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    b.swapScheduler(s2)
    b.admitOuter('Ada', 'fw 25')
    binding.onPeerAttend()

    assert.equal(s1.ghosts.hasGroup('peer:Ada'), false, 'abandoned scheduler must not retain orphaned peer ghosts')
    assert.equal(s2.ghosts.hasGroup('peer:Ada'), true, 'replacement scheduler receives the live peer ghost')

    const down = b.cuePick.pointerDown([10, 0], { pointerId: 9 })
    assert.equal(down.claimed, true, 'pick handler must remain wired after scheduler swap')
    assert.deepEqual(inspected, [{ addr: 'Ada', line: 1, name: 'Ada' }])

    binding.release()
    assert.equal(s2.ghosts.hasGroup('peer:Ada'), false)
    assert.equal(b.passWatcherCount(), 0, 'dispose must release onPass subscription')
    b.outer.close()
})

test('A -> A rebind is silent and A -> B removes peer:A strictly before adding peer:B', () => {
    const b = outerBench()
    const ghosts = b.scheduler.ghosts
    const snapshots = []
    let maxPeerGroups = 0

    const livePeerGroups = () => [...new Set(
        ghosts.sampleSpan(0, 1000)
            .map(t => t.group)
            .filter(g => typeof g === 'string' && g.startsWith('peer:')),
    )].sort()

    const stopWatch = ghosts.watch(() => {
        const groups = livePeerGroups()
        if (groups.length > maxPeerGroups) maxPeerGroups = groups.length
        snapshots.push(groups)
    })

    const attend = { line: 1, attention: 'peer', name: 'Ada', drafting: false }
    b.admitOuter('Ada', 'fw 15')
    const firstHandle = b.outer.port.bind({ addr: 'Ada', mount: b.mount, readPeerAttend: () => attend })
    assert.equal(ghosts.hasGroup('peer:Ada'), true)

    snapshots.length = 0
    const sameHandle = b.outer.port.bind({ addr: 'Ada', mount: b.mount, readPeerAttend: () => attend })
    assert.strictEqual(sameHandle, firstHandle)
    assert.deepEqual(snapshots, [], 'A -> A rebind must neither duplicate nor clear peer:Ada')
    assert.equal(ghosts.byGroup('peer:Ada').length, 1)

    b.admitOuter('Bibi', 'fw 30')
    snapshots.length = 0
    maxPeerGroups = 0
    attend.name = 'Bibi'
    b.outer.port.bind({ addr: 'Bibi', mount: b.mount, readPeerAttend: () => attend })

    stopWatch()
    assert.deepEqual(snapshots, [[], ['peer:Bibi']], 'peer:Ada must clear to empty before peer:Bibi is added')
    assert.equal(maxPeerGroups, 1, 'two peer:* groups must never coexist')
    assert.equal(ghosts.hasGroup('peer:Ada'), false)
    assert.equal(ghosts.hasGroup('peer:Bibi'), true)

    b.outer.close()
})

test('entering draft clears peer ghosts and drops outer lamp back to hearth on onPeerAttend with no caret move', () => {
    const b = outerBench({ hasGpuCue: true })
    const attend = { line: 1, attention: 'peer', name: 'Ada', drafting: false }
    b.admitOuter('Ada', 'fw 20\nfw 15', { line: 1 })
    const binding = b.outer.port.bind({ addr: 'Ada', mount: b.mount, readPeerAttend: () => attend })

    b.advanceClock(200)
    assert.equal(b.scheduler.ghosts.hasGroup('peer:Ada'), true)
    const beforeLamp = b.cues.get('outer-walk-lamp')
    assert.notEqual(beforeLamp.gpuState(b.now()).sunRgb, null, 'peer gaze tints the live lamp')

    attend.drafting = true
    binding.onPeerAttend()

    assert.equal(b.scheduler.ghosts.hasGroup('peer:Ada'), false, 'drafting clears peer ghost without waiting for caret move')
    const afterLamp = b.cues.get('outer-walk-lamp')
    assert.notStrictEqual(afterLamp, beforeLamp)
    assert.equal(afterLamp.gpuState(b.now() + 200).sunRgb, null, 'drafting returns the live lamp to hearth')

    b.outer.close()
})

test('canvas pick routes peer clicks above a live coincident past track and older disposers cannot clobber newer handlers', () => {
    const b = outerBench()
    const attend = { line: 1, attention: 'peer', name: 'Ada', drafting: false }
    const inspected = []
    const pastCalls = []

    b.admitOuter('Ada', 'fw 20')
    const binding = b.outer.port.bind({
        addr: 'Ada',
        mount: b.mount,
        readPeerAttend: () => attend,
        onInspectPeer: meta => inspected.push(meta),
    })

    b.scheduler.ghosts.add({
        epoch: polylineEpoch([[0, 0, 0], [20, 0, 0]], { t0Sec: 0, durationSec: 1 }),
        voice: 'past',
        group: 'pause-baseline',
        pick: 'scrub',
        mode: 'detached',
    })
    b.cuePick.setMoonScrubHandler(tMs => pastCalls.push(tMs))

    const down = b.cuePick.pointerDown([10, 0], { pointerId: 1 })
    assert.equal(down.claimed, true)
    assert.deepEqual(inspected, [{ addr: 'Ada', line: 1, name: 'Ada' }])
    assert.equal(pastCalls.length, 0, 'PICK_ORDER must route peer above coincident past scrub tracks')

    binding.release()
    const downPast = b.cuePick.pointerDown([10, 0], { pointerId: 3 })
    assert.equal(downPast.claimed, true, 'negative control: once peer clears, the coincident past track must be reachable')
    assert.equal(pastCalls.length, 1, 'proves peer beat a live past competitor rather than an unreachable track')

    const secondInspected = []
    const first = createPeerCues({
        turtle: b.turtle,
        controls: b.controls(() => 'Ada'),
        treeOf: addr => b.turtle.programFor(`outer/${addr}`),
        addr: 'Ada',
        readPeerAttend: () => attend,
        onInspect: meta => inspected.push(meta),
    })
    const second = createPeerCues({
        turtle: b.turtle,
        controls: b.controls(() => 'Ada'),
        treeOf: addr => b.turtle.programFor(`outer/${addr}`),
        addr: 'Ada',
        readPeerAttend: () => attend,
        onInspect: meta => secondInspected.push(meta),
    })
    first.dispose()
    second.refresh()

    const down2 = b.cuePick.pointerDown([10, 0], { pointerId: 2 })
    assert.equal(down2.claimed, true)
    assert.deepEqual(secondInspected, [{ addr: 'Ada', line: 1, name: 'Ada' }], 'older disposer must not clobber newer peer handler')

    second.dispose()
    b.outer.close()
})

test('Policy C lamp flips peer <-> hearth on the same line and preserves dying peer voice in both 3D GPU and 2D exhale', () => {
    const palette = readCuePalette()
    const expectedPeerRgb = palette.light ? palette.inkRgb : palette.moonRgb

    const b = outerBench({ hasGpuCue: true })
    const attend = { line: 1, attention: 'peer', name: 'Ada', drafting: false }
    b.admitOuter('Ada', 'fw 20\n\nfw 15', { line: 1 })
    const binding = b.outer.port.bind({ addr: 'Ada', mount: b.mount, readPeerAttend: () => attend })

    b.advanceClock(200)
    const peerLamp = b.cues.get('outer-walk-lamp')
    assert.deepEqual(peerLamp.gpuState(b.now()).sunRgb, expectedPeerRgb, 'following peer tints lamp with peer palette')

    attend.attention = 'reader'
    binding.onPeerAttend()
    const readerLamp = b.cues.get('outer-walk-lamp')
    assert.notStrictEqual(readerLamp, peerLamp, 'voice flip on the same line must rebuild the lamp')
    assert.equal(readerLamp.gpuState(b.now() + 200).sunRgb, null, 'reader attention restores hearth tint on the same line')

    attend.attention = 'peer'
    binding.onPeerAttend()
    const refollowLamp = b.cues.get('outer-walk-lamp')
    b.advanceClock(200)
    assert.deepEqual(refollowLamp.gpuState(b.now()).sunRgb, expectedPeerRgb)

    attend.attention = 'reader'
    b.moveCaretLine(2)
    const dyingLamp = b.cues.get('outer-walk-lamp')
    assert.notStrictEqual(dyingLamp, refollowLamp)
    const exhaleState = dyingLamp.gpuState(b.now() + 30)
    assert.equal(exhaleState.activeIntensity, 0, 'blank line has no active lamp')
    assert.ok(exhaleState.exhaleIntensity > 0, 'prior peer lamp is actively exhaling')
    assert.deepEqual(
        exhaleState.sunRgb,
        expectedPeerRgb,
        'a peer lamp exhaling after attention flipped to reader must keep its dying peer voice on GPU',
    )
    b.outer.close()

    const b2d = outerBench({ hasGpuCue: false })
    const attend2d = { line: 1, attention: 'peer', name: 'Ada', drafting: false }
    b2d.admitOuter('Ada', 'fw 20\n\nfw 15', { line: 1 })
    b2d.outer.port.bind({ addr: 'Ada', mount: b2d.mount, readPeerAttend: () => attend2d })
    b2d.advanceClock(200)

    attend2d.attention = 'reader'
    b2d.moveCaretLine(2)
    const dying2d = b2d.cues.get('outer-walk-lamp')
    const paintedBands = []
    const sink = {
        strokePolyline(_pts, bands) { paintedBands.push(bands) },
        fillPoly() {},
        fillDisc() {},
    }
    dying2d.paint({
        now: b2d.now() + 30,
        sink,
        palette,
        project: (a, b) => [[a[0], a[1]], [b[0], b[1]]],
        projectPoint: p => [p[0], p[1]],
        width: 400,
        height: 400,
        dpr: 1,
    })
    assert.ok(paintedBands.length > 0, '2D dying peer lamp must paint its exhaling stroke layer')
    const peerBand = paintedBands[0].at(-1)
    assert.equal(peerBand.width, 1.35, '2D exhale stroke must use peer hairline width (1.35), not hearth bands')
    assert.deepEqual(
        peerBand.paint.rgb,
        expectedPeerRgb,
        '2D exhale stroke must paint peer RGB rather than hearth sun RGB',
    )
    b2d.outer.close()
})

