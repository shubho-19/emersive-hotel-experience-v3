import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import {
  BackSide,
  Color,
  RepeatWrapping,
  SRGBColorSpace,
  ShaderMaterial,
  Vector3,
  type DirectionalLight,
  type FogExp2,
  type HemisphereLight,
  type Mesh,
  type Texture,
} from 'three';
import spec from '../data/building.json';
import { ambient } from './ambient';
import { eased } from './daylight';
import { bakedUniforms } from './baked';
import { nightSlot } from './nightMaps';
import { River, waterUniforms } from './Water';

/**
 * Time of day: `eased()` is 1 at golden hour and 0 at night. The sun matches the Blender bake
 * (blender/common.py, STATES): low in the west-north-west, across the river.
 */
function sunFrom(azimuthDeg: number, elevationDeg: number): Vector3 {
  const a = (azimuthDeg * Math.PI) / 180;
  const e = (elevationDeg * Math.PI) / 180;
  return new Vector3(-Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}
const SUN = sunFrom(50, 11);
const MOON = sunFrom(-30, 42);

/** Haze colour and fog density per time of day, shared with the Blender panorama so they match. */
const { golden: GOLDEN, night: NIGHT } = spec.atmosphere;
const HORIZON_GOLDEN = new Color(GOLDEN.horizon);
const HORIZON_NIGHT = new Color(NIGHT.horizon);
/** The live horizon colour, shared by the sky, the fog and the water. */
const horizon = new Color().copy(HORIZON_GOLDEN);

/** Gradient dome with a drifting cloud deck, drawn in one pass and centred on the camera. */
const skyUniforms = {
  uTime: { value: 0 },
  uDay: { value: 1 },
  uHorizon: { value: horizon },
  uSun: { value: SUN },
};
const skyMaterial = new ShaderMaterial({
  side: BackSide,
  depthWrite: false,
  fog: false,
  uniforms: skyUniforms,
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_Position = vec4(p.xy, p.w * 0.9999, p.w);
    }`,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform float uDay;
    uniform vec3 uHorizon;
    uniform vec3 uSun;
    varying vec3 vDir;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
    }
    float fbm(vec2 p) {
      float v = 0.0, a = 0.5;
      for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
      return v;
    }

    void main() {
      vec3 dir = normalize(vDir);
      float h = dir.y;
      vec3 zenith = mix(vec3(0.004, 0.007, 0.018), vec3(0.10, 0.19, 0.40), uDay);
      vec3 upper = mix(vec3(0.012, 0.016, 0.034), vec3(0.42, 0.44, 0.52), uDay);
      vec3 sky = mix(upper, zenith, smoothstep(0.12, 0.8, h));
      vec3 c = h > 0.0 ? mix(uHorizon, sky, smoothstep(0.0, 0.3, h)) : uHorizon /* below the horizon the sky is the fog colour, so the ground has no visible edge */;

      // Low golden sun: a wide warm halo and a soft disc. Gone at night.
      float toSun = max(dot(dir, uSun), 0.0);
      c += uDay * (vec3(0.55, 0.26, 0.08) * pow(toSun, 5.0) + vec3(1.2, 0.8, 0.45) * pow(toSun, 90.0) + vec3(8.0, 6.0, 3.5) * smoothstep(0.9993, 0.9997, toSun));
      // City glow low on the horizon at night.
      c += (1.0 - uDay) * vec3(0.06, 0.035, 0.025) * smoothstep(0.25, 0.0, abs(h));

      // Cloud deck: project the view ray onto a high plane, drift it slowly, thin it out toward the horizon.
      if (h > 0.0) {
        vec2 uv = dir.xz / (h + 0.08) * 1.6 + vec2(uTime * 0.012, uTime * 0.004);
        float n = fbm(uv);
        float density = smoothstep(0.46, 0.78, n) * smoothstep(0.0, 0.2, h);
        float lit = pow(toSun, 2.5);
        vec3 goldenCloud = mix(vec3(0.42, 0.34, 0.36), vec3(1.15, 0.66, 0.38), lit);
        vec3 nightCloud = vec3(0.022, 0.024, 0.036) + vec3(0.03, 0.018, 0.012) * smoothstep(0.3, 0.0, h);
        vec3 cloud = mix(nightCloud, goldenCloud, uDay);
        float streak = smoothstep(0.55, 0.8, fbm(vec2(uv.x * 0.35, uv.y * 3.0))) * smoothstep(0.22, 0.03, h);
        c = mix(c, cloud, clamp(density * 0.75 + streak * 0.4, 0.0, 1.0));
      }
      gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
    }`,
});

function Sky() {
  const ref = useRef<Mesh>(null);
  useFrame(() => {
    skyUniforms.uTime.value = ambient.time;
  });
  return (
    <mesh
      ref={ref}
      material={skyMaterial}
      frustumCulled={false}
      renderOrder={-1}
      onBeforeRender={(_r, _s, camera) => ref.current?.position.copy(camera.position)}
      raycast={() => null}
    >
      <sphereGeometry args={[10, 48, 24]} />
    </mesh>
  );
}


/**
 * Everything beyond the 3D city: a panorama rendered in Blender (blender/city.py, render_backdrop) for each
 * time of day, already hazed to match the fog. It sits on a sphere band at the distance it was rendered
 * from, so it keeps a little parallax as the camera orbits.
 */
