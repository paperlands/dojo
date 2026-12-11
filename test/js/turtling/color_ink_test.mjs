import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
    PAINT_BOX,
    parseColor,
    colorAlpha,
    colorToThreeHex,
    srgbToOklab,
    oklabToSrgb,
    srgbToOklch,
    oklchToSrgb,
    mixOklab,
    nearestInkName,
    formatColorVoice,
    INK_FAMILIES,
    ALL_TRAY_INKS,
    METAL_INKS,
} from '../../../assets/js/turtling/color_ink.js'
import { ColorConverter } from '../../../assets/js/utils/color.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { createScheduler } from '../../../assets/js/turtling/scheduler.js'
import { execute } from '../../../assets/js/turtling/executor.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'

describe('color_ink engine', () => {
    test('curated paint-box and CSS names resolve consistently and never fall back to white', () => {
        for (const ink of PAINT_BOX) {
            const p = parseColor(ink.name)
            assert.ok(p, `expected ${ink.name} to parse`)
            assert.equal(p.hex, ink.hex)
            assert.equal(p.a, 1)
        }
        for (const ink of PAINT_BOX) {
            const byName = ColorConverter.toRGBArray(ink.name)
            const byHex = ColorConverter.toRGBArray(ink.hex)
            for (let i = 0; i < 3; i++) {
                assert.ok(Math.abs(byName[i] - byHex[i]) < 1e-6, `${ink.name} must reach three.js as ${ink.hex}, got ${byName}`)
            }
            if (ink.hex.toLowerCase() !== '#ffffff') assert.notDeepEqual([...byHex], [1, 1, 1], `${ink.name} must not fall back to white`)
        }
        assert.equal(colorToThreeHex('slategray'), '#708090')
        assert.equal(colorToThreeHex('darkorange'), '#ff8c00')
    })

    test('the tray is a 5×5 grid: hue holds down each column, depth falls across the last three rows', () => {
        assert.equal(INK_FAMILIES.length, 5)
        for (const family of INK_FAMILIES) assert.equal(family.inks.length, 5, family.id)
        assert.equal(PAINT_BOX.length, 25)
        assert.equal(ALL_TRAY_INKS.length, PAINT_BOX.length + 2)
        assert.equal(new Set(PAINT_BOX.map((ink) => ink.name)).size, 25, 'every well name is unique')

        const lab = (ink) => {
            const p = parseColor(ink.name)
            return srgbToOklab(p.r / 255, p.g / 255, p.b / 255)
        }
        const distance = (a, b) => {
            const [x, y] = [lab(a), lab(b)]
            return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
        }
        const hue = (ink) => {
            const p = parseColor(ink.name)
            return srgbToOklch(p.r / 255, p.g / 255, p.b / 255)[2]
        }

        for (let col = 0; col < 5; col++) {
            const wells = [0, 2, 3, 4].map((row) => INK_FAMILIES[row].inks[col])
            const column = wells[3].name

            for (let i = 0; i < wells.length; i++) {
                for (let j = i + 1; j < wells.length; j++) {
                    const d = distance(wells[i], wells[j])
                    assert.ok(d >= 0.1, `${wells[i].name} and ${wells[j].name} are too close in ${column}: ΔE ${d.toFixed(3)}`)
                }
            }

            const deep = INK_FAMILIES[4].inks[col]
            const deepL = lab(deep)[0]
            assert.ok(deepL < lab(wells[0])[0] && deepL < lab(wells[2])[0],
                `${deep.name} must be the darkest of the ${column} column`)

            const spread = Math.max(...wells.map(hue)) - Math.min(...wells.map(hue))
            assert.ok(spread <= 75, `${column} column hue spread ${spread.toFixed(0)}° exceeds 75°`)
        }

        assert.deepEqual(METAL_INKS, ['gold'], 'gold carries the metal material so the tray can glint')
    })

    test('OKLab and OKLCH round-trip sRGB accurately', () => {
        const samples = [
            [249, 112, 102],
            [16, 185, 129],
            [99, 102, 241],
            [250, 204, 21],
            [31, 41, 55],
        ]
        for (const [r, g, b] of samples) {
            const [L, a, b_] = srgbToOklab(r / 255, g / 255, b / 255)
            const [rr, gg, bb] = oklabToSrgb(L, a, b_)
            assert.ok(Math.abs(rr * 255 - r) <= 1)
            assert.ok(Math.abs(gg * 255 - g) <= 1)
            assert.ok(Math.abs(bb * 255 - b) <= 1)

            const [l2, c2, h2] = srgbToOklch(r / 255, g / 255, b / 255)
            const [r2, g2, b2] = oklchToSrgb(l2, c2, h2)
            assert.ok(Math.abs(r2 * 255 - r) <= 1)
            assert.ok(Math.abs(g2 * 255 - g) <= 1)
            assert.ok(Math.abs(b2 * 255 - b) <= 1)
        }
    })

    test('mixOklab keeps blue + yellow vibrant instead of muddy gray', () => {
        const mid = mixOklab(INK_FAMILIES[0].inks[3].name, INK_FAMILIES[0].inks[1].name, 0.5)
        const p = parseColor(mid)
        assert.ok(p)
        const [, C] = srgbToOklch(p.r / 255, p.g / 255, p.b / 255)
        assert.ok(C > 0.1, `expected vibrant OKLCH chroma, got ${C}`)
        assert.ok(p.g > p.r && p.g > p.b, 'blue + yellow should mix through vibrant green')

        const tint = mixOklab('coral', 'white', 0.5)
        const pt = parseColor(tint)
        assert.ok(pt.r > pt.g && pt.r > pt.b, 'coral + white stays warm coral tint')
    })

    test('strict 0..255 RGB scale for arrays and rgb(), 0..1 for alpha', () => {
        const dark = parseColor([1, 0, 0])
        assert.equal(dark.r, 1)
        assert.equal(dark.g, 0)
        assert.equal(dark.b, 0)
        assert.equal(dark.a, 1)

        const coralAlpha = parseColor([255, 80, 40, 0.4])
        assert.equal(coralAlpha.r, 255)
        assert.equal(coralAlpha.g, 80)
        assert.equal(coralAlpha.b, 40)
        assert.equal(coralAlpha.a, 0.4)
        assert.equal(coralAlpha.css, 'rgba(255, 80, 40, 0.4)')
        assert.equal(colorAlpha('rgba(255, 80, 40, 0.4)'), 0.4)
        assert.equal(colorAlpha('invisible'), 0)
        assert.equal(colorAlpha('#00000000'), 0)
    })

    test('nearestInkName and formatColorVoice support all linked voices cleanly', () => {
        const warm = PAINT_BOX[15]
        const warmRgb = [1, 3, 5].map((at) => parseInt(warm.hex.slice(at, at + 2), 16))
        const ink = parseColor(warm.name)
        assert.equal(nearestInkName(ink).name, warm.name)
        assert.equal(formatColorVoice(ink, 'name'), warm.name)
        assert.equal(formatColorVoice(ink, 'rgb'), `rgb(${warmRgb.join(', ')})`)
        assert.equal(formatColorVoice(ink, 'vec'), `[${warmRgb.join(', ')}]`)
        assert.match(formatColorVoice(ink, 'oklch'), /^oklch\(/)
        assert.match(formatColorVoice(ink, 'hue'), /^0\.\d+$/)

        const translucent = parseColor('rgba(249, 112, 102, 0.5)')
        assert.equal(formatColorVoice(translucent, 'rgb'), 'rgba(249, 112, 102, 0.5)')
        assert.equal(formatColorVoice(translucent, 'vec'), '[249, 112, 102, 0.5]')
        assert.match(formatColorVoice(translucent, 'oklch'), /^oklcha\(/)
    })
})

describe('PaperLang color expressions and translucent runs', () => {
    const mkDeps = () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() })
    const firstPath = (src) => {
        const sch = createScheduler(execute([], mkDeps()), { createDeps: mkDeps, execOpts: { color: '#fff' } })
        sch.hotSwapChild('host', { code: { ast: parseProgram(src) } })
        const paths = []
        let t = 0
        while (!sch.done && t < 5000) {
            sch.tick(t)
            for (const f of sch.registry.values()) {
                for (const e of f.channel.drain()) {
                    if (e.type === 'path') paths.push(e)
                }
            }
            t += 200
        }
        assert.equal(sch.errors.length, 0, `unexpected errors: ${sch.errors.map((e) => e.message).join('; ')}`)
        return paths
    }

    test('quoted hex # is not stripped as a comment while trailing comments still strip', () => {
        const paths = firstPath("color '#ff5500' # sunset\nfw 40")
        assert.equal(paths.length, 1)
        assert.equal(paths[0].color, '#ff5500')
    })

    test('rgb, rgba, hsl, oklch, mix, and [r,g,b] vectors evaluate as first-class colors', () => {
        assert.equal(firstPath('color rgb(255, 80, 40)\nfw 20')[0].color, '#ff5028')
        assert.equal(firstPath('color rgba(255, 80, 40, 0.4)\nfw 20')[0].color, 'rgba(255, 80, 40, 0.4)')
        assert.equal(firstPath('color [255, 80, 40]\nfw 20')[0].color, '#ff5028')
        assert.equal(firstPath('color [255, 80, 40, 0.4]\nfw 20')[0].color, 'rgba(255, 80, 40, 0.4)')
        assert.match(firstPath('color hsl(200, 80, 55)\nfw 20')[0].color, /^#[0-9a-f]{6}$/)
        assert.match(firstPath('color oklch(0.72, 0.16, 150)\nfw 20')[0].color, /^#[0-9a-f]{6}$/)
        assert.equal(
            firstPath('color mix(coral, indigo, 0.35)\nfw 20')[0].color,
            mixOklab('coral', 'indigo', 0.35),
        )
        assert.equal(
            firstPath('let a = coral\nlet b = indigo\ncolor mix(a, b, 0.5)\nfw 20')[0].color,
            mixOklab('coral', 'indigo', 0.5),
        )
    })

    test('locals and world beings take precedence over pigment names', () => {
        const resLocal = evaluateCandidate('let coral = 42\nfw coral')
        assert.equal(resLocal.status, 'ready')
        const resBeing = evaluateCandidate('as sky do\n  fw 10\nend\nfw sky.x')
        assert.equal(resBeing.status, 'ready')
    })

    test('opaque rainbows keep one runId while translucent alpha opens a translucent run and material', () => {
        const [a, b, c] = [PAINT_BOX[0].name, PAINT_BOX[12].name, PAINT_BOX[24].name]
        const opaquePaths = firstPath(`color ${a}\nfw 10\ncolor ${b}\nfw 10\ncolor ${c}\nfw 10`)
        assert.equal(new Set(opaquePaths.map((p) => p.runId)).size, 1)

        const mixedPaths = firstPath('color coral\nfw 10\ncolor rgba(249, 112, 102, 0.4)\nfw 10')
        assert.equal(new Set(mixedPaths.map((p) => p.runId)).size, 2)

        const materials = createMaterialCache({
            createMaterial: (color, thickness, opts = {}) => ({
                color,
                linewidth: thickness,
                vertexColors: !!opts.vertexColors,
                opacity: opts.opacity ?? 1,
                transparent: (opts.opacity ?? 1) < 1,
                depthWrite: (opts.opacity ?? 1) >= 1,
                resolution: { set() {} },
                dispose() {},
            }),
        })
        const opaqueMat = materials.getInk(2, 1)
        const alphaMat = materials.getInk(2, 0.4)
        assert.notEqual(opaqueMat, alphaMat)
        assert.equal(opaqueMat.transparent, false)
        assert.equal(opaqueMat.depthWrite, true)
        assert.equal(alphaMat.transparent, true)
        assert.equal(alphaMat.depthWrite, false)
        assert.equal(alphaMat.opacity, 0.4)
    })
})
