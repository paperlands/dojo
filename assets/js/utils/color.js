import {
    Color,
} from './three-entry.js'

const RGB_CACHE = new Map()
const RGB_CACHE_MAX = 512
const DEFAULT_RGB = Object.freeze([1.0, 1.0, 1.0])
const _scratchColor = new Color()

export class ColorConverter {
    static toRGBArray(color) {
        if (Array.isArray(color)) {
            return color;
        }
        if (typeof color === 'string' || typeof color === 'number') {
            const cacheable = typeof color === 'number' || !color.includes('(')
            if (cacheable) {
                const cached = RGB_CACHE.get(color)
                if (cached) return cached
            }
            _scratchColor.set(color)
            const rgb = Object.freeze([_scratchColor.r, _scratchColor.g, _scratchColor.b])
            if (cacheable) {
                if (RGB_CACHE.size >= RGB_CACHE_MAX) RGB_CACHE.clear()
                RGB_CACHE.set(color, rgb)
            }
            return rgb
        }
        return DEFAULT_RGB;
    }

    static toHex(color) {
        if (typeof color === 'number') return color;
        if (typeof color === 'string') return new Color(color).getHex();
        if (Array.isArray(color)) return new Color(color[0], color[1], color[2]).getHex();
        return 0xffffff;
    }

    static adjust(color, mag=0.5) {
        if (!Array.isArray(color)) {
            color = this.toRGBArray(color)
        }

        if(mag<=1){
            return [color[0]*mag, color[1]*mag, color[2]*mag]
        } else {
           return  [
                Math.min(color[0] * 1.5, 1.0),
                Math.min(color[1] * 1.5, 1.0),
                Math.min(color[2] * 1.5, 1.0)
            ];

        }

    }
}