const B = spec.backdrop;
const backdropUniforms = { uGolden: { value: null as unknown }, uNight: { value: null as unknown }, uDay: { value: 1 } };
const backdropMaterial = new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  fog: false,
  side: BackSide,
  uniforms: backdropUniforms,
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D uGolden;
    uniform sampler2D uNight;
    uniform float uDay;
    varying vec2 vUv;
    void main() {
      // The Blender panorama runs the other way round from three's sphere UVs: u = 0.25 - u. No fract():
      // the texture repeats, and a wrapped coordinate jumps, which samples the blurriest mip along a seam line.
      vec2 uv = vec2(0.25 - vUv.x, vUv.y);
      vec4 g = texture2D(uGolden, uv);
      vec4 n = texture2D(uNight, uv);
      gl_FragColor = mix(n, g, uDay);
      #include <colorspace_fragment>
    }`,
});

function prepareBackdrop(t: Texture) {
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping;
  t.anisotropy = 4;
}
// The night panorama arrives with the night lightmaps.
backdropUniforms.uNight = nightSlot(`${import.meta.env.BASE_URL}backdrop/night.webp`, prepareBackdrop);

function Backdrop() {
  const golden = useTexture(`${import.meta.env.BASE_URL}backdrop/golden.webp`);
  useMemo(() => {
    prepareBackdrop(golden);
    backdropUniforms.uGolden.value = golden;
  }, [golden]);
  const top = ((90 - B.latMax) * Math.PI) / 180;
  const span = ((B.latMax - B.latMin) * Math.PI) / 180;
  return (
    <mesh material={backdropMaterial} position-y={B.height} renderOrder={-0.5} frustumCulled={false} raycast={() => null}>
      <sphereGeometry args={[B.radius, 256, 24, 0, Math.PI * 2, top, span]} />
    </mesh>
  );
}

/** Colours and intensities at night (0) and at golden hour (1), blended by the time-of-day value. */
const TIMES = {
  horizon: [HORIZON_NIGHT, HORIZON_GOLDEN],
  zenith: [new Color('#0a1020'), new Color('#5d7fae')],
  hemiSky: [new Color('#25304a'), new Color('#b8c2d8')],
  hemiGround: [new Color('#0d0c0c'), new Color('#6a5644')],
  hemiIntensity: [0.35, 0.8],
  sun: [new Color('#9fb4ff'), new Color('#ffbe86')],
  sunIntensity: [0.12, 2.6],
  deep: [new Color('#05080b'), new Color('#33433f')],
  sunColour: [new Color('#9fb4ff'), new Color('#ffb877')],
  fog: [NIGHT.fog, GOLDEN.fog],
} as const;
const lerp = (pair: readonly [number, number], t: number) => pair[0] + (pair[1] - pair[0]) * t;

/** Sky, fog, river, the distant panorama, and the live lights for glass, water and foliage. */
export function Surroundings() {
  const fog = useThree((s) => s.scene.fog) as FogExp2 | null;
  const hemi = useRef<HemisphereLight>(null);
  const sun = useRef<DirectionalLight>(null);
  const applied = useRef(-1);

  // One place applies the time of day to everything outside the baked lightmaps.
  useFrame(() => {
    const t = eased();
    if (t === applied.current) return;
    applied.current = t;
    horizon.lerpColors(...TIMES.horizon, t);
    if (fog) {
      fog.color.copy(horizon);
      fog.density = lerp(TIMES.fog, t);
    }
    skyUniforms.uDay.value = t;
    backdropUniforms.uDay.value = t;
    bakedUniforms.uNight.value = 1 - t;
    waterUniforms.uNight.value = 1 - t;
    waterUniforms.uHorizon.value.copy(horizon);
    waterUniforms.uZenith.value.lerpColors(...TIMES.zenith, t);
    waterUniforms.uDeep.value.lerpColors(...TIMES.deep, t);
    waterUniforms.uSunColor.value.lerpColors(...TIMES.sunColour, t);
    waterUniforms.uSunDir.value.lerpVectors(MOON, SUN, t).normalize();
    if (hemi.current) {
      hemi.current.color.lerpColors(...TIMES.hemiSky, t);
      hemi.current.groundColor.lerpColors(...TIMES.hemiGround, t);
      hemi.current.intensity = lerp(TIMES.hemiIntensity, t);
    }
    if (sun.current) {
      sun.current.color.lerpColors(...TIMES.sun, t);
      sun.current.intensity = lerp(TIMES.sunIntensity, t);
      sun.current.position.lerpVectors(MOON, SUN, t).normalize().multiplyScalar(400);
    }
  }, -1);

  useEffect(() => () => backdropMaterial.dispose(), []);

  return (
    <>
      <fogExp2 attach="fog" args={[HORIZON_GOLDEN, GOLDEN.fog]} />
      <Sky />
      <Backdrop />
      <hemisphereLight ref={hemi} args={['#b8c2d8', '#6a5644', 0.8]} />
      <directionalLight ref={sun} position={SUN.clone().multiplyScalar(400)} intensity={2.6} color="#ffbe86" />
      <River />
    </>
  );
}
