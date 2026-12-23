// CM6 Terminal layer tests — run with: node --test test/js/terminal/terminal_test.mjs
//
// Three test groups:
//   1. Vendor bundle — validates priv/static/vendor/cm6.js has expected exports
//   2. EditorState (DOM-free) — pure state logic, runs in Node as-is
//   3. Terminal class — CM6 port validation using mock EditorView
//
// Run: node --test test/js/terminal/terminal_test.mjs

import { test, describe, before } from "node:test"
import assert from "node:assert/strict"
import { forkRef } from "../../../assets/js/link.js"
import { writeSnap, mintSnap } from "../../../assets/js/keep/kinds/snap.js"
import { name, read } from "../../../assets/js/keep/entry.js"
import { mirrorOf, ofWork } from "../../../assets/js/keep/work.js"
import { createJournal } from "../../../assets/js/keep/journal.js"
import { createEngine } from "../../../assets/js/keep/journal.store.js"
import { createMemoryIDB } from "../keep/idb_memory.mjs"

// ---------------------------------------------------------------------------
// Node.js environment setup
//
// localStorage and confirm are safe at module level (CM6 doesn't touch them).
// document is set up only inside the Terminal describe block — setting it at
// module level causes CM6 to attempt document.body.style during bundle init
// (it guards with `typeof document !== "undefined"`).
// ---------------------------------------------------------------------------

globalThis.localStorage = (() => {
    let store = {};
    return {
        getItem:    (k)    => store[k] ?? null,
        setItem:    (k, v) => { store[k] = v; },
        removeItem: (k)    => { delete store[k]; },
        clear:      ()     => { store = {}; },
    };
})();

globalThis.confirm = () => true;

// ---------------------------------------------------------------------------
// 1. Vendor bundle integrity
// ---------------------------------------------------------------------------

describe("vendor bundle", () => {
    let cm6

    test("loads without error", async () => {
        cm6 = await import("../../../priv/static/vendor/cm6.js")
        assert.ok(cm6, "module loaded")
    })

    test("exports EditorView", async () => {
        const { EditorView } = await import("../../../priv/static/vendor/cm6.js")
        assert.equal(typeof EditorView, "function")
    })

    test("exports EditorState", async () => {
        const { EditorState } = await import("../../../priv/static/vendor/cm6.js")
        assert.equal(typeof EditorState, "function")
    })

    test("exports Compartment", async () => {
        const { Compartment } = await import("../../../priv/static/vendor/cm6.js")
        assert.equal(typeof Compartment, "function")
    })

    test("exports StreamLanguage", async () => {
        const { StreamLanguage } = await import("../../../priv/static/vendor/cm6.js")
        assert.ok(StreamLanguage, "StreamLanguage exists")
        assert.equal(typeof StreamLanguage.define, "function", "StreamLanguage.define is callable")
    })

    test("exports MergeView", async () => {
        const { MergeView } = await import("../../../priv/static/vendor/cm6.js")
        assert.equal(typeof MergeView, "function")
    })

    test("exports foldGutter, bracketMatching", async () => {
        const { foldGutter, bracketMatching } = await import("../../../priv/static/vendor/cm6.js")
        assert.equal(typeof foldGutter, "function")
        assert.equal(typeof bracketMatching, "function")
    })

    test("exports history, defaultKeymap, indentWithTab", async () => {
        const { history, defaultKeymap, indentWithTab } = await import("../../../priv/static/vendor/cm6.js")
        assert.equal(typeof history, "function")
        assert.ok(Array.isArray(defaultKeymap))
        assert.equal(typeof indentWithTab, "object")
    })
})

// ---------------------------------------------------------------------------
// 2. EditorState — DOM-free, pure functional state (safe in Node)
// ---------------------------------------------------------------------------

describe("EditorState (DOM-free)", () => {
    let EditorState, Compartment, history

    test("setup", async () => {
        ;({ EditorState, Compartment, history } =
            await import("../../../priv/static/vendor/cm6.js"))
    })

    test("create with doc string", () => {
        const state = EditorState.create({ doc: "fw 100" })
        assert.equal(state.doc.toString(), "fw 100")
    })

    test("create with empty doc", () => {
        const state = EditorState.create({ doc: "" })
        assert.equal(state.doc.toString(), "")
    })

    test("doc.length reflects content", () => {
        const state = EditorState.create({ doc: "hello" })
        assert.equal(state.doc.length, 5)
    })

    test("Compartment can be created", () => {
        const c = new Compartment()
        assert.ok(c)
    })

    test("Compartment.of returns an extension", () => {
        const c = new Compartment()
        const ext = c.of([])
        assert.ok(ext)
    })

    test("history() returns an extension", () => {
        const ext = history()
        assert.ok(ext)
    })

    test("EditorState with extensions", () => {
        const state = EditorState.create({
            doc: "fw 100",
            extensions: [history()],
        })
        assert.equal(state.doc.toString(), "fw 100")
    })
})

// ---------------------------------------------------------------------------
// 3. Terminal class — CM6 port validation
//
// Uses a mock EditorView that mirrors the CM6 API surface Terminal calls:
//   view.state.doc.toString()
//   view.dispatch({ changes })
//   view.setState(state)
//   view.focus() / view.hasFocus
// ---------------------------------------------------------------------------

