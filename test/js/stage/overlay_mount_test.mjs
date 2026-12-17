// Where the marks layer mounts, without a DOM. (id:host-surface)
// Run with: node --test test/js/stage/overlay_mount_test.mjs
//
// The shell owns a `[data-turtle-overlay]` host under `phx-update="ignore"` so
// morphdom cannot reconcile the JS-appended layer away on a presence/hatch
// patch. The canvas's own parent is the fallback for a surface with no host;
// only a canvas with no parent at all reaches the body.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { overlayMountFor, createOverlay } from "../../../assets/js/turtling/overlay.js"

const host = { kind: "host" }
const parent = (found) => ({ kind: "parent", querySelector: (sel) => (sel === "[data-turtle-overlay]" ? found : null) })

describe("overlayMountFor", () => {
    test("a designated host wins over the canvas's parent", () => {
        assert.equal(overlayMountFor({ parentElement: parent(host) }), host)
    })

    test("without a host, the canvas's own parent mounts the layer", () => {
        const p = parent(null)
        assert.equal(overlayMountFor({ parentElement: p }), p)
    })

    test("a parent without querySelector is still a mount", () => {
        const p = { kind: "plain" }
        assert.equal(overlayMountFor({ parentElement: p }), p)
    })

    test("only a parentless canvas reaches the document body", () => {
        const body = { kind: "body" }
        assert.equal(overlayMountFor(null, { body }), body)
        assert.equal(overlayMountFor({}, { body }), body)
    })
})

describe("createOverlay anchor caching", () => {
    test("begin() reuses cached anchor bounds without forced layout reads, and re-anchors on scroll or reconnect", () => {
        let surfaceRectReads = 0
        let layerRectReads = 0
        let scrollTop = 0
        const docListeners = new Map()
        const winListeners = new Map()
        const transforms = []

        const makeLayer = () => ({
            style: {},
            width: 0,
            height: 0,
            isConnected: false,
            offsetParent: null,
            setAttribute() {},
            remove() { this.isConnected = false },
            getContext() {
                return {
                    setTransform(...args) { transforms.push(args) },
                    clearRect() {},
                    lineCap: "",
                    lineJoin: "",
                }
            },
            getBoundingClientRect() {
                layerRectReads++
                return { left: 10, top: 20 - scrollTop, right: 310, bottom: 220 - scrollTop, width: 300, height: 200 }
            },
        })

        let createdLayer = null
        const mountHost = {
            appendChild(el) { el.isConnected = true; createdLayer = el },
        }
        const surface = {
            isConnected: true,
            clientWidth: 300,
            clientHeight: 200,
            parentElement: { querySelector: () => mountHost },
            getBoundingClientRect() {
                surfaceRectReads++
                return { left: 10, top: 20 - scrollTop, right: 310, bottom: 220 - scrollTop, width: 300, height: 200 }
            },
        }

        const saved = {
            document: globalThis.document,
            getComputedStyle: globalThis.getComputedStyle,
            addEventListener: globalThis.addEventListener,
            removeEventListener: globalThis.removeEventListener,
            devicePixelRatio: globalThis.devicePixelRatio,
        }
        globalThis.document = {
            body: mountHost,
            createElement: () => makeLayer(),
            addEventListener(type, fn) { docListeners.set(type, fn) },
            removeEventListener(type) { docListeners.delete(type) },
        }
        globalThis.getComputedStyle = () => ({
            borderLeftWidth: "0", borderRightWidth: "0", borderTopWidth: "0", borderBottomWidth: "0",
            paddingLeft: "0", paddingRight: "0", paddingTop: "0", paddingBottom: "0",
        })
        globalThis.addEventListener = (type, fn) => { winListeners.set(type, fn) }
        globalThis.removeEventListener = (type) => { winListeners.delete(type) }
        globalThis.devicePixelRatio = 2

        try {
            const overlay = createOverlay({ canvas: surface })
            const readsAfterMount = { surface: surfaceRectReads, layer: layerRectReads }
            assert.equal(overlay.left, 10)
            assert.equal(overlay.top, 20)

            // Steady dirty frames: begin() clears and reapplies cached transform with zero layout reads.
            for (let i = 0; i < 10; i++) overlay.begin()
            assert.equal(surfaceRectReads, readsAfterMount.surface, "begin() does not re-read surface rect while anchored")
            assert.equal(layerRectReads, readsAfterMount.layer, "begin() does not re-read layer rect while anchored")
            assert.deepEqual(transforms.at(-1), [2, 0, 0, 2, -20, -40])

            // Scroll triggers resize -> anchor, updating cached bounds and transform.
            scrollTop = 15
            docListeners.get("scroll")()
            assert.equal(overlay.top, 5)
            overlay.begin()
            assert.deepEqual(transforms.at(-1), [2, 0, 0, 2, -20, -10])

            // Disconnecting layer forces reconnect + re-anchor on next begin().
            const readsBeforeDisconnect = layerRectReads
            createdLayer.isConnected = false
            scrollTop = 5
            overlay.begin()
            assert.equal(createdLayer.isConnected, true)
            assert.ok(layerRectReads > readsBeforeDisconnect, "reconnecting layer re-anchors bounds")
            assert.equal(overlay.top, 15)

            overlay.dispose()
        } finally {
            globalThis.document = saved.document
            globalThis.getComputedStyle = saved.getComputedStyle
            globalThis.addEventListener = saved.addEventListener
            globalThis.removeEventListener = saved.removeEventListener
            globalThis.devicePixelRatio = saved.devicePixelRatio
        }
    })
})
