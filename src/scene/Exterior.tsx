import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import {
  BufferAttribute,
  Color,
  DoubleSide,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  MixOperation,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type BufferGeometry,
  type InstancedMesh,
  type Material,
  type MeshBasicMaterial,
  type Object3D,
  type Texture,
} from 'three';
import { BAYS, type Bay } from '../data/building';
import lightmaps from '../data/exterior-lightmaps.json';
import treePlacements from '../data/trees.json';
import { lowDetail } from '../lib/webgl';
import { PATTERN, bakedMaterial, prepareLightmap, type LightmapPair, type Pattern } from './baked';
import { eased } from './daylight';
import { reflectionUsers } from './reflections';
import { nightSlot } from './nightMaps';
import { poolWaterMaterial } from './Water';

/**
 * Everything built and lit in Blender (blender/build_exterior.py): the hotel site, one balcony-bay module
 * instanced across the façades, the surrounding city, and three tree types. Light comes from two baked
 * maps per surface (golden hour and night); only glass, water and foliage are lit at runtime.
 */
const BASE = import.meta.env.BASE_URL;
const MODEL = `${BASE}models/exterior.glb`;
const FOLIAGE = `${BASE}textures/foliage.webp`;
const low = lowDetail();
/** Sizes are listed largest first; the first view uses the second-smallest (the smallest on low-detail devices). */
const size = (kind: keyof typeof lightmaps.sizes) => {
  const sizes: number[] = lightmaps.sizes[kind];
  return sizes[sizes.length - (low ? 1 : 2)];
};
/** The hotel grounds are seen closest: on capable devices a full-size bake replaces the first one once the scene shows. */
const SITE_HD = !low && lightmaps.sizes.site.length > 2 ? lightmaps.sizes.site[0] : null;
const map = (name: string) => `${BASE}lightmaps/${name}.webp`;
/** Golden-hour maps load with the scene; night maps follow once it is showing (nightMaps.ts). */
const LIGHTMAPS = [
  map(`site_golden_${size('site')}`),
  map(`module_river_golden_${size('module')}`),
  map(`module_city_golden_${size('module')}`),
  map(`city_golden_${size('city')}`),
];
const night = (name: string) => nightSlot(map(name), (t) => prepareLightmap(t));
const NIGHT = {
  site: night(`site_night_${SITE_HD ?? size('site')}`), // night loads after the first view anyway: full size on desktop
  river: night(`module_river_night_${size('module')}`),
  city: night(`module_city_night_${size('module')}`),
  district: night(`city_night_${size('city')}`),
};

/** Warm light from lamp heads and the louvred crown, added at night on top of their baked light. */
const GLOW: Record<string, Color> = {
  lamp: new Color('#ffcf94').multiplyScalar(2.2),
  crown_glow: new Color('#ffbf7a').multiplyScalar(0.9),
};

const PATTERNS: Record<string, Pattern> = {
  paving: PATTERN.paving,
  stone: PATTERN.stone,
  stone_dark: PATTERN.stone,
  grass: PATTERN.planting,
  hedge: PATTERN.planting,
  render_white: PATTERN.render,
  render_warm: PATTERN.render,
  glass_city: PATTERN.glass,
  glass_blue: PATTERN.glass,
  asphalt: PATTERN.asphalt,
};

function useExteriorAssets() {
  const { nodes } = useGLTF(MODEL) as unknown as { nodes: Record<string, Object3D> };
  const textures = useTexture(LIGHTMAPS);
  const pairs = useMemo(() => {
    const [sg, rg, cg, dg] = textures.map((t) => prepareLightmap(t));
    const s = lightmaps.scales;
    const pair = (golden: Texture, night: LightmapPair['night'], goldenScale: number, nightScale: number): LightmapPair => ({
      golden,
      night,
      goldenScale,
      nightScale,
    });
    return {
      site: pair(sg!, NIGHT.site, s.site_golden, s.site_night),
      river: pair(rg!, NIGHT.river, s.module_river_golden, s.module_river_night),
      city: pair(cg!, NIGHT.city, s.module_city_golden, s.module_city_night),
      district: pair(dg!, NIGHT.district, s.city_golden, s.city_night),
    };
  }, [textures]);
  return { nodes, pairs };
}

/**
 * Meshes under a glTF node, with the node transform baked into float geometry. A multi-material
 * Blender mesh arrives as a group of single-material meshes, and meshopt quantisation moves each
 * mesh's scale and offset onto its node; instancing needs them in the vertices instead.
 */
export function meshesOf(node: Object3D | undefined): Mesh[] {
  const out: Mesh[] = [];
  node?.updateWorldMatrix(true, true);
  node?.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const geometry = o.geometry.clone();
    for (const name of ['position', 'normal']) {
      const a = geometry.getAttribute(name);
      if (!a) continue;
      const floats = new Float32Array(a.count * 3);
      for (let i = 0; i < a.count; i++) floats.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
      geometry.setAttribute(name, new BufferAttribute(floats, 3));
    }
    geometry.applyMatrix4(o.matrixWorld);
    out.push(new Mesh(geometry, o.material));
  });
  return out;
}