function makeMockCm6() {
    // Minimal EditorState mock
    const makeState = (doc = '') => ({
        doc: {
            toString:  () => doc,
            length:    doc.length,
            lines:     doc.split('\n').length,
            lineAt:    (_offset) => ({ from: 0, to: doc.length, text: doc, number: 1 }),
            line:      (n)       => ({ from: 0, to: doc.length, text: doc, number: n }),
        },
        selection: {
            main:   { from: 0, to: 0, head: 0, anchor: 0 },
            ranges: [{ from: 0, to: 0 }],
        },
        sliceDoc: (from, to) => doc.slice(from, to),
    });

    const EditorState = {
        create: ({ doc = '', extensions: _ext = [] } = {}) => makeState(doc),
    };

    const EditorSelection = {
        cursor: (pos)       => ({ ranges: [{ from: pos, to: pos }],  main: { from: pos, to: pos,  head: pos, anchor: pos } }),
        range:  (from, to)  => ({ ranges: [{ from, to }],            main: { from, to,             head: to,  anchor: from } }),
    };

    // Update listeners registered via EditorView.updateListener.of — mock
    // dispatch notifies them like real CM6 does (every transaction produces
    // a ViewUpdate; setState does not).
    const updateListeners = [];

    class MockEditorView {
        static updateListener  = { of: (fn) => { updateListeners.push(fn); return []; } };
        static contentAttributes = { of: (_attrs) => [] };
        static lineWrapping    = [];
        static scrollIntoView  = (_pos, _opts) => [];
        static scrollMargins   = { of: (_fn) => [] };
        static domEventHandlers = (_handlers) => [];
        static theme           = (_spec, _opts) => [];
        static decorations     = { from: (_f) => [], compute: () => [] };

        constructor({ state, parent: _parent } = {}) {
            this._state = state || EditorState.create({});
            this._dispatches = [];
        }

        get state() { return this._state; }

        dispatch(tr = {}) {
            const { changes, selection, effects } = tr;
            this._dispatches.push(tr);
            if (changes) {
                const ch  = Array.isArray(changes) ? changes[0] : changes;
                const old = this._state.doc.toString();
                const from = ch.from ?? 0;
                const to   = ch.to   ?? old.length;
                const insert = ch.insert ?? '';
                this._state = EditorState.create({ doc: old.slice(0, from) + insert + old.slice(to) });
            }
            if (selection) this._state = { ...this._state, selection };
            // Real CM6 ViewUpdates carry the view; the write path must not
            // depend on it, but the deferral did.
            const update = { docChanged: !!changes, selectionSet: !!selection, changes, state: this._state, view: this };
            update.transactions = [{ selection, newDoc: this._state.doc, isUserEvent: (name) => tr.userEvent === name || tr.userEvent?.startsWith(`${name}.`) === true }];
            for (const fn of updateListeners) fn(update);
            // keep effects visible for merge-view assertions
            void effects;
        }

        setState(state) { this._state = state; }

        get hasFocus() { return false; }
        focus() {}
        destroy() {}
        get dom() { return { addEventListener: () => {}, removeEventListener: () => {} }; }
    }

    const Compartment = class {
        of(v)        { return { _compartment: this, _value: v }; }
        reconfigure(v) { return { _type: 'reconfigure', _compartment: this, _value: v }; }
    };

    return {
        EditorView:   MockEditorView,
        EditorState,
        EditorSelection,
        Compartment,
        history:             () => [],
        defaultKeymap:       [],
        historyKeymap:       [],
        indentWithTab:       {},
        indentOnInput:       () => [],
        keymap:              { of: (keys) => keys },
        lineNumbers:         () => [],
        highlightActiveLine: () => [],
        bracketMatching:     () => [],
        foldGutter:          () => [],
        gutter:              () => [],
        syntaxHighlighting:    (_style) => [],
        defaultHighlightStyle: [],
        HighlightStyle:      { define: (_rules) => [] },
        tags:                new Proxy({}, { get: (_t, k) => typeof k === 'string' ? (() => k) : k }),
        WidgetType:          class {},
        Decoration:          { mark: (_spec) => ({ spec: _spec }), line: (_spec) => ({ spec: _spec, range: (_pos) => ({}) }), widget: () => ({}), none: [] },
        ViewPlugin:          { fromClass: (_cls, _opts) => [] },
        RangeSetBuilder:     class { add() {} finish() { return []; } },
        StateField:          { define: (_config) => [] },
        StateEffect:         { define: () => ({ of: (v) => ({ value: v }) }) },
        hoverTooltip:        (_source, _opts) => [],
        autocompletion:      (_config) => [],
        lintGutter:          () => [],
        setDiagnostics:      (_state, _diags) => ({ effects: [] }),
        MergeView:           class { constructor() {} },
        // Coreshell compare mode (unifiedMergeView) — present so mergeActive
        // paths can reconfigure; tests assert on dispatch effects.
        unifiedMergeView:    (opts) => ({ _type: 'unifiedMergeView', opts }),
        Text:                { of: (lines) => ({ lines, toString: () => lines.join('\n') }) },
        StreamLanguage:      { define: (_mode) => [] },
        foldService:         { of: (_fn) => [] },
        undo:                () => {},
        redo:                () => {},
    };
}

// True when a dispatch reconfigured the merge compartment to a live unify view
// (not the empty [] that hides it).
function mergeViewLit(term) {
    const dispatches = term.shell?._dispatches ?? [];
    for (let i = dispatches.length - 1; i >= 0; i--) {
        const effects = [].concat(dispatches[i]?.effects ?? []);
        for (const e of effects) {
            if (e?._type !== 'reconfigure') continue;
            if (Array.isArray(e._value) && e._value.length === 0) return false;
            if (e._value?._type === 'unifiedMergeView') return true;
        }
    }
    return false;
}

// Editor element stub — supplies the DOM operations inner() calls
const makeEditorStub = () => ({
    style: {},
    parentNode: { insertBefore: () => {} },
});

