import { useEffect, useMemo } from 'react';
import { useGLTF, useTexture } from '@react-three/drei';
import { Color, MeshStandardMaterial, MixOperation, type Material, type Object3D, type Texture } from 'three';
import { roomFrame } from '../../data/building';
import { getRoom, roomIndexOf, type RoomId } from '../../data/rooms';
import lightmaps from '../../data/room-lightmaps.json';
import { lowDetail } from '../../lib/webgl';
import { bakedMaterial, prepareLightmap, type LightmapPair } from '../baked';
import { meshesOf } from '../Exterior';
import { ReflectionProbe, reflectionUsers } from '../reflections';
import { RoomCameraRig } from './RoomCameraRig';
import { toWorld } from './layout';

/**
 * The room interior, built and lit in Blender (blender/build_room.py) from the reference floor plan:
 * entry, bathroom, bedroom and lounge, plus the balcony furniture. Every surface is lit by two baked
 * lightmaps (golden hour and night); polished surfaces also reflect a probe captured inside the room.
 * The three vacant rooms share this interior; it is placed at each room's position in the tower.
 */
const BASE = import.meta.env.BASE_URL;
const MODEL = `${BASE}models/room.glb`;
const size = lightmaps.sizes[lowDetail() ? 1 : 0];
const LIGHTMAPS = [`${BASE}lightmaps/room_golden_${size}.webp`, `${BASE}lightmaps/room_night_${size}.webp`];

/** Lamp shades, the cove strip and the mirror light glow after dark on top of their baked light. */
const GLOW: Record<string, Color> = {
  cove: new Color('#ffd29a').multiplyScalar(1.6),
  shade: new Color('#ffcf94').multiplyScalar(1.1),
  mirror_glow: new Color('#ffe2bd').multiplyScalar(1.2),
};
/** How much of the room probe each polished surface reflects. */
const GLOSS: Record<string, number> = {
  floor_oak: 0.06,
  travertine: 0.03,
  bath_water: 0.5,
  stone_vanity: 0.3,
  ceramic: 0.22,
  brass: 0.55,
  black_glass: 0.45,
  walnut: 0.05,
};

export function preloadRoom() {
  useGLTF.preload(MODEL);
  useTexture.preload(LIGHTMAPS);
}

function roomMaterial(source: Material, pair: LightmapPair) {
  const src = source as MeshStandardMaterial;
  const name = src.name;
  const gloss = GLOSS[name] ?? 0;
  const material = bakedMaterial(src.color.clone(), pair, GLOW[name], undefined, gloss);
  material.map = src.map;
  if (gloss > 0) {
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

/** Window glass and shower screen let the view through; the mirror reflects the room probe. */
function glassMaterial(name: string) {
  return name === 'mirror'
    ? new MeshStandardMaterial({ color: '#d9dcdf', metalness: 1, roughness: 0.03 })
    : new MeshStandardMaterial({ color: '#dfe6ea', metalness: 0.2, roughness: 0.02, transparent: true, opacity: 0.12, depthWrite: false });
}

export default function RoomScene({ id }: { id: RoomId }) {
  const room = getRoom(id);
  const { nodes } = useGLTF(MODEL) as unknown as { nodes: Record<string, Object3D> };
  const textures = useTexture(LIGHTMAPS);
  const parts = useMemo(() => {
    const [golden, night] = textures.map((t) => prepareLightmap(t, 1));
    // Exposed for the room, as an interior photograph would be: brighter than the exterior's golden hour.
    const pair = { golden: golden!, night: night!, goldenScale: lightmaps.scales.room_golden * 3.5, nightScale: lightmaps.scales.room_night };
    const shell = meshesOf(nodes.room).map((m) => ({ geometry: m.geometry, material: roomMaterial(m.material as Material, pair) }));
    const glass = meshesOf(nodes.room_glass).map((m) => ({ geometry: m.geometry, material: glassMaterial((m.material as Material).name) }));
    return [...shell, ...glass];
  }, [nodes, textures]);
  useEffect(
    () => () =>
      parts.forEach((p) => {
        p.material.dispose();
        p.geometry.dispose();
      }),
    [parts],
  );

  const { origin, rotationY } = roomFrame(room.floor, roomIndexOf(id));
  return (
    <>
      <group position={origin} rotation-y={rotationY}>
        {parts.map((p, i) => (
          <mesh key={i} geometry={p.geometry} material={p.material} renderOrder={p.material.transparent ? 2 : 0} raycast={() => null} />
        ))}
      </group>
      <RoomCameraRig id={id} floor={room.floor} />
      {/* Mounted with the room, so it captures the loaded room; at the bathroom opening it sees both spaces. */}
      <ReflectionProbe at={toWorld(id, room.floor, [-0.6, 1.5, -5.4])} />
    </>
  );
}
