import { hearthShader } from './hearth.js'

const glow = `
if (uLabelStrength > 0.0) {
    float radius = min(uLabelRadius, uLabelWidth * aaDist * 0.707107);
    float dist = max(0.0, fragDistance) / max(radius, 0.00001);
    vec4 band = hearth(dist, uLabelSun, uLabelSun, gl_FragColor.rgb, uLabelLight);
    float halo = band.a * uLabelStrength * (1.0 - edgeAlpha);
    edgeAlpha += halo;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, band.rgb, halo / max(edgeAlpha, 0.00001));
}
gl_FragColor.a *= edgeAlpha;
`

export function prepareLabelLight(text) {
    const material = text.material
    if (!material?.isTroikaTextMaterial) return
    const uniforms = {
        uLabelSun: { value: new Float32Array(3) },
        uLabelRadius: { value: 0 },
        uLabelWidth: { value: 0 },
        uLabelStrength: { value: 0 },
        uLabelLight: { value: 0 },
    }
    material.defines.DOJO_LABEL_LIGHT = 1
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, uniforms)
        shader.vertexShader = 'uniform float uLabelRadius;\n' + shader.vertexShader.replace(
            'vec4 clippedBounds =', 'outlineBounds += vec4(-1., -1., 1., 1.) * uLabelRadius;\nvec4 clippedBounds =')
        shader.fragmentShader = `
uniform float uLabelRadius;
uniform float uLabelWidth;
uniform float uLabelStrength;
uniform float uLabelLight;
uniform vec3 uLabelSun;
${hearthShader}
` + shader.fragmentShader.replace('gl_FragColor.a *= edgeAlpha;', glow)
    }
    return uniforms
}
