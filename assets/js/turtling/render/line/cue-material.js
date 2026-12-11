import {
    Color,
    DataTexture,
    NearestFilter,
    RGBAFormat,
    ShaderMaterial,
    UnsignedByteType,
    Vector2,
} from '../../../utils/three-entry.js'
import { MAX_PROVENANCE_TAGS } from '../../cue_ledger.js'


const CUE_VERTEX_SHADER = `
uniform float uLineWidth;
uniform vec2 resolution;
uniform sampler2D uMaskTex;
uniform float uMaskSize;
uniform float uActiveIntensity;
uniform float uExhaleIntensity;

attribute vec3 instanceStart;
attribute vec3 instanceEnd;
attribute float instanceTag;

varying vec2 vUv;
varying float vIntensity;

float trimSegmentAlpha(const in vec4 start, const in vec4 end) {
    float a = projectionMatrix[2][2];
    float b = projectionMatrix[3][2];
    float nearEstimate = (a > 0.0) ? (-b / (a + 1.0)) : (-0.5 * b / a);
    return (nearEstimate - start.z) / (end.z - start.z);
}

void main() {
    float texU = (instanceTag + 0.5) / uMaskSize;
    vec2 maskSample = texture2D(uMaskTex, vec2(texU, 0.5)).rg;
    float intensity = max(maskSample.r * uActiveIntensity, maskSample.g * uExhaleIntensity);
    if (intensity <= 0.001) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vIntensity = 0.0;
        vUv = vec2(0.0);
        return;
    }

    vIntensity = intensity;
    vUv = uv;

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec4 start = modelViewMatrix * vec4(instanceStart, 1.0);
    vec4 end = modelViewMatrix * vec4(instanceEnd, 1.0);

    bool perspective = (projectionMatrix[2][3] == -1.0);
    if (perspective) {
        if (start.z < 0.0 && end.z >= 0.0) {
            float alpha = trimSegmentAlpha(start, end);
            end.xyz = mix(start.xyz, end.xyz, alpha);
        } else if (end.z < 0.0 && start.z >= 0.0) {
            float alpha = trimSegmentAlpha(end, start);
            start.xyz = mix(end.xyz, start.xyz, alpha);
        }
    }

    vec4 clipStart = projectionMatrix * start;
    vec4 clipEnd = projectionMatrix * end;
    vec3 ndcStart = clipStart.xyz / clipStart.w;
    vec3 ndcEnd = clipEnd.xyz / clipEnd.w;

    vec2 dir = ndcEnd.xy - ndcStart.xy;
    dir.x *= aspect;
    float dirLen = length(dir);
    dir = dirLen > 1e-6 ? dir / dirLen : vec2(1.0, 0.0);

    vec2 offset = vec2(dir.y, -dir.x);
    dir.x /= aspect;
    offset.x /= aspect;

    if (position.x < 0.0) offset *= -1.0;
    if (position.y < 0.0) {
        offset += -dir;
    } else if (position.y > 1.0) {
        offset += dir;
    }

    offset *= uLineWidth;
    offset /= max(resolution.y, 1.0);

    vec4 clip = (position.y < 0.5) ? clipStart : clipEnd;
    offset *= clip.w;
    clip.xy += offset;

    gl_Position = clip;
}
`

const CUE_FRAGMENT_SHADER = `
uniform vec3 uSunColor;
uniform vec3 uHaloColor;
uniform vec3 uCoreColor;
uniform float uLightTheme;

varying vec2 vUv;
varying float vIntensity;

void main() {
    if (vIntensity <= 0.001) discard;
    float capY = max(abs(vUv.y) - 1.0, 0.0);
    float dist = length(vec2(vUv.x, capY));
    if (dist > 1.0) discard;

    vec3 col;
    float a;
    if (uLightTheme > 0.5) {
        float outer = 1.0 - smoothstep(0.22, 1.0, dist);
        float mid = 1.0 - smoothstep(0.16, 0.44, dist);
        float core = 1.0 - smoothstep(0.10, 0.24, dist);
        col = mix(uHaloColor, uSunColor, smoothstep(0.65, 0.25, dist));
        a = max(max(0.16 * outer, 0.36 * mid), 0.86 * core) * vIntensity;
    } else {
        float outer = exp(-dist * dist * 3.8);
        float mid = 1.0 - smoothstep(0.16, 0.42, dist);
        float core = 1.0 - smoothstep(0.06, 0.16, dist);
        col = mix(uSunColor, uHaloColor, smoothstep(0.55, 0.22, dist));
        col = mix(col, uCoreColor, core);
        a = max(max(0.14 * outer, 0.36 * mid), 0.92 * core) * vIntensity;
    }

    gl_FragColor = vec4(col, a);
}
`

