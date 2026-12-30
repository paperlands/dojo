import { kindleEnvelope, exhaleEnvelope } from '../cue_light.js'
import { readCuePalette } from '../palette.js'
import { hearthCore, hearthWidth } from './hearth.js'

function restore(slot) {
    const { text, color, scale } = slot
    text.color = color
    if (text._labelLight) {
        text._labelLight.uLabelStrength.value = 0
        text._labelLight.uLabelRadius.value = 0
    }
    text.scale.set(scale.x, scale.y, scale.z)
}

function light(slot, intensity, size) {
    const { text, scale, ink, core } = slot
    const channel = (shift, i) => {
        const base = (ink >> shift) & 255
        return Math.round(base + (core[i] - base) * intensity)
    }
    text.color = (channel(16, 0) << 16) | (channel(8, 1) << 8) | channel(0, 2)
    text.scale.set(scale.x * size, scale.y * size, scale.z * size)
    if (text._labelLight) text._labelLight.uLabelStrength.value = intensity
    slot.intensity = intensity
    slot.size = size
}

export function createLabelLight() {
    const spaces = new WeakMap()
    const slots = new Map()
    let held = null, fading = null

    function bind(text, { tagSpace, inscription }) {
        if (!tagSpace || !inscription) return
        let space = spaces.get(tagSpace)
        if (!space) {
            space = { labels: new Map(), latest: new Map() }
            spaces.set(tagSpace, space)
        }
        const slot = { text, space, inscription }
        slots.set(text, slot)
        space.labels.set(inscription.index, slot)
        const last = space.latest.get(inscription.tag)
        if (!last || last.inscription.index < inscription.index) space.latest.set(inscription.tag, slot)
        space.mask = null
    }

    function release(text) {
        const slot = slots.get(text)
        if (!slot) return
        if (slot === held || slot === fading) restore(slot)
        if (held === slot) held = null
        if (fading === slot) fading = null
        const { space, inscription } = slot
        space.labels.delete(inscription.index)
        if (space.latest.get(inscription.tag) === slot) space.latest.delete(inscription.tag)
        space.mask = space.match = null
        slots.delete(text)
    }

    function match(space, mask) {
        if (space.mask !== mask) {
            space.mask = mask
            space.match = null
            for (const [tag, slot] of space.latest) {
                if (mask[tag] && (!space.match || space.match.inscription.index < slot.inscription.index))
                    space.match = slot
            }
        }
        return space.match
    }

    function target(cues, now) {
        let lamp = null
        for (const [key, cue] of cues) {
            const request = cue.labelTarget?.(now)
            if (!request) continue
            const { provenance, inscription, matchMask } = request
            const space = spaces.get(provenance)
            if (inscription) {
                const slot = space?.labels.get(inscription.index)
                if (!slot || slot.inscription.line !== inscription.line || slot.inscription.text !== inscription.text) return null
                if (key === 'witness') {
                    for (const other of cues.values()) if (other.coversVisits && other.active(now)) return null
                }
                return slot
            }
            if (space && matchMask) lamp ??= match(space, matchMask)
        }
        return lamp
    }

    function select(next, now) {
        const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        if (fading) restore(fading)
        fading = held
        if (fading) {
            fading.envelope = exhaleEnvelope(now, { fadeMs: 280, reducedMotion: reduced })
            fading.from = fading.intensity
            fading.fromSize = fading.size
        }
        held = next
        if (!held) return
        const { color, scale } = held.text
        held.color = color
        held.ink = typeof color === 'number' ? color : parseInt(color.slice(1), 16)
        held.scale = { x: scale.x, y: scale.y, z: scale.z }
        const palette = readCuePalette()
        held.core = hearthCore(palette)
        const uniforms = held.text._labelLight
        if (uniforms) {
            uniforms.uLabelRadius.value = held.text.fontSize * .32
            uniforms.uLabelWidth.value = hearthWidth(palette)
            uniforms.uLabelLight.value = Number(palette.light)
            for (let i = 0; i < 3; i++) uniforms.uLabelSun.value[i] = palette.sunRgb[i] / 255
        }
        held.envelope = kindleEnvelope(now, { riseMs: 140, reducedMotion: reduced })
        held.reduced = reduced
    }

    function update(cues, now) {
        if (!slots.size) return false
        const next = target(cues, now)
        if (next !== held) select(next, now)
        if (fading) {
            const amount = fading.envelope.intensity(now)
            if (amount > 0) light(fading, fading.from * amount, 1 + (fading.fromSize - 1) * amount)
            else {
                restore(fading)
                fading = null
            }
        }
        if (held?.envelope) {
            const t = held.envelope.progress(now)
            const rise = held.envelope.intensity(now)
            const settle = Math.min(1, Math.max(0, (now - held.envelope.startedAt - 140) / 140))
            const size = held.reduced ? 1 : 1 + .1 * (1 - (1 - t) ** 3) - .06 * settle * (2 - settle)
            light(held, rise, size)
            if (held.reduced || settle === 1) held.envelope = null
        }
        return !!(held?.envelope || fading)
    }

    return { bind, release, update }
}
