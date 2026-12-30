import {
    DoubleSide,
    DynamicDrawUsage,
    Float32BufferAttribute,
    InstancedBufferGeometry,
    InstancedInterleavedBuffer,
    InterleavedBufferAttribute,
    Mesh,
    Scene,
    ShaderMaterial,
    Vector2,
} from '../../../utils/three-entry.js'
import { parseHexRgb } from '../../palette.js'

export const GUIDE_MAX_ATTRIBUTES = 8
export const GUIDE_MAX_VARYINGS = 8

const KIND_CAPSULE = 0
const KIND_DISC = 1
const KIND_TRI = 2

const FLAG_GRADIENT = 1
const FLAG_RADIAL = 2
const FLAG_AA0 = 4
const FLAG_AA1 = 8
const FLAG_AA2 = 16
const FLAG_CLIP0 = 32
const FLAG_CLIP1 = 64
const FLAG_DASH = 128

const FLOAT_STRIDE = 16
const BYTE_STRIDE = 12
const INITIAL_CAPACITY = 2048

const QUAD_POSITIONS = new Float32Array([
    -1, -1, 0,
    1, -1, 0,
    1, 1, 0,
    -1, 1, 0,
])
const QUAD_INDICES = [0, 2, 1, 0, 3, 2]

const GUIDE_VERTEX_SHADER = `
uniform vec2 uResolution;
uniform float uDpr;
uniform vec2 uOrigin;

attribute vec4 aGeom0;
attribute vec4 aGeom1;
attribute vec4 aGrad;
attribute vec4 aDash;
attribute vec4 aColor0;
attribute vec4 aColor1;
attribute vec4 aMeta;

varying vec4 vFrag;
varying vec4 vGeom0;
varying vec4 vGeom1;
varying vec4 vGrad;
varying vec4 vDash;
varying vec4 vColor0;
varying vec4 vColor1;
varying vec4 vStops;

void main() {
    float kind = floor(aMeta.x * 255.0 + 0.5);
    float flags = floor(aMeta.w * 255.0 + 0.5);
    float dpr = max(uDpr, 0.5);
    float aaPad = 1.0 / dpr;

    vec2 fragCss;
    if (kind < 0.5) {
        vec2 p0 = aGeom0.xy;
        vec2 p1 = aGeom0.zw;
        vec2 d = p1 - p0;
        float len = length(d);
        vec2 dir = len > 1e-5 ? d / len : vec2(1.0, 0.0);
        vec2 norm = vec2(-dir.y, dir.x);
        float pad = aDash.x + aaPad;
        vec2 base = position.x < 0.0 ? p0 : p1;
        fragCss = base + dir * (position.x * pad) + norm * (position.y * pad);
    } else if (kind < 1.5) {
        float pad = aGeom1.x + aaPad;
        fragCss = aGeom0.xy + position.xy * pad;
    } else {
        vec2 p0 = aGeom0.xy;
        vec2 p1 = aGeom0.zw;
        vec2 p2 = aGeom1.xy;
        vec2 lo = min(p0, min(p1, p2)) - vec2(aaPad);
        vec2 hi = max(p0, max(p1, p2)) + vec2(aaPad);
        fragCss = mix(lo, hi, position.xy * 0.5 + 0.5);
    }

    vec2 local = fragCss - uOrigin;
    vec2 ndc = vec2(
        (local.x / max(uResolution.x, 1.0)) * 2.0 - 1.0,
        1.0 - (local.y / max(uResolution.y, 1.0)) * 2.0
    );
    gl_Position = vec4(ndc, 0.0, 1.0);

    vFrag = vec4(fragCss, kind, flags);
    vGeom0 = aGeom0;
    vGeom1 = aGeom1;
    vGrad = aGrad;
    vDash = aDash;
    vColor0 = aColor0;
    vColor1 = aColor1;
    vStops = vec4(aMeta.y, aMeta.z, 0.0, 0.0);
}
`

