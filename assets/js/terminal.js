import { execute } from "./terminal/operations.js"
import { Tabber } from "./terminal/tabber.js"
import { bridged } from "./bridged.js"
import { nameGen as createNameGen, idGen } from "./utils/nama.js"
import { themes } from "./editor/theme.js"
import { createStorage } from "./terminal/storage.js"
import * as buffers from "./terminal/buffers.js"
import * as editorView from "./terminal/view.js"
import { buildExtensions, reapplyCompartments } from "./terminal/extensions.js"
import { revealAmbient } from "./nerve/reveal.js"
import { defaultAttend } from "./editor/plang-mode.js"
import { get } from "./hooks/shell/term-cell.js"
import { temporal } from "./utils/temporal.js"

const DEFAULT_OPTIONS = { theme: 'abbott', mode: 'plang' };

const createTerminal = (element, cm6, options = {}) => {
    const opts = { ...DEFAULT_OPTIONS, ...options };
    const names = createNameGen();

    const mints = opts.mints ?? {
        name: names,
        id: idGen,
    };

    const bridge = bridged("terminal");
    const selectionBridge = bridged("terminal.selection");
    const sourceBridge = bridged("terminal.source");

    const state = {
        collection: null,
        docs: new Map(),
        projectedId: null,
        extensions: null,
        compartments: null,
        mergeOriginals: new Map(),
        mergeActive: false,
        pauseDiffOriginal: null,
        drafting: false,

        projecting: false,
        projectedBase: null,
    };

    let shell = null;
    let tabs = null;
    let store = null;

    const saveToStorage = () => {
        if (!store || !state.collection) return;
        store.save(buffers.serialize(state.collection));
    };

    const autosave = temporal.quiet(saveToStorage, 500);

    const onVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
            autosave.cancel();
            saveToStorage();
        }
    };

    const onBeforeUnload = () => {
        autosave.cancel();
        saveToStorage();
    };

    let standingClaim = null;
    const sourceClaim = (id, content, buffer_id = id) => {
        const name = id ? state.collection?.items.get(id)?.name ?? null : null;
        const held = standingClaim;
        if (held && held.place === "coreshell" && held.addr === id && held.buffer_id === buffer_id &&
            held.text === content && held.name === name) return held;
        const claim = { place: "coreshell", addr: id, name, text: content, buffer_id };
        standingClaim = claim;
        sourceBridge.pub(claim);
        return claim;
    };

    let pubSeq = 0;
    let published = 0;

    const pubQueue = [];
    let dispatching = false;
    const publishNow = (payload) => {
        published = ++pubSeq;
        pubQueue.push(payload);
        if (dispatching) return payload;
        dispatching = true;
        try {
            while (pubQueue.length) bridge.pub(pubQueue.shift());
        } finally {

            dispatching = false;
            pubQueue.length = 0;
        }
        return payload;
    };

    const triggerBridge = () => {
        const buffer = buffers.currentBuffer(state.collection);
        if (!buffer) return null;
        const claim = sourceClaim(buffer.id, buffer.content);
        const payload = { id: buffer.id, name: buffer.name, content: buffer.content, claim };
        publishNow(payload);
        return payload;
    };

    const announceMetadata = (id = state.collection?.currentId) => {
        const buffer = id ? state.collection?.items.get(id) : buffers.currentBuffer(state.collection);
        if (!buffer) return null;
        const payload = { id: buffer.id, name: buffer.name, content: buffer.content, metadata: true };
        return publishNow(payload);
    };

    let paintPending = null;
    let paintRaf = 0;
    const flushPaint = () => {
        paintRaf = 0;
        const pending = paintPending;
        paintPending = null;

        if (!pending || pending.seq <= published) return;
        const { id, content, claim } = pending;
        const name = id ? state.collection.items.get(id)?.name : null;
        publishNow({ id, name, content, claim });
    };
    const publishAfterPaint = (id, content, claim) => {
        paintPending = { id, content, claim, seq: ++pubSeq };
        if (typeof requestAnimationFrame !== 'function') return flushPaint();
        if (!paintRaf) paintRaf = requestAnimationFrame(flushPaint);
    };

    const mergeKey = (origin) => origin?.buffer_id ? `${origin.addr}:${origin.buffer_id}` : origin?.addr;

    const mergeBaseline = (origin) =>
        state.mergeOriginals.get(mergeKey(origin)) || origin?.source || null;

    const syncMergeView = () => {
        if (!shell || !state.compartments?.merge) return;
        const pauseOriginal = state.pauseDiffOriginal;
        let original = null;
        if (pauseOriginal != null) {
            original = pauseOriginal;
        } else if (state.mergeActive) {
            const current = state.collection ? buffers.currentBuffer(state.collection) : null;
            if (current?.origin?.addr) original = mergeBaseline(current.origin);
        }
        if (original != null && cm6.unifiedMergeView) {
            shell.dispatch({
                effects: state.compartments.merge.reconfigure(
                    cm6.unifiedMergeView({
                        original: cm6.Text.of(original.split('\n')),
                        highlightChanges: true,
                        gutter: true,
                    })
                ),
            });
        } else {
            shell.dispatch({ effects: state.compartments.merge.reconfigure([]) });
        }
        if (shell.dom?.dataset) {
            if (pauseOriginal != null) shell.dom.dataset.pauseDiff = 'true';
            else delete shell.dom.dataset.pauseDiff;
        }
    };

    const createDoc = (content) =>
        editorView.createState(cm6, content, state.extensions);

    const captureViewState = () => {
        if (state.projectedId && shell) state.docs.set(state.projectedId, shell.state);
    };

    const docFor = (id) => {
        const content = state.collection.items.get(id)?.content ?? '';
        const cached = state.docs.get(id);
        if (cached && cached.doc.toString() === content) return cached;
        const doc = createDoc(content);
        state.docs.set(id, doc);
        return doc;
    };

    const landContent = (id, content, origin = undefined, base_id = undefined) => {
        if (!state.collection?.items.has(id) || typeof content !== 'string') return;
        state.collection = buffers.updateContent(state.collection, id, content);
        state.collection = buffers.setBaseId(state.collection, id, base_id);
        if (origin !== undefined) {
            const items = new Map(state.collection.items);
            const buf = items.get(id);
            items.set(id, { ...buf, origin });
            state.collection = { items, currentId: state.collection.currentId };
        }
        state.docs.set(id, createDoc(content));
        state.projecting = false;
        if (shell && state.projectedId === id && editorView.getContent(shell) !== content) {
            editorView.setContent(shell, content);
        }
        autosave();
        triggerBridge();
    };

    const doSelectBuffer = (id, { offset, announce = true } = {}) => {
        if (!state.collection.items.has(id)) throw new Error(`Buffer '${id}' not found`);

        const switching = state.projectedId !== id;

        if (switching) {
            if (state.projectedId) state.onBeforeSwitch?.(state.projectedId, id);
            captureViewState();
        }

        state.collection = buffers.selectCurrent(state.collection, id);

        if (switching) {
            state.projecting = false;
            state.projectedBase = null;
            state.pauseDiffOriginal = null;
            editorView.swapState(shell, docFor(id));
            state.projectedId = id;
            reapplyCompartments(shell, state.compartments, cm6, opts.theme, themes);
            state.onAfterSwitch?.(id);
        }

        const selectedBuffer = state.collection.items.get(id);
        syncMergeView();

        if (offset != null) {
            editorView.cursorTo(shell, cm6, offset);
        } else if (switching) {
            const target = selectedBuffer.attend ?? defaultAttend(shell.state.doc);
            if (target != null) editorView.cursorTo(shell, cm6, target);
        }
        shell.focus();

        if (announce) triggerBridge();
        tabs?.selectTab(id);

        return selectedBuffer;
    };

    const terminal = {

        bridge,
        selectionBridge,
        sourceBridge,

        get shell() { return shell; },

        currentBufferId() { return state.collection?.currentId; },

        currentWorkId() {
            if (!state.collection) return null;
            return buffers.currentBuffer(state.collection)?.work_id ?? null;
        },

        currentBaseId() {
            return state.projecting ? state.projectedBase : buffers.currentBuffer(state.collection)?.base_id ?? null;
        },

        adoptBase(base_id, buffer_id, from) {
            const held = state.collection?.items.get(buffer_id);
            if (!held || (from !== undefined && (held.base_id ?? null) !== from)) return null;
            state.collection = buffers.setBaseId(state.collection, buffer_id, base_id);
            saveToStorage();
            return buffer_id;
        },

        currentOrigin() {
            if (!state.collection) return null;
            return buffers.currentBuffer(state.collection)?.origin ?? null;
        },

        currentBufferName() {
            const id = state.collection?.currentId;
            return id ? state.collection.items.get(id)?.name : null;
        },

        getBufferInfo(id) {
            const buffer = state.collection?.items.get(id);
            if (!buffer) return null;
            return { name: buffer.name, content: buffer.content, origin: buffer.origin ?? null };
        },

        setTabActive(id) { tabs?.setActive(id) },
        clearTabActive(id) { tabs?.clearActive(id) },
        clearAllTabActive() { tabs?.clearAllActive() },

        inner({ onLineNumber, gutterMark, leadingExtensions, onDoc = null, onBeforeSwitch = null, onAfterSwitch = null } = {}) {
            state.onBeforeSwitch = onBeforeSwitch;
            state.onAfterSwitch = onAfterSwitch;
            const { extensions, compartments } = buildExtensions(cm6, {
                onLineNumber,
                gutterMark,
                leadingExtensions,
                onDocChange: (content, changes, before) => {
                    const id = state.projectedId;
                    onDoc?.(content, { id, local: !state.projecting, changes, before })

                    if (!state.projecting) {

                        if (id) {
                            state.collection = buffers.updateContent(state.collection, id, content);
                        }

                        autosave();
                    }

                    const claim = id
                        ? sourceClaim(id, content, state.projecting ? null : id)
                        : null;
                    publishAfterPaint(id, content, claim);
                },
                onSelectionChange: (sample) => {
                    const { selection } = sample
                    selectionBridge.pub(sample);
                    if (state.projectedId) {
                        state.collection = buffers.updateAttend(state.collection, state.projectedId, selection.main.head);
                    }
                },
                onSwitchNext: () => {
                    const id = buffers.nextId(state.collection);
                    doSelectBuffer(id);
                },
                onSwitchPrev: () => {
                    const id = buffers.prevId(state.collection);
                    doSelectBuffer(id);
                },
                onToggleComment: (view) => {
                    editorView.toggleComment(view);
                },
                onLitLink: (name) => revealAmbient(name),
            });

            state.extensions = extensions;
            state.compartments = compartments;

            const result = editorView.createInnerView(element, cm6, extensions);
            shell = result.view;

            reapplyCompartments(shell, compartments, cm6, opts.theme, themes);

            tabs = new Tabber();
            store = createStorage();

            const stored = store.load();
            state.collection = stored
                ? buffers.loadCollection(stored, mints)
                : buffers.createCollection(mints);

            for (const [id, buffer] of state.collection.items) {
                state.docs.set(id, createDoc(buffer.content));
                tabs.addTab(id, buffer.name);
            }

            doSelectBuffer(state.collection.currentId, { announce: false });
            saveToStorage();

            document.addEventListener('visibilitychange', onVisibilityChange);
            window.addEventListener('beforeunload', onBeforeUnload);

            return terminal;
        },

        outer(_code = '') {

            const { extensions, compartments } = buildExtensions(cm6, {
                onDocChange: (content) => bridge.pub({ content }),
                onSelectionChange: selectionBridge.pub,
                onLitLink: (name) => revealAmbient(name),
            });

            const readOnly = new cm6.Compartment();
            compartments.readOnly = readOnly;

            state.extensions = extensions;
            state.compartments = compartments;

            const result = editorView.createOuterView(element, cm6, extensions, readOnly);
            shell = result.view;

            reapplyCompartments(shell, compartments, cm6, opts.theme, themes);

            return terminal;
        },

        changeouter(code) {

            if (state.drafting) return;
            editorView.updateOuter(shell, code);
        },

        beginDraft({ addr, buffer_id } = {}) {
            if (!shell || state.drafting) return;
            const friendSource = editorView.getContent(shell);

            const forkContent = get("coreshell")?.forkContent?.(addr, buffer_id) ?? null;
            const draft = forkContent ?? friendSource;

            state.drafting = true;

            const effects = [
                state.compartments.readOnly.reconfigure(cm6.EditorState.readOnly.of(false)),
            ];
            if (state.compartments.merge && cm6.unifiedMergeView) {
                effects.push(state.compartments.merge.reconfigure(
                    cm6.unifiedMergeView({
                        original: cm6.Text.of(friendSource.split('\n')),
                        highlightChanges: true,
                        gutter: true,
                    })
                ));
            }
            shell.dispatch({ effects });

            if (draft !== friendSource) editorView.setContent(shell, draft);

            shell.focus();
            requestAnimationFrame(() => shell?.focus());
        },

        streamOrigin(content) {
            if (!state.drafting || !shell || !state.compartments?.merge || !cm6.unifiedMergeView) return;
            shell.dispatch({
                effects: state.compartments.merge.reconfigure(
                    cm6.unifiedMergeView({
                        original: cm6.Text.of((content ?? '').split('\n')),
                        highlightChanges: true,
                        gutter: true,
                    })
                ),
            });
        },

        endDraft() {
            if (!shell || !state.drafting) return;
            state.drafting = false;
            const effects = [
                state.compartments.readOnly.reconfigure(cm6.EditorState.readOnly.of(true)),
            ];
            if (state.compartments.merge) {
                effects.push(state.compartments.merge.reconfigure([]));
            }
            shell.dispatch({ effects });
        },

        drafting() {
            return state.drafting;
        },

        run(instructions) {
            if (typeof execute === 'function' && shell) {
                execute(shell, instructions, cm6);
            }
        },

        getValue() {
            return editorView.getContent(shell);
        },

        setValue(content, { project = false, base_id = null } = {}) {
            state.projecting = !!project;
            state.projectedBase = project ? base_id : null;
            const text = typeof content === 'string' ? content : (content?.toString?.() ?? '');
            editorView.setContent(shell, text);
        },

        headContent() {
            const id = state.collection?.currentId;
            if (!id) return null;
            return state.collection.items.get(id)?.content ?? null;
        },

        pinHead(content) {
            if (typeof content !== "string" || !state.collection) return;
            const id = state.collection.currentId;
            if (!id) return;
            landContent(id, content);

            if (shell && editorView.getContent(shell) !== content) {
                editorView.setContent(shell, content);
            }
        },

        projecting() {
            return state.projecting;
        },

        setOption(option, value) {
            opts[option] = value;
            if (option === 'theme' && shell && state.compartments && themes[value]) {
                const themeBundle = themes[value](cm6);
                shell.dispatch({ effects: state.compartments.theme.reconfigure(themeBundle) });
            }
            return true;
        },

        opBufferHandler(event) {
            const { op, target } = event;
            switch (op) {
            case 'add':    terminal.createBuffer(); break;
            case 'select': doSelectBuffer(target); break;
            case 'rename': terminal.renameBuffer(target); break;
            case 'close':  terminal.closeBuffer(target); break;
            }
        },

        createBuffer(name = '', content = '', origin = null, work_id = null, base_id = null) {
            const bufferName = name || mints.name();

            const { collection, id } = buffers.addBuffer(
                state.collection, { name: bufferName, content, origin, work_id, base_id }, mints
            );
            state.collection = collection;
            state.docs.set(id, createDoc(content));
            tabs.addTab(id, bufferName);
            doSelectBuffer(id);
            saveToStorage();
            return id;
        },

        adoptWork(work_id, buffer_id = null, expectedFrom = undefined) {
            if (!work_id || !state.collection) return null;
            const id = buffer_id ?? state.collection.currentId;
            if (!id) return null;
            if (expectedFrom !== undefined) {
                const buffer = state.collection.items.get(id);
                if (!buffer || (buffer.work_id ?? null) !== (expectedFrom ?? null)) return null;
            }
            const next = buffers.setWorkId(state.collection, id, work_id);
            if (next === state.collection) return id;
            state.collection = next;
            saveToStorage();
            announceMetadata(id);
            return id;
        },

        findFork(addr, buffer_id) {
            for (const [id, buffer] of state.collection.items) {
                if (buffer.origin?.addr === addr && (!buffer_id || buffer.origin?.buffer_id === buffer_id)) return id;
            }
            return null;
        },

        forkKeep({ work_id, source, name, land = false, base_id, choices }) {
            if (!work_id || !state.collection) return null;
            for (const [id, buffer] of state.collection.items) {
                if (buffer.work_id === work_id) {
                    doSelectBuffer(id);
                    const currentChoices = buffer.origin?.choices ?? null
                    const nextChoices = choices !== undefined ? choices : currentChoices
                    const choicesChanged = JSON.stringify(nextChoices ?? null) !== JSON.stringify(currentChoices ?? null)
                    if (land && typeof source === 'string' &&
                        (buffer.content !== source || (base_id !== undefined && buffer.base_id !== base_id) || choicesChanged)) {

                        const origin = { ...(buffer.origin ?? {}), source }
                        if (choices !== undefined) origin.choices = choices
                        landContent(id, source, origin, base_id);
                    }
                    return id;
                }
            }
            if (typeof source !== 'string') return null;
            return terminal.createBuffer(name || '', source, choices !== undefined ? { choices } : null, work_id, base_id);
        },

        forkContent(addr, buffer_id) {
            if (!state.collection) return null;
            const id = this.findFork(addr, buffer_id);
            return id ? state.collection.items.get(id).content : null;
        },

        forkBuffer({ source, name, root, addr, buffer_id, time, offset, land = false, base_id, choices }) {
            if (!addr || !state.collection) return null;

            const selectFork = (id) => doSelectBuffer(id, { offset });
            const hasSource = typeof source === 'string';

            const withRoot = (o) => {
                const withChoices = choices !== undefined ? { ...o, choices } : o;
                return typeof root === 'string' && root ? { ...withChoices, root } : withChoices;
            };

            const existing = this.findFork(addr, buffer_id);
            if (existing) {

                if (!hasSource) {
                    selectFork(existing);
                    return existing;
                }

                const existingBuffer = state.collection.items.get(existing);

                if (land) {
                    const origin = withRoot({
                        addr,
                        buffer_id,
                        source,
                        time,
                        name: name ?? existingBuffer.origin?.name,
                        root: existingBuffer.origin?.root,
                    });
                    landContent(existing, source, origin, base_id);
                    selectFork(existing);
                    return existing;
                }

                if (existingBuffer.origin?.source !== source) {
                    const forkContent = existingBuffer.content;

                    const bufferName = name ? `${name}'s fork (merge)` : 'fork (merge)';
                    const origin = withRoot({
                        addr,
                        buffer_id,
                        source,
                        time,
                        name,
                        root: existingBuffer.origin?.root,
                    });

                    const { collection, id } = buffers.addBuffer(
                        state.collection, { name: bufferName, content: forkContent, origin, base_id: existingBuffer.base_id ?? null }, mints
                    );
                    state.collection = collection;
                    state.docs.set(id, createDoc(forkContent));
                    tabs.addTab(id, bufferName);
                    selectFork(id);
                    return id;
                }

                selectFork(existing);
                return existing;
            }

            if (!hasSource) return null;

            const bufferName = name ? `${name}'s fork` : 'fork';
            const origin = withRoot({ addr, buffer_id, source, time, name });
            const { collection, id } = buffers.addBuffer(
                state.collection, { name: bufferName, content: source, origin, base_id }, mints
            );
            state.collection = collection;
            state.docs.set(id, createDoc(source));
            tabs.addTab(id, bufferName);
            selectFork(id);
            return id;
        },

        updateMergeOriginal(content, addr, buffer_id) {
            const key = buffer_id ? `${addr}:${buffer_id}` : addr;
            state.mergeOriginals.set(key, content);
            const current = buffers.currentBuffer(state.collection);
            if (state.mergeActive && current?.origin?.addr === addr
                && (!buffer_id || current.origin.buffer_id === buffer_id)) {
                syncMergeView();
            }
        },

        resumeMerge() {
            state.mergeActive = true;
            syncMergeView();
        },

        suspendMerge() {
            state.mergeActive = false;
            syncMergeView();
        },

        clearMerge() {
            state.mergeActive = false;
            state.mergeOriginals.clear();
            syncMergeView();
        },

        setPauseDiff(original) {
            const next = typeof original === 'string'
                ? original
                : (original != null && typeof original.toString === 'function' ? original.toString() : null);
            if (state.pauseDiffOriginal === next) return;
            state.pauseDiffOriginal = next;
            syncMergeView();
        },

        clearPauseDiff() {
            if (state.pauseDiffOriginal == null) return;
            state.pauseDiffOriginal = null;
            syncMergeView();
        },

        closeBuffer(id) {
            const targetId = id || state.collection.currentId;
            if (!targetId || !state.collection.items.has(targetId)) return;
            if (state.collection.items.size <= 1) return;

            const buffer = state.collection.items.get(targetId);
            const confirmed = confirm(`NOTE! You are destroying ${buffer.name}`);
            if (!confirmed) return;

            if (targetId === state.collection.currentId) {
                const nextBufferId = buffers.nextId(state.collection);
                if (nextBufferId !== targetId) doSelectBuffer(nextBufferId);
            }

            state.collection = buffers.removeBuffer(state.collection, targetId);
            state.docs.delete(targetId);
            tabs.closeTab(targetId);
            saveToStorage();
        },

        renameBuffer(id) {
            const newName = tabs.readTabName(id);
            if (newName == null || !state.collection.items.has(id)) return;

            state.collection = buffers.renameBuffer(state.collection, id, newName);
            saveToStorage();
            if (id === state.collection.currentId) announceMetadata(id);
        },

        triggerBridge,

        destroy() {

            if (paintRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(paintRaf);
            paintRaf = 0;
            paintPending = null;
            document.removeEventListener('visibilitychange', onVisibilityChange);
            window.removeEventListener('beforeunload', onBeforeUnload);
            autosave.cancel();
            saveToStorage();
            editorView.destroy(shell, element);
        },
    };

    return terminal;
};

export class Terminal {
    constructor(editor, cm6, options = {}) {
        const term = createTerminal(editor, cm6, options);
        Object.assign(this, term);

        Object.defineProperty(this, 'shell', {
            get: () => term.shell,
            enumerable: true,
        });
    }
}
