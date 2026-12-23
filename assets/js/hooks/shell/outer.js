import { scene } from "../../bridged.js"
import { temporal } from "../../utils/temporal.js"
import { printAST } from "../../turtling/parse.js"
import { mountReach } from "../../editor/reach.js"
import { setPeerCell } from "../../editor/code-cell-activation.js"
import { follow, haltFollow, mountChase } from "../../editor/peer-attention.js"
import { openWatch, step } from "../../editor/watch-law.js"
import { mountDiagnosticsInk } from "../../editor/diagnostics.js"
import { verdict } from "../../weave/queries.js"
import { seatHealth } from "../../weave/seat-health.js"
import { readWounds } from "../../weave/wounds.js"
import { world, watchWorld } from "../../weave/world.js"
import { OUTERSHELL } from "../../weave/page.js"
import { SELF, PEER } from "../../kernel/witness.js"
import { mountSun } from "../../nerve/sun.js"
import { mountSill } from "../../nerve/sill.js"
import { nerve, nerveSeat } from "../nerve.js"
import { listeners } from "./core.js"
import { get as getTerm, register, putSource } from "./term-cell.js"
import { attach } from "../../kernel/attach.js"
import { safePush } from "../../adapter.js"
import { createOuterRecovery } from "./outer-recovery.js"
import { createSelectionIntent, installSelection, releaseSelection, requestSelection } from "./selection-intent.js"
import { link } from "../../link.js"
import { dispatchPhx, isKeepAddress } from "./outer-shell-payload.js"
import { returnFocusToCore, setOuterOpen } from "./room-chrome.js"

export const isKeepRoom = () => isKeepAddress(link.read("addr"))

export const outer = {
    events: ["seeOuterShell", "outerAttend", "outerLive", "outerClose", "outerIntent", "outerSelect"],

    acquire(hook) {
        const intent = createSelectionIntent()
        hook.selection = intent
        installSelection(intent)

        const requestClose = () => {
            const token = intent.supersede(null)
            if (!token) return
            requestSelection(intent, token, () => hook.pushEvent("closeTurtle", {}))
        }
        hook.requestClose = requestClose

        hook.arena.add(() => {
            if (hook.requestClose === requestClose) hook.requestClose = null
            releaseSelection(intent)
            intent.release()
        })
    },
    arrive: (name, payload, hook) => {

        const intent = hook.selection

        if (name === "outerSelect") {
            if (!payload || typeof payload !== "object" || !intent) return false
            if (typeof payload.addr !== "string" || payload.addr === "") return false
            if (intent.current()?.addr === payload.addr) {
                dispatchPhx("outerClose", { local: true })
                return false
            }
            const token = intent.open(payload)
            if (!token) return false
            setOuterOpen(document, true)
            requestSelection(intent, token, () => hook.pushEvent("restoreShell", payload),
                (descriptor) => dispatchPhx("outerIntent", descriptor))
            return true
        }

        const fresh = intent?.arrive(name, payload)

        if (name === "outerClose" && fresh === true && payload?.local === true &&
            intent.acceptedClose(payload)) {
            link.carry("addr", null)
            hook.requestClose?.()
        }
    },
    mount: mountOuter,
};

