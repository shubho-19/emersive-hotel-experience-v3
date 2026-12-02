import { Color, MeshBasicMaterial, SRGBColorSpace, type Texture } from 'three';

/**
 * Light baked in Blender (blender/build_exterior.py) for two times of day. Each map stores irradiance
 * divided by its own scale and sRGB-encoded; the shader restores the level and crossfades the pair.
 * `bakedUniforms.uNight` is shared by every baked material, so one value moves the whole exterior.
 */
export const bakedUniforms = {
  uNight: { value: 0 },
  /** Overall exposure for baked surfaces, tuned by eye against the live sky and city. */
  uExposure: { value: 1.0 },
};

export interface LightmapPair {
  golden: Texture;
  night: Texture;
  goldenScale: number;
  nightScale: number;
}

/** glTF UV convention; the lightmap UVs are the model's only UV set. */
export function prepareLightmap(texture: Texture): Texture {
  texture.flipY = false;
  texture.channel = 0;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Surface detail drawn from world position, so the bake stays small and nothing needs a texture. */
export const PATTERN = { none: 0, paving: 1, stone: 2, planting: 3 } as const;
export type Pattern = (typeof PATTERN)[keyof typeof PATTERN];

const patternChunk = /* glsl */ `
  float bHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float bNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(bHash(i), bHash(i + vec2(1, 0)), u.x), mix(bHash(i + vec2(0, 1)), bHash(i + vec2(1, 1)), u.x), u.y);
  }
  // 1 on a joint line, 0 inside a panel; antialiased, and faded out where joints get too fine to draw.
  float joints(vec2 q) {
    vec2 f = fract(q);
    vec2 w = max(fwidth(q), vec2(1e-4));
    vec2 d = min(f, 1.0 - f) / w;
    float line = 1.0 - smoothstep(0.4, 1.4, min(d.x, d.y));
    return line * (1.0 - smoothstep(0.08, 0.3, max(w.x, w.y)));
  }
`;

const patternFragment = /* glsl */ `
  if (uPattern > 0.5 && uPattern < 1.5) {
    // Honed stone paving: 90 cm squares, each a slightly different tone.
    vec2 q = vBakedPos.xz / 0.9;
    diffuseColor.rgb *= (0.92 + 0.13 * bHash(floor(q))) * (1.0 - 0.3 * joints(q));
  } else if (uPattern > 1.5 && uPattern < 2.5) {
    // Limestone cladding: 1.5 m x 0.75 m panels in a running bond, with faint veining.
    vec3 n = abs(vBakedNormal);
    vec2 p = n.y > 0.6 ? vBakedPos.xz : vec2(n.x > 0.5 ? vBakedPos.z : vBakedPos.x, vBakedPos.y);
    vec2 q = p / vec2(1.5, 0.75);
    q.x += 0.5 * mod(floor(q.y), 2.0);
    float tone = 0.94 + 0.09 * bHash(floor(q)) + 0.05 * (bNoise(p * vec2(0.8, 4.0)) - 0.5);
    diffuseColor.rgb *= tone * (1.0 - 0.16 * joints(q));
  } else if (uPattern > 2.5) {
    // Planting: clumps of light and shade.
    float m = 0.6 * bNoise(vBakedPos.xz * 0.9 + vBakedPos.y * 0.7) + 0.4 * bNoise(vBakedPos.xz * 3.7 - vBakedPos.y);
    diffuseColor.rgb *= 0.7 + 0.6 * m;
  }
`;

/**
 * Unlit material lit only by the baked pair: albedo × mix(golden, night). Optional `glow` is added at
 * night for self-lit surfaces such as lamp heads and the crown; `pattern` adds procedural paving joints,
 * limestone coursing or mottled planting.
 */
export function bakedMaterial(
  albedo: Color,
  maps: LightmapPair,
  glow?: Color,
  pattern: Pattern = PATTERN.none,
): MeshBasicMaterial {
  const material = new MeshBasicMaterial({ color: albedo, lightMap: maps.golden });
  material.lightMapIntensity = Math.PI; // three divides lightmaps by π for unlit materials
  const glowColour = glow ?? new Color(0, 0, 0);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = bakedUniforms.uNight;
    shader.uniforms.uExposure = bakedUniforms.uExposure;
    shader.uniforms.uLightMapNight = { value: maps.night };
    shader.uniforms.uScales = { value: [maps.goldenScale, maps.nightScale] };
    shader.uniforms.uGlow = { value: glowColour };
    shader.uniforms.uPattern = { value: pattern };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBakedPos;\nvarying vec3 vBakedNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        mat4 bakedModel = modelMatrix;
        #ifdef USE_INSTANCING
          bakedModel = modelMatrix * instanceMatrix;
        #endif
        vBakedPos = (bakedModel * vec4(transformed, 1.0)).xyz;
        vBakedNormal = normalize(mat3(bakedModel) * normal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNight;
        uniform float uExposure;
        uniform sampler2D uLightMapNight;
        uniform vec2 uScales;
        uniform vec3 uGlow;
        uniform float uPattern;
        varying vec3 vBakedPos;
        varying vec3 vBakedNormal;
        ${patternChunk}`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${patternFragment}`)
      .replace(
        'vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );',
        `vec3 lmGolden = texture2D( lightMap, vLightMapUv ).rgb * uScales.x;
        vec3 lmNight = texture2D( uLightMapNight, vLightMapUv ).rgb * uScales.y;
        vec4 lightMapTexel = vec4( mix( lmGolden, lmNight, uNight ) * uExposure, 1.0 );`,
      )
      .replace('#include <opaque_fragment>', 'outgoingLight += uGlow * uNight;\n#include <opaque_fragment>');
  };
  // Every baked material compiles to the same program; only uniforms differ.
  material.customProgramCacheKey = () => 'baked-lightmap-pair';
  return material;
}