function setRgbUniform(color, rgb) {
    if (!rgb) return
    color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255)
}

export function createCueMaterial({ maskSize = MAX_PROVENANCE_TAGS } = {}) {
    if (!Number.isSafeInteger(maskSize) || maskSize < 1 || maskSize > 0x10000) {
        throw new RangeError(`createCueMaterial: maskSize must be in [1, 65536], got ${maskSize}`)
    }
    const data = new Uint8Array(maskSize * 4)
    const maskTex = new DataTexture(data, maskSize, 1, RGBAFormat, UnsignedByteType)
    maskTex.minFilter = NearestFilter
    maskTex.magFilter = NearestFilter
    maskTex.generateMipmaps = false
    maskTex.needsUpdate = true

    const resolution = new Vector2(1, 1)
    const mat = new ShaderMaterial({
        uniforms: {
            uLineWidth: { value: 16.0 },
            resolution: { value: resolution },
            uMaskTex: { value: maskTex },
            uMaskSize: { value: maskSize },
            uActiveIntensity: { value: 0.0 },
            uExhaleIntensity: { value: 0.0 },
            uSunColor: { value: new Color(0xf5a552) },
            uHaloColor: { value: new Color(0xf5a552) },
            uCoreColor: { value: new Color(0xfce8d4) },
            uLightTheme: { value: 0.0 },
        },
        vertexShader: CUE_VERTEX_SHADER,
        fragmentShader: CUE_FRAGMENT_SHADER,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
    })

    mat._cached = true
    mat._cueMaterial = true
    Object.defineProperty(mat, 'resolution', {
        get() { return resolution },
        configurable: true,
    })

    let lastActive = null
    let lastExhale = null
    let lastCount = 0
    let lastKey = null

    mat.syncMask = (activeMask, exhaleMask, count, maskKey = null) => {
        const limit = Math.min(maskSize, Math.max(0, count | 0))
        if (maskKey !== null && maskKey === lastKey && activeMask === lastActive && exhaleMask === lastExhale && limit === lastCount) {
            return false
        }
        const clearTo = Math.max(limit, lastCount)
        let changed = false
        if (data[0] !== 0) { data[0] = 0; changed = true }
        if (data[1] !== 0) { data[1] = 0; changed = true }
        for (let i = 1; i < limit; i++) {
            const o = i * 4
            const a = activeMask && i < activeMask.length && activeMask[i] ? 255 : 0
            const e = exhaleMask && i < exhaleMask.length && exhaleMask[i] ? 255 : 0
            if (data[o] !== a) { data[o] = a; changed = true }
            if (data[o + 1] !== e) { data[o + 1] = e; changed = true }
        }
        for (let i = limit; i < clearTo; i++) {
            const o = i * 4
            if (data[o] !== 0) { data[o] = 0; changed = true }
            if (data[o + 1] !== 0) { data[o + 1] = 0; changed = true }
        }
        lastActive = activeMask
        lastExhale = exhaleMask
        lastCount = limit
        lastKey = maskKey
        if (!changed) return false
        maskTex.needsUpdate = true
        return true
    }

    mat.syncStyle = ({ activeIntensity = 0, exhaleIntensity = 0, palette = null, haloRgb = null, sunRgb = null } = {}) => {
        mat.uniforms.uActiveIntensity.value = activeIntensity
        mat.uniforms.uExhaleIntensity.value = exhaleIntensity
        if (palette) {
            const light = palette.light === true
            mat.uniforms.uLightTheme.value = light ? 1.0 : 0.0
            mat.uniforms.uLineWidth.value = light ? 9.0 : 16.0
            const sun = sunRgb ?? palette.sunRgb
            setRgbUniform(mat.uniforms.uSunColor.value, sun)
            setRgbUniform(mat.uniforms.uHaloColor.value, haloRgb ?? sun)
            setRgbUniform(mat.uniforms.uCoreColor.value, light ? sun : palette.moonRgb)
        }
    }

    const baseDispose = mat.dispose.bind(mat)
    mat.dispose = () => {
        maskTex.dispose()
        baseDispose()
    }

    mat._maskData = data
    mat._maskTex = maskTex
    return mat
}