const GUIDE_FRAGMENT_SHADER = `
uniform float uDpr;

varying vec4 vFrag;
varying vec4 vGeom0;
varying vec4 vGeom1;
varying vec4 vGrad;
varying vec4 vDash;
varying vec4 vColor0;
varying vec4 vColor1;
varying vec4 vStops;

bool hasFlag(float flags, float bit) {
    return mod(floor((flags + 0.5) / bit), 2.0) >= 1.0;
}

vec4 evalPaint(vec2 frag, float flags) {
    if (!hasFlag(flags, 1.0)) return vColor0;
    float t;
    if (hasFlag(flags, 2.0)) {
        float r0 = vGrad.z;
        float r1 = vGrad.w;
        float r = length(frag - vGrad.xy);
        t = clamp((r - r0) / max(r1 - r0, 1e-5), 0.0, 1.0);
    } else {
        vec2 g0 = vGrad.xy;
        vec2 g1 = vGrad.zw;
        vec2 axis = g1 - g0;
        float lenSq = dot(axis, axis);
        t = lenSq > 1e-5 ? clamp(dot(frag - g0, axis) / lenSq, 0.0, 1.0) : 0.0;
    }
    float a1 = vStops.x;
    float stop1 = vStops.y;
    float a;
    if (t <= stop1) {
        a = stop1 > 1e-4 ? mix(vColor0.a, a1, t / stop1) : a1;
    } else {
        a = stop1 < 0.9999 ? mix(a1, vColor1.a, (t - stop1) / (1.0 - stop1)) : vColor1.a;
    }
    return vec4(mix(vColor0.rgb, vColor1.rgb, t), a);
}

void main() {
    vec2 frag = vFrag.xy;
    float kind = vFrag.z;
    float flags = vFrag.w;
    float dpr = max(uDpr, 0.5);
    float cov = 0.0;

    if (kind < 0.5) {
        vec2 p0 = vGeom0.xy;
        vec2 p1 = vGeom0.zw;
        bool clip0 = hasFlag(flags, 32.0);
        bool clip1 = hasFlag(flags, 64.0);
        if (clip0 && dot(frag - p0, vGeom1.xy) < 0.0) discard;
        if (clip1 && dot(frag - p1, vGeom1.zw) <= 0.0) discard;

        vec2 seg = p1 - p0;
        float segLen = length(seg);
        float dist;
        if (segLen < 1e-5) {
            dist = length(frag - p0);
        } else {
            vec2 u = seg / segLen;
            vec2 rel = frag - p0;
            float proj = dot(rel, u);
            float dPerp = abs(rel.x * u.y - rel.y * u.x);
            float dStart = 0.0;
            float dEnd = segLen;
            if (hasFlag(flags, 128.0)) {
                float on = vDash.y;
                float off = vDash.z;
                float period = on + off;
                float offset = vDash.w;
                float uS = offset + proj;
                float k = floor((uS + 0.5 * off) / period);
                float a = k * period - offset;
                float b = a + on;
                if (!clip0 && b < 0.0) {
                    a += period;
                    b += period;
                } else if (!clip1 && a > segLen) {
                    a -= period;
                    b -= period;
                }
                dStart = clip0 ? a : max(0.0, a);
                dEnd = clip1 ? b : min(segLen, b);
                if (dStart > dEnd) discard;
            }
            float dAlong = max(dStart - proj, max(0.0, proj - dEnd));
            dist = length(vec2(dAlong, dPerp));
        }
        cov = clamp((vDash.x - dist) * dpr + 0.5, 0.0, 1.0);
    } else if (kind < 1.5) {
        float dist = length(frag - vGeom0.xy);
        cov = clamp((vGeom1.x - dist) * dpr + 0.5, 0.0, 1.0);
    } else {
        vec2 p0 = vGeom0.xy;
        vec2 p1 = vGeom0.zw;
        vec2 p2 = vGeom1.xy;
        vec2 e0 = p1 - p0;
        vec2 e1 = p2 - p1;
        vec2 e2 = p0 - p2;
        float area2 = e0.x * (p2.y - p0.y) - e0.y * (p2.x - p0.x);
        if (abs(area2) < 1e-5) discard;
        float s = area2 > 0.0 ? 1.0 : -1.0;

        float l0 = length(e0);
        float l1 = length(e1);
        float l2 = length(e2);
        if (l0 < 1e-5 || l1 < 1e-5 || l2 < 1e-5) discard;

        float d0 = s * (e0.x * (frag.y - p0.y) - e0.y * (frag.x - p0.x)) / l0;
        float d1 = s * (e1.x * (frag.y - p1.y) - e1.y * (frag.x - p1.x)) / l1;
        float d2 = s * (e2.x * (frag.y - p2.y) - e2.y * (frag.x - p2.x)) / l2;

        cov = 1.0;
        if (hasFlag(flags, 4.0)) cov = min(cov, clamp(d0 * dpr + 0.5, 0.0, 1.0));
        else if (d0 < 0.0) discard;

        if (hasFlag(flags, 8.0)) cov = min(cov, clamp(d1 * dpr + 0.5, 0.0, 1.0));
        else if (d1 <= 0.0) discard;

        if (hasFlag(flags, 16.0)) cov = min(cov, clamp(d2 * dpr + 0.5, 0.0, 1.0));
        else if (d2 <= 0.0) discard;
    }

    if (cov <= 0.001) discard;
    vec4 paint = evalPaint(frag, flags);
    float outA = paint.a * cov;
    if (outA <= 0.001) discard;
    gl_FragColor = vec4(paint.rgb, outA);
}
`

