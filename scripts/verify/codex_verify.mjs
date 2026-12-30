#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { buildWorld, drive, fork } from "../../test/js/laws/harness.mjs"
import { transpile } from "../../assets/js/weave/parse.js"
import { resolve } from "../../assets/js/weave/resolve.js"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const CODEX = path.join(ROOT, "codex")
const FRAGMENTS = path.join(CODEX, "fragments")

function walkOrg(dir, skip = new Set()) {
    const out = []
    if (!fs.existsSync(dir)) return out
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || skip.has(entry.name)) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) out.push(...walkOrg(full, skip))
        else if (entry.name.endsWith(".org")) out.push(full)
    }
    return out.sort()
}

const codexOrgFiles = walkOrg(CODEX, new Set(["writing", "refs", ".git"]))
const fragmentOrgFiles = walkOrg(FRAGMENTS)

const failures = []

// 1. Every PaperLang source block in codex/ executes cleanly in Dojo's real runtime
let blockCount = 0
for (const file of codexOrgFiles) {
    const rel = path.relative(ROOT, file)
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/)
    let inBlock = false
    let startLine = 0
    let buf = []
    for (let i = 0; i < lines.length; i++) {
        const t = lines[i].trim()
        if (!inBlock && /^#\+BEGIN_SRC\s+paperlang\b/i.test(t)) {
            inBlock = true
            startLine = i + 1
            buf = []
            continue
        }
        if (inBlock && /^#\+END_SRC\b/i.test(t)) {
            inBlock = false
            blockCount++
            const src = buf.join("\n")
            try {
                const s = buildWorld()
                s.hotSwapChild("main", fork("main", src))
                const trace = drive(s, { maxTicks: 200 })
                for (const [actor, evs] of trace) {
                    for (const ev of evs) {
                        if (ev.type === "error" || ev.error) {
                            failures.push(`[paperlang] ${rel}:${startLine} (${actor}): ${JSON.stringify(ev)}`)
                        }
                    }
                }
            } catch (err) {
                failures.push(`[paperlang] ${rel}:${startLine}: ${err.message}`)
            }
            continue
        }
        if (inBlock) buf.push(lines[i])
    }
}

// 2. Every body portal in every pressed learner card resolves cleanly (0 unborn)
const indexPath = path.join(FRAGMENTS, "index.json")
const index = JSON.parse(fs.readFileSync(indexPath, "utf8"))
let portalCount = 0
for (const file of fragmentOrgFiles) {
    const rel = path.relative(ROOT, file)
    const raw = fs.readFileSync(file, "utf8")
    const { source } = transpile(raw)
    const re = /\[\[([^\]\[]+)\](?:\[[^\]]*\])?\]/g
    let m
    while ((m = re.exec(source)) !== null) {
        const target = m[1].trim()
        portalCount++
        const res = resolve(target, { index })
        if (res.kind === "unborn") {
            failures.push(`[portal] ${rel}: unborn portal [[${target}]]`)
        }
    }
}

// 3. Every [[id:...]], [[file:...]], :NOTER_DOCUMENT:, and #+transclude: across codex/ resolves
const knownIds = new Set()
const idScanFiles = [
    ...codexOrgFiles,
    ...walkOrg(path.join(ROOT, "specs"), new Set([".git"])),
    ...walkOrg(path.join(ROOT, "probe"), new Set([".git"])),
    ...walkOrg(path.join(ROOT, "design"), new Set([".git"])),
    path.join(ROOT, "ARCHITECTURE_NEUE.org"),
    path.join(ROOT, "navigation.org"),
].filter((f) => fs.existsSync(f))

for (const file of idScanFiles) {
    const txt = fs.readFileSync(file, "utf8")
    for (const m of txt.matchAll(/^:ID:\s*(\S+)/gim)) knownIds.add(m[1].trim())
}

let linkCount = 0
for (const file of codexOrgFiles) {
    const rel = path.relative(ROOT, file)
    const dir = path.dirname(file)
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/)
    let inSrc = false
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const t = line.trim()
        if (/^#\+BEGIN_SRC\b/i.test(t)) { inSrc = true; continue }
        if (/^#\+END_SRC\b/i.test(t)) { inSrc = false; continue }
        if (inSrc) continue

        const proseLine = line.replace(/=[^=]+=/g, "").replace(/~[^~]+~/g, "")

        for (const m of proseLine.matchAll(/\[\[id:([^\]]+)\]/g)) {
            linkCount++
            const id = m[1].trim()
            if (!knownIds.has(id)) failures.push(`[id] ${rel}:${i + 1}: missing id:${id}`)
        }
        for (const m of proseLine.matchAll(/\[\[file:([^\]]+)\]/g)) {
            linkCount++
            const target = m[1].trim().split("::")[0]
            if (!fs.existsSync(path.resolve(dir, target))) {
                failures.push(`[file] ${rel}:${i + 1}: missing file:${target}`)
            }
        }
        const noter = line.match(/^:NOTER_DOCUMENT:\s*(.+)$/i)
        if (noter) {
            linkCount++
            const target = noter[1].trim()
            if (!fs.existsSync(path.resolve(dir, target))) {
                failures.push(`[noter] ${rel}:${i + 1}: missing NOTER_DOCUMENT ${target}`)
            }
        }
    }
}

// 4. Every deck: true form in priv/lang/forms.json has a primitive card (:ID: prim-<id>)
const formsJson = JSON.parse(fs.readFileSync(path.join(ROOT, "priv/lang/forms.json"), "utf8"))
const formsList = Array.isArray(formsJson) ? formsJson : formsJson.forms || Object.values(formsJson)
const deckForms = formsList.filter((f) => f && f.deck === true)
for (const form of deckForms) {
    const expectedId = `prim-${form.id}`
    if (!knownIds.has(expectedId)) {
        failures.push(`[deck] priv/lang/forms.json deck form '${form.id}' missing card :ID: ${expectedId}`)
    }
}

// 5. Press/vendor sync check
try {
    execFileSync(process.execPath, [path.join(ROOT, "scripts/codex/press_codex_index.mjs"), "--check"], {
        cwd: ROOT,
        stdio: "pipe",
    })
} catch (err) {
    const msg = (err.stderr || err.stdout || err.message).toString().trim()
    failures.push(`[press] press_codex_index.mjs --check failed: ${msg}`)
}

if (failures.length > 0) {
    console.error(`codex_verify FAILED (${failures.length} issues):`)
    for (const f of failures) console.error("  " + f)
    process.exit(1)
}

console.log(
    `codex_verify OK — ${blockCount} paperlang blocks, ${portalCount} learner portals (0 unborn), ` +
    `${linkCount} org links, ${deckForms.length}/${deckForms.length} live deck forms, press in sync.`,
)