const materialName = (mesh: Mesh) => (mesh.material as Material).name;
const albedo = (mesh: Mesh) => (mesh.material as MeshStandardMaterial).color.clone();

/** Baked material for a glTF mesh (shader-lit when it has no lightmap); window patterns also reflect the scene probe. */
function baked(mesh: Mesh, pair: LightmapPair | null): MeshBasicMaterial {
  const name = materialName(mesh);
  const pattern = PATTERNS[name];
  const material = bakedMaterial(albedo(mesh), pair, GLOW[name], pattern);
  if (pattern === PATTERN.render || pattern === PATTERN.glass) {
    material.combine = MixOperation;
    material.reflectivity = 1;
    const use = (texture: Texture) => {
      material.envMap = texture;
      material.needsUpdate = true;
    };
    reflectionUsers.add(use);
    material.addEventListener('dispose', () => reflectionUsers.delete(use));
  }
  return material;
}

function useBakedParts(node: Object3D | undefined, pair: LightmapPair | null) {
  const parts = useMemo(() => meshesOf(node).map((mesh) => ({ geometry: mesh.geometry, material: baked(mesh, pair) })), [node, pair]);
  useEffect(
    () => () =>
      parts.forEach((p) => {
        p.material.dispose();
        p.geometry.dispose();
      }),
    [parts],
  );
  return parts;
}

/**
 * Podium, wings' solid parts, tower ends and crown, river terrace and pool.
 * Shown from both the tower view and the room's balcony.
 */
export function Site() {
  const { nodes, pairs } = useExteriorAssets();
  const parts = useBakedParts(nodes.site, pairs.site);
  const invalidate = useThree((s) => s.invalidate);
  // Sharper terrace, pool deck and forecourt light once the first view is up (desktop only; night is full size already).
  useEffect(() => {
    if (!SITE_HD) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const loader = new TextureLoader();
      void loader
        .loadAsync(map(`site_golden_${SITE_HD}`))
        .then((golden) => {
          if (cancelled) return;
          const previous = parts[0]?.material.lightMap;
          for (const p of parts) p.material.lightMap = prepareLightmap(golden);
          previous?.dispose();
          invalidate();
        })
        .catch(() => undefined); // the first bake stays
    }, 3000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [parts, invalidate]);
  const glass = useMemo(
    () => new MeshStandardMaterial({ color: '#8d959e', metalness: 1, roughness: 0.08, envMapIntensity: 0.9 }),
    [],
  );
  const pool = useMemo(poolWaterMaterial, []);
  const extras = useMemo(() => ({ glass: meshesOf(nodes.site_glass), water: meshesOf(nodes.pool_water) }), [nodes]);
  useEffect(
    () => () => {
      glass.dispose();
      pool.dispose();
    },
    [glass, pool],
  );

  // Lobby glass glows warm after dark.
  useFrame(() => {
    const night = 1 - eased();
    glass.emissive.setRGB(0.55 * night, 0.36 * night, 0.2 * night);
  });

  return (
    <group name="hotel-site" raycast={() => null}>
      {parts.map((p, i) => (
        <mesh key={i} geometry={p.geometry} material={p.material} raycast={() => null} />
      ))}
      {extras.glass.map((m, i) => (
        <mesh key={`g${i}`} geometry={m.geometry} material={glass} raycast={() => null} />
      ))}
      {extras.water.map((m, i) => (
        <mesh key={`w${i}`} geometry={m.geometry} material={pool} raycast={() => null} />
      ))}
    </group>
  );
}

/** The neighbourhood within about 800 m: streets, buildings, riverbanks, marina, cars and boats. */
export function City() {
  const { nodes, pairs } = useExteriorAssets();
  const parts = useBakedParts(nodes.city, pairs.district);
  const buildings = useBakedParts(nodes.city_buildings, null);
  // Cars, markings, lamps, railings and boats keep their Blender materials and are lit live.
  const details = useMemo(() => meshesOf(nodes.city_detail), [nodes]);
  useEffect(() => () => details.forEach((m) => m.geometry.dispose()), [details]);
  useFrame(() => {
    const lamp = details.find((m) => materialName(m) === 'lamp')?.material as MeshStandardMaterial | undefined;
    if (lamp) {
      lamp.emissive.set('#ffcf94');
      lamp.emissiveIntensity = 3 * (1 - eased());
    }
  });
  return (
    <group raycast={() => null}>
      {parts.map((p, i) => (
        <mesh key={i} geometry={p.geometry} material={p.material} raycast={() => null} />
      ))}
      {buildings.map((p, i) => (
        <mesh key={`b${i}`} geometry={p.geometry} material={p.material} raycast={() => null} />
      ))}
      {details.map((m, i) => (
        <mesh key={`d${i}`} geometry={m.geometry} material={m.material} raycast={() => null} />
      ))}
    </group>
  );
}

const matrix = new Matrix4();