const DEFAULT_RGB = [245, 165, 82]

function clampByte(v) {
    if (!(v > 0)) return 0
    return v >= 255 ? 255 : Math.round(v)
}

function alphaByte(a) {
    if (!(a > 0)) return 0
    return a >= 1 ? 255 : Math.round(a * 255)
}


function resolveRgb(rgb, color) {
    if (rgb && rgb.length >= 3) return rgb
    return parseHexRgb(color) ?? DEFAULT_RGB
}

function setSolidPaint(out, rgb, alpha) {
    const r = clampByte(rgb[0]), g = clampByte(rgb[1]), b = clampByte(rgb[2]), a = alphaByte(alpha)
    out.flags = 0
    out.g0x = 0
    out.g0y = 0
    out.g1x = 0
    out.g1y = 0
    out.r0 = r
    out.g0 = g
    out.b0 = b
    out.a0 = a
    out.r1 = r
    out.g1 = g
    out.b1 = b
    out.a2 = a
    out.a1 = a
    out.stop1 = 128
    return true
}

function setGradPaint(out, flags, g0x, g0y, g1x, g1y, rgb0, rgb1, a0, a1, a2, stop1) {
    out.flags = flags
    out.g0x = g0x
    out.g0y = g0y
    out.g1x = g1x
    out.g1y = g1y
    out.r0 = clampByte(rgb0[0])
    out.g0 = clampByte(rgb0[1])
    out.b0 = clampByte(rgb0[2])
    out.a0 = alphaByte(a0)
    out.r1 = clampByte(rgb1[0])
    out.g1 = clampByte(rgb1[1])
    out.b1 = clampByte(rgb1[2])
    out.a2 = alphaByte(a2)
    out.a1 = alphaByte(a1)
    out.stop1 = alphaByte(stop1)
    return true
}

