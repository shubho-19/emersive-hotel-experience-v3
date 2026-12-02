import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import {
  BackSide,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  IcosahedronGeometry,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
  ShaderMaterial,
  Vector3,
  type DirectionalLight,
  type FogExp2,
  type HemisphereLight,
  type InstancedMesh,
  type Mesh,
} from 'three';
import { AVENUE, CANAL, RIVER, SITE } from '../data/building';
import { writeInstances, type InstanceTransform } from './instancing';
import { ambient } from './ambient';
import { eased } from './daylight';
import { bakedUniforms } from './baked';
import { River, waterUniforms } from './Water';
import { Boats } from './Boats';
import { ROAD_LENGTH, Traffic } from './Traffic';

/**
 * Time of day: `eased()` is 1 at golden hour and 0 at night. The sun matches the Blender bake
 * (build_exterior.py, STATES): low in the west-north-west, across the river.
 */
function sunFrom(azimuthDeg: number, elevationDeg: number): Vector3 {
  const a = (azimuthDeg * Math.PI) / 180;
  const e = (elevationDeg * Math.PI) / 180;
  return new Vector3(-Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}
const SUN = sunFrom(50, 11);
const MOON = sunFrom(-30, 42);

/** Haze colour at golden hour and at night. The sky's horizon uses it too, so distant towers dissolve. */
const HORIZON_GOLDEN = new Color('#d9a585');
const HORIZON_NIGHT = new Color('#2a2834');
/** The live horizon colour, shared by the sky, the haze ring, the fog and the water. */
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
      vec3 below = mix(vec3(0.010, 0.010, 0.014), vec3(0.30, 0.24, 0.20), uDay);
      vec3 sky = mix(upper, zenith, smoothstep(0.12, 0.8, h));
      vec3 c = h > 0.0 ? mix(uHorizon, sky, smoothstep(0.0, 0.3, h)) : mix(uHorizon, below, smoothstep(0.06, 0.4, -h));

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
 * A soft haze wall around the camera. Anything beyond it is veiled toward the horizon colour,
 * which layers depth into the skyline more cheaply than volumetric fog.
 */
const hazeMaterial = new ShaderMaterial({
  side: BackSide,
  transparent: true,
  depthWrite: false,
  fog: false,
  uniforms: { uColor: { value: horizon } },
  vertexShader: /* glsl */ `
    varying float vY;
    void main() {
      vY = uv.y;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uColor;
    varying float vY;
    void main() {
      float a = 0.5 * (1.0 - smoothstep(0.0, 1.0, vY));
      gl_FragColor = vec4(uColor, a);
      #include <colorspace_fragment>
    }`,
});

function Haze() {
  const ref = useRef<Mesh>(null);
  return (
    <mesh
      ref={ref}
      material={hazeMaterial}
      frustumCulled={false}
      renderOrder={1}
      onBeforeRender={(_r, _s, camera) => ref.current?.position.set(camera.position.x, 0, camera.position.z)}
      raycast={() => null}
    >
      <cylinderGeometry args={[900, 900, 240, 48, 1, true]} onUpdate={(g) => g.translate(0, 120, 0)} />
    </mesh>
  );
}

/** Deterministic 0..1 noise. */
function rand(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/** The far bank bends toward the viewer at both ends, as the river curves around the site. */
export const farBankZ = (x: number) => RIVER.farBank - 0.00009 * x * x;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const CANAL_MID = (CANAL.x0 + CANAL.x1) / 2;
const clearOfSite = (x: number, z: number, margin: number) =>
  x > SITE.x0 - margin && x < SITE.x1 + margin && z > SITE.z0 - margin && z < RIVER.bank + margin;

/**
 * The city: a hazy skyline across the river, low-rise blocks inland that rise further out, and only a
 * few villas along the near bank, so the water and the hotel stay the subject.
 */
const buildings: InstanceTransform[] = (() => {
  const out: InstanceTransform[] = [];
  const add = (x: number, z: number, hx: number, hz: number, h: number) =>
    out.push({ position: [x, 0, z], rotationY: (rand(x * 0.13 + z) - 0.5) * 0.12, scale: [hx * 2, h, hz * 2] });

  // Inland, beyond the avenue.
  for (let gx = -1150; gx <= 1150; gx += 42) {
    for (let gz = AVENUE.z - 34; gz >= -1150; gz -= 42) {
      const seed = gx * 0.37 + gz * 1.91;
      const x = gx + (rand(seed) - 0.5) * 10;
      const z = gz + (rand(seed + 1) - 0.5) * 10;
      if (Math.abs(x - CANAL_MID) < 34 || rand(seed + 7) < 0.22) continue;
      const r = Math.hypot(x, z);
      const tall = rand(seed + 2);
      const landmark = r > 420 && tall > 0.975;
      const h = landmark ? 95 + rand(seed + 5) * 60 : 7 + tall ** 2.6 * (14 + 60 * smoothstep(150, 700, r));
      add(x, z, 7 + rand(seed + 3) * 9, 7 + rand(seed + 4) * 9, h);
    }
  }
  // Across the river: a denser skyline with clusters of towers.
  for (let gx = -1500; gx <= 1500; gx += 46) {
    for (let gz = 0; gz <= 1000; gz += 46) {
      const seed = gx * 1.13 + gz * 0.71 + 99;
      const x = gx + (rand(seed) - 0.5) * 14;
      const z = farBankZ(x) + 70 + gz + (rand(seed + 1) - 0.5) * 14;
      if (rand(seed + 7) < 0.15) continue;
      const tall = rand(seed + 2);
      const tower = tall > 0.86;
      const h = tower ? 70 + rand(seed + 5) * 120 : 12 + tall ** 2 * 46;
      add(x, z, tower ? 9 + rand(seed + 3) * 6 : 9 + rand(seed + 3) * 10, tower ? 9 + rand(seed + 4) * 6 : 9 + rand(seed + 4) * 10, h);
    }
  }
  // A few low villas along the near bank, either side of the hotel grounds.
  for (let x = -1100; x <= 1100; x += 38) {
    for (const z of [10, 48]) {
      const seed = x * 3.7 + z;
      if (Math.abs(x - CANAL_MID) < 30 || clearOfSite(x, z, 30) || rand(seed) < 0.45) continue;
      add(x + (rand(seed + 1) - 0.5) * 8, z, 6 + rand(seed + 2) * 5, 6 + rand(seed + 3) * 5, 6 + rand(seed + 4) * 9);
    }
  }
  return out;
})();

const cityUniforms = { uDay: { value: 1 } };

/** Lit and unlit windows drawn procedurally from world position: no textures to load or licence. */
function cityMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, metalness: 0.05 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uDay = cityUniforms.uDay;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCityPos;\nvarying vec3 vCityNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        mat4 cityModel = modelMatrix;
        #ifdef USE_INSTANCING
          cityModel = modelMatrix * instanceMatrix;
        #endif
        vCityPos = (cityModel * vec4(transformed, 1.0)).xyz;
        vCityNormal = normalize(mat3(cityModel) * normal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uDay;\nvarying vec3 vCityPos;\nvarying vec3 vCityNormal;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float side = step(abs(vCityNormal.y), 0.5);
        float u = abs(vCityNormal.x) > 0.5 ? vCityPos.z : vCityPos.x;
        vec2 cell = vec2(u / 3.4, vCityPos.y / 3.3);
        vec2 f = fract(cell);
        float pane = step(0.16, f.x) * step(f.x, 0.84) * step(0.22, f.y) * step(f.y, 0.82);
        float rnd = fract(sin(dot(floor(cell), vec2(12.9898, 78.233)) + floor(vCityPos.x * 0.02) * 7.0) * 43758.5453);
        float lit = step(0.72, rnd) * step(3.0, vCityPos.y);
        vec3 warm = mix(vec3(1.0, 0.62, 0.32), vec3(0.85, 0.88, 1.0), step(0.95, rnd)) * (0.12 + (rnd - 0.72) * 0.9);
        totalEmissiveRadiance += (1.0 - uDay) * side * pane * (lit * warm + (1.0 - lit) * vec3(0.008, 0.011, 0.02));
        diffuseColor.rgb *= 1.0 - side * pane * mix(0.75, 0.5, uDay);`,
      );
  };
  return material;
}

function City() {
  const ref = useRef<InstancedMesh>(null);
  const material = useMemo(cityMaterial, []);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    writeInstances(mesh, buildings);
    const c = new Color();
    buildings.forEach((b, i) => mesh.setColorAt(i, c.set(FACADE_TONES[Math.floor(rand(b.position[0] * 0.31 + b.position[2] * 0.17) * FACADE_TONES.length)]!)));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return () => material.dispose();
  }, [material]);
  useFrame(() => {
    material.color.setScalar(0.12 + 0.88 * cityUniforms.uDay.value);
  });
  return (
    <instancedMesh ref={ref} args={[undefined, material, buildings.length]} raycast={() => null}>
      {/* Base at y = 0 so the instance scale is the building height. */}
      <boxGeometry args={[1, 1, 1]} onUpdate={(g) => g.translate(0, 0.5, 0)} />
    </instancedMesh>
  );
}
/** Façade tones across the city: pale render, warm stone, concrete greys and a few blue-glass towers. */
const FACADE_TONES = ['#d8d0c2', '#c9bba5', '#b5ada2', '#9c9a96', '#e6e1d8', '#8d98a3', '#a9a092', '#7f8a94'];

/** Rain trees along both banks, the avenue and inland parks: one draw call. */
const trees: (InstanceTransform & { tone: number })[] = (() => {
  const out: (InstanceTransform & { tone: number })[] = [];
  const add = (x: number, z: number, s: number, seed: number) =>
    out.push({ position: [x, s * 0.9, z], rotationY: rand(seed) * 6, scale: [s, s * 0.75, s], tone: rand(seed + 9) });
  for (let x = -1500; x <= 1500; x += 8) {
    for (let row = 0; row < 3; row++) {
      const seed = x * 0.7 + row * 13;
      if (rand(seed) < 0.25) continue;
      add(x + (rand(seed + 1) - 0.5) * 6, farBankZ(x) + 8 + row * 14 + rand(seed + 2) * 8, 4 + rand(seed + 3) * 3, seed);
    }
  }
  for (let x = -1100; x <= 1100; x += 14) {
    for (const side of [-1, 1]) {
      const z = AVENUE.z + side * (AVENUE.halfWidth + 4);
      if (Math.abs(x - CANAL_MID) < 16 || (side === 1 && x > SITE.x0 - 4 && x < SITE.x1 + 4)) continue;
      add(x, z, 3 + rand(x + side) * 1.2, x * 1.3 + side);
    }
  }
  for (let x = -1100; x <= 1100; x += 11) {
    const seed = x * 2.3;
    const z = RIVER.bank - 8 - rand(seed) * 30;
    if (Math.abs(x - CANAL_MID) < 16 || clearOfSite(x, z, 6) || rand(seed + 1) < 0.35) continue;
    add(x, z, 3.5 + rand(seed + 2) * 2.5, seed);
  }
  return out;
})();

function Trees() {
  const ref = useRef<InstancedMesh>(null);
  const geometry = useMemo(() => new IcosahedronGeometry(1, 1), []);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    writeInstances(mesh, trees);
    const dark = new Color('#3c5229');
    const light = new Color('#6b7d3c');
    const c = new Color();
    trees.forEach((t, i) => mesh.setColorAt(i, c.lerpColors(dark, light, t.tone)));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return () => geometry.dispose();
  }, [geometry]);
  return (
    <instancedMesh ref={ref} args={[geometry, undefined, trees.length]} raycast={() => null}>
      <meshStandardMaterial roughness={0.95} flatShading />
    </instancedMesh>
  );
}

/** Ground on both banks with the river and canal cut out, plus the vertical embankments. */
function groundGeometries() {
  const far = new Shape();
  const xs = Array.from({ length: 65 }, (_, i) => -1600 + i * 50);
  far.moveTo(-1600, -1700);
  xs.forEach((x) => far.lineTo(x, -farBankZ(x)));
  far.lineTo(1600, -1700);
  const farGeometry = new ShapeGeometry(far);

  // Vertical embankment strips: [x0, z0, x1, z1] segments along the far bank and the near bank outside the site.
  const segments: [number, number, number, number][] = [];
  xs.slice(1).forEach((x, i) => segments.push([xs[i]!, farBankZ(xs[i]!), x, farBankZ(x)]));
  segments.push([-1600, RIVER.bank, CANAL.x0, RIVER.bank], [SITE.x1, RIVER.bank, 1600, RIVER.bank]);
  segments.push([CANAL.x0, -1600, CANAL.x0, RIVER.bank], [CANAL.x1, -1600, CANAL.x1, SITE.z0]);
  const positions: number[] = [];
  for (const [x0, z0, x1, z1] of segments) {
    const top = 0;
    const bottom = RIVER.level - 0.6;
    positions.push(x0, top, z0, x1, top, z1, x1, bottom, z1, x0, top, z0, x1, bottom, z1, x0, bottom, z0);
  }
  const banks = new BufferGeometry();
  banks.setAttribute('position', new Float32BufferAttribute(positions, 3));
  banks.computeVertexNormals();
  return { farGeometry, banks };
}

const groundMaterial = new MeshStandardMaterial({ color: '#8a7f6e', roughness: 1 });
// Break the city ground into parkland, paved plots and worn patches from world position.
groundMaterial.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(transformed, 1.0)).xz;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec2 vGround;
      float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float gNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(gHash(i), gHash(i + vec2(1, 0)), u.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), u.x), u.y);
      }`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float park = smoothstep(0.55, 0.7, gNoise(vGround / 70.0));
      float worn = gNoise(vGround / 9.0) * 0.5 + gNoise(vGround / 2.5) * 0.5;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.75, 0.42), park);
      diffuseColor.rgb *= 0.82 + 0.3 * worn;`,
    );
};
const bankMaterial = new MeshStandardMaterial({ color: '#6e675c', roughness: 0.9, side: 2 });
const roadMaterial = new MeshStandardMaterial({ color: '#3a3b3d', roughness: 0.75, metalness: 0.1 });
const lampMaterial = new MeshBasicMaterial({ color: '#ffc98f' });

function Ground() {
  const { farGeometry, banks } = useMemo(groundGeometries, []);
  useLayoutEffect(
    () => () => {
      farGeometry.dispose();
      banks.dispose();
    },
    [farGeometry, banks],
  );
  const nearDepth = RIVER.bank + 1600;
  const westWidth = CANAL.x0 + 1600;
  const eastWidth = 1600 - CANAL.x1;
  return (
    <group raycast={() => null}>
      <mesh geometry={farGeometry} material={groundMaterial} rotation-x={-Math.PI / 2} raycast={() => null} />
      <mesh material={groundMaterial} rotation-x={-Math.PI / 2} position={[-1600 + westWidth / 2, 0, RIVER.bank - nearDepth / 2]} raycast={() => null}>
        <planeGeometry args={[westWidth, nearDepth]} />
      </mesh>
      <mesh material={groundMaterial} rotation-x={-Math.PI / 2} position={[CANAL.x1 + eastWidth / 2, 0, RIVER.bank - nearDepth / 2]} raycast={() => null}>
        <planeGeometry args={[eastWidth, nearDepth]} />
      </mesh>
      <mesh geometry={banks} material={bankMaterial} raycast={() => null} />
      {/* The avenue, and its bridge over the canal. */}
      <mesh material={roadMaterial} position={[0, 0.03, AVENUE.z]} raycast={() => null}>
        <boxGeometry args={[ROAD_LENGTH, 0.04, AVENUE.halfWidth * 2]} />
      </mesh>
      <mesh material={bankMaterial} position={[CANAL_MID, -0.3, AVENUE.z]} raycast={() => null}>
        <boxGeometry args={[CANAL.x1 - CANAL.x0 + 2, 0.62, AVENUE.halfWidth * 2 + 4]} />
      </mesh>
    </group>
  );
}

/** Warm street lamps along both pavements of the avenue. Heads only: the poles vanish at this scale. */
const LAMP_SPACING = 30;
const lamps: InstanceTransform[] = [];
for (let s = -ROAD_LENGTH / 2; s <= ROAD_LENGTH / 2; s += LAMP_SPACING) {
  for (const side of [-1, 1]) lamps.push({ position: [s, 7, AVENUE.z + side * (AVENUE.halfWidth + 1)] });
}

function StreetLamps() {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    if (ref.current) writeInstances(ref.current, lamps);
  }, []);
  return (
    <instancedMesh ref={ref} args={[undefined, lampMaterial, lamps.length]} raycast={() => null}>
      <sphereGeometry args={[0.3, 8, 6]} />
    </instancedMesh>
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
  lamp: [new Color('#ffc98f'), new Color('#7c7368')],
  ground: [new Color('#24221f'), new Color('#8a7f6e')],
  bank: [new Color('#1c1a18'), new Color('#6e675c')],
  road: [new Color('#141516'), new Color('#3a3b3d')],
  deep: [new Color('#05080b'), new Color('#3b4842')],
  sunColour: [new Color('#9fb4ff'), new Color('#ffb877')],
  fog: [0.0008, 0.0009],
} as const;
const lerp = (pair: readonly [number, number], t: number) => pair[0] + (pair[1] - pair[0]) * t;

/** Sky, haze, river, banks, city, avenue with traffic, boats, and the live lights for moving things. */
export function Surroundings({ day }: { day: boolean }) {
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
    cityUniforms.uDay.value = t;
    bakedUniforms.uNight.value = 1 - t;
    waterUniforms.uNight.value = 1 - t;
    waterUniforms.uHorizon.value.copy(horizon);
    waterUniforms.uZenith.value.lerpColors(...TIMES.zenith, t);
    waterUniforms.uDeep.value.lerpColors(...TIMES.deep, t);
    waterUniforms.uSunColor.value.lerpColors(...TIMES.sunColour, t);
    waterUniforms.uSunDir.value.lerpVectors(MOON, SUN, t).normalize();
    lampMaterial.color.lerpColors(...TIMES.lamp, t);
    groundMaterial.color.lerpColors(...TIMES.ground, t);
    bankMaterial.color.lerpColors(...TIMES.bank, t);
    roadMaterial.color.lerpColors(...TIMES.road, t);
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

  return (
    <>
      <fogExp2 attach="fog" args={[HORIZON_GOLDEN, 0.0009]} />
      <Sky />
      <Haze />
      <hemisphereLight ref={hemi} args={['#b8c2d8', '#6a5644', 0.8]} />
      <directionalLight ref={sun} position={SUN.clone().multiplyScalar(400)} intensity={2.6} color="#ffbe86" />
      {/* Reflections are captured once per time of day; switching remounts and recaptures. */}
      {day ? <GoldenEnvironment key="golden" /> : <NightEnvironment key="night" />}
      <River />
      <Ground />
      <City />
      <Trees />
      <StreetLamps />
      <Traffic />
      <Boats />
    </>
  );
}

/** Golden-hour reflections: a warm low sun across the river and a blue upper sky. */
function GoldenEnvironment() {
  return (
    <Environment frames={1} resolution={128}>
      <color attach="background" args={['#9b929a']} />
      <Lightformer form="rect" intensity={1.0} color="#9fb3d3" position={[0, 50, 0]} rotation-x={Math.PI / 2} scale={[200, 200, 1]} />
      <Lightformer
        form="rect"
        intensity={3.2}
        color="#ffb071"
        position={SUN.clone().multiplyScalar(60).setY(6)}
        onUpdate={(self) => self.lookAt(0, 6, 0)}
        scale={[150, 14, 1]}
      />
      <Lightformer form="circle" intensity={8} color="#ffd2a1" position={SUN.clone().multiplyScalar(60)} scale={[10, 10, 1]} onUpdate={(self) => self.lookAt(0, 0, 0)} />
      <Lightformer form="rect" intensity={0.5} color="#c99f86" position={[60, 6, -40]} rotation-y={-Math.PI / 2} scale={[160, 12, 1]} />
    </Environment>
  );
}

/** Night reflections: dark sky with a warm city glow along the horizon. */
function NightEnvironment() {
  return (
    <Environment frames={1} resolution={128}>
      <color attach="background" args={['#070a12']} />
      <Lightformer form="rect" intensity={0.25} color="#33415f" position={[0, 50, 0]} rotation-x={Math.PI / 2} scale={[200, 200, 1]} />
      {[0, Math.PI / 2, Math.PI, -Math.PI / 2].map((a) => (
        <Lightformer
          key={a}
          form="rect"
          intensity={0.7}
          color="#ff9f5a"
          position={[Math.sin(a) * 60, 3, Math.cos(a) * 60]}
          onUpdate={(self) => self.lookAt(0, 3, 0)}
          scale={[160, 5, 1]}
        />
      ))}
    </Environment>
  );
}
