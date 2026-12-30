
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"

const SOURCE = readFileSync(new URL("../../../priv/static/sw.js", import.meta.url), "utf8")
const BOOT = "/assets/app.js"
const BUILD = `${BOOT} /fonts/label.ttf`
const MARK = { head: "<!--dojo:head-->", assets: "<!--dojo:assets-->", tail: "<!--dojo:shell-tail-->" }

function document({ meta = `<meta name="dojo-assets" content="${BUILD}" data-boot="${BOOT}" />`, preview = false } = {}) {
    return `<html><head><style>.dawn{}</style>
${MARK.head}
<meta data-phx-loc="45" content="secret" name="csrf-token" />
${meta}
${MARK.assets}
</head>
<body><div id="shell-first-splash"></div>${MARK.tail}
<div id="coreshell" data-phx-main data-phx-session="sess" data-phx-static="stat">
${preview ? '<details id="keep-entry-preview"></details>' : ""}
</div>
</body></html>`
}

function worker(html, status = 200, type = "text/html") {
    return vm.runInNewContext(`${SOURCE}\n;({ parts, bareDesk, assetPlan })`, {
        self: { location: new URL("https://desk.test/sw.js"), addEventListener() {} },
        fetch: async () => new Response(html, { status, headers: { "content-type": type } }),
        Headers, Response, AbortSignal, URL,
    })
}

describe("desk worker document parsing", () => {
    test("a rendered graph is read whatever its attribute order is", () => {
        const { parts } = worker()
        const plain = parts(document())
        assert.equal(plain.build, BUILD)
        assert.equal(plain.boot, BOOT)

        const dev = parts(document({ meta: `<meta data-phx-loc="46" name="dojo-assets" content="${BUILD}" data-boot="${BOOT}" />` }))
        assert.equal(dev.build, BUILD, "dev prepends data-phx-loc")

        const reversed = parts(document({ meta: `<meta data-boot="${BOOT}" name="dojo-assets" content="${BUILD}" />` }))
        assert.equal(reversed.boot, BOOT, "boot is read independently of content")
    })

    test("a document without the desk markers is refused", () => {
        const { parts } = worker()
        assert.equal(parts("<html><head></head><body></body></html>"), null)
        assert.equal(parts(document().replace(MARK.tail, "")), null)
    })
})

describe("the published desk", () => {
    test("credentials are blanked and the tag order does not matter", async () => {
        const html = document({ meta: `<meta data-phx-loc="46" name="dojo-assets" content="${BUILD}" data-boot="${BOOT}" />` })
        const bare = await worker(html).bareDesk(BUILD)
        const body = await bare.text()
        assert.match(body, /name="csrf-token" content=""/)
        assert.match(body, /data-phx-session=""/)
        assert.match(body, /data-phx-static=""/)
        assert.equal(body.includes("secret"), false)
        assert.equal(bare.headers.get("x-dojo-assets"), BUILD)
        assert.equal(bare.headers.get("x-dojo-boot"), BOOT)
    })

    test("a fallback must be readable as a complete HTML response", async () => {
        for (const [status, type] of [[206, "text/html"], [200, "text/plain"]]) {
            assert.equal(await worker(document(), status, type).bareDesk(BUILD), undefined)
        }
    })

    test("a visitor's own page is never published", async () => {
        const html = document({ preview: true })
        assert.equal(await worker(html).bareDesk(BUILD), undefined)
    })

    test("a different build is not adopted", async () => {
        assert.equal(await worker(document()).bareDesk("/elsewhere.js"), undefined)
    })
})

describe("desk asset plan", () => {
    const { assetPlan } = worker()

    test("a pre-split desk requires the whole graph", () => {
        const plan = assetPlan(BUILD, null, null, [])
        assert.deepEqual([...plan.boot], BUILD.split(" "))
        assert.equal(plan.extras.length, 0)
    })

    test("a boot dependency outside the inventory invalidates the plan", () => {
        assert.equal(assetPlan(BUILD, "/assets/undeclared.js", null, []), null)
    })

    test("only paths the worker can serve belong in the graph", () => {
        for (const path of ["/shell/update", "/assets/../shell", "https://other.test/assets/app.js"]) {
            assert.equal(assetPlan(`${BUILD} ${path}`, BOOT, null, []), null)
        }
    })
})