function resolvePaintInto(out, spec, fallbackCenter = null, fallbackR1 = 0) {
    if (!spec) return false
    const baseAlpha = spec.alpha ?? 1
    if (!(baseAlpha > 1e-3)) return false
    const baseRgb = resolveRgb(spec.rgb, spec.color)

    if (spec.radial) {
        const g = spec.radial
        const r0 = g.r0 ?? 0
        const r1 = g.r1 ?? fallbackR1
        const center = g.center ?? fallbackCenter
        if (center && r1 - r0 > 2) {
            const rgb0 = resolveRgb(g.rgb0 ?? g.rgb ?? baseRgb, spec.color)
            const rgb1 = resolveRgb(g.rgb1 ?? g.rgb2 ?? rgb0, spec.color)
            const ga0 = g.a0 ?? 0
            const ga2 = g.a2 ?? 0
            const a0 = ga0 * baseAlpha
            const a2 = ga2 * baseAlpha
            const a1 = (g.a1 ?? (ga0 + ga2) * 0.5) * baseAlpha
            if (a0 <= 1e-3 && a1 <= 1e-3 && a2 <= 1e-3) return false
            return setGradPaint(out, FLAG_GRADIENT | FLAG_RADIAL, center[0], center[1], r0, r1, rgb0, rgb1, a0, a1, a2, g.stop1 ?? 0.5)
        }
        const a = (g.fallbackAlpha ?? 1) * baseAlpha
        if (a <= 1e-3) return false
        return setSolidPaint(out, baseRgb, a)
    }

    if (spec.linear) {
        const g = spec.linear
        const from = g.from
        const to = g.to
        if (from && to) {
            const dx = to[0] - from[0], dy = to[1] - from[1]
            if (dx * dx + dy * dy > 4) {
                const rgb0 = resolveRgb(g.rgb0 ?? g.rgb ?? baseRgb, spec.color)
                const rgb1 = resolveRgb(g.rgb1 ?? g.rgb2 ?? rgb0, spec.color)
                const ga0 = g.a0 ?? 0
                const ga2 = g.a2 ?? 0
                const a0 = ga0 * baseAlpha
                const a2 = ga2 * baseAlpha
                const a1 = (g.a1 ?? (ga0 + ga2) * 0.5) * baseAlpha
                if (a0 <= 1e-3 && a1 <= 1e-3 && a2 <= 1e-3) return false
                return setGradPaint(out, FLAG_GRADIENT, from[0], from[1], to[0], to[1], rgb0, rgb1, a0, a1, a2, g.stop1 ?? 0.5)
            }
        }
        const a = (g.fallbackAlpha ?? 1) * baseAlpha
        if (a <= 1e-3) return false
        return setSolidPaint(out, baseRgb, a)
    }

    return setSolidPaint(out, baseRgb, baseAlpha)
}

export function canUseGpuGuides(renderer) {
    const caps = renderer?.capabilities
    if (!caps) return false
    return (caps.maxAttributes ?? 0) >= GUIDE_MAX_ATTRIBUTES && (caps.maxVaryings ?? 0) >= GUIDE_MAX_VARYINGS
}

function createGuideMaterial() {
    const resolution = new Vector2(1, 1)
    const origin = new Vector2(0, 0)
    const mat = new ShaderMaterial({
        uniforms: {
            uResolution: { value: resolution },
            uDpr: { value: 1.0 },
            uOrigin: { value: origin },
        },
        vertexShader: GUIDE_VERTEX_SHADER,
        fragmentShader: GUIDE_FRAGMENT_SHADER,
        transparent: true,
        side: DoubleSide,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
    })
    mat._cached = true
    mat._guideMaterial = true
    return mat
}

