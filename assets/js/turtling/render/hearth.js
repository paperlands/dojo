export const hearthCore = (palette, sun = palette.sunRgb) => palette.light ? sun : palette.moonRgb
export const hearthWidth = palette => palette.light ? 9 : 16

export const hearthShader = `
vec4 hearth(float dist, vec3 sun, vec3 halo, vec3 center, float light) {
    if (light > 0.5) {
        float outer = 1.0 - smoothstep(0.22, 1.0, dist);
        float mid = 1.0 - smoothstep(0.16, 0.44, dist);
        float core = 1.0 - smoothstep(0.10, 0.24, dist);
        vec3 col = mix(sun, halo, smoothstep(0.25, 0.65, dist));
        return vec4(col, max(max(0.16 * outer, 0.36 * mid), 0.86 * core));
    }
    float outer = exp(-dist * dist * 3.8);
    float mid = 1.0 - smoothstep(0.16, 0.42, dist);
    float core = 1.0 - smoothstep(0.06, 0.16, dist);
    vec3 col = mix(halo, sun, smoothstep(0.22, 0.55, dist));
    return vec4(mix(col, center, core), max(max(0.14 * outer, 0.36 * mid), 0.92 * core));
}
`
