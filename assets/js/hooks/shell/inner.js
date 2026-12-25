import { Turtle } from "../../turtling/turtle.js"
import { publishCapture, currentDemand } from "../../turtling/capture.js"
import { Recorder } from "../../turtling/export/recorder.js"
import { registerStage } from "../../turtling/stage-cell.js"
import { cameraBridge, scene } from "../../bridged.js"
import { temporal } from "../../utils/temporal.js"
import { pageLaw, CORESHELL, OUTERSHELL, SELF, PEER, heldAt } from "../../weave/page.js"
import { captureChoices } from "../../turtling/laws/hand_choices.js"
import { registerWorld, worldChanged } from "../../weave/world.js"
import { makeReflector } from "../../weave/reflect.js"
import { seatHealth } from "../../weave/seat-health.js"
import { readWounds } from "../../weave/wounds.js"
import { frameVitals, livingFamily, worldProgress } from "../../turtling/vitals.js"
import { mountReach } from "../../editor/reach.js"
import { isEditingTarget } from "../../editor/focus.js"
import { createCatchMark } from "../../editor/catch-mark.js"
import { mountDiagnosticsInk, visibleDiagnostics } from "../../editor/diagnostics.js"
import { nerve, nerveSeat } from "../nerve.js"
import { signals as S } from "../../nerve/store.js"
import { mountSun } from "../../nerve/sun.js"
import { mountSill } from "../../nerve/sill.js"
import { stageOf } from "../../turtling/playback.js"
import { admitChoices, createScenePlayback } from "./scene-playback.js"
import { createOuterPlayback } from "./outer-playback.js"
import { createDial } from "./dial.js"
import { createPlayCues, createReaderSelection } from "./core-play-cues.js"
import { createClearing } from "./clearing.js"
import { createVisitComparison } from "../../editor/visit-comparison.js"
import { createPointerPlug } from "../../turtling/plugs/pointer_plug.js"
import { createViewPlug } from "../../turtling/plugs/view_plug.js"
import { commands, listeners } from "./core.js"
import { register, putSource, getSource, get as getTerm, seatOf as termSeatOf } from "./term-cell.js"
import { selection, watchSelection } from "./selection-intent.js"
import { isKeepAddress } from "./outer-shell-payload.js"
import { isKeepRoom } from "./outer.js"
import { createCurrentAnnounce } from "./current-announce.js"
import { createArena } from "../../kernel/arena.js"
import { attach } from "../../kernel/attach.js"

import { safePush } from "../../adapter.js"
import { createJournal } from "../../keep/journal.js"
import { createWire } from "../../keep/wire.js"
import { mintSnap } from "../../keep/kinds/snap.js"
import {
    decideHand,
    decideNewHand,
    decideOrigin,
    decideSnapshot,
    mintErrorMessage,
} from "../../keep/mint-verdict.js"
import { adoptWork } from "../../keep/work.js"
import { REACH } from "../../keep/page.js"
import { askKeep, peerOf, registerDoor, registerKeeper, touched } from "../../keep/cell.js"
import { sessionName } from "./session-name.js"
import { showRecording } from "./toolbar.js"
import { forkRef, link, pullKeep, pullWork, pullLegacy } from "../../link.js"
import { fetchFragment, fragmentIndex } from "../../weave/fragments.js"
import { transpile } from "../../weave/parse.js"

export const inner = {
    events: ["seeOuterShell", "relayCamera", "selfkeepCanvas", "outerkeepCanvas",
             "writeShell", "syncShell", "opBuffer", "forkBuffer"],
    arrive: (name, payload) => selection()?.arrive(name, payload),
    mount: mountInner,
};

