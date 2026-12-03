import { Color, MeshBasicMaterial, SRGBColorSpace, Vector3, type Texture } from 'three';

/**
 * Light baked in Blender (blender/build_exterior.py) for two times of day. Each map stores irradiance
 * divided by its own scale and sRGB-encoded; the shader restores the level and crossfades the pair.
 * `bakedUniforms.uNight` is shared by every baked material, so one value moves the whole exterior.
 */
export const bakedUniforms = {
  uNight: { value: 0 },
  /** Overall exposure for baked surfaces, tuned by eye against the live sky and city. */
  uExposure: { value: 1.0 },
  /**
   * Shader-lit surfaces (city buildings) without a lightmap: the same sun and sky as the bake, as irradiance,
   * so they sit with the baked ground. Golden-hour values; night is a faint sky.
   */
  uSunDir: { value: new Vector3(-0.752, 0.191, 0.631) },
  uSunIrr: { value: new Color(1.25, 0.93, 0.66) },
  uSkyIrr: { value: new Color(0.26, 0.29, 0.36) },
  uNightIrr: { value: new Color(0.012, 0.014, 0.022) },
};

export interface LightmapPair {
  golden: Texture;
  /** A uniform slot: night maps may arrive after the scene first shows (src/scene/nightMaps.ts). */
  night: { value: Texture | null };
  goldenScale: number;
  nightScale: number;
}

/** glTF UV convention. The exterior's lightmap UVs are its only set (0); the room's follow its texture UVs (1). */
export function prepareLightmap(texture: Texture, channel = 0): Texture {
  texture.flipY = false;
  texture.channel = channel;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Surface detail drawn from world position, so the bake stays small and nothing needs a texture. */
export const PATTERN = { none: 0, paving: 1, stone: 2, planting: 3, render: 4, glass: 5, asphalt: 6 } as const;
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
  } else if (uPattern > 2.5 && uPattern < 3.5) {
    // Planting: clumps of light and shade.
    float m = 0.6 * bNoise(vBakedPos.xz * 0.9 + vBakedPos.y * 0.7) + 0.4 * bNoise(vBakedPos.xz * 3.7 - vBakedPos.y);
    diffuseColor.rgb *= 0.7 + 0.6 * m;
  } else if (uPattern > 5.5) {
    // Asphalt: worn patches and fine aggregate.
    diffuseColor.rgb *= (0.88 + 0.22 * bNoise(vBakedPos.xz * 0.35)) * (0.94 + 0.12 * bNoise(vBakedPos.xz * 14.0));
  } else if (uPattern > 3.5 && abs(vBakedNormal.y) < 0.5) {
    // City façades, axis-aligned walls only: 3.3 m floors from the kerb.
    vec2 p = vec2(abs(vBakedNormal.x) > 0.5 ? vBakedPos.z : vBakedPos.x, vBakedPos.y - 0.15);
    if (uPattern < 4.5) {
      // Rendered wall with punched windows, 3 m apart.
      vec2 q = p / vec2(3.0, 3.3);
      vec2 f = fract(q);
      vec2 w = fwidth(q);
      float win = smoothstep(0.2, 0.2 + w.x, f.x) * smoothstep(0.8, 0.8 - w.x, f.x) * smoothstep(0.25, 0.25 + w.y, f.y) * smoothstep(0.86, 0.86 - w.y, f.y);
      win *= 1.0 - smoothstep(0.25, 0.6, max(w.x, w.y)); // too small to draw: read as plain wall
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.06, 0.07), win * 0.92);
      bakedGloss = win * 0.35;
      float r = bHash(floor(q) + floor(vBakedPos.xz * 0.02) * 17.0);
      bakedEmit = win * step(0.8, r) * mix(vec3(1.0, 0.66, 0.36), vec3(0.85, 0.9, 1.0), step(0.96, r)) * (0.08 + 1.2 * (r - 0.8));
    } else {
      // Curtain wall: 1.5 m mullions, a spandrel at each slab, rooms lit at random after dark.
      vec2 q = p / vec2(1.5, 3.3);
      float frame = joints(q);
      float spandrel = 1.0 - step(0.16, fract(q.y));
      float tint = 0.85 + 0.3 * bHash(floor(vec2(q.x / 4.0, q.y)));
      diffuseColor.rgb *= tint * (1.0 - 0.5 * frame) * (1.0 - 0.35 * spandrel);
      bakedGloss = (1.0 - frame) * (1.0 - spandrel) * 0.5;
      float r = bHash(floor(vec2(q.x / 3.0, q.y)) + floor(vBakedPos.xz * 0.02) * 13.0);
      bakedEmit = (1.0 - frame) * (1.0 - spandrel) * step(0.78, r) * mix(vec3(1.0, 0.7, 0.42), vec3(0.8, 0.88, 1.0), step(0.92, r)) * (0.07 + 1.0 * (r - 0.78));
    }
  }