describe("Terminal (CM6)", () => {
    let Terminal;

    before(async () => {
        ;({ Terminal } = await import("../../../assets/js/terminal.js"));
        // Complete DOM stub — satisfies Tabber (getElementById + cloneNode)
        // and Terminal inner() (createElement + insertBefore).
        const makeEl = () => {
            const el = {
                style: {},
                dataset: {},
                innerHTML: '',
                textContent: '',
                id: '',
                cloneNode:           () => makeEl(),
                // Return a real stub (not null) so Tabber.configureTab can set .tabId etc.
                querySelector:       () => makeEl(),
                querySelectorAll:    () => [],
                appendChild:         () => {},
                insertBefore:        () => {},
                removeChild:         () => {},
                remove:              () => {},
                classList:           { add: () => {}, remove: () => {}, contains: () => false },
                addEventListener:    () => {},
                removeEventListener: () => {},
                setAttribute:        () => {},
                getAttribute:        () => null,
                click:                  () => {},
                scrollTo:               () => {},
                scrollIntoView:         () => {},
                getBoundingClientRect:  () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
                offsetLeft:             0,
                offsetWidth:            0,
            };
            return el;
        };

        globalThis.document = {
            createElement:      () => makeEl(),
            getElementById:     () => makeEl(),
            querySelector:      () => null,
            querySelectorAll:   () => [],
            body:               makeEl(),
            documentElement:    { ...makeEl(), getAttribute: () => null },
            addEventListener:   () => {},
            removeEventListener: () => {},
        };

        globalThis.window = {
            addEventListener:    () => {},
            removeEventListener: () => {},
        };
    });

    test("setup — Terminal is importable", () => {
        assert.equal(typeof Terminal, "function");
    });

    test("constructs without error", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        assert.ok(term);
        assert.equal(typeof term.run, "function");
        assert.equal(typeof term.bridge.sub, "function");
        assert.equal(typeof term.selectionBridge.sub, "function");
    });

    test("inner() initialises without DOM error", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        assert.doesNotThrow(() => term.inner());
        assert.ok(term.shell, "shell EditorView created");
        assert.ok(term.currentBufferId(), "current buffer set");
    });

    // BIRTH IS AN ACT, NOT A SIDE EFFECT. inner() once published while it
    // selected the initial buffer, so a subscriber wired before it heard a
    // half-built room and reached for organs the mount had not made yet
    // (a TDZ throw that killed the rest of mountInner). Construction is silent;
    // the mount speaks the first breath when it is whole.
    test("inner() is silent; triggerBridge speaks the first breath", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);

        const heard = [];
        term.bridge.sub((payload) => heard.push(payload));

        term.inner();
        assert.equal(heard.length, 0, "construction published nothing");

        term.triggerBridge();
        assert.equal(heard.length, 1, "birth published once");
        assert.equal(heard[0].id, term.currentBufferId());

        // A real switch is still news — silence belongs to construction alone.
        const second = term.createBuffer("second", "rt 90");
        heard.length = 0;
        term.opBufferHandler({ op: 'select', target: second });
        assert.ok(heard.some((p) => p.id === second), "a switch still announces");
    });

    test("getValue returns initial buffer content", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const val = term.getValue();
        assert.equal(typeof val, "string");
    });

    test("setValue / getValue round-trip", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        term.setValue("fw 100");
        assert.equal(term.getValue(), "fw 100");
    });

    test("projecting a keep does not write the head buffer", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        term.setValue("label 'head' 10\n");
        assert.equal(term.headContent(), "label 'head' 10\n");

        // Stand on an older keep — show it, do not clobber the head.
        term.setValue("fw 999\n", { project: true });
        assert.equal(term.getValue(), "fw 999\n", "editor shows the keep");
        assert.equal(term.projecting(), true);
        assert.equal(term.headContent(), "label 'head' 10\n", "head buffer untouched");

        // Return to present — write-through is the head again.
        term.setValue("label 'head' 10\n");
        assert.equal(term.projecting(), false);
        assert.equal(term.headContent(), "label 'head' 10\n");
    });

    test("pinHead heals a clobbered buffer after reload", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        term.setValue("corrupted keep text");
        term.pinHead("label 'saved head' 10\n");
        assert.equal(term.headContent(), "label 'saved head' 10\n");
        assert.equal(term.getValue(), "label 'saved head' 10\n");
        assert.equal(term.projecting(), false);
    });

    test("setValue multiple times — last value wins", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        term.setValue("fw 100");
        term.setValue("rt 90");
        assert.equal(term.getValue(), "rt 90");
    });

    test("createBuffer returns a new id", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.createBuffer("test-buf", "lt 45");
        assert.equal(typeof id, "string");
        assert.notEqual(id, "");
    });

    test("buffer switching preserves content independently", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();

        // Write to first buffer
        term.setValue("fw 100");
        const firstId = term.currentBufferId();

        // Create and write to second buffer
        const secondId = term.createBuffer("second", "rt 90");
        term.opBufferHandler({ op: 'select', target: secondId });
        assert.equal(term.getValue(), "rt 90");

        // Switch back — first buffer content preserved via saved EditorState
        term.opBufferHandler({ op: 'select', target: firstId });
        assert.equal(term.getValue(), "fw 100");
    });

    test("buffer switch callbacks bracket capture before and after swap", () => {
        const cm6 = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        const order = [];
        term.inner({
            onBeforeSwitch: (from, to) => order.push(['before', term.currentBufferId(), from, to]),
            onAfterSwitch: (id) => order.push(['after', term.currentBufferId(), id]),
        });
        order.length = 0;
        const firstId = term.currentBufferId();
        const secondId = term.createBuffer("second", "rt 90");
        assert.deepEqual(order, [
            ['before', firstId, firstId, secondId],
            ['after', secondId, secondId],
        ]);
    });

    test("bridge fires on setValue", () => {
        const cm6   = makeMockCm6();
        const term  = new Terminal(makeEditorStub(), cm6);
        term.inner();

        const received = [];
        term.bridge.sub((payload) => received.push(payload));

        // setValue dispatches → updateListener → write-through → bridge.pub.
        // triggerBridge() then re-publishes from the collection (the authority)
        // with the same {id,name,content} envelope.
        term.setValue("fw 50");
        term.triggerBridge();
        assert.ok(received.length >= 1, "bridge received at least one event");
        const last = received[received.length - 1];
        assert.equal(last.content, "fw 50");
        assert.equal(last.id, term.currentBufferId());
    });

    // Regression — the activate/fork paths must read the FRESHEST buffer state.
    // state.docs (the cursor/undo view cache, captured only on switch-away) was
    // once consulted as a content source, serving stale code to toggleAmbient.
    // Write-through makes the collection the authority: every dispatch lands
    // there before any read.
    test("getBufferInfo sees unsaved edits via the collection", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();

        term.setValue("fw 100");
        // Edit the live doc directly — like typing, before any buffer switch.
        term.shell.dispatch({ changes: { from: 0, to: term.getValue().length, insert: "fw 999" } })

        assert.equal(term.getBufferInfo(id).content, "fw 999",
            "activate must see the unsaved edit, not the switch-away snapshot")
        assert.equal(term.getValue(), "fw 999")
    })

    // Regression — re-selecting the CURRENT buffer (click on the active tab,
    // rename commit, single-buffer next/prev) must not project the view-state
    // cache over the live document. doSelectBuffer used to swapState
    // unconditionally, reverting the editor to the switch-away snapshot and
    // silently discarding everything typed since.
    test("re-selecting the current buffer preserves live edits", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();

        term.setValue("fw 100");
        term.shell.dispatch({ changes: { from: 0, to: term.getValue().length, insert: "fw 999" } });

        term.opBufferHandler({ op: 'select', target: id });
        assert.equal(term.getValue(), "fw 999",
            "select-current must not revert the live doc");
    })

    test("renaming the active buffer preserves live edits", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();

        term.setValue("fw 100");
        term.shell.dispatch({ changes: { from: 0, to: term.getValue().length, insert: "fw 7" } });

        term.opBufferHandler({ op: 'rename', target: id });
        assert.equal(term.getValue(), "fw 7",
            "rename is a metadata transition — content untouched");
        assert.equal(term.getBufferInfo(id).content, "fw 7");
    })

    // Regression — the write-through and the autosave it schedules are the
    // single content writer; they must not wait on a paint. Deferring the
    // doc-change notify to requestAnimationFrame dropped the edit on a hidden
    // tab, an unload before the next frame, or a throttled rAF: the collection
    // never moved and the flush paths persisted a stale copy (data loss).
    test("a change lands in the authority even when no frame paints", () => {
        const cm6  = makeMockCm6();
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();

        const saved = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 99;   // present, never fires
        try {
            term.setValue("fw 31415");
        } finally {
            globalThis.requestAnimationFrame = saved;
        }

        assert.equal(term.getBufferInfo(id).content, "fw 31415",
            "content must land under the keystroke, not after a paint");
        localStorage.clear();
    });

    test("source claim lands under the key even when no frame paints", () => {
        const cm6 = makeMockCm6();
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();
        const claims = [];
        term.sourceBridge.sub((claim) => claims.push(claim));

        const saved = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 99;
        try {
            term.setValue("fw 2718");
        } finally {
            globalThis.requestAnimationFrame = saved;
        }

        const claim = claims.at(-1);
        assert.equal(claim.text, "fw 2718");
        assert.equal(claim.addr, id);
        assert.equal(claim.buffer_id, id);
        assert.equal(claim.place, "coreshell");
        localStorage.clear();
    });

    test("projected source claim carries honest null buffer id", () => {
        const cm6 = makeMockCm6();
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();
        const claims = [];
        term.sourceBridge.sub((claim) => claims.push(claim));

        term.setValue("kept code", { project: true });

        const claim = claims.at(-1);
        assert.equal(claim.text, "kept code");
        assert.equal(claim.addr, id);
        assert.equal(claim.buffer_id, null);
        localStorage.clear();
    });

    test("metadata announcement does not mint a source claim", () => {
        const cm6 = makeMockCm6();
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();
        const claims = [];
        const frames = [];
        term.sourceBridge.sub((claim) => claims.push(claim));
        term.bridge.sub((payload) => frames.push(payload));

        term.adoptWork("work-1", id);

        assert.equal(claims.length, 0, "metadata never claims authorship");
        assert.equal(frames.at(-1).metadata, true);
        assert.equal(frames.at(-1).id, id);
        localStorage.clear();
    });

    // THE ORDERING LAW. publishAfterPaint keeps only the latest payload, so a
    // frame queued before a buffer switch can deliver an OLDER buffer after the
    // newer selection has already been published. Content authority is fine; a
    // subscriber's idea of "the current buffer" is not.
    test("a deferred publish never lands after a newer immediate one", () => {
        const cm6 = makeMockCm6();
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const idA = term.currentBufferId();
        const heard = [];
        term.bridge.sub((p) => { if (!p.metadata) heard.push({ id: p.id, content: p.content }); });

        const savedRaf = globalThis.requestAnimationFrame;
        const savedCancel = globalThis.cancelAnimationFrame;
        let queued = null;
        globalThis.requestAnimationFrame = (fn) => { queued = fn; return 7; };
        globalThis.cancelAnimationFrame = () => { queued = null; };
        try {
            term.setValue("fw 1");                       // queues A's publish
            assert.ok(queued, "a frame is queued for A");

            const idB = term.createBuffer("b", "fw 2");  // selects B, publishes NOW
            assert.notEqual(idB, idA);
            const before = heard.length;
            assert.equal(heard.at(-1).id, idB, "B was published immediately");

            if (queued) queued();                        // the old frame fires late
            assert.equal(heard.length, before, "the stale A payload is dropped, not delivered");
            assert.equal(heard.at(-1).id, idB, "the last thing heard is still the newest selection");
        } finally {
            globalThis.requestAnimationFrame = savedRaf;
            globalThis.cancelAnimationFrame = savedCancel;
            localStorage.clear();
        }
    });

    // THE DELIVERY LAW. A subscriber may publish while being dispatched (a buffer
    // switch publishes immediately). Without serialisation the NEXT subscriber
    // observes the nested event before the one being delivered: [B, A]. The
    // ticket keeps the producer monotone; the queue keeps DELIVERY monotone.
    test("a publication made during dispatch is delivered AFTER the current one", () => {
        const cm6 = makeMockCm6();
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const idA = term.currentBufferId();

        const seen = [];
        let idB = null;
        let nested = 0;
        term.bridge.sub((p) => {
            if (p.metadata || nested) return;
            nested = 1;
            idB = term.createBuffer("b", "fw 2");     // publishes B from inside A
        });
        term.bridge.sub((p) => { if (!p.metadata) seen.push(p.id); });

        term.triggerBridge();                          // A

        assert.ok(idB && idB !== idA, "a new buffer was selected during dispatch");
        assert.deepEqual(seen, [idA, idB], "the nested publication must not overtake its parent");
        assert.equal(seen.filter((x) => x === idA).length, 1, "A is delivered exactly once");
        localStorage.clear();
    });

    // Nesting can be deeper: a subscriber of the NESTED event may publish too.
    // The queue is drained by the outermost call, in ticket order, so the whole
    // cascade is delivered A, B, C — never interleaved.
    test("a cascade of nested publications is still delivered in ticket order", () => {
        const cm6 = makeMockCm6();
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const idA = term.currentBufferId();

        const seen = [];
        let stage = 0;
        let idB = null, idC = null;
        term.bridge.sub((p) => {
            if (p.metadata) return;
            if (stage === 0) { stage = 1; idB = term.createBuffer("b", "fw 2"); }
            else if (stage === 1 && p.id === idB) { stage = 2; idC = term.createBuffer("c", "fw 3"); }
        });
        term.bridge.sub((p) => { if (!p.metadata) seen.push(p.id); });

        term.triggerBridge();                            // A
        assert.ok(idB && idC, "two nested selections happened");
        assert.deepEqual(seen, [idA, idB, idC], "the whole cascade is delivered in order");
        localStorage.clear();
    });

    test("a destroyed terminal publishes nothing from a frame already queued", () => {
        const cm6 = makeMockCm6();
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const heard = [];
        term.bridge.sub((p) => { if (!p.metadata) heard.push(p.id); });

        const savedRaf = globalThis.requestAnimationFrame;
        const savedCancel = globalThis.cancelAnimationFrame;
        let queued = null;
        globalThis.requestAnimationFrame = (fn) => { queued = fn; return 9; };
        globalThis.cancelAnimationFrame = () => {};      // the frame still exists
        try {
            term.setValue("fw 3");
            const frame = queued;
            assert.ok(frame, "a frame is queued");
            term.destroy();
            const before = heard.length;
            if (frame) frame();                          // fires after teardown
            assert.equal(heard.length, before, "no publication after destroy");
        } finally {
            globalThis.requestAnimationFrame = savedRaf;
            globalThis.cancelAnimationFrame = savedCancel;
            localStorage.clear();
        }
    });

    test("autosave persists a change that never painted", async () => {
        const cm6  = makeMockCm6();
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();

        const saved = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 99;   // present, never fires
        try {
            term.setValue("fw 27182");
            await new Promise((r) => setTimeout(r, 600));
        } finally {
            globalThis.requestAnimationFrame = saved;
        }

        const stored = JSON.parse(localStorage.getItem("@paperlands.buffers@inner"));
        assert.equal(stored[id].content, "fw 27182",
            "the debounced autosave must be scheduled under the keystroke");
        localStorage.clear();
    });

    // buffers.js pure transition backing the rename path
    test("buffers.renameBuffer renames by id, leaves content and selection", async () => {
        const buffers = await import("../../../assets/js/terminal/buffers.js");
        const made = buffers.createCollection({ name: () => 'gen', id: () => 'b1', work: () => 'w1' });
        const renamed = buffers.renameBuffer(made, 'b1', 'turtle');
        assert.equal(renamed.items.get('b1').name, 'turtle');
        assert.equal(renamed.items.get('b1').content, made.items.get('b1').content);
        assert.equal(renamed.currentId, made.currentId);
    });

    test("getBufferInfo serves background buffers from the collection", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const firstId = term.currentBufferId();
        term.setValue("fw 100");

        const secondId = term.createBuffer("second", "rt 90");
        term.opBufferHandler({ op: 'select', target: secondId });

        assert.equal(term.getBufferInfo(firstId).content, "fw 100",
            "background buffer reads its collection content")
        assert.equal(term.getBufferInfo(secondId).content, "rt 90",
            "current buffer reads the live doc")
    });

    // --- Cursor attend: a per-buffer, persisted address (not doc-end) -----

    test("switching away and back restores the exact cursor offset, not doc end", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const firstId = term.currentBufferId();
        term.setValue("fw 100");
        term.shell.dispatch({ selection: cm6.EditorSelection.cursor(3) });

        term.createBuffer("second", "rt 90");
        term.opBufferHandler({ op: 'select', target: firstId });

        assert.equal(term.shell.state.selection.main.head, 3,
            "cursor landed back where attention left it");
    });

    test("return restores directed ranges, but an explicit fork destination still wins", () => {
        const term = new Terminal(makeEditorStub(), makeMockCm6());
        term.inner();
        const first = term.currentBufferId();
        const fork = { addr: 'friend', buffer_id: 'drawing', source: 'fw 100' };
        const id = term.forkBuffer(fork);
        const main = { anchor: 6, head: 3, from: 3, to: 6 };
        const selection = { main, ranges: [{ anchor: 0, head: 2, from: 0, to: 2 }, main] };
        term.shell.dispatch({ selection });
        term.opBufferHandler({ op: 'select', target: first });
        term.opBufferHandler({ op: 'select', target: id });
        assert.deepEqual(term.shell.state.selection, selection);
        term.opBufferHandler({ op: 'select', target: first });
        term.forkBuffer({ ...fork, offset: 1 });
        assert.equal(term.shell.state.selection.main.head, 1);
    });
    test("a new base with identical text replaces the edit and publishes one fresh claim", () => {
        const cm6 = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        const returns = [], claims = [];
        term.inner({ onReturn: id => returns.push(id) });
        term.sourceBridge.sub(claim => claims.push(claim));
        const work = { work_id: 'a'.repeat(64), source: 'fw 100', land: true };
        const id = term.forkKeep({ ...work, base_id: work.work_id });
        const doc = term.shell.state.doc;
        term.shell.dispatch({ selection: cm6.EditorSelection.cursor(4) });
        term.forkKeep({ ...work, base_id: 'b'.repeat(64) });
        assert.equal(term.currentBufferId(), id);
        assert.notEqual(term.shell.state.doc, doc);
        assert.equal(term.shell.state.selection.main.head, 0);
        assert.equal(claims.length, 2);
        assert.notEqual(claims[0], claims[1]);
        assert.deepEqual(returns, []);
        term.shell.dispatch({ selection: cm6.EditorSelection.cursor(3) });
        term.createBuffer('other', 'rt 90');
        term.forkKeep({ ...work, base_id: 'c'.repeat(64) });
        assert.equal(term.shell.state.selection.main.head, 0);
        assert.deepEqual(returns, []);
    });
    test("attend stays correctly separated across repeated switching", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const aId = term.currentBufferId();
        term.setValue("fw 100");
        term.shell.dispatch({ selection: cm6.EditorSelection.cursor(2) });

        const bId = term.createBuffer("b", "rt 90");
        term.shell.dispatch({ selection: cm6.EditorSelection.cursor(4) });

        const cId = term.createBuffer("c", "lt 45");
        term.shell.dispatch({ selection: cm6.EditorSelection.cursor(1) });

        term.opBufferHandler({ op: 'select', target: aId });
        assert.equal(term.shell.state.selection.main.head, 2, "a kept its own attend");

        term.opBufferHandler({ op: 'select', target: bId });
        assert.equal(term.shell.state.selection.main.head, 4, "b kept its own attend");

        term.opBufferHandler({ op: 'select', target: cId });
        assert.equal(term.shell.state.selection.main.head, 1, "c kept its own attend");
    });

    test("a fresh buffer, never attended, opens at offset 0 — not doc end", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        term.createBuffer("fresh", "fw 100\nrt 90\nfw 50");
        assert.equal(term.shell.state.selection.main.head, 0);
    });

    test("a buffer loaded from storage with a persisted attend restores to it on cold boot", () => {
        const cm6 = makeMockCm6();
        localStorage.clear();
        localStorage.setItem('@paperlands.buffers@inner', JSON.stringify({
            b1: {
                id: 'b1', name: 'Restored', active: true, mode: 'plang',
                content: 'fw 100\nrt 90', attend: 4, created: 1, lastModified: 1,
            },
        }));

        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        assert.equal(term.shell.state.selection.main.head, 4,
            "restored from the persisted attend — this session never touched the buffer");
        localStorage.clear();
    });

    test("a first boot has no work; remount does not invent one", () => {
        const cm6 = makeMockCm6();
        localStorage.clear();
        const first = new Terminal(makeEditorStub(), cm6);
        first.inner();
        const id = first.currentBufferId();
        assert.equal(first.currentWorkId(), null);
        first.destroy();

        const again = new Terminal(makeEditorStub(), cm6);
        again.inner();
        assert.equal(again.currentBufferId(), id);
        assert.equal(again.currentWorkId(), null);
        localStorage.clear();
    });

    test("adoptWork expectedFrom refuses a changed work binding", () => {
        const cm6 = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();
        const first = "k".repeat(64), second = "m".repeat(64);
        assert.equal(term.adoptWork(first, id, null), id);
        assert.equal(term.adoptWork(second, id, null), null, "stale first-keep adoption is refused");
        assert.equal(term.currentWorkId(), first, "the changed binding is preserved");
        assert.equal(term.adoptWork(second, id, first), id);
        assert.equal(term.currentWorkId(), second);
        localStorage.clear();
    });

    test("adoptWork writes the recovered work_id onto the standing tab", () => {
        const cm6 = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.currentBufferId();
        const recovered = "k".repeat(64);
        assert.equal(term.adoptWork(recovered), id);
        assert.equal(term.currentWorkId(), recovered);
        assert.equal(term.adoptWork(recovered), id, "same work is no write");
    });

    // forkKeep — fork-from-keep rejoins the river (id:kb-2a, id:la-fork)
    test("forkKeep selects the buffer already bearing the work", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const held = term.forkKeep({ work_id: "w".repeat(64), source: "fw 1", name: "first" });
        assert.ok(held, "created on an empty river");
        const again = term.forkKeep({ work_id: "w".repeat(64), source: "other", name: "second" });
        assert.equal(again, held, "the standing buffer IS the fork");
        assert.equal(term.currentBufferId(), held);
        assert.equal(term.getValue(), "fw 1", "plain rejoin does not clobber the draft");
    });

    test("forkKeep land writes the keep's source into the standing buffer", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const held = term.forkKeep({ work_id: "w".repeat(64), source: "fw 1", name: "first" });
        term.forkKeep({ work_id: "w".repeat(64), source: "fw 99", name: "later", land: true });
        assert.equal(term.currentBufferId(), held);
        assert.equal(term.getValue(), "fw 99", "a link open lands HEAD/pin (id:la-fork-pull)");
    });

    test("forkKeep carries the origin keep; a blank tab has none", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const id = term.forkKeep({ work_id: "a".repeat(64), source: "fw 50", name: "kept" });
        assert.equal(term.currentWorkId(), "a".repeat(64), "the fork rejoined the keep's river");
        const blank = term.createBuffer("blank", "");
        assert.notEqual(blank, id);
        assert.equal(term.currentWorkId(), null, "a blank tab has no work until the first keep");
    });

    test("forkKeep never creates without source — a fork with nothing to fork is a find", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const before = term.currentBufferId();
        assert.equal(term.forkKeep({ work_id: "b".repeat(64), source: null, name: "ghost" }), null);
        assert.equal(term.currentBufferId(), before, "nothing was made, nothing moved");
    });

    test("forkBuffer finds without source (tombstone); never creates", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const addr = "e".repeat(64);
        const held = term.forkBuffer({ source: "fw 1", name: "theirs", addr, time: 1 });
        term.createBuffer("other", "x"); // move selection off the fork
        const found = term.forkBuffer({ source: null, name: "ghost", addr, time: 2 });
        assert.equal(found, held, "the river already held is the find");
        assert.equal(term.currentBufferId(), held, "selects the held river");
        assert.equal(term.findFork(addr), held, "still one buffer on that addr");
        assert.equal(
            term.forkBuffer({ source: null, name: "ghost", addr: "f".repeat(64), time: 2 }),
            null,
            "nothing held, nothing made",
        );
    });

    test("forkBuffer land updates an existing lineage to the keep's source", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const addr = "c".repeat(64);
        const held = term.forkBuffer({ source: "fw 1", name: "theirs", addr, time: 1 });
        term.setValue("fw 1  // stale local draft");
        const again = term.forkBuffer({ source: "fw 1", name: "theirs", addr, time: 1, land: true });
        assert.equal(again, held);
        assert.equal(term.getValue(), "fw 1", "link open lands the keep over a diverged draft");
    });

    async function keptEditor({ foreign, source, storeSource }) {
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), makeMockCm6());
        term.inner();
        term.setValue("fd 314 // unkept");
        const { idb, KeyRange } = createMemoryIDB();
        const door = createJournal({ engine: createEngine({
            idb, KeyRange, dbName: "source-guard", random: (a) => a.fill(1),
        }) });
        const root = foreign ? "f".repeat(64) : await door.root();
        const bytes = writeSnap({ root, source, ts: { t: 100, n: 0 } });
        const id = await door.put(bytes, { ...(storeSource ? { source } : {}), ...(foreign ? {} : { authored: true }) });
        const said = [];
        return {
            term, door, root, id, said,
            open: () => forkRef(id, { door, term, say: (...args) => said.push(args) }),
            async close() {
                await door.close();
                term.destroy();
                localStorage.clear();
            },
        };
    }

    for (const foreign of [false, true]) {
        const hand = foreign ? "foreign" : "same-hand";
        test(`fork link ${hand}: missing source never creates an empty editor`, async () => {
            const f = await keptEditor({ foreign, source: "fd 10", storeSource: false });
            try {
                const before = f.term.currentBufferId();
                assert.equal(await f.door.source(name("fd 10")), undefined);
                assert.equal(await f.open(), null);
                assert.equal(f.term.currentBufferId(), before);
                assert.equal(f.term.getValue(), "fd 314 // unkept");
                assert.ok(f.said.some(([message]) => message.includes("no source held")));
            } finally {
                await f.close();
            }
        });

        test(`fork link ${hand}: missing source finds a held buffer without overwriting its draft`, async () => {
            const f = await keptEditor({ foreign, source: "fd 10", storeSource: false });
            try {
                const held = foreign
                    ? f.term.forkBuffer({ source: "fd 20", addr: f.id, root: f.root, time: 1 })
                    : f.term.forkKeep({ work_id: f.id, source: "fd 20" });
                f.term.setValue("fd 21 // unsaved draft");
                f.term.createBuffer("another", "fd 99");
                assert.equal(await f.open(), held);
                assert.equal(f.term.currentBufferId(), held);
                assert.equal(f.term.getValue(), "fd 21 // unsaved draft");
                assert.equal(f.term.getBufferInfo(held).content, "fd 21 // unsaved draft");
                assert.ok(f.said.some(([message]) => message.includes("no source held")));
            } finally {
                await f.close();
            }
        });

        test(`fork link ${hand}: a stored empty source is a valid program, not missing material`, async () => {
            const f = await keptEditor({ foreign, source: "", storeSource: true });
            try {
                const before = f.term.currentBufferId();
                assert.equal(await f.door.source(name("")), "");
                const landed = await f.open();
                assert.ok(landed);
                assert.notEqual(landed, before);
                assert.equal(f.term.getValue(), "");
                assert.equal(f.term.getBufferInfo(before).content, "fd 314 // unkept");
                assert.equal(f.term.currentBaseId(), f.id);
                assert.deepEqual(f.said, [["using legacy link reader; the address does not state its reading"]]);
            } finally {
                await f.close();
            }
        });
    }

    test("two editors continue A independently; restart keeps both branches", async () => {
        localStorage.clear();
        const { idb, KeyRange } = createMemoryIDB();
        const open = () => createJournal({ engine: createEngine({
            idb, KeyRange, dbName: "two-editors", random: (a) => a.fill(1),
        }) });
        let doors = [open(), open()];
        const terms = [0, 1].map(() => new Terminal(makeEditorStub(), makeMockCm6()));
        terms.forEach((t) => t.inner());
        try {
            const root = await doors[0].root();
            const a = writeSnap({ root, source: "fd 10", ts: { t: 1, n: 0 } });
            const A = await doors[0].put(a, { source: "fd 10", authored: true });
            await Promise.all(terms.map((term, i) => forkRef(A, { term, door: doors[i] })));
            terms.forEach((t) => assert.equal(t.currentBaseId(), A));
            const keep = (i) => mintSnap(
                { title: `branch ${i}`, prev: terms[i].currentBaseId() },
                { source: terms[i].getValue() },
                { work_id: terms[i].currentWorkId(), buffer_id: terms[i].currentBufferId() },
                doors[i], new Blob(["picture"]),
            );
            terms[0].setValue("fd 20");
            terms[1].setValue("fd 30");
            const B = await keep(0);
            terms[0].adoptBase(B, terms[0].currentBufferId(), A);
            assert.equal(terms[1].currentBaseId(), A, "another editor\u2019s keep does not move this base");
            const C = await keep(1);
            await Promise.all(doors.map((d) => d.close()));
            doors = [open()];
            const b = await doors[0].get(B), c = await doors[0].get(C);
            assert.equal(read(b).prev, A);
            assert.equal(read(c).prev, A);
            assert.equal(read(b).target, A);
            assert.equal(read(c).target, A);
            assert.equal(await doors[0].get(A), a);
            const versions = ofWork(await doors[0].list(root), A);
            assert.equal(versions.length, 3);
            const branch = mirrorOf(versions, B);
            assert.deepEqual(branch.line, [b, a]);
            assert.deepEqual(branch.sibling, [c, a]);
            assert.equal(branch.meet, A);
        } finally {
            await Promise.all(doors.map((d) => d.close()));
            terms.forEach((t) => t.destroy());
            localStorage.clear();
        }
    });

    test("the editor base survives reload and delayed completion cannot replace a different base", () => {
        localStorage.clear();
        const term = new Terminal(makeEditorStub(), makeMockCm6());
        term.inner();
        const A = "a".repeat(64), B = "b".repeat(64), C = "c".repeat(64);
        const id = term.forkKeep({ work_id: A, source: "fd 10", base_id: A, land: true });
        term.forkKeep({ work_id: A, source: "fd 10", base_id: C, land: true });
        assert.equal(term.currentBaseId(), C, "equal source does not imply equal base");
        term.forkKeep({ work_id: A, source: "fd 10", base_id: A, land: true });
        term.adoptBase(B, id, A);
        assert.equal(term.currentBaseId(), B);
        term.adoptBase(C, id, A);
        assert.equal(term.currentBaseId(), B, "late sibling cannot rewrite the editing base");
        term.setValue("fd 1", { project: true, base_id: A });
        assert.equal(term.currentBaseId(), A, "a projected keep has its own editing base");
        term.setValue("fd 10", { project: false });
        assert.equal(term.currentBaseId(), B, "returning to the draft restores its base");
        term.destroy();
        const restored = new Terminal(makeEditorStub(), makeMockCm6());
        restored.inner();
        assert.equal(restored.currentBaseId(), B);
        restored.destroy();
        localStorage.clear();
    });

    // Merge (git-style) view is outershell compare mode, not a side effect of
    // forking. A plain fork / ?fork= must leave the editor without unified merge.
    test("forkBuffer does not light the merge view; resumeMerge does", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const addr = "d".repeat(64);
        term.shell._dispatches = [];
        term.forkBuffer({ source: "fw 10", name: "friend", addr, time: 1 });
        assert.equal(mergeViewLit(term), false,
            "fork alone is ordinary editing — no git diff without outershell");

        term.shell._dispatches = [];
        term.resumeMerge();
        assert.equal(mergeViewLit(term), true,
            "outershell compare mode shows the fork against its origin");

        term.shell._dispatches = [];
        term.clearMerge();
        assert.equal(mergeViewLit(term), false, "clearMerge hides the diff");
    });

    // buffers.js pure transition backing the attend path
    test("buffers: attend persists through serialize/loadCollection round-trip", async () => {
        const buffers = await import("../../../assets/js/terminal/buffers.js");
        const made = buffers.createCollection({ name: () => 'gen', id: () => 'b1', work: () => 'w1' });
        const withAttend = buffers.updateAttend(made, 'b1', 7);
        assert.equal(buffers.serialize(withAttend).b1.attend, 7);

        const loaded = buffers.loadCollection(
            buffers.serialize(withAttend),
            { name: () => 'gen2', id: () => 'b2', work: () => 'w2' },
        );
        assert.equal(loaded.items.get('b1').attend, 7, "attend survives the round-trip");
    });

    test("setPauseDiff lights unifiedMergeView with priority over peer merge and restores it on clear", () => {
        const cm6  = makeMockCm6();
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner();
        const addr = "e".repeat(64);
        term.forkBuffer({ source: "fw 10", name: "friend", addr, time: 1 });
        term.resumeMerge();

        term.shell._dispatches = [];
        term.setPauseDiff("fw 20");
        assert.equal(mergeViewLit(term), true, "pause diff activates unifiedMergeView");

        term.shell._dispatches = [];
        term.clearPauseDiff();
        assert.equal(mergeViewLit(term), true, "clearing pause diff restores active peer merge");

        term.clearMerge();
        term.shell._dispatches = [];
        term.setPauseDiff("fw 30");
        assert.equal(mergeViewLit(term), true);
        term.shell._dispatches = [];
        term.clearPauseDiff();
        assert.equal(mergeViewLit(term), false, "clearing pause diff with no peer merge clears the view");
    });

    test("inner onDoc delivers ChangeSet on every document change", () => {
        const cm6  = makeMockCm6();
        const seen = [];
        const term = new Terminal(makeEditorStub(), cm6);
        term.inner({ onDoc: (content, meta) => seen.push({ content, meta }) });
        term.setValue("wait 1\nfw 50");
        assert.equal(seen.length >= 1, true);
        const last = seen[seen.length - 1];
        assert.equal(last.content, "wait 1\nfw 50");
        assert.ok(last.meta.changes, "onDoc carries update.changes");
        assert.equal(last.meta.changes.insert, "wait 1\nfw 50");
    });
})