export function createGuideLayer({ initialCapacity = INITIAL_CAPACITY } = {}) {
    let cap = Math.max(16, initialCapacity | 0)
    let count = 0
    let floats = new Float32Array(cap * FLOAT_STRIDE)
    let bytes = new Uint8Array(cap * BYTE_STRIDE)

    let fbuf = null
    let bbuf = null

    function buildGeometry() {
        const geom = new InstancedBufferGeometry()
        geom.setAttribute('position', new Float32BufferAttribute(QUAD_POSITIONS, 3))
        geom.setIndex(QUAD_INDICES)

        fbuf = new InstancedInterleavedBuffer(floats, FLOAT_STRIDE, 1)
        fbuf.setUsage(DynamicDrawUsage)
        geom.setAttribute('aGeom0', new InterleavedBufferAttribute(fbuf, 4, 0, false))
        geom.setAttribute('aGeom1', new InterleavedBufferAttribute(fbuf, 4, 4, false))
        geom.setAttribute('aGrad', new InterleavedBufferAttribute(fbuf, 4, 8, false))
        geom.setAttribute('aDash', new InterleavedBufferAttribute(fbuf, 4, 12, false))

        bbuf = new InstancedInterleavedBuffer(bytes, BYTE_STRIDE, 1)
        bbuf.setUsage(DynamicDrawUsage)
        geom.setAttribute('aColor0', new InterleavedBufferAttribute(bbuf, 4, 0, true))
        geom.setAttribute('aColor1', new InterleavedBufferAttribute(bbuf, 4, 4, true))
        geom.setAttribute('aMeta', new InterleavedBufferAttribute(bbuf, 4, 8, true))

        geom.instanceCount = count
        return geom
    }

    let geometry = buildGeometry()
    const material = createGuideMaterial()
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.visible = false

    const scene = new Scene()
    scene.matrixWorldAutoUpdate = false
    scene.add(mesh)

    function ensureCapacity(needed) {
        if (needed <= cap) return
        while (cap < needed) cap *= 2
        const nextFloats = new Float32Array(cap * FLOAT_STRIDE)
        nextFloats.set(floats.subarray(0, count * FLOAT_STRIDE))
        floats = nextFloats
        const nextBytes = new Uint8Array(cap * BYTE_STRIDE)
        nextBytes.set(bytes.subarray(0, count * BYTE_STRIDE))
        bytes = nextBytes

        // Fresh geometry avoids stale WebGL VAO bindings on buffer resize.
        const old = geometry
        geometry = buildGeometry()
        mesh.geometry = geometry
        old.dispose()
    }

    const SEG_STRIDE = 11
    let cleanCap = 128
    let cleanXY = new Float64Array(cleanCap * 2)
    let segCap = 256
    let segF = new Float64Array(segCap * SEG_STRIDE)
    let segFlags = new Uint8Array(segCap)
    const pOut = {
        flags: 0,
        g0x: 0, g0y: 0, g1x: 0, g1y: 0,
        r0: 0, g0: 0, b0: 0, a0: 0,
        r1: 0, g1: 0, b1: 0, a2: 0,
        a1: 0, stop1: 128,
    }
    const singleRun = [null]
    const CLOSED_OPTS = { closed: true }
    const OPEN_OPTS = { closed: false }

    function ensureCleanCap(needed) {
        if (needed <= cleanCap) return
        while (cleanCap < needed) cleanCap *= 2
        const next = new Float64Array(cleanCap * 2)
        next.set(cleanXY)
        cleanXY = next
    }

    function ensureSegCap(needed) {
        if (needed <= segCap) return
        while (segCap < needed) segCap *= 2
        const nextF = new Float64Array(segCap * SEG_STRIDE)
        nextF.set(segF)
        segF = nextF
        const nextFl = new Uint8Array(segCap)
        nextFl.set(segFlags)
        segFlags = nextFl
    }

    function appendRunSegments(pts, closed, segBase) {
        if (!pts || pts.length < 2) return segBase
        let n = 0
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i]
            if (!p) continue
            const px = p[0], py = p[1]
            if (n > 0) {
                const dx = px - cleanXY[(n - 1) * 2]
                const dy = py - cleanXY[(n - 1) * 2 + 1]
                if (dx * dx + dy * dy <= 1e-10) continue
            }
            if (n >= cleanCap) ensureCleanCap(n + 1)
            const ci = n * 2
            cleanXY[ci] = px
            cleanXY[ci + 1] = py
            n++
        }
        if (closed && n >= 2) {
            const dx = cleanXY[(n - 1) * 2] - cleanXY[0]
            const dy = cleanXY[(n - 1) * 2 + 1] - cleanXY[1]
            if (dx * dx + dy * dy <= 1e-10) n--
        }
        if (n < 2) return segBase

        const wrap = closed && n >= 3
        const segCount = wrap ? n : n - 1
        ensureSegCap(segBase + segCount)

        let offset = 0
        for (let i = 0; i < segCount; i++) {
            const aIdx = i * 2
            const bIdx = (i + 1 === n ? 0 : i + 1) * 2
            const ax = cleanXY[aIdx], ay = cleanXY[aIdx + 1]
            const bx = cleanXY[bIdx], by = cleanXY[bIdx + 1]
            const dx = bx - ax, dy = by - ay
            const len = Math.sqrt(dx * dx + dy * dy)
            const k = segBase + i
            const o = k * SEG_STRIDE
            segF[o] = ax
            segF[o + 1] = ay
            segF[o + 2] = bx
            segF[o + 3] = by
            segF[o + 4] = dx / len
            segF[o + 5] = dy / len
            segF[o + 6] = 0
            segF[o + 7] = 0
            segF[o + 8] = 0
            segF[o + 9] = 0
            segF[o + 10] = offset
            segFlags[k] = 0
            offset += len
        }

        const joinCount = wrap ? segCount : segCount - 1
        for (let i = 0; i < joinCount; i++) {
            const prevK = segBase + i
            const nextK = segBase + (i + 1 === segCount ? 0 : i + 1)
            const po = prevK * SEG_STRIDE
            const no = nextK * SEG_STRIDE
            const bx = segF[po + 4] + segF[no + 4]
            const by = segF[po + 5] + segF[no + 5]
            const bLen = Math.sqrt(bx * bx + by * by)
            if (bLen > 1e-4) {
                const nx = bx / bLen
                const ny = by / bLen
                segF[po + 8] = -nx
                segF[po + 9] = -ny
                segFlags[prevK] |= FLAG_CLIP1
                segF[no + 6] = nx
                segF[no + 7] = ny
                segFlags[nextK] |= FLAG_CLIP0
            }
        }
        return segBase + segCount
    }

    function createSink(fallback = null) {
        let sinkDrew = false

        function strokePolyline(runs, bands, opts) {
            if (!runs?.length || !bands?.length) return
            const dash = opts ? opts.dash : null
            const closed = opts ? opts.closed === true : false
            const dashOn = Array.isArray(dash) && dash.length >= 2 && dash[0] > 0 && dash[1] > 0 ? dash[0] : 0
            const dashOff = dashOn > 0 ? dash[1] : 0
            const dashFlag = dashOn > 0 ? FLAG_DASH : 0

            let totalSegs = 0
            for (let r = 0; r < runs.length; r++) {
                totalSegs = appendRunSegments(runs[r], closed, totalSegs)
            }
            if (totalSegs === 0) return

            for (let b = 0; b < bands.length; b++) {
                const band = bands[b]
                if (!band || !(band.width > 0)) continue
                if (!resolvePaintInto(pOut, band.paint, null, 0)) continue
                ensureCapacity(count + totalSegs)

                const halfW = band.width * 0.5
                const pg0x = pOut.g0x, pg0y = pOut.g0y, pg1x = pOut.g1x, pg1y = pOut.g1y
                const r0 = pOut.r0, g0 = pOut.g0, b0 = pOut.b0, a0 = pOut.a0
                const r1 = pOut.r1, g1 = pOut.g1, b1 = pOut.b1, a2 = pOut.a2
                const a1 = pOut.a1, stop1 = pOut.stop1
                const baseFlags = pOut.flags | dashFlag

                let fo = count * FLOAT_STRIDE
                let bo = count * BYTE_STRIDE
                for (let k = 0; k < totalSegs; k++) {
                    const so = k * SEG_STRIDE
                    floats[fo] = segF[so]
                    floats[fo + 1] = segF[so + 1]
                    floats[fo + 2] = segF[so + 2]
                    floats[fo + 3] = segF[so + 3]
                    floats[fo + 4] = segF[so + 6]
                    floats[fo + 5] = segF[so + 7]
                    floats[fo + 6] = segF[so + 8]
                    floats[fo + 7] = segF[so + 9]
                    floats[fo + 8] = pg0x
                    floats[fo + 9] = pg0y
                    floats[fo + 10] = pg1x
                    floats[fo + 11] = pg1y
                    floats[fo + 12] = halfW
                    floats[fo + 13] = dashOn
                    floats[fo + 14] = dashOff
                    floats[fo + 15] = segF[so + 10]

                    bytes[bo] = r0
                    bytes[bo + 1] = g0
                    bytes[bo + 2] = b0
                    bytes[bo + 3] = a0
                    bytes[bo + 4] = r1
                    bytes[bo + 5] = g1
                    bytes[bo + 6] = b1
                    bytes[bo + 7] = a2
                    bytes[bo + 8] = KIND_CAPSULE
                    bytes[bo + 9] = a1
                    bytes[bo + 10] = stop1
                    bytes[bo + 11] = baseFlags | segFlags[k]

                    fo += FLOAT_STRIDE
                    bo += BYTE_STRIDE
                }
                count += totalSegs
                sinkDrew = true
            }
        }

        function fillPoly(pts, opts) {
            if (!pts || pts.length < 3) return
            const fanOrigin = opts?.fanOrigin ?? null
            const beforeStrokes = opts?.beforeStrokes ?? null
            const fill = opts?.fill ?? null
            const afterStrokes = opts?.afterStrokes ?? null
            const closed = opts?.closed !== false
            const fullTurn = opts?.fullTurn === true
            if (fullTurn && fallback) {
                const fb = typeof fallback === 'function' ? fallback() : fallback
                fb?.fillPoly(pts, opts)
                return
            }
            if (beforeStrokes?.length) {
                singleRun[0] = pts
                strokePolyline(singleRun, beforeStrokes, closed ? CLOSED_OPTS : OPEN_OPTS)
                singleRun[0] = null
            }
            if (fill) {
                const center = fanOrigin ?? pts[0]
                if (resolvePaintInto(pOut, fill, center, 0)) {
                    const n = pts.length
                    let pivotIdx = -1
                    if (!fanOrigin) {
                        pivotIdx = 0
                    } else {
                        const fx = fanOrigin[0], fy = fanOrigin[1]
                        for (let i = 0; i < n; i++) {
                            const pi = pts[i]
                            if (pi === fanOrigin) { pivotIdx = i; break }
                            const dx = pi[0] - fx, dy = pi[1] - fy
                            if (dx * dx + dy * dy <= 1e-12) { pivotIdx = i; break }
                        }
                    }

                    const pg0x = pOut.g0x, pg0y = pOut.g0y, pg1x = pOut.g1x, pg1y = pOut.g1y
                    const r0 = pOut.r0, g0 = pOut.g0, b0 = pOut.b0, a0 = pOut.a0
                    const r1 = pOut.r1, g1 = pOut.g1, b1 = pOut.b1, a2 = pOut.a2
                    const a1 = pOut.a1, stop1 = pOut.stop1, pFlags = pOut.flags

                    if (pivotIdx >= 0) {
                        const p0 = pts[pivotIdx]
                        const p0x = p0[0], p0y = p0[1]
                        const triCount = n - 2
                        ensureCapacity(count + triCount)
                        let fo = count * FLOAT_STRIDE
                        let bo = count * BYTE_STRIDE
                        for (let j = 0; j < triCount; j++) {
                            const p1 = pts[(pivotIdx + 1 + j) % n]
                            const p2 = pts[(pivotIdx + 2 + j) % n]
                            const aaFlags = (j === 0 ? FLAG_AA0 : 0) | FLAG_AA1 | (j === triCount - 1 ? FLAG_AA2 : 0)
                            floats[fo] = p0x
                            floats[fo + 1] = p0y
                            floats[fo + 2] = p1[0]
                            floats[fo + 3] = p1[1]
                            floats[fo + 4] = p2[0]
                            floats[fo + 5] = p2[1]
                            floats[fo + 6] = 0
                            floats[fo + 7] = 0
                            floats[fo + 8] = pg0x
                            floats[fo + 9] = pg0y
                            floats[fo + 10] = pg1x
                            floats[fo + 11] = pg1y
                            floats[fo + 12] = 0
                            floats[fo + 13] = 0
                            floats[fo + 14] = 0
                            floats[fo + 15] = 0

                            bytes[bo] = r0
                            bytes[bo + 1] = g0
                            bytes[bo + 2] = b0
                            bytes[bo + 3] = a0
                            bytes[bo + 4] = r1
                            bytes[bo + 5] = g1
                            bytes[bo + 6] = b1
                            bytes[bo + 7] = a2
                            bytes[bo + 8] = KIND_TRI
                            bytes[bo + 9] = a1
                            bytes[bo + 10] = stop1
                            bytes[bo + 11] = pFlags | aaFlags

                            fo += FLOAT_STRIDE
                            bo += BYTE_STRIDE
                        }
                        count += triCount
                        sinkDrew = true
                    } else {
                        const fx = fanOrigin[0], fy = fanOrigin[1]
                        ensureCapacity(count + n)
                        let fo = count * FLOAT_STRIDE
                        let bo = count * BYTE_STRIDE
                        const triFlags = pFlags | FLAG_AA1
                        for (let i = 0; i < n; i++) {
                            const p1 = pts[i]
                            const p2 = pts[i + 1 === n ? 0 : i + 1]
                            floats[fo] = fx
                            floats[fo + 1] = fy
                            floats[fo + 2] = p1[0]
                            floats[fo + 3] = p1[1]
                            floats[fo + 4] = p2[0]
                            floats[fo + 5] = p2[1]
                            floats[fo + 6] = 0
                            floats[fo + 7] = 0
                            floats[fo + 8] = pg0x
                            floats[fo + 9] = pg0y
                            floats[fo + 10] = pg1x
                            floats[fo + 11] = pg1y
                            floats[fo + 12] = 0
                            floats[fo + 13] = 0
                            floats[fo + 14] = 0
                            floats[fo + 15] = 0

                            bytes[bo] = r0
                            bytes[bo + 1] = g0
                            bytes[bo + 2] = b0
                            bytes[bo + 3] = a0
                            bytes[bo + 4] = r1
                            bytes[bo + 5] = g1
                            bytes[bo + 6] = b1
                            bytes[bo + 7] = a2
                            bytes[bo + 8] = KIND_TRI
                            bytes[bo + 9] = a1
                            bytes[bo + 10] = stop1
                            bytes[bo + 11] = triFlags

                            fo += FLOAT_STRIDE
                            bo += BYTE_STRIDE
                        }
                        count += n
                        sinkDrew = true
                    }
                }
            }
            if (afterStrokes?.length) {
                singleRun[0] = pts
                strokePolyline(singleRun, afterStrokes, closed ? CLOSED_OPTS : OPEN_OPTS)
                singleRun[0] = null
            }
        }

        function fillDisc(center, radius, opts) {
            const rawPaint = opts ? opts.paint : null
            if (!center || !(radius > 0) || !rawPaint) return
            if (!resolvePaintInto(pOut, rawPaint, center, radius)) return
            ensureCapacity(count + 1)
            const fo = count * FLOAT_STRIDE
            floats[fo] = center[0]
            floats[fo + 1] = center[1]
            floats[fo + 2] = 0
            floats[fo + 3] = 0
            floats[fo + 4] = radius
            floats[fo + 5] = 0
            floats[fo + 6] = 0
            floats[fo + 7] = 0
            floats[fo + 8] = pOut.g0x
            floats[fo + 9] = pOut.g0y
            floats[fo + 10] = pOut.g1x
            floats[fo + 11] = pOut.g1y
            floats[fo + 12] = 0
            floats[fo + 13] = 0
            floats[fo + 14] = 0
            floats[fo + 15] = 0

            const bo = count * BYTE_STRIDE
            bytes[bo] = pOut.r0
            bytes[bo + 1] = pOut.g0
            bytes[bo + 2] = pOut.b0
            bytes[bo + 3] = pOut.a0
            bytes[bo + 4] = pOut.r1
            bytes[bo + 5] = pOut.g1
            bytes[bo + 6] = pOut.b1
            bytes[bo + 7] = pOut.a2
            bytes[bo + 8] = KIND_DISC
            bytes[bo + 9] = pOut.a1
            bytes[bo + 10] = pOut.stop1
            bytes[bo + 11] = pOut.flags

            count++
            sinkDrew = true
        }

        return {
            isGpu: true,
            fallback,
            strokePolyline,
            fillPoly,
            fillDisc,
            get drew() { return sinkDrew },
        }
    }

    function reset() {
        count = 0
        geometry.instanceCount = 0
        mesh.visible = false
    }

    function sync({ width = 1, height = 1, dpr = 1, ox = 0, oy = 0 } = {}) {
        geometry.instanceCount = count
        if (count === 0) {
            mesh.visible = false
            return null
        }
        material.uniforms.uResolution.value.set(width, height)
        material.uniforms.uDpr.value = dpr
        material.uniforms.uOrigin.value.set(ox, oy)

        fbuf.clearUpdateRanges()
        fbuf.addUpdateRange(0, count * FLOAT_STRIDE)
        fbuf.needsUpdate = true

        bbuf.clearUpdateRanges()
        bbuf.addUpdateRange(0, count * BYTE_STRIDE)
        bbuf.needsUpdate = true

        mesh.visible = true
        return scene
    }

    function dispose() {
        geometry.dispose()
        material.dispose()
    }

    return {
        scene,
        mesh,
        material,
        createSink,
        reset,
        sync,
        dispose,
        get geometry() { return geometry },
        get count() { return count },
        get capacity() { return cap },
        get floats() { return floats },
        get bytes() { return bytes },
    }
}
