import { LineMaterial } from '../../../utils/three-addons/lines/LineMaterial.js'
import { INK } from '../../ink.js'
import { colorToThreeHex } from '../../color_ink.js'
import { createCueMaterial } from './cue-material.js'

const quantizeOpacity = (opacity) => {
    if (opacity == null || opacity >= 0.995) return 1
    if (opacity <= 0) return 0
    return Math.round(opacity * 100) / 100
}

export function createMaterialCache(opts = {}) {
    const cache = new Map()
    const variants = new Map()
    let origins = new WeakMap()
    let bindings = new WeakMap()
    let cueMat = null
    let disposed = false
    let resolution = { width: 1, height: 1 }
    const make = opts.createMaterial || defaultLineMaterial
    const makeCue = opts.createCueMaterial || createCueMaterial
    const requireLive = () => {
        if (disposed) throw new Error('materialCache: used after dispose')
    }
    const adopt = (mat) => {
        mat._cached = true
        mat.resolution?.set(resolution.width, resolution.height)
        return mat
    }
    const get = (key, color, thickness, vertexColors, opacity = 1) => {
        requireLive()
        if (!cache.has(key)) {
            const mat = adopt(make(color, thickness, { vertexColors, opacity }))
            cache.set(key, mat)
            origins.set(mat, mat)
        }
        return cache.get(key)
    }
    const releaseEntries = (entries) => {
        for (const entry of entries) {
            if (--entry.refs > 0) continue
            entry.material.dispose?.()
            origins.delete(entry.material)
            const degrees = variants.get(entry.base)
            degrees.delete(entry.opacity)
            if (!degrees.size) variants.delete(entry.base)
        }
    }
    const release = (mesh) => {
        const binding = bindings.get(mesh)
        if (!binding) return
        bindings.delete(mesh)
        releaseEntries(binding.entries)
    }

    return {
        get size() { return cache.size },
        get variantCount() { return [...variants.values()].reduce((n, degrees) => n + degrees.size, 0) },
        get(color, thickness, opacity = 1) {
            const op = quantizeOpacity(opacity)
            const key = op < 1 ? `${color || INK}:${thickness || 2}@${op}` : `${color || INK}:${thickness || 2}`
            return get(key, color, thickness, false, op)
        },
        getInk(thickness, opacity = 1) {
            const op = quantizeOpacity(opacity)
            const key = op < 1 ? `ink:${thickness || 2}@${op}` : `ink:${thickness || 2}`
            return get(key, 0xffffff, thickness, true, op)
        },
        getCue() {
            requireLive()
            if (!cueMat) cueMat = adopt(makeCue())
            return cueMat
        },

        baseOf(material) { return origins.get(material) ?? material },
        bindOpacity(mesh, opacity) {
            requireLive()
            const previous = bindings.get(mesh)
            if (!previous && !Array.isArray(mesh.material) &&
                (!origins.has(mesh.material) || (opacity === 1 && origins.get(mesh.material) === mesh.material))) return
            if (previous?.material === mesh.material && previous.opacity === opacity && !Array.isArray(mesh.material)) return
            const entries = []
            const bind = (material) => {
                const base = origins.get(material)
                if (!base || opacity === 1) return base ?? material
                const baseOpacity = typeof base.opacity === 'number' ? base.opacity : 1
                const eff = quantizeOpacity(baseOpacity * opacity)
                let degrees = variants.get(base)
                if (!degrees) variants.set(base, degrees = new Map())
                let entry = degrees.get(eff)
                if (!entry) {
                    const variant = adopt(base.clone())
                    variant.opacity = eff
                    variant.transparent = eff < 1
                    variant.depthWrite = eff >= 1
                    entry = { base, opacity: eff, material: variant, refs: 0 }
                    degrees.set(eff, entry)
                    origins.set(variant, base)
                }
                entry.refs++
                entries.push(entry)
                return entry.material
            }
            const material = Array.isArray(mesh.material) ? mesh.material.map(bind) : bind(mesh.material)

            release(mesh)
            mesh.material = material
            bindings.set(mesh, { material, opacity, entries })
        },
        release,

        updateResolution(width, height) {
            resolution = { width, height }
            for (const mat of cache.values()) mat.resolution?.set(width, height)
            for (const degrees of variants.values()) {
                for (const entry of degrees.values()) entry.material.resolution?.set(width, height)
            }
            cueMat?.resolution?.set(width, height)
        },
        clear() {
            for (const degrees of variants.values()) {
                for (const entry of degrees.values()) entry.material.dispose?.()
            }
            variants.clear()
            for (const mat of cache.values()) mat.dispose?.()
            cache.clear()
            cueMat?.dispose?.()
            cueMat = null
            origins = new WeakMap()
            bindings = new WeakMap()
        },
        dispose() {
            if (disposed) return
            disposed = true
            this.clear()
        },
    }
}

function defaultLineMaterial(color, thickness, opts = {}) {
    const op = quantizeOpacity(opts.opacity ?? 1)
    const resolved = opts.vertexColors ? 0xffffff : (colorToThreeHex(color) ?? (color || INK))
    const material = new LineMaterial({
        color: resolved,
        linewidth: thickness || 2,
        vertexColors: !!opts.vertexColors,
        dashed: false,
        opacity: op,
        transparent: op < 1,
        depthWrite: op >= 1,
    })
    material.vertexShader = material.vertexShader.replace('dir = normalize( dir );',
        'dir = length(dir) > 0.0 ? normalize(dir) : vec2(1.0, 0.0);')
    return material
}
