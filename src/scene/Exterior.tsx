import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import {
  BufferAttribute,
  Color,
  DoubleSide,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type InstancedMesh,
  type Material,
  type Object3D,
} from 'three';
import { BAYS, type Bay } from '../data/building';
import lightmaps from '../data/exterior-lightmaps.json';
import { lowDetail } from '../lib/webgl';
import { PATTERN, bakedMaterial, prepareLightmap, type LightmapPair, type Pattern } from './baked';
import { eased } from './daylight';
import { poolWaterMaterial } from './Water';

/**
 * The hotel exterior built and lit in Blender (blender/build_exterior.py): the unique site geometry
 * and one balcony-bay module instanced across both façades and the wings. Light comes from two
 * baked maps per surface (golden hour and night), so nothing here is lit at runtime except glass.
 */
const BASE = import.meta.env.BASE_URL;
const MODEL = `${BASE}models/exterior.glb`;
const low = lowDetail();
const siteSize = lightmaps.sizes.site[low ? 1 : 0];
const moduleSize = lightmaps.sizes.module[low ? 1 : 0];
const LIGHTMAPS = [
  `site_golden_${siteSize}`,
  `site_night_${siteSize}`,
  `module_river_golden_${moduleSize}`,
  `module_river_night_${moduleSize}`,
  `module_city_golden_${moduleSize}`,
  `module_city_night_${moduleSize}`,
].map((name) => `${BASE}lightmaps/${name}.webp`);

/** Warm light from lamp heads and the louvred crown, added at night on top of their baked light. */
const GLOW: Record<string, Color> = {
  lamp: new Color('#ffcf94').multiplyScalar(2.2),
  crown_glow: new Color('#ffbf7a').multiplyScalar(0.9),
};
const DOUBLE_SIDED = new Set(['palm']);

export function preloadExterior() {
  useGLTF.preload(MODEL);
  useTexture.preload(LIGHTMAPS);
}

function useExteriorAssets() {
  const { nodes } = useGLTF(MODEL) as unknown as { nodes: Record<string, Object3D> };
  const textures = useTexture(LIGHTMAPS);
  const pairs = useMemo(() => {
    const [sg, sn, rg, rn, cg, cn] = textures.map(prepareLightmap);
    const s = lightmaps.scales;
    const pair = (golden = sg!, night = sn!, gs = s.site_golden, ns = s.site_night): LightmapPair => ({
      golden,
      night,
      goldenScale: gs,
      nightScale: ns,
    });
    return {
      site: pair(),
      river: pair(rg, rn, s.module_river_golden, s.module_river_night),
      city: pair(cg, cn, s.module_city_golden, s.module_city_night),
    };
  }, [textures]);
  return { nodes, pairs };
}

/**
 * Meshes under a glTF node, with the node transform baked into float geometry. A multi-material
 * Blender mesh arrives as a group of single-material meshes, and meshopt quantisation moves each
 * mesh's scale and offset onto its node; instancing needs them in the vertices instead.
 */
function meshesOf(node: Object3D | undefined): Mesh[] {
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

const PATTERNS: Record<string, Pattern> = {
  paving: PATTERN.paving,
  stone: PATTERN.stone,
  stone_dark: PATTERN.stone,
  grass: PATTERN.planting,
  hedge: PATTERN.planting,
  canopy: PATTERN.planting,
};

function baked(mesh: Mesh, pair: LightmapPair) {
  const name = materialName(mesh);
  const material = bakedMaterial(albedo(mesh), pair, GLOW[name], PATTERNS[name]);
  if (DOUBLE_SIDED.has(name)) material.side = DoubleSide;
  return material;
}

/** Reflective glass with a warm interior glow at night, for the lobby glazing. */
function lobbyGlass(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: '#8d959e', metalness: 1, roughness: 0.08, envMapIntensity: 0.9 });
}

/**
 * Podium, wings' solid parts, tower ends and crown, river terrace, pool and landscape.
 * Shown from both the tower view and the room's balcony.
 */
export function Site() {
  const { nodes, pairs } = useExteriorAssets();
  const glass = useMemo(lobbyGlass, []);
  const pool = useMemo(poolWaterMaterial, []);

  const parts = useMemo(() => {
    const site = meshesOf(nodes.site).map((mesh) => ({ geometry: mesh.geometry, material: baked(mesh, pairs.site) }));
    return { site, glass: meshesOf(nodes.site_glass), water: meshesOf(nodes.pool_water) };
  }, [nodes, pairs]);

  useEffect(
    () => () => {
      parts.site.forEach((p) => {
        p.material.dispose();
        p.geometry.dispose();
      });
      glass.dispose();
      pool.dispose();
    },
    [parts, glass, pool],
  );

  // Lobby glass glows warm after dark.
  useFrame(() => {
    const night = 1 - eased();
    glass.emissive.setRGB(0.55 * night, 0.36 * night, 0.2 * night);
  });

  return (
    <group name="hotel-site" raycast={() => null}>
      {parts.site.map((p, i) => (
        <mesh key={i} geometry={p.geometry} material={p.material} raycast={() => null} />
      ))}
      {parts.glass.map((m, i) => (
        <mesh key={`g${i}`} geometry={m.geometry} material={glass} raycast={() => null} />
      ))}
      {parts.water.map((m, i) => (
        <mesh key={`w${i}`} geometry={m.geometry} material={pool} raycast={() => null} />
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
  const faces = useMemo(() => {
    const parts = meshesOf(nodes.module);
    return (['river', 'city'] as const).map((face) => ({
      face,
      bays: BAYS.filter((b) => b.face === face),
      parts: parts.map((mesh) => ({ geometry: mesh.geometry, material: baked(mesh, pairs[face]) })),
    }));
  }, [nodes, pairs]);

  useEffect(
    () => () =>
      faces.forEach((f) =>
        f.parts.forEach((p) => {
          p.material.dispose();
          p.geometry.dispose();
        }),
      ),
    [faces],
  );

  return (
    <>
      {faces.map((f) =>
        f.parts.map((p, i) => <BayInstances key={`${f.face}${i}`} {...p} bays={f.bays} />),
      )}
    </>
  );
}

function BayInstances({ geometry, material, bays }: { geometry: Mesh['geometry']; material: Material; bays: readonly Bay[] }) {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    if (ref.current) writeBays(ref.current, bays);
  }, [bays]);
  return <instancedMesh ref={ref} args={[geometry, material, bays.length]} raycast={() => null} />;
}
