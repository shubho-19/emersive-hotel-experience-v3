import { useEffect, useMemo } from 'react';
import { useGLTF, useTexture } from '@react-three/drei';
import { Color, MeshStandardMaterial, MixOperation, type Material, type Object3D, type Texture } from 'three';
import { roomFrame } from '../../data/building';
import { getRoom, roomIndexOf, type RoomId } from '../../data/rooms';
import lightmaps from '../../data/room-lightmaps.json';
import { setRoomShown, type RoomLoad } from '../../lib/roomAssets';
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
/** Lamp shades, the cove strip and the mirror light glow after dark on top of their baked light. */
const GLOW: Record<string, Color> = {
  cove: new Color('#ffd29a').multiplyScalar(1.6),
  shade: new Color('#ffcf94').multiplyScalar(1.1),
  mirror_glow: new Color('#ffe2bd').multiplyScalar(1.2),
  downlight: new Color('#fff0d8').multiplyScalar(2.2),
};
/**
 * How much of the room probe each polished surface reflects. Only genuinely glossy finishes: oiled wood, the
 * parquet, honed stone tiles and fabrics stay matte, lit by the bake alone.
 */
const GLOSS: Record<string, number> = {
  bath_water: 0.5,
  stone_vanity: 0.3,
  ceramic: 0.22,
  brass: 0.55,
  black_glass: 0.45,
};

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

/**
 * Mounted once its files are downloaded (src/lib/roomAssets.ts), and reads them from memory. It mounts at the start
 * of the approach, so the camera sees the furnished room through the glass; `explore` adds the room's camera
 * controller and reflection probe once the room scene takes over from the exterior.
 */
export default function RoomScene({ id, urls, explore }: { id: RoomId; urls: NonNullable<RoomLoad['urls']>; explore: boolean }) {
  const room = getRoom(id);
  const { nodes } = useGLTF(urls.model) as unknown as { nodes: Record<string, Object3D> };
  const textures = useTexture([urls.golden, urls.night]);
  const parts = useMemo(() => {
    const [golden, night] = textures.map((t) => prepareLightmap(t, 1));
    // Exposed for the room, as an interior photograph would be: brighter than the exterior's golden hour.
    const pair = { golden: golden!, night: { value: night! }, goldenScale: lightmaps.scales.room_golden * 3.5, nightScale: lightmaps.scales.room_night };
    const shell = meshesOf(nodes.room).map((m) => ({ geometry: m.geometry, material: roomMaterial(m.material as Material, pair) }));
    const glass = meshesOf(nodes.room_glass).map((m) => ({ geometry: m.geometry, material: glassMaterial((m.material as Material).name) }));
    return [...shell, ...glass];
  }, [nodes, textures]);
  useEffect(() => {
    setRoomShown(true);
    return () => setRoomShown(false);
  }, []);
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
      {explore && (
        <>
          <RoomCameraRig id={id} floor={room.floor} />
          {/* Mounted with the room, so it captures the loaded room; at the bathroom opening it sees both spaces. */}
          <ReflectionProbe at={toWorld(id, room.floor, [-0.6, 1.5, -5.4])} />
        </>
      )}
    </>
  );
}