function mountInner(hook, { term, cm6 }) {

    const arena = hook.arena.child();

    const canvas = document.getElementById('core-canvas');

    const turtle = new Turtle(canvas, {
        instruments: {
            recorder: c => new Recorder(c, {
                onStateChange: ({ newState }) => {
                    if (arena.alive) showRecording(c.ownerDocument, newState)
                },
            }),
        },

        reveal: link.read('reveal'),

        foreignFocus: isEditingTarget,
    });
    arena.add(() => turtle.dispose());
    turtle.lendCut = () => {
        const seen = reflection()
        if (!seen || !owner) return null
        return { body: { ...seen, buffer_id: authored?.buffer_id ?? null }, claim: owner }
    }

    const stopCamera = cameraBridge.sub((payload) => turtle.stage.command(payload))
    arena.add(stopCamera)

    arena.add(turtle.attachHand())

    arena.add(registerStage(turtle));

    let playCues = null
    let sill = null
    let law = null
    let dial = null
    let clearing = null
    const coreAttended = () => law?.attentionAt?.() === CORESHELL
    let draftLine = null
    let diagnosedDoc = null
    const catchMark = createCatchMark(cm6, catchFromEditor)
    turtle.plug(createPointerPlug())
    turtle.plug(createViewPlug())
    const visitComparison = createVisitComparison()
    clearing = createClearing({
        cm6,
        turtle,
        viewOf: () => term.shell,
        bufferIdOf: () => term.currentBufferId?.() ?? null,
        readPlay: () => dial?.read?.() ?? null,
        admitted: live => core.admitted(live),
        onVisitChange: () => sill?.paint(),
        visitComparison,
        onAuditionVisibilityChange: event => playCues?.onAttentionChange(event),
        onCommitPreview: (id, shown) => {
            if (coreAttended()) playCues?.carryPreview(id, shown)
        },
    })
    arena.add(clearing.dispose)
    const desk = document.getElementById("shell-desk")
    if (desk) {
        let light = 0
        const reflectLight = ({ focusLight = 0 }) => {
            const next = Math.round(focusLight * 255)
            if (next === light) return
            light = next
            desk.toggleAttribute("data-walk-focus", light > 0)
            if (light) desk.style.setProperty("--walk-light", String(light / 255))
            else desk.style.removeProperty("--walk-light")
        }
        arena.add(turtle.onViewFrame(reflectLight))
        arena.add(() => reflectLight({}))
    }
    term.inner({
        onLineNumber: catchFromEditor,
        gutterMark: catchMark.extension,
        leadingExtensions: [...clearing.extensions, cm6.EditorView?.updateListener?.of(({ state, startState, docChanged }) => {
            if (state.doc === diagnosedDoc) {
                const line = clearing.faces.completion.draftLine()
                if (line === draftLine) return
                draftLine = line
            } else if (!docChanged || !cm6.diagnosticCount(startState)) return
            queueMicrotask(() => {
                if (arena.alive && state.doc === term.shell.state.doc) wounds.changed()
            })
        }) ?? []],

        onDoc: (content, meta) => {
            const moved = mapCatchLine(dial.catchReading(), meta?.before, term.shell?.state.doc, meta?.changes)
            if (moved) dial.docMoved(moved)
            else dial.docChanged()
            playCues?.onDocChange(meta)
            clearing.onDoc({ ...meta, text: content })
        },
        onBeforeSwitch: (id, nextId) => {
            if (id === nextId) {
                endHoldings()
                coreReader.clear()
                diagnosedDoc = null
                draftLine = null
                wounds.changed()
            } else if (dial && owner?.place === CORESHELL && owner.buffer_id === id) dial.leaveDocument(id)
            return clearing.onBeforeBufferSwitch()
        },
        onAfterSwitch: (id) => clearing.onBufferSwitch(id),
        onReturn(id, passage) {
            if (owner?.place === CORESHELL && owner.buffer_id === id) clearing.onReturn(id, passage)
        },
    });

    register("coreshell", term, arena.add);
    if (!arena.alive) return { arena };

    const perf = link.read('perf')
    if (perf != null) {
        if (perf !== 'trace') {
            import('../../turtling/profile/overlay.js')
                .then(m => { if (arena.alive) arena.add(m.attachProfilerOverlay(turtle)); })
                .catch(err => console.warn('profiler overlay failed to load:', err));
        }
        import('../../turtling/probe.js')
            .then(m => { if (arena.alive) arena.add(m.attachProbe(turtle, law, { authoredOf: () => authored?.addr ?? null })); })
            .catch(err => console.warn('probe failed to load:', err));
    }

    turtle._onShout = (source, msg, payload) => {
        nerve()?.push(S.shout(source, msg, payload))
    }

    const executeCommand  = commands.execute(term);
    const cameraCommand   = commands.camera(cameraBridge);
    const saveImage       = commands.saveImage();
    const saveRecording   = commands.saveRecording();

    law = pageLaw()
    law.look(CORESHELL)
    if (isKeepRoom()) law.look(OUTERSHELL)

    const attendance = document.getElementById("shell-attendance")
    const paintAttendance = () => {
        const at = law.attentionAt()
        attendance?.classList.toggle("is-core", at === CORESHELL)
        attendance?.classList.toggle("is-outer", at === OUTERSHELL)
    }
    paintAttendance()

    let authored = null
    let owner = getSource() ?? null
    let coreSourceRelease = null
    const playback = createScenePlayback(turtle, { law, grantOf: () => owner })
    const core = playback.controls(CORESHELL, () => term.currentBufferId())
    dial = createDial(turtle, {
        ...core,
        catchable: (play) => !!authored && core.source(play) === authored.text &&
            term.shell.state.doc.toString() === authored.text,
        docOf: () => term.shell?.state?.doc ?? null,
        acted: () => {
            sun.tick()
            paintInstruments()
        },
        restoreSource: (source) => term.setValue?.(typeof source === 'string' ? source : source?.toString?.() ?? ''),
        diff: {
            show(source) {
                if (visitComparison.reference(source)) clearing.faces.witness.refresh()
                term.setPauseDiff?.(source)
            },
            clear() {
                if (visitComparison.reference(null)) clearing.faces.witness.refresh()
                term.clearPauseDiff?.()
            },
        },
    })
    const treeOf = (addr, place) => turtle.programFor(law.seatOf(addr, place)) ?? law.tree(addr, place)
    const coreReader = createReaderSelection(() => term.shell, () => term.currentBufferId())
    playCues = createPlayCues({
        turtle, controls: core, treeOf,
        readLiveDoc: coreReader.read,
        isLampSuppressed: (admitted) => {
            if (!coreAttended()) return true
            return clearing.faces.witness.suppressesLamp() || clearing.faces.audition.suppressesLamp(admitted.addr)
        },
    })
    arena.add(playCues.dispose)
    arena.add(term.selectionBridge.sub(sample => {
        const { selection, reader } = sample
        if (reader && coreAttended()) coreReader.select(sample)
        playCues.onCursorChange()
        clearing.onSelection(selection, sample.docChanged)
    }))
    const outerPlayback = createOuterPlayback(turtle, {
        terminals: termSeatOf(OUTERSHELL),
        controls: selectedAddr => playback.controls(OUTERSHELL, selectedAddr, { passiveCues: true }),
        treeOf,
        attended: () => law.attentionAt() === OUTERSHELL,
        acted: () => { paintInstruments(); worldChanged() },
    })
    arena.add(outerPlayback.close)

    const endHoldings = () => {
        dial.ended()
        outerPlayback.ended()
        playCues.onLost()
        clearing.clear()
    }
    const setOwner = (claim) => {
        if (owner === claim) return
        const subjectChanged = !owner || !claim || owner.place !== claim.place ||
            owner.addr !== claim.addr || (owner.buffer_id ?? null) !== (claim.buffer_id ?? null)
        owner = claim
        if (subjectChanged) {
            endHoldings()
            turtle.exhaleMoonlight?.()
            outerPlayback.onAdmitted()
        }
        paintInstruments()
    }
    sill = mountSill(document.getElementById("core-sill"), {
        read: () => dial.read(),
        visits: clearing.faces.witness,
        onEscape: (e) => clearing.handleEscape(e.target),
    })
    arena.add(turtle.onMoonChange?.(() => {
        clearing.onMoonChange()
        paintInstruments()
        worldChanged()
    }) ?? (() => {}))
    const announcement = document.getElementById('core-source-catch')
    function catchFromEditor(view, line) {
        return view === term.shell && dial.catchLine(line)
    }
    let markQueued = false
    const paintInstruments = () => {
        sill.paint()
        if (markQueued) return
        markQueued = true
        queueMicrotask(() => {
            markQueued = false
            if (!arena.alive) return
            clearing.onPlay()
            const mark = dial.catchReading()
            const state = !mark ? null : mark.hit ? 'hit' : mark.available ? 'armed' : 'unavailable'
            catchMark.paint(term.shell, mark?.line, state)
            const message = !mark ? '' : mark.hit ? `Caught line ${mark.line}`
                : mark.available ? `Breakpoint on line ${mark.line}`
                : `No catchable command on line ${mark.line}`
            if (announcement && announcement.textContent !== message) announcement.textContent = message
        })
    }
    arena.add(sill.destroy)
    arena.add(() => dial.close())

    turtle._onHandInput = (seatKey) => {
        if (!authored) return

        if (law.bindingsOf(authored.addr, authored.place, SELF).some(({ slot }) => slot === seatKey)) {
            turtle.reflectChanged()
        }
    }

    const disown = (addr, place = null) => {
        const mine = (x) => x?.addr === addr && (place == null || x.place === place)
        const wasAuthored = mine(authored)
        const wasOwner = mine(owner)
        if (wasAuthored) authored = null
        if (wasOwner) owner = null

        if (wasOwner) {
            if (place !== OUTERSHELL) {
                dial.ended()
                playCues.onLost()
            }
            if (place !== CORESHELL) outerPlayback.ended()
        }
        if (wasAuthored || wasOwner) paintInstruments()
    }

    const reached = new Map()
    const attentionOn = (addr) => (reached.has(addr) ? { line: reached.get(addr) } : null)

    const innerReach = mountReach(term.shell, {
        gate: () => coreAttended() && law.hasPage(term.currentBufferId(), CORESHELL),
        publish: (line) => scene.attend(term.currentBufferId(), line, { place: CORESHELL }),
    })
    arena.add(innerReach.cleanup)

    const cursorLine = (addr) => {
        if (addr !== term.currentBufferId()) return null
        const v = term.shell
        if (!v || v.destroyed) return null
        try { return v.state.doc.lineAt(v.state.selection.main.head).number }
        catch { return null }
    }

    const outerCursorLine = () => {
        const outer = getTerm("outershell")
        const v = outer?.shell
        if (!v || v.destroyed) return null
        try { return v.state.doc.lineAt(v.state.selection.main.head).number }
        catch { return null }
    }

    const seatingAttention = (addr, place = CORESHELL) => {
        const line = place === OUTERSHELL ? outerCursorLine() : cursorLine(addr)
        if (line != null) return { line }
        return attentionOn(addr)
    }

    const authoredAttention = () => {
        if (!authored) return null
        return seatingAttention(authored.addr, authored.place)
    }

    const reflector = makeReflector({
        tree: (addr, place) => law.tree(addr, place)
            ?? turtle.programFor(law.seatOf(addr, place)) ?? null,
        ailments: () => turtle.ailments,
        seatOf: (addr, place) => law.seatOf(addr, place),
    })
    const askDiagnostics = (addr, place = CORESHELL) => reflector.ask(addr, place)

    const reflection = () => {
        if (!authored || !owner || authored.claim !== owner) return null
        const seen = reflector.of({
            addr: authored.addr,
            place: authored.place,
            source: authored.text,
            attend: authoredAttention(),
        })
        if (!seen) return null

        const bindings = law.bindingsOf(authored.addr, authored.place, SELF)
        const choices = captureChoices(
            law.choicesOf(authored.addr, authored.place, SELF),
            bindings,
            (slot) => turtle.handLocalChoices(slot),
            (slot) => !!turtle.scheduler?.root?.children?.has(slot),
        )
        return choices ? { ...seen, choices } : seen
    }

    const progressAt = (place) =>
        worldProgress(turtle.scheduler, place ? law.slotsAt(place) : null)

    const progressFor = (place) => ({ ...progressAt(place), held: heldAt(stageOf(turtle), place) })

    if (typeof window !== "undefined") {
        arena.on(window, "keydown", (e) => {
            if (e.key !== "Escape" || e.isComposing || e.repeat || e.defaultPrevented) return
            if (clearing.handleEscape(e.target)) e.preventDefault()
        })
    }

    const worldFaces = {
        watchOuterDraw: (addr, drawn) => turtle.watchSeatDraw(
            law.bindingsOf(addr, OUTERSHELL, PEER).map(({ slot }) => slot), drawn,
        ),
        diagnostics: (addr, place) => askDiagnostics(addr, place),
        vitals: (name) => frameVitals(turtle.scheduler, name),
        family: (pattern) => livingFamily(turtle.scheduler, pattern),
        attentionAt: () => law.attentionAt(),
        progress: (place) => progressFor(place),
        outerPort: outerPlayback.port,
        ...clearing.faces,
    }

    const sun = mountSun({
        read: () => progressFor(CORESHELL),
        place: CORESHELL, nerve,
    })
    arena.add(sun.release)
    turtle.onProgress = () => {
        paintInstruments()
        worldChanged()
        sun.tick()
    }

    const settle = (addr, at) => {
        if (!at) return
        if (addr === term.currentBufferId()) innerReach.reset(at.line)
        else scene.landed(addr, at.line)
    }

    const enact = (addr, ans, { witness = SELF, holdAt = null } = {}) => {
        if (ans.attendance?.from === CORESHELL) {
            coreReader.clear()
            playCues.onLost()
        }
        if (ans.attendance?.from === OUTERSHELL) outerPlayback.retireReader()
        playback.perform(ans, { addr, witness, holdAt })
        outerPlayback.onAdmitted()
        paintInstruments()
        settle(addr, ans.at)
        if (ans.runs.some(run => run.slot?.startsWith(`${CORESHELL}:`))) sun.tick()
        if (ans.attendance) paintAttendance()
        if (ans.attendance || ans.gone.length || ans.runs.length) worldChanged()
    }

    let outerChoice = null
    const syncOuterChoice = () => {
        const next = selection()?.current() ?? null
        if (next === outerChoice) return
        outerChoice = next
        if (next?.chosenHere) enact(next.addr, law.look(OUTERSHELL))
        else if (next?.addr == null) enact(null, law.leave(OUTERSHELL))
    }

    const claimCore = () => {
        const addr = term.currentBufferId()
        if (addr == null) return
        enact(addr, law.attend(addr, cursorLine(addr), CORESHELL))
    }

    const syncTabs = () => {
        term.clearAllTabActive()
        for (const addr of law.orderOf(CORESHELL)) term.setTabActive(addr)
    }

    const wounds = readWounds({
        ask: () => visibleDiagnostics(askDiagnostics(term.currentBufferId(), CORESHELL),
            draftLine, diagnosedDoc, term.shell.state.doc),
    })
    arena.add(wounds.release)

    const renderCore = ({ id, name, content, claim }) => {
        if (!claim || claim !== owner || authored?.claim === claim) return false
        const label = claim.name ?? name
        nerve()?.run()
        const origin = term.getBufferInfo?.(id)?.origin
        const admitted = admitChoices(origin && Object.hasOwn(origin, "choices") ? origin.choices : undefined)
        if (!admitted.ok) {
            console.warn("[weave] unreadable offered choices; source not seated")
            return false
        }
        diagnosedDoc = term.shell.state.doc
        draftLine = clearing.faces.completion.draftLine()
        dial.holdAcross(core.slot(id), holdAt => enact(id, law.observe(id, {
            name: label, doc: content, witness: SELF, place: CORESHELL,
            follow: false,
            attention: seatingAttention(id),

            choices: admitted.choices === undefined ? null : admitted.choices,
        }), { holdAt }))
        authored = { addr: id, place: CORESHELL, name: label, text: content, buffer_id: claim.buffer_id ?? null, claim }
        if (claim === owner && claim.buffer_id === id) dial.returnToDocument(id)
        dial.syncCatch()
        playCues.onAdmitted()
        paintInstruments()
        syncTabs()
        announceCurrent.wake()
        return true
    }
    const applyMetadata = ({ id, name }) => {
        if (owner?.addr === id) owner.name = name
        if (authored?.addr === id) authored = { ...authored, name }
    }
    const quietRender = temporal.quiet(renderCore, 100)
    arena.add(quietRender.cancel)

    const sourcePass = arena.pass()
    arena.add(term.sourceBridge.sub((claim) => {
        const stillMine = sourcePass.take()
        setOwner(claim)
        const release = putSource(claim)
        if (stillMine()) coreSourceRelease = release
    }))
    arena.add(() => coreSourceRelease?.())
    arena.add(term.bridge.sub((payload) => {
        if (payload.metadata) applyMetadata(payload)
        else quietRender(payload)
    }))

    let shown = term.currentBufferId()
    arena.add(term.bridge.sub(({ id }) => {
        if (id === shown) return
        shown = id
        dial.ended()
        diagnosedDoc = null
        draftLine = null
        coreReader.clear()
        playCues.onLost()
        paintInstruments()
        wounds.changed()
    }));

    const pacedHatch = temporal.pace(
        (payload, claim) => {
            if (claim && claim !== owner) return
            safePush(hook, "hatchTurtle", {
                ...payload,
            })
        },
        200
    );

    const announceCurrent = createCurrentAnnounce({
        read: () => reflection(),
        send: (current) => {

            const own = authored?.place === CORESHELL
            return pacedHatch(
                currentDemand(
                    current,
                    authored?.buffer_id,
                    own ? term.currentWorkId?.() ?? null : null,
                    own ? term.currentBaseId?.() ?? null : null,
                ),
                authored?.claim ?? null,
            )
        },
    })
    arena.add(announceCurrent.release)
    arena.add(pacedHatch.cancel);

    const journal = createJournal();
    arena.add(() => journal.close());
    registerDoor(journal, arena.add);
    if (!arena.alive) return { arena };

    const wireDoor = {
        root: () => journal.root(),
        roots: () => journal.roots(),
        local: (r, n, opts) => journal.local(r, n, opts),
        source: (id) => journal.source(id),
        image: (id) => journal.image(id),

        proof: (bytes) => journal.proof(bytes),
        share: async (id, shared) => {
            const out = await journal.share(id, shared)
            touched()
            return out
        },
    }
    const wire = createWire({ hook, door: wireDoor });

    const seatHand = async (knownRoot) => {
        try {
            const insecure = globalThis.isSecureContext === false
            const root = knownRoot ?? (insecure ? (await journal.hand()).root : await journal.root())
            if (!arena.alive) return
            if (root) safePush(hook, "seatHand", { root })
            else if (insecure && root === null) safePush(hook, "seatHand", { guest: true })
        } catch {
            if (arena.alive) nerve()?.push(S.system("Could not join the room — the journal did not answer."))
        }
    }

    arena.add(registerKeeper(async (ask) => {
        const say = (msg) => nerve()?.push(S.system(msg))

        const seen = reflection()
        if (!seen) {
            say("keep not confirmed — try again")
            return null
        }
        const claim = owner
        const captured = {
            workId: term.currentWorkId?.() ?? null,
            bufferId: term.currentBufferId?.() ?? null,
            baseId: term.currentBaseId?.() ?? null,
            value: term.getValue?.() ?? seen.source,
            projected: term.projecting?.() === true,
        }
        const contentNow = () => term.getValue?.() ?? seen.source
        const held = () =>
            arena.alive &&
            owner === claim &&
            (term.currentBufferId?.() ?? null) === captured.bufferId &&
            (term.currentWorkId?.() ?? null) === captured.workId &&
            (term.currentBaseId?.() ?? null) === captured.baseId &&
            contentNow() === captured.value &&
            (term.projecting?.() === true) === captured.projected

        const requestedBase = ask.prev ?? (claim.place === CORESHELL ? captured.baseId : null) ?? null

        const prepare = (msg) => {
            const holder = term.getBufferInfo?.(captured.bufferId)
            const freshId = term.createBuffer?.(holder?.name ?? "", seen.source, null, null, requestedBase)
            if (freshId && (term.currentBufferId?.() ?? null) === freshId) say(msg)
            return freshId ? { prepared: { bufferId: freshId } } : null
        }

        let hand
        try {
            hand = await journal.hand()
        } catch (error) {
            if (!held()) return { cancelled: true }
            say(error?.code === "schema-incompatible"
                ? "This version cannot open your keeps. Try an updated desk. Do not clear site data."
                : "keep unavailable — the journal did not answer")
            return null
        }
        if (!held()) return { cancelled: true }

        const handVerdict = decideHand(hand)
        if (handVerdict.kind === "refuse") {
            say(handVerdict.message)
            return null
        }
        if (handVerdict.kind === "confirm-new-hand") {
            if (!confirmOnce(handVerdict.prompt)) {
                say(handVerdict.cancelMessage)
                return { cancelled: true }
            }
            if (!held()) return { cancelled: true }
            let seated = null
            let error = null
            try {
                seated = await journal.newHand({ expectedRoot: handVerdict.expectedRoot })
            } catch (e) {
                error = e
            }
            if (!held()) return { cancelled: true }
            const recovery = decideNewHand({ seated, error })
            if (recovery.kind === "refuse") {
                say(recovery.message)
                return null
            }
            void seatHand(recovery.root)
            if (recovery.kind === "restored") {
                say(recovery.message)
                return { prepared: { bufferId: captured.bufferId } }
            }
            return prepare(recovery.message)
        }

        const handRoot = handVerdict.root
        if (captured.workId) {
            let origin = null
            try {
                origin = await journal.get(captured.workId)
            } catch {
                origin = null
            }
            if (!held()) return { cancelled: true }

            let proof = null
            if (typeof origin === "string") {
                try {
                    proof = await journal.proof(origin)
                } catch {
                    proof = null
                }
                if (!held()) return { cancelled: true }
            }
            const originVerdict = decideOrigin({
                workId: captured.workId,
                handRoot,
                origin,
                proof,
            })
            if (originVerdict.kind === "confirm-fork") {
                if (!confirmOnce(originVerdict.prompt)) {
                    say(originVerdict.cancelMessage)
                    return { cancelled: true }
                }
                if (!held()) return { cancelled: true }
                return prepare(originVerdict.preparedMessage)
            }
        }

        ask = { ...ask, prev: requestedBase }
        const shot = await turtle.snap?.() ?? null
        if (!held()) return { cancelled: true }
        const shotVerdict = decideSnapshot({ shot, claim, source: seen.source })
        if (shotVerdict.kind === "refuse") {
            say(shotVerdict.message)
            return null
        }
        const { document, path } = shotVerdict
        const ids = {
            work_id: captured.workId,
            buffer_id: captured.bufferId,
            root: handRoot,
        }
        let id
        try {
            id = await mintSnap(ask, document, ids, journal, path)
        } catch (e) {
            if (!arena.alive || !held()) return null
            say(mintErrorMessage(e))
            return null
        }
        if (!id) {
            if (arena.alive && held()) say("keep not confirmed — try again")
            return null
        }
        if (!arena.alive) return id

        if (!captured.workId) term.adoptWork?.(id, captured.bufferId, null)
        if (claim.place === CORESHELL && !captured.projected && owner === claim) {
            term.adoptBase?.(id, captured.bufferId, ask.prev)
        }

        announceCurrent.sync()
        touched()
        void wire.announce()
        return id
    }));

    arena.add(turtle.bridge.sub(([event, payload]) => {
        switch (event) {
        case "saveRecord":
            if (payload.type === "video") saveRecording(payload.snapshot, null, payload.title);
            if (payload.type === "image") saveImage(payload.snapshot, payload.title);
            break;
        case "hatchTurtle": {
            publishCapture(payload, pacedHatch)
            break
        }
        }
    }));

    arena.add(mountDiagnosticsInk(cm6, { view: () => term.shell, wounds }))

    const health = seatHealth({ wounds: wounds.read, subject: term.currentBufferId })

    attach(nerveSeat, (seated) => seated.health(health), arena.add)
    if (!arena.alive) return { arena }
    arena.add(wounds.watch(() => nerve()?.refresh()))

    const onObserve = ({ addr, name, code, claim }) => {
        if (claim && claim !== owner) return
        if (claim && authored?.claim === claim && authored.addr === addr) return

        const existing = law.bindingsOf(addr, OUTERSHELL, SELF).length > 0
        const inherited = existing ? undefined : law.choicesOf(addr, OUTERSHELL, PEER)
        const admitted = admitChoices(inherited)
        if (!admitted.ok) {
            console.warn("[weave] unreadable peer offer; draft not opened")
            return
        }
        outerPlayback.holdAcross(holdAt => enact(addr, law.observe(addr, {
            name, doc: code, witness: SELF, place: OUTERSHELL,
            follow: false,
            attention: seatingAttention(addr, OUTERSHELL),
            choices: admitted.choices,
        }), { holdAt }))
        authored = { addr, place: OUTERSHELL, name, text: code, buffer_id: null, claim: claim ?? null }
        announceCurrent.wake()
    }
    const onRestore = ({ addr, name, code }) => {

        disown(addr, OUTERSHELL)
        enact(addr, law.restore(addr, OUTERSHELL), { witness: PEER })
    }
    arena.add(scene.sub({
        claim: setOwner,

        attend: ({ addr, line, place, witness, claim }) => {
            if (claim && claim !== owner) return
            if (witness === SELF) reached.set(addr, line)

            enact(addr, law.attend(addr, line, place, { witness }), { witness })
            if (witness === SELF && authored?.addr === addr && (place == null || authored.place === place)) turtle.attentionMoved()
        },
        remove: ({ ambientId, place }) => {

            disown(ambientId, place ?? null)
            reached.delete(ambientId)
            enact(ambientId, law.forget(ambientId, place, { keepLook: place === OUTERSHELL }))
            term.clearMerge()
        },
        fork: (payload) => {
            term.forkBuffer(payload)
            term.shell?.focus()
        },
        observe: onObserve,
        restore: onRestore,
    }));

    const onSeeOuterShell = (payload) => {
        if (selection()?.accepted(payload) === false) return
        if (!payload?.addr) return
        if (payload.state !== "success") return

        const doc = (Array.isArray(payload.commands) && payload.commands.length > 0)
            ? payload.commands
            : (typeof payload.source === "string" && payload.source.length > 0
                ? payload.source
                : null)
        if (doc == null) return
        const name = payload.origin_name || payload.addr
        const line = isKeepAddress(payload.addr) ? 1 : payload?.attend?.line
        const fresh = !law.orderOf(OUTERSHELL, PEER).includes(payload.addr)
        const attention = (fresh && line != null) ? { line } : null

        const admitted = admitChoices(payload.choices)
        if (!admitted.ok) {
            console.warn("[weave] unreadable peer choices; payload not seated")
            return
        }
        const choices = admitted.choices === undefined ? (fresh ? null : undefined) : admitted.choices
        const ans = law.observe(payload.addr, {
            name, doc, witness: PEER, place: OUTERSHELL, attention,
            choices,
        })
        enact(payload.addr, ans, { witness: PEER })
        const { source, merge } = ans

        if (merge && payload.buffer_id) {
            term.updateMergeOriginal(source, payload.addr, payload.buffer_id)
        }
        term.resumeMerge()
    };

    const onOpBuffer = (event) => {
        if (event.op === 'activate') {
            const info = term.getBufferInfo(event.target);
            if (info) {
                const ans = law.toggle(event.target, info.name, info.content)
                enact(event.target, ans)
                syncTabs()
            }
            return;
        }
        if (event.op === 'close') {
            const targetId = event.target || term.currentBufferId();
            const hadBuffer = !!term.getBufferInfo(targetId);
            term.opBufferHandler(event);
            if (hadBuffer && !term.getBufferInfo(targetId)) {
                disown(targetId)
                reached.delete(targetId)
                enact(targetId, law.forget(targetId))
                syncTabs()
            }
            return;
        }
        if (event.op === 'rename') {
            const targetId = event.target;
            const oldName = term.getBufferInfo(targetId)?.name;
            term.opBufferHandler(event);
            const newName = term.getBufferInfo(targetId)?.name;
            if (oldName && newName && oldName !== newName) {
                const child = turtle.scheduler?.root.children.get(targetId);
                if (child) child.name = newName;
            }
            return;
        }
        term.opBufferHandler(event);
    };

    arena.on(term.shell.dom, 'mousedown', claimCore);
    arena.on(document, 'focusin', (e) => {
        if (term.shell?.dom?.contains(e.target)) claimCore()
    });

    // Register editor listeners last so arena tears them down first.
    arena.add(listeners.keyboard(term.shell, cm6).mount());
    arena.add(listeners.selection(term.selectionBridge).mount());
    let themeSeated = false;
    arena.add(listeners.theme(theme => {
        term.setOption('theme', theme);
        if (themeSeated) turtle.requestRender?.();
        themeSeated = true;
    }).mount());

    const keepAndSave = (title) => {
        if (turtle.renderstate) {
            turtle.renderstate.snapshot = { save: true, title }
        }
        void askKeep(title, {
            name: sessionName(),
            peer: peerOf(term),
        })
    }

    return {

        birth: () => {
            registerWorld(worldFaces, arena.add)
            if (!arena.alive) return
            arena.add(watchSelection(syncOuterChoice))
            syncOuterChoice()
            if (!arena.alive) return
            void reclaimWork(journal, term).then(() => {
                if (!arena.alive) return
                if (!owner) term.triggerBridge()
            })

            const ref = link.read("fork");
            if (ref) {
                void forkRef(ref, {
                    door: journal,
                    term,
                    corpus: { index: fragmentIndex, fetch: fetchFragment, press: transpile },
                    pull: pullKeep,
                    pullWork,
                    pullLegacy,
                });
            }
        },
        reconnected: () => {
            void seatHand();
            void wire.reconnected();
        },

        events: {
            seeOuterShell:  onSeeOuterShell,

            syncShell:      () => {
                const commit = () => {
                    if (!owner) {
                        const announced = term.triggerBridge?.()
                        if (announced) renderCore(announced)
                        return
                    }
                    if (authored?.claim === owner) return
                    if (owner.place === OUTERSHELL) {
                        onObserve({ addr: owner.addr, name: owner.name, code: owner.text, claim: owner })
                    } else {
                        renderCore({ id: owner.addr, name: owner.name, content: owner.text, claim: owner })
                    }
                }
                announceCurrent.sync(commit)
            },
            relayCamera:    ({ command }) => cameraCommand(command),

            selfkeepCanvas:  ({ title })  => keepAndSave(title),
            outerkeepCanvas: ({ title })  => keepAndSave(title),
            writeShell:     executeCommand,
            opBuffer:       onOpBuffer,
            forkBuffer:     (forkData) => term.forkBuffer(forkData),
        },
        arena,
    };
}

function confirmOnce(message) {
    try {
        return typeof globalThis.confirm === "function" && globalThis.confirm(message) === true
    } catch {
        return false
    }
}

async function reclaimWork(door, term) {
    try {
        const work = term.currentWorkId()
        const buf = term.currentBufferId()
        if (!door || !buf) return
        const listed = await door.list(await door.root(), REACH)
        const recovered = adoptWork(listed, buf, work)
        if (recovered && recovered !== work) term.adoptWork?.(recovered, buf)
    } catch {

    }
}

function mapCatchLine(reading, before, after, changes) {
    if (!reading || !before || !after || !changes) return null
    const line = before.line(Math.min(Math.max(1, reading.line), before.lines))
    const token = line.from + Math.max(0, line.text.search(/\S/))
    let deleted = false
    changes.iterChangedRanges((from, to) => {
        if (from <= line.from && to >= line.to && to - from > line.length) deleted = true
    })
    return { line: after.lineAt(changes.mapPos(token, 1)).number, deleted }
}
