// The contact sheet — one night of play, sampled, with its law residuals printed beside it.
// The eye judges proportion, rhythm and clarity; the sheet carries the numbers so the eye is
// never asked to trust itself alone. Browser = view, probe = math (codex/play.org).
//
//   node scripts/play/contact_sheet.mjs <prog.plang> [--frames 5] [--span 5000] [--settle 900]
//        [--drag NAME:dx,dy@ms]... [--out tmp/contact-sheets/<name>.png] [--url URL]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename } from "node:path"
import { chromium } from "../vendor/node_modules/@playwright/test/index.mjs"

const args = process.argv.slice(2)
const flag = (name, fallback = null) => {
    const i = args.indexOf(`--${name}`)
    return i < 0 ? fallback : args[i + 1]
}
const multi = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []))
const programPath = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"))
if (!programPath) {
    console.error("usage: node scripts/play/contact_sheet.mjs <prog.plang> [--frames 5] [--span 5000] [--drag NAME:dx,dy@ms]")
    process.exit(2)
}

const frames = Number(flag("frames", 4))
const span = Number(flag("span", 5000))
const lead = Number(flag("settle", 0))
const url = flag("url", "http://localhost:4000/shell?perf=trace")
const name = basename(programPath).replace(/\.plang$/, "")
const out = flag("out", `tmp/contact-sheets/${name}.png`)
const program = readFileSync(programPath, "utf8")

const drags = multi("drag").map((spec) => {
    const m = /^(.+?):(-?[\d.]+),(-?[\d.]+)@(\d+)$/.exec(spec)
    if (!m) throw new Error(`--drag wants NAME:dx,dy@ms, got ${spec}`)
    return { name: m[1], dx: Number(m[2]), dy: Number(m[3]), at: Number(m[4]) }
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const HIDE = `(() => {
  let s = document.getElementById('__contact_sheet_bare')
  if (!s) {
    s = document.createElement('style')
    s.id = '__contact_sheet_bare'
    s.textContent = 'body *:not(canvas):not([data-turtle-overlay]):not(:has(canvas)):not(:has([data-turtle-overlay])) { visibility: hidden !important; }'
    document.head.appendChild(s)
  }
  return 1
})()`
const RESTORE = `(() => {
  document.getElementById('__contact_sheet_bare')?.remove()
  return 1
})()`

const INJECT = (program) => `(() => {
  const box = document.querySelector('.cm-content') || document.querySelector('textarea');
  if (!box) return 'NO EDITOR';
  box.focus();
  if (box.tagName === 'TEXTAREA') {
    box.value = ${JSON.stringify(program)};
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
    return box.value.slice(0, 80);
  }
  document.execCommand('selectAll');
  document.execCommand('insertText', false, ${JSON.stringify(program)});
  return box.innerText.slice(0, 80);
})()`

const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    args: ["--no-sandbox", "--enable-unsafe-swiftshader"],
})

const read = (page) => page.evaluate("window.__probe ? window.__probe.read() : null")
const project = (page, world) => page.evaluate((w) => window.__probe?.project(w) ?? null, world)

const scoreResiduals = (world) => {
    const rows = []
    const unsupported = new Map()
    const nameOf = new Map((world?.ambients ?? []).map((a) => [a.id, a.name]))
    for (const law of world?.laws ?? []) {
        if (law.feature !== "distance" || !Number.isFinite(law.radius) || (law.observedInputs ?? []).length !== 2 ||
            !law.observedInputs.every((p) => Array.isArray(p) && p.every(Number.isFinite))) {
            unsupported.set(law.feature, (unsupported.get(law.feature) ?? 0) + 1)
            continue
        }
        const [a, b] = law.observedInputs
        const measured = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
        rows.push({ label: (law.endpoints ?? []).map((id) => nameOf.get(id) ?? id).join("–"),
            residual: measured - law.radius, radius: law.radius })
    }
    return { rows, unsupported: [...unsupported].map(([feature, n]) => `${feature}×${n}`).join(" ") }
}

const canvasBox = (page) => page.evaluate(`(() => {
  const c = document.getElementById('core-canvas');
  const r = c.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height }
})()`)

