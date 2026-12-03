import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, Shape, ShapeGeometry, ShaderMaterial, UniformsLib, UniformsUtils, Vector3, type Mesh, type Texture } from 'three';
import { CANAL, RIVER, SITE } from '../data/building';
import { ambient } from './ambient';
import { hiddenFromProbe, reflectionUsers } from './reflections';

/** The far bank bends toward the viewer at both ends, as the river curves around the site. Matches far_bank_z in blender/city.py. */
const farBankZ = (x: number) => RIVER.farBank - RIVER.bend * (1 - Math.exp(-((x / RIVER.bendSpan) ** 2)));

/**
 * Water without a reflection pass: wave normals from a few travelling sine waves, reflecting the scene
 * probe (the real tower and skyline), a sun glint at golden hour, and warm shimmer near the hotel at night.
 * Surroundings writes these uniforms once per time-of-day change.
 */
export const waterUniforms = {
  uEnv: { value: null as Texture | null },
  uEnvAmount: { value: 0 },
  uTime: { value: 0 },
  uNight: { value: 0 },
  uSunDir: { value: new Vector3(-0.75, 0.19, 0.63).normalize() },
  uSunColor: { value: new Color('#ffb877') },
  uHorizon: { value: new Color('#e9a77c') },
  uZenith: { value: new Color('#5d7fae') },
  uDeep: { value: new Color('#3b4842') },
  uGlow: { value: new Color('#ffb46b') },
};

const vertexShader = /* glsl */ `
  #include <common>
  #include <fog_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const common = /* glsl */ `
  #include <common>
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uNight;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uDeep;
  uniform vec3 uGlow;
  uniform samplerCube uEnv;
  uniform float uEnvAmount;
  varying vec3 vWorld;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  // Each wave fades out once it is finer than a few pixels, which stops distant moiré.
  vec2 wave(vec2 p, vec2 d, float f, float a, float s) {
    float px = length(fwidth(p));
    return d * (f * a * cos(dot(d, p) * f + uTime * s)) * clamp(1.4 - f * px * 2.5, 0.0, 1.0);
  }
  // The probe capture where available, the sky gradient before the first capture.
  vec3 skyAt(vec3 r) {
    vec3 sky = mix(uHorizon, uZenith, smoothstep(0.0, 0.5, r.y));
    return mix(sky, textureCube(uEnv, r).rgb, uEnvAmount);
  }