`;

/**
 * Unlit material lit only by the baked pair: albedo × mix(golden, night). Optional `glow` is added at
 * night for self-lit surfaces such as lamp heads and the crown; `pattern` adds procedural paving joints,
 * limestone coursing or mottled planting.
 */
export function bakedMaterial(
  albedo: Color,
  maps: LightmapPair | null,
  glow?: Color,
  pattern: Pattern = PATTERN.none,
  /** How much of the reflection probe shows on plain surfaces (polished stone, brass, oiled floors). */
  gloss = 0,
): MeshBasicMaterial {
  const material = new MeshBasicMaterial({ color: albedo, lightMap: maps?.golden ?? null });
  material.lightMapIntensity = Math.PI; // three divides lightmaps by π for unlit materials
  const glowColour = glow ?? new Color(0, 0, 0);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = bakedUniforms.uNight;
    shader.uniforms.uExposure = bakedUniforms.uExposure;
    shader.uniforms.uLightMapNight = maps?.night ?? { value: null };
    shader.uniforms.uScales = { value: [maps?.goldenScale ?? 1, maps?.nightScale ?? 1] };
    shader.uniforms.uSunDir = bakedUniforms.uSunDir;
    shader.uniforms.uSunIrr = bakedUniforms.uSunIrr;
    shader.uniforms.uSkyIrr = bakedUniforms.uSkyIrr;
    shader.uniforms.uNightIrr = bakedUniforms.uNightIrr;
    shader.uniforms.uGlow = { value: glowColour };
    shader.uniforms.uPattern = { value: pattern };
    shader.uniforms.uGloss = { value: gloss };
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
        uniform vec3 uSunDir;
        uniform vec3 uSunIrr;
        uniform vec3 uSkyIrr;
        uniform vec3 uNightIrr;
        uniform vec3 uGlow;
        uniform float uPattern;
        uniform float uGloss;
        varying vec3 vBakedPos;
        varying vec3 vBakedNormal;
        float bakedGloss; // set by the pattern: how much of the reflection probe shows
        vec3 bakedEmit; // set by the pattern: window light after dark
        ${patternChunk}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>\nbakedGloss = uGloss;\nbakedEmit = vec3(0.0);\n${patternFragment}`,
      )
      .replace('#include <specularmap_fragment>', '#include <specularmap_fragment>\nspecularStrength = bakedGloss;')
      // Reflect per pixel: interpolated per vertex, a big flat façade smears its reflection across the whole face.
      .replace('vec3 reflectVec = vReflect;', 'vec3 reflectVec = reflect( normalize( vBakedPos - cameraPosition ), normalize( vBakedNormal ) );')
      .replace(
        'vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );',
        `vec3 lmGolden = texture2D( lightMap, vLightMapUv ).rgb * uScales.x;
        lmGolden = mix(vec3(dot(lmGolden, vec3(0.2126, 0.7152, 0.0722))), lmGolden, 0.45); // golden light saturates pale stone toward salmon
        vec3 lmNight = texture2D( uLightMapNight, vLightMapUv ).rgb * uScales.y;
        vec4 lightMapTexel = vec4( mix( lmGolden, lmNight, uNight ) * uExposure, 1.0 );`,
      )
      .replace(
        'reflectedLight.indirectDiffuse += vec3( 1.0 );',
        `vec3 n = normalize(vBakedNormal);
        float sky = 0.55 + 0.45 * n.y;
        float street = mix(0.6, 1.0, smoothstep(0.0, 14.0, vBakedPos.y));
        vec3 golden = uSunIrr * max(dot(n, uSunDir), 0.0) + uSkyIrr * sky;
        reflectedLight.indirectDiffuse += mix(golden, uNightIrr * sky, uNight) * street * uExposure;`,
      )
      .replace('#include <opaque_fragment>', 'outgoingLight += (uGlow + bakedEmit) * uNight;\n#include <opaque_fragment>');
  };
  // Every baked material compiles to the same program; only uniforms differ.
  material.customProgramCacheKey = () => 'baked-lightmap-pair';
  return material;
}