function mountOuter(hook, { term, cm6 }) {

    const arena = hook.arena.child();
    let shownAddr = null;

    let outerName = null;
    let outerRoot = null;
    let outerBufferId = null;

    let watch = openWatch();
    const intent = hook.selection

    const subject = () => intent.current()?.addr ?? null

    const recovery = createOuterRecovery({
        send: (descriptor) => {
            const token = intent.supersede(descriptor.addr)
            requestSelection(intent, token, () => hook.pushEvent("restoreShell", descriptor), recovery.mirror)
        },
    })
    arena.add(recovery.release)

    term.outer();
    register("outershell", term, arena.add);
    if (!arena.alive) return { arena };
    const envEl = hook.el.closest('#outerenv');
    const hasSelectedDocument = () => !!shownAddr && subject() === shownAddr;
    let playback = null
    const departOuter = () => {
        const prior = playback
        playback = null
        prior?.binding.release()
    }
    const attended = () => world()?.attentionAt?.() === OUTERSHELL
    const readPeerAttend = () => ({
        line: watch.peerAt,
        following: watch.user_attention === "peer",
        drafting: term.drafting(),
    })
    const togglePeerFollow = () => {
        if (!hasSelectedDocument() || term.drafting() || watch.peerAt == null) return
        if (watch.user_attention === "peer") walk({ kind: "hand" })
        else walk({ kind: "resume", head: caretHead() })
    }
    const syncPlayback = () => {
        if (!arena.alive) return
        const port = world()?.outerPort

        const owner = intent.current()
        const addr = hasSelectedDocument() ? shownAddr : null
        if (playback?.port === port && playback?.addr === addr && playback?.owner === owner) return
        departOuter()
        if (!port || addr == null || playback) return

        const selected = () => arena.alive && hasSelectedDocument() &&
            shownAddr === addr && world()?.outerPort === port &&
            intent.current() === owner
        const binding = port.bind({ mount: term, addr, selected, readPeerAttend })
        if (binding) playback = { port, addr, owner, binding }
    }
    const paintSelection = () => {
        const ready = hasSelectedDocument();
        const waiting = !!subject() && !ready;
        const state = waiting ? "waiting" : ready ? "ready" : "closed";
        const changedSelection = envEl != null && envEl.dataset.outerSelection !== state;
        if (changedSelection) envEl.dataset.outerSelection = state;

        const status = document.getElementById("outer-selection-status");
        if (status && status.dataset.state !== state) {
            status.dataset.state = state;
            const word = status.querySelector("span");
            if (word) word.textContent = waiting ? "waiting for the selected code" : "";
        }
        const fork = document.getElementById("outer-fork");
        if (fork && fork.disabled !== !ready) fork.disabled = !ready;
    };
    paintSelection();

    const sun = mountSun({
        read: () => world()?.progress?.(OUTERSHELL) ?? {},
        place: OUTERSHELL,
        nerve,
    });
    arena.add(sun.release);
    const sill = mountSill(document.getElementById('outer-sill'), { read: () => playback?.binding.read() ?? null });
    arena.add(sill.destroy);
    const refreshSelection = () => {
        syncPlayback()
        syncPeerControl()
        paintSelection()
        sill.paint()
    }

    const remoteNerveEl = document.getElementById('outer-nerve');
    let outerProj = null;
    attach(nerveSeat, (seated) => {
        if (!remoteNerveEl) return;
        const projection = seated.project(remoteNerveEl, {
            pushEvent: (e, p) => safePush(hook, e, p),
            targets: { editorView: () => term.shell },
            health: () => health(),

            place: OUTERSHELL,
        });
        outerProj = projection;
        if (outerName) projection.retarget(outerName);
        return () => {
            if (outerProj === projection) outerProj = null;
            projection.destroy();
        };
    }, arena.add);
    if (!arena.alive) return { arena };

    let draftLive = false;
    let outerClaim = null;
    let outerSourceRelease = null;
    arena.add(() => outerSourceRelease?.());

    let wireWounds = [];

    const NONE = [];

    const shownWounds = () =>
        !term.drafting() ? wireWounds
        : draftLive ? (world()?.diagnostics?.(shownAddr, OUTERSHELL) ?? NONE)
        : NONE;

    const wounds = readWounds({ ask: shownWounds });
    arena.add(wounds.release);

    arena.add(mountDiagnosticsInk(cm6, { view: () => term.shell, wounds }));

    const health = seatHealth({
        wounds: wounds.read,
        subject: () => shownAddr,
        mute: () => term.drafting() && !draftLive,
    });
    const speak = () => outerProj?.refresh();

    const paint = () => {
        if (!envEl) return
        const word = term.drafting() ? 'draft'
            : verdict(wounds.read(), shownAddr).state === 'error' ? 'error'
            : 'ok'
        if (envEl.dataset.outerState !== word) envEl.dataset.outerState = word
    };

    arena.add(wounds.watch(speak));
    arena.add(wounds.watch(paint));

    const reask = () => wounds.changed();

    const claimOuter = () => {
        if (!shownAddr) return null;
        const claim = {
            place: OUTERSHELL,
            addr: shownAddr,
            name: outerName || "friend",
            text: term.getValue(),
            buffer_id: null,
        };
        outerSourceRelease?.();
        outerSourceRelease = putSource(claim);
        outerClaim = claim;
        scene.claim(claim);
        return claim;
    };
    const runDraft = (claim = outerClaim) => {
        if (!shownAddr) return;
        scene.observe(shownAddr, outerName || 'friend', claim?.text ?? term.getValue(), claim);
    };
    const stopDraftRun = () => {

        outerSourceRelease?.();
        outerSourceRelease = null;
        outerClaim = null;
        if (!shownAddr) return;
        scene.restore(shownAddr, {
            name: outerName || "friend",
            code: term.getValue(),
        });
    };

    const changedHands = () => reask();

    const enterDraft = () => {

        walk({ kind: 'draftEnter' });
        term.beginDraft({ addr: shownAddr, buffer_id: outerBufferId });
        walk({ kind: "draftView" });
        world()?.proposal?.onContextChange?.({ drafting: true });
        draftLive = true;
        const claim = claimOuter();
        claimAt(caretLine(), SELF, claim);
        runDraft(claim);
        changedHands();
    };
    const leaveDraft = () => {
        stopDraftRun();
        draftLive = false;
        term.endDraft();
        playback?.binding.onPeerAttend?.();
        world()?.proposal?.onContextChange?.({ drafting: false });
        changedHands();
    };

    const onDraftKey = (e) => {
        if (isFirefly(e)) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (!(e.key.length === 1 || ['Enter', 'Backspace', 'Delete', 'Tab'].includes(e.key))) return;

        if (!hasSelectedDocument()) {
            e.preventDefault();
            return;
        }
        if (term.drafting()) return;
        if (!shownAddr) return;

        enterDraft();
        safePush(hook, "outerDraft", { addr: shownAddr });
    };
    arena.on(term.shell.dom, 'keydown', onDraftKey, true);

    const caretLine = () => {
        if (!term.shell || term.shell.destroyed) return null;
        try {
            return term.shell.state.doc.lineAt(term.shell.state.selection.main.head).number;
        } catch { return null; }
    };
    const caretHead = () =>
        (term.shell && !term.shell.destroyed) ? term.shell.state.selection.main.head : null;
    const docLines = () => term.shell?.state?.doc?.lines ?? 0;

    const claimAt = (line, witness = SELF, claim = null) => {
        if (hasSelectedDocument() && line != null) scene.attend(shownAddr, line, { place: OUTERSHELL, witness, claim });
    };
    const isFirefly = (e) => !!e?.target?.closest?.('.cm-peer-firefly');

    const reach = mountReach(term.shell, {
        gate: () => hasSelectedDocument() && watch.user_attention === "reader" && attended(),
        publish: (line) => claimAt(line),
    });
    arena.add(reach.cleanup);

    const chase = mountChase(term.shell, {
        initials: () => outerName,
        onToggle: togglePeerFollow,
    });
    arena.add(chase.cleanup);

    const syncPeerControl = () => {
        chase.update(hasSelectedDocument() && !term.drafting() ? watch.peerAt : null, {
            following: watch.user_attention === "peer",
            attended: attended(),
        })
    }
    arena.add(() => haltFollow(term.shell));

    const walk = (event, witness = SELF) => {
        const ans = step(watch, event);
        watch = ans.state;
        const view = term.shell;
        if ('caret' in ans && view && !view.destroyed) {
            const { doc } = view.state;
            view.dispatch({ selection: { anchor: Math.min(ans.caret, doc.length) } });
        }
        if (ans.halt) haltFollow(view);
        if ('mark' in ans) setPeerCell(view, ans.mark);
        syncPeerControl();
        if (ans.stir) chase.stir();
        if ('claim' in ans) claimAt(ans.claim, witness);
        if ('viewport' in ans) follow(view, ans.viewport, { quiet: reach.pause });
        playback?.binding.onPeerAttend?.();
    };

    const onPeerLine = (line) => {
        if (!attended() && watch.user_attention === "peer") walk({ kind: "hand" })
        walk({ kind: "peerLine", line, docLines: docLines() }, PEER)
    };

    const inputEl = envEl ?? term.shell.scrollDOM;
    for (const kind of ['mousedown', 'keydown']) {
        arena.on(inputEl, kind, (e) => {
            if (isFirefly(e)) return;
            const spendCaret = e?.type === 'mousedown' || /^(Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down))$/.test(e?.key)
            walk({ kind: 'hand', spendCaret, caret: caretLine() });
        }, { capture: true, passive: true });
    }

    arena.on(term.shell.scrollDOM, 'wheel', (e) => {
        if (e.deltaY !== 0 && !e.ctrlKey && watch.user_attention === "peer") walk({ kind: "hand" })
    }, { passive: true });
    arena.on(term.shell.scrollDOM, 'touchmove', (e) => {
        if (e.touches.length === 1 && watch.user_attention === "peer") walk({ kind: "hand" })
    }, { passive: true });

    const reassertLight = (e) => {
        if (isFirefly(e)) return;
        walk({ kind: 'reassert', caret: caretLine() });
    };
    const outerEl = hook.el.closest('.outershell') || hook.el;
    arena.on(outerEl, 'mousedown', reassertLight);
    arena.on(document, 'focusin', (e) => {
        if (outerEl.contains(e.target)) reassertLight(e);
    });

    arena.add(scene.sub({
        landed: ({ addr, line }) => { if (addr === shownAddr) reach.reset(line) },
    }));

    const onOuterLive = (payload) => {
        if (!intent.accepted(payload)) return
        const { live } = payload
        const next = !!live;
        if (next === draftLive) return;
        draftLive = next;
        if (draftLive) { claimOuter(); runDraft() }
        else stopDraftRun();
        changedHands();
    };

    const runDraftQuiet = temporal.quiet(() => {
        if (term.drafting() && draftLive) runDraft()
    }, 100)
    arena.add(runDraftQuiet.cancel)
    arena.add(term.bridge.sub(() => {
        playback?.binding.onDocChange?.(term.drafting() && draftLive)
        if (term.drafting() && draftLive) {
            claimOuter()
            runDraftQuiet()
        }
    }))

    const onOuterAttend = ({ addr, attend }) => {
        if (!hasSelectedDocument() || addr !== shownAddr || isKeepAddress(addr)) return;
        if (term.drafting()) return;
        onPeerLine(attend?.line ?? null);
    };


    const onSeeOuterShell = (payload) => {
        if (!intent.accepted(payload)) return

        if (intent.isLocal(payload)) {
            recovery.mirror({
                addr: payload.addr,
                view: payload.view ?? "watch",
                draft_live: payload.draft_live !== false,
                follow_peer: false,
            })
        }
        setOuterOpen(document, true)

        const opening = !!payload?.addr && payload.addr !== shownAddr;
        if (opening) {
            departOuter();
            if (shownAddr) scene.remove(shownAddr, OUTERSHELL);
            if (term.drafting()) leaveDraft();
            world()?.proposal?.onContextChange?.({ peerAddr: payload.addr });
            wireWounds = NONE;
            reach.reset();
            walk({ kind: 'open' });
        }

        if (payload?.addr) shownAddr = payload.addr;

        const fact = isKeepAddress(payload.addr) ? payload.addr : null
        if (fact || link.read("addr")) link.carry("addr", fact)

        if (payload?.origin_name && payload.origin_name !== outerName) {
            outerName = payload.origin_name;
            outerProj?.retarget(outerName);
        }
        if (typeof payload?.root === "string" && payload.root) outerRoot = payload.root;
        else if (payload?.root == null && opening) outerRoot = null;
        if (payload?.buffer_id) outerBufferId = payload.buffer_id;

        const view = payload?.view ?? 'watch';

        const source = payload?.commands?.length
            ? printAST(payload.commands)
            : (payload?.source ?? '');
        const attendLine = payload?.attend?.line ?? null;

        if (view === 'draft') {
            if (payload?.draft_live) term.streamOrigin(source);
            walk({ kind: 'draftView' });
        } else if (term.drafting()) {

            if (payload?.draft_live) term.streamOrigin(source);
        } else {

            if (watch.peerAt != null && term.getValue() !== source) onPeerLine(null);
            term.changeouter(source);

            if (isKeepAddress(shownAddr)) {
                if (opening) walk({ kind: 'land', line: 1 });
            } else {
                onPeerLine(attendLine);
            }
        }

        wireWounds = payload?.diagnostics ?? NONE;
        reask();
        refreshSelection();
    };

    const onOuterClose = (payload) => {

        if (!intent.acceptedClose(payload)) return
        departOuter()
        setOuterOpen(document, false)
        if (term.drafting()) leaveDraft()
        if (shownAddr) {
            scene.remove(shownAddr, OUTERSHELL)
            shownAddr = null
        }
        world()?.proposal?.onContextChange?.({ peerAddr: null, drafting: false })
        recovery.clear()
        outerSourceRelease?.()
        outerSourceRelease = null
        outerClaim = null
        outerName = null
        outerRoot = null
        outerBufferId = null
        wireWounds = NONE
        walk({ kind: 'open' })
        term.changeouter("")
        if (envEl) envEl.dataset.outerState = "ok"
        reask()
        refreshSelection();
        returnFocusToCore(
            document,
            [envEl, outerEl, outerEl?.closest?.('.outershell')],
            () => getTerm("coreshell")?.shell?.focus?.()
        )

    }

    const onDelegatedClick = (e) => {
        if (!e.target.closest('#outer-fork')) return;
        if (!hasSelectedDocument()) return;
        const source = term.getValue();
        if (!source || !shownAddr) return;
        scene.fork({
            source,
            name: outerName || 'friend',
            root: outerRoot || undefined,
            addr: shownAddr,
            buffer_id: outerBufferId,
            time: Date.now(),
            offset: term.shell?.state?.selection?.main?.head ?? 0,
        });
    };
    arena.on(outerEl, 'click', onDelegatedClick);
    arena.add(listeners.theme(theme => term.setOption('theme', theme)).mount());

    const applySelector = (descriptor) => {
        if (!intent.accepted(descriptor)) return
        if (!recovery.mirror(descriptor)) return
        const addr = subject()
        if (addr !== shownAddr) departOuter()
        if (addr) setOuterOpen(document, true)
        if (term.drafting() && addr !== shownAddr) leaveDraft()
        refreshSelection()
    }

    arena.add(() => {
        if (!shownAddr) return
        if (getTerm("outershell") !== term) return
        scene.remove(shownAddr, OUTERSHELL)
    });
    arena.add(departOuter);

    return {

        birth() {
            const onWorldChange = () => {
                if (!attended() && watch.user_attention === "peer") walk({ kind: "hand" })
                syncPeerControl()
                sun.tick()
                syncPlayback()
                sill.paint()
            }
            arena.add(watchWorld(onWorldChange));

            reask();
            sun.tick();

            syncPlayback();
            sill.paint();
        },

        reconnected() {
            const pending = intent.pending()
            if (pending && pending.addr === null) return hook.requestClose()
            recovery.restore({
                visibleAddr: shownAddr,
                drafting: term.drafting(),
                draftLive,
                name: outerName,
                root: outerRoot,
            })
        },

        events: {
            seeOuterShell: onSeeOuterShell,
            outerAttend: onOuterAttend,
            outerLive: onOuterLive,
            outerClose: onOuterClose,

            outerIntent: applySelector,
            outerSelect: (payload) => {
                if (intent.isLocal(payload)) applySelector(payload)
            },
        },
        arena,
    };
}