`;

const riverFragment = /* glsl */ `
  ${common}
  void main() {
    vec2 p = vWorld.xz + vec2(-uTime * 0.5, 0.0); // the current runs along the river
    vec2 g = wave(p, normalize(vec2(1.0, 0.25)), 0.11, 0.32, 0.9)
           + wave(p, normalize(vec2(0.7, -0.6)), 0.29, 0.11, 1.3)
           + wave(p, normalize(vec2(-0.25, 1.0)), 0.77, 0.045, 2.0)
           + wave(p, normalize(vec2(0.9, 0.45)), 1.9, 0.016, 3.1)
           + wave(p, normalize(vec2(-0.8, 0.35)), 4.3, 0.007, 4.4);
    g += (vec2(noise(p * 0.6), noise(p * 0.6 + 17.0)) - 0.5) * 0.06;
    float dist = length(cameraPosition - vWorld);
    vec3 n = normalize(mix(vec3(-g.x, 1.0, -g.y), vec3(0.0, 1.0, 0.0), smoothstep(200.0, 1100.0, dist) * 0.75));
    vec3 v = normalize(cameraPosition - vWorld);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    vec3 r = reflect(-v, n);
    r.y = abs(r.y);
    float s = max(dot(r, uSunDir), 0.0);
    vec3 col = mix(uDeep, skyAt(r), 0.12 + fres * 0.8);
    col += (1.0 - uNight) * uSunColor * (pow(s, 700.0) * 26.0 + pow(s, 60.0) * 0.5);
    // After dark, broken reflections of the hotel's terrace lights and the far bank.
    float shimmer = pow(noise(vec2(vWorld.x * 0.3, vWorld.z * 2.2 + uTime * 0.7)), 7.0);
    float nearHotel = smoothstep(125.0, ${RIVER.bank.toFixed(1)}, vWorld.z)
      * smoothstep(${(SITE.x0 - 40).toFixed(1)}, ${SITE.x0.toFixed(1)}, vWorld.x)
      * smoothstep(${(SITE.x1 + 40).toFixed(1)}, ${SITE.x1.toFixed(1)}, vWorld.x);
    float farBank = smoothstep(${(RIVER.farBank - 120).toFixed(1)}, ${RIVER.farBank.toFixed(1)}, vWorld.z);
    col += uNight * uGlow * shimmer * (0.015 + 1.1 * nearHotel + 0.4 * farBank);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

const poolFragment = /* glsl */ `
  ${common}
  void main() {
    vec2 p = vWorld.xz;
    vec2 g = wave(p, normalize(vec2(1.0, 0.4)), 1.3, 0.02, 1.1) + wave(p, normalize(vec2(-0.5, 1.0)), 2.3, 0.012, 1.7);
    vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
    vec3 v = normalize(cameraPosition - vWorld);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    // Caustic-like light network on the tiled floor, seen through the water.
    float c = noise(p * 1.7 + uTime * 0.35) + noise(p * 2.9 - uTime * 0.27);
    float caustic = pow(1.0 - abs(c - 1.0), 6.0);
    vec3 dayWater = vec3(0.16, 0.52, 0.55) * (0.85 + 0.35 * caustic);
    vec3 nightWater = vec3(0.12, 0.75, 0.85) * (0.55 + 0.45 * caustic);
    vec3 col = mix(dayWater, nightWater, uNight);
    vec3 r = reflect(-v, n);
    col = mix(col, skyAt(abs(r)), fres * 0.6);
    col += (1.0 - uNight) * uSunColor * pow(max(dot(r, uSunDir), 0.0), 300.0) * 6.0;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

function waterMaterial(fragmentShader: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog]),
    vertexShader,
    fragmentShader,
    fog: true,
  });
}

/** Shared uniform objects are attached after merge, which would otherwise clone them. */
function withSharedUniforms(material: ShaderMaterial): ShaderMaterial {
  Object.assign(material.uniforms, waterUniforms);
  return material;
}

export const poolWaterMaterial = () => withSharedUniforms(waterMaterial(poolFragment));

const useReflection = (texture: Texture) => {
  waterUniforms.uEnv.value = texture;
  waterUniforms.uEnvAmount.value = 1;
};
reflectionUsers.add(useReflection);

/** The river between the near bank and the curved far bank, out to the edge of the panorama. */
function riverGeometry(): ShapeGeometry {
  const shape = new Shape();
  const xs = Array.from({ length: 113 }, (_, i) => -2800 + i * 50);
  shape.moveTo(-2800, -(RIVER.bank - 2)); // shape y is world -z once rotated flat
  shape.lineTo(2800, -(RIVER.bank - 2));
  for (const x of [...xs].reverse()) shape.lineTo(x, -(farBankZ(x) + 2));
  return new ShapeGeometry(shape);
}

/** River and canal surface. Quay walls and embankments cover its edges. */
export function River() {
  const material = useMemo(() => withSharedUniforms(waterMaterial(riverFragment)), []);
  const geometry = useMemo(riverGeometry, []);
  const river = useRef<Mesh>(null);
  const canal = useRef<Mesh>(null);
  useEffect(
    () => () => {
      material.dispose();
      geometry.dispose();
    },
    [material, geometry],
  );
  useLayoutEffect(() => {
    const meshes = [river.current, canal.current].filter((m): m is Mesh => m !== null);
    meshes.forEach((m) => hiddenFromProbe.add(m));
    return () => meshes.forEach((m) => hiddenFromProbe.delete(m));
  }, []);
  useFrame(() => {
    waterUniforms.uTime.value = ambient.time;
  });
  const canalLength = 2800;
  return (
    <group raycast={() => null}>
      <mesh ref={river} geometry={geometry} material={material} position-y={RIVER.level} rotation-x={-Math.PI / 2} raycast={() => null} />
      <mesh
        ref={canal}
        material={material}
        position={[(CANAL.x0 + CANAL.x1) / 2, RIVER.level, RIVER.bank - canalLength / 2]}
        rotation-x={-Math.PI / 2}
        raycast={() => null}
      >
        <planeGeometry args={[CANAL.x1 - CANAL.x0, canalLength]} />
      </mesh>
    </group>
  );
}