function writeBays(mesh: InstancedMesh, bays: readonly Bay[]) {
  bays.forEach((bay, i) => {
    matrix.makeRotationY(bay.rotationY).setPosition(...bay.position);
    mesh.setMatrixAt(i, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}

/** Every balcony bay of the tower and wings: the module's few parts, instanced once per façade. */
export function TowerBays() {
  const { nodes, pairs } = useExteriorAssets();
  const river = useBakedParts(nodes.module, pairs.river);
  const city = useBakedParts(nodes.module, pairs.city);
  const faces = useMemo(
    () => [
      { face: 'river', parts: river, bays: BAYS.filter((b) => b.face === 'river') },
      { face: 'city', parts: city, bays: BAYS.filter((b) => b.face === 'city') },
    ],
    [river, city],
  );
  return (
    <>
      {faces.map((f) => f.parts.map((p, i) => <BayInstances key={`${f.face}${i}`} {...p} bays={f.bays} />))}
    </>
  );
}

function BayInstances({ geometry, material, bays }: { geometry: BufferGeometry; material: Material; bays: readonly Bay[] }) {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    if (ref.current) writeBays(ref.current, bays);
  }, [bays]);
  return <instancedMesh ref={ref} args={[geometry, material, bays.length]} raycast={() => null} />;
}

type TreeRow = [kind: string, x: number, y: number, z: number, yaw: number, scale: number];
/** Small screens draw only the trees near the hotel; beyond that the haze hides the difference. */
const TREE_RANGE = low ? 450 : Infinity;

/**
 * Leaf cards lit as one soft volume: normals point out from the canopy centre, and leaves low and deep
 * in the canopy are darkened, which reads as self-shadowing without baking each instance.
 */
function shapeCanopy(geometry: BufferGeometry) {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const centre = box.getCenter(new Vector3());
  const half = box.getSize(new Vector3()).multiplyScalar(0.5);
  const pos = geometry.getAttribute('position');
  const normals = new Float32Array(pos.count * 3);
  const colours = new Float32Array(pos.count * 3);
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).sub(centre);
    const depth = Math.min(1, Math.hypot(v.x / half.x, v.y / half.y, v.z / half.z));
    const height = (v.y / half.y + 1) / 2;
    const shade = 0.5 + 0.3 * depth + 0.3 * height;
    v.y += half.y * 0.4; // bias normals upward: the sky lights the top of a canopy
    v.normalize().toArray(normals, i * 3);
    colours.fill(Math.min(1, shade), i * 3, i * 3 + 3);
  }
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('color', new BufferAttribute(colours, 3));
}

/** Rain trees, street trees and palms from the Blender build, one instanced draw per part. */
export function Trees() {
  const { nodes } = useExteriorAssets();
  const foliage = useTexture(FOLIAGE);
  const groups = useMemo(() => {
    foliage.flipY = false;
    foliage.colorSpace = SRGBColorSpace;
    foliage.needsUpdate = true;
    // The generated leaf texture is authored dark; lift it so canopies read as sunlit foliage, not silhouettes.
    const leaves = new MeshStandardMaterial({ map: foliage, color: new Color(1.7, 1.75, 1.5), alphaTest: 0.45, side: DoubleSide, vertexColors: true, roughness: 0.9 });
    const bark = new MeshStandardMaterial({ color: '#5e4d3e', roughness: 0.95 });
    const rows = (treePlacements as TreeRow[]).filter(([, x, , z]) => Math.hypot(x, z) < TREE_RANGE);
    const groups = ['tree_rain', 'tree_slim', 'palm'].map((kind) => {
      const parts = meshesOf(nodes[kind]).map((mesh) => {
        const isLeaf = materialName(mesh) !== 'bark';
        if (isLeaf) shapeCanopy(mesh.geometry);
        return { geometry: mesh.geometry, material: isLeaf ? leaves : bark };
      });
      return { kind, parts, rows: rows.filter((r) => r[0] === kind) };
    });
    return { groups, materials: [leaves, bark] };
  }, [nodes, foliage]);

  useEffect(
    () => () => {
      groups.materials.forEach((m) => m.dispose());
      groups.groups.forEach((g) => g.parts.forEach((p) => p.geometry.dispose()));
    },
    [groups],
  );

  return (
    <>
      {groups.groups.map((g) =>
        g.parts.map((p, i) => (
          <TreeInstances key={`${g.kind}${i}`} geometry={p.geometry} material={p.material} rows={g.rows} tint={p.material === groups.materials[0]} />
        )),
      )}
    </>
  );
}

const scale = new Vector3();

/** Each canopy a slightly different green, from fresh yellow-green to deep olive, so no two trees match. */
const FRESH = new Color(0.95, 1.1, 0.86);
const DEEP = new Color(0.74, 0.86, 0.76);
const tintOf = new Color();

function TreeInstances({ geometry, material, rows, tint }: { geometry: BufferGeometry; material: Material; rows: TreeRow[]; tint: boolean }) {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    rows.forEach(([, x, y, z, yaw, s], i) => {
      mesh.setMatrixAt(i, matrix.makeRotationY(yaw).scale(scale.setScalar(s)).setPosition(x, y, z));
      if (tint) mesh.setColorAt(i, tintOf.lerpColors(FRESH, DEEP, Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1));
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [rows]);
  return <instancedMesh ref={ref} args={[geometry, material, rows.length]} raycast={() => null} />;
}