try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(20000)
    await page.goto(url, { waitUntil: "domcontentloaded" })
    try {
        await page.waitForFunction("window.__probe && window.__probe.read()", null, { timeout: 25000 })
    } catch {
        throw new Error(`no probe on ${url} — the shell needs ?perf=trace and a running dev server (mix phx.server)`)
    }

    let held = "NO EDITOR"
    for (let i = 0; i < 40 && held === "NO EDITOR"; i++) {
        held = await page.evaluate(INJECT(program))
        if (held === "NO EDITOR") await sleep(250)
    }
    if (held === "NO EDITOR") throw new Error("the editor never mounted; injection did not occur")

    const started = Date.now() + lead
    const pending = [...drags].sort((a, b) => a.at - b.at)

    const fitMode = flag("fit", "none")
    const cropMode = flag("crop", "each")
    if (lead > 0) await sleep(lead)
    if (fitMode === "once") await page.evaluate("window.__probe.fit({})")
    let hidden = await page.evaluate(HIDE)
    for (let i = 0; i < 12; i++) {
        await sleep(120)
        hidden = await page.evaluate(HIDE)
    }
    const box = await canvasBox(page)

    const fps = Number(flag("fps", 8))
    const recorded = []
    const signature = (world) => JSON.stringify([
        world?.done,
        (world?.ambients ?? []).map((a) => [a.name, a.state?.at?.map((n) => +n.toFixed(3)), a.state?.tag]),
    ])
    let lastSig = null
    let doneSince = null

    const captureShot = async (world) => {
        const png = await page.screenshot({ clip: box })
        const scoredFrame = scoreResiduals(world)
        const worstFrame = scoredFrame.rows.length
            ? scoredFrame.rows.reduce((m, r) => Math.max(m, Math.abs(r.residual)), 0)
            : null
        recorded.push({
            png: png.toString("base64"),
            simMs: Math.round(Number(world?.simMs ?? 0)),
            done: world?.done === true,
            unresolved: (world?.ambients ?? []).filter((a) => a.error || a.unresolved).length,
            grabbed: world?.held ?? null,
            worst: worstFrame,
        })
    }

    while (true) {
        const elapsed = Date.now() - started
        if (elapsed >= span) break
        if (doneSince !== null && elapsed - doneSince > 420) break
        if (pending.length && pending[0].at <= elapsed) {
            const drag = pending.shift()
            const mid = await page.evaluate(async ({ name, dx, dy }) => {
                const probe = window.__probe
                const world = probe.read()
                const seat = (world.ambients ?? []).find((a) => a.name === name && a.state?.interaction?.offered)
                const at = seat?.state?.at ?? null
                const p = at ? probe.project(at) : null
                if (!p) return { grip: null, missed: true }
                const canvas = document.getElementById('core-canvas')
                const fire = (type, x, y, buttons) => canvas.dispatchEvent(new PointerEvent(type, {
                    pointerId: 7, pointerType: 'mouse', bubbles: true, cancelable: true,
                    clientX: x, clientY: y, buttons, button: 0,
                }))
                const wait = (ms) => new Promise((r) => setTimeout(r, ms))
                fire('pointerdown', p.x, p.y, 1)
                await wait(30)
                const grip = probe.read()?.held ?? null
                for (let step = 1; step <= 10; step++) {
                    fire('pointermove', p.x + (dx * step) / 10, p.y + (dy * step) / 10, 1)
                    await wait(22)
                }
                await wait(60)
                return { grip, endX: p.x + dx, endY: p.y + dy, missed: false }
            }, { name: drag.name, dx: drag.dx, dy: drag.dy })
            if (mid.missed) {
                drag.missed = true
                console.log(`drag  -> ${drag.name}@${drag.at}ms grip=MISS moves=null`)
                continue
            }
            if (mid.grip) await captureShot(await read(page))
            const answer = await page.evaluate(async ({ endX, endY }) => {
                const canvas = document.getElementById('core-canvas')
                canvas.dispatchEvent(new PointerEvent('pointerup', {
                    pointerId: 7, pointerType: 'mouse', bubbles: true, cancelable: true,
                    clientX: endX, clientY: endY, buttons: 0, button: 0,
                }))
                await new Promise((r) => setTimeout(r, 160))
                return { moves: window.__probe?.read()?.handMoves ?? null }
            }, { endX: mid.endX, endY: mid.endY })
            drag.moves = answer.moves
            console.log(`drag  -> ${drag.name}@${drag.at}ms grip=${mid.grip ?? "MISS"} moves=${JSON.stringify(answer.moves)}`)
            continue
        }
        if (fitMode === "each") await page.evaluate("window.__probe.fit({})")
        const world = await read(page)
        const sig = signature(world)
        if (sig !== lastSig) {
            lastSig = sig
            await captureShot(world)
            doneSince = world?.done === true ? (doneSince ?? elapsed) : null
        }
        await sleep(elapsed < 900 ? 40 : Math.max(30, Math.round(1000 / fps)))
    }

    if (recorded.length < 3) {
        await page.evaluate("window.__probe.fit({})")
        await sleep(320)
        await captureShot(await read(page))
    }

    const pickShots = (list, count) => {
        if (list.length <= count) return list
        const picks = Array.from({ length: count }, (_, i) => Math.round((i * (list.length - 1)) / (count - 1)))
        for (let h = 0; h < list.length; h++) {
            if (!list[h].grabbed || picks.includes(h)) continue
            let best = -1, bestDist = Infinity
            for (let k = 1; k < picks.length - 1; k++) {
                if (list[picks[k]].grabbed) continue
                const d = Math.abs(picks[k] - h)
                if (d < bestDist) { bestDist = d; best = k }
            }
            if (best >= 0) picks[best] = h
        }
        return picks.sort((a, b) => a - b).map((i) => list[i])
    }
    const shots = pickShots(recorded, frames)
    if (shots.length === 0) throw new Error("nothing was drawn: check the program and the shell")
    const scored = scoreResiduals(await read(page))
    const worst = scored.rows.reduce((m, r) => Math.max(m, Math.abs(r.residual)), 0)
    const handMoves = drags.length === 0 ? null : drags.reduce((acc, d) => ({
        accepted: acc.accepted + (d.moves?.accepted ?? 0),
        displaced: acc.displaced + (d.moves?.displaced ?? 0),
    }), { accepted: 0, displaced: 0 })
    await page.evaluate(RESTORE)
    await page.close()

    const sheet = await browser.newPage({ viewport: { width: 800, height: 600 } })
    const dataUrl = await sheet.evaluate(async (payload) => {
        const { shots, scored, worst, title, hidden, handMoves, cropMode } = payload
        const pad = 30, gap = 16, capH = 40, headH = 58, footRowH = 26
        const fh = 560
        const fw = Math.round(fh * 1.42)
        const mono = "ui-monospace, SFMono-Regular, Menlo, monospace"
        const images = await Promise.all(shots.map(async (s) => {
            const img = new Image()
            img.src = `data:image/png;base64,${s.png}`
            await img.decode()
            return img
        }))

        const probe = document.createElement("canvas")
        const count = (img) => {
            probe.width = img.width
            probe.height = img.height
            const px = probe.getContext("2d", { willReadFrequently: true })
            px.drawImage(img, 0, 0)
            const d = px.getImageData(0, 0, img.width, img.height).data
            const bg = [d[0], d[1], d[2]]
            let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1
            for (let y = 0; y < img.height; y++) {
                for (let x = 0; x < img.width; x++) {
                    const i = (y * img.width + x) * 4
                    if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) <= 10) continue
                    if (x < x0) x0 = x
                    if (x > x1) x1 = x
                    if (y < y0) y0 = y
                    if (y > y1) y1 = y
                }
            }
            return x1 < 0 ? null : { x0, y0, x1, y1 }
        }
        const boxes = images.map(count)
        const lit = boxes.map((box, i) => (box ? i : -1)).filter((i) => i >= 0)
        const keep = lit.length >= 3 ? lit : shots.map((_, i) => i)
        const frames = keep.map((i) => ({ shot: shots[i], image: images[i], box: boxes[i] }))
        const unionBox = (() => {
            const inks = keep.map((i) => boxes[i]).filter(Boolean)
            return inks.length === 0 ? null : {
                x0: Math.min(...inks.map((b) => b.x0)),
                y0: Math.min(...inks.map((b) => b.y0)),
                x1: Math.max(...inks.map((b) => b.x1)),
                y1: Math.max(...inks.map((b) => b.y1)),
            }
        })()
        const cropFor = (box) => {
            if (!box) return null
            const W0 = frames[0].image.width, H0 = frames[0].image.height
            const aspect = fw / fh
            let w = (box.x1 - box.x0 + 1) * 1.10
            let h = (box.y1 - box.y0 + 1) * 1.10
            if (w / h > aspect) h = w / aspect
            else w = h * aspect
            const floorW = W0 * 0.42, floorH = H0 * 0.42
            if (w < floorW) { w = floorW; h = Math.max(h, w / aspect) }
            if (h < floorH) { h = floorH; w = Math.max(w, h * aspect) }
            w = Math.min(W0, w)
            h = Math.min(H0, h)
            const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2
            const x0 = Math.round(Math.min(W0 - w, Math.max(0, cx - w / 2)))
            const y0 = Math.round(Math.min(H0 - h, Math.max(0, cy - h / 2)))
            return { x0, y0, w: Math.round(w), h: Math.round(h) }
        }
        const sharedCrop = cropMode === "union" ? cropFor(unionBox) : null

        const footH = 26 + footRowH * Math.max(1, scored.rows.length) + 18
        const cols = frames.length <= 5 ? Math.max(1, frames.length) : 3
        const rows = Math.ceil(frames.length / cols)
        const rowGap = 26
        const W = pad * 2 + fw * cols + gap * (cols - 1)
        const H = pad * 2 + headH + rows * (fh + capH) + (rows - 1) * rowGap + 10 + footH
        const c = document.createElement("canvas")
        c.width = W
        c.height = H
        const g = c.getContext("2d")

        g.fillStyle = "#0a0b0d"
        g.fillRect(0, 0, W, H)

        const round = (x, y, w, h, r) => {
            g.beginPath()
            g.moveTo(x + r, y)
            g.arcTo(x + w, y, x + w, y + h, r)
            g.arcTo(x + w, y + h, x, y + h, r)
            g.arcTo(x, y + h, x, y, r)
            g.arcTo(x, y, x + w, y, r)
            g.closePath()
        }

        g.fillStyle = "#c9cfd8"
        g.font = `600 21px ${mono}`
        g.fillText(title, pad, pad + 16)
        g.fillStyle = "#6b7280"
        g.font = `13px ${mono}`
        g.fillText(`${frames.length} frames · sim ${frames[0].shot.simMs}→${frames[frames.length - 1].shot.simMs} ms · ${frames[frames.length - 1].shot.done ? "settled" : "playing"} · eye clean`,
            pad, pad + 30)
        g.fillStyle = "#d8b25a"
        g.fillRect(pad, pad + headH - 6, 34, 2)

        frames.forEach(({ shot, image, box }, i) => {
            const x = pad + (i % cols) * (fw + gap)
            const y = pad + headH + Math.floor(i / cols) * (fh + capH + rowGap)
            g.save()
            round(x, y, fw, fh, 6)
            g.clip()
            g.fillStyle = "#0e1013"
            g.fillRect(x, y, fw, fh)
            const src = sharedCrop ?? cropFor(box) ?? { x0: 0, y0: 0, w: image.width, h: image.height }
            const scale = Math.min(fw / src.w, fh / src.h)
            const iw = src.w * scale, ih = src.h * scale
            g.drawImage(image, src.x0, src.y0, src.w, src.h,
                x + (fw - iw) / 2, y + (fh - ih) / 2, iw, ih)
            g.restore()
            g.strokeStyle = "#242830"
            g.lineWidth = 1
            round(x + 0.5, y + 0.5, fw - 1, fh - 1, 6)
            g.stroke()

            g.fillStyle = "#0a0b0d"
            g.fillRect(x + 10, y + 10, 44, 22)
            g.fillStyle = "#6b7280"
            g.font = `600 13px ${mono}`
            g.fillText(String(i + 1).padStart(2, "0"), x + 20, y + 26)

            const zoom = src.w > 0 ? fw / src.w : 1
            const flags = [
                `${shot.simMs} ms`,
                zoom > 1.15 ? `×${zoom.toFixed(1)}` : null,
                shot.done ? "done" : "playing",
                shot.grabbed ? `held ${shot.grabbed}` : null,
                shot.worst != null ? `|r| ${shot.worst.toExponential(1)}` : null,
                shot.unresolved ? `${shot.unresolved} unresolved` : null,
            ].filter(Boolean)
            g.font = `12px ${mono}`
            g.fillStyle = shot.unresolved || (shot.worst != null && shot.worst > 1e-6) ? "#e0685f" : shot.grabbed ? "#d8b25a" : "#8b93a1"
            g.fillText(flags.join("  ·  "), x + 2, y + fh + 24)
        })

        let fy = pad + headH + rows * (fh + capH) + (rows - 1) * rowGap + 16
        g.fillStyle = "#8b93a1"
        g.font = `600 14px ${mono}`
        const scoredNote = scored.rows.length === 0 ? "distance rows: none" : `distance rows: ${scored.rows.length}`
        const verdict = scored.rows.length === 0
            ? `${scoredNote} · residuals are distance-only`
            : worst <= 1e-6 ? `${scoredNote} hold · worst |residual| ${worst.toExponential(1)}`
                : `${scoredNote} drift · worst |residual| ${worst.toExponential(2)}`
        g.fillStyle = scored.rows.length === 0 ? "#8b93a1" : worst <= 1e-6 ? "#7ac47a" : "#e0685f"
        g.fillText(verdict, pad, fy)
        g.fillStyle = "#6b7280"
        g.textAlign = "right"
        g.fillText(`${scored.unsupported ? `unsupported: ${scored.unsupported}` : ""}${handMoves ? ` · hand ${handMoves.accepted}/${handMoves.displaced}` : ""}`,
            W - pad, fy)
        g.textAlign = "left"
        fy += 16

        g.fillStyle = "#4b5361"
        g.font = `10px ${mono}`
        g.fillText("distance   radius", pad, fy + 10)
        const barX = pad + 230
        scored.rows.slice(0, 8).forEach((row) => {
            fy += footRowH
            g.fillStyle = "#8b93a1"
            g.font = `13px ${mono}`
            g.fillText(`${row.label.padEnd(10, " ")}${String(row.radius).padStart(5, " ")}`, pad, fy)
            const magnitude = Math.min(1, Math.abs(row.residual) / Math.max(1e-9, row.radius * 0.05))
            g.fillStyle = "#16191e"
            g.fillRect(barX, fy - 9, 260, 9)
            g.fillStyle = Math.abs(row.residual) <= 1e-6 ? "#7ac47a" : "#e0685f"
            g.fillRect(barX, fy - 9, Math.max(2, 260 * magnitude), 9)
            g.fillStyle = "#8b93a1"
            g.fillText(row.residual.toExponential(1), barX + 274, fy)
        })

        return c.toDataURL("image/png")
    }, {
        shots, scored, worst, title: name, span0: span, hidden, handMoves, cropMode,
    })

    mkdirSync(out.replace(/\/[^/]+$/, ""), { recursive: true })
    writeFileSync(out, Buffer.from(dataUrl.split(",")[1], "base64"))
    console.log(`sheet -> ${out}`)
    if (shots.length < 3) console.log("hint  -> an instant night: add `speed N` to the plang for a rhythm strip")
    console.log(`laws  -> ${scored.rows.length} distance row(s), worst ${worst.toExponential(2)}, ${scored.unsupported} unsupported`)
    if (drags.some((d) => d.missed)) console.log(`drags -> MISSED: ${drags.filter((d) => d.missed).map((d) => d.name).join(", ")}`)
} finally {
    await browser.close()
}
