import { useEffect, useMemo, type ReactNode } from 'react';
import { RoundedBox } from '@react-three/drei';
import { DoubleSide, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, type Material } from 'three';
import { BALCONY_DEPTH, BAY_WIDTH, FIN_WIDTH, GLAZING, RAILING_HEIGHT, SLAB_THICKNESS, roomFrame } from '../../data/building';
import { getRoom, roomIndexOf, type RoomId, type VacantRoom } from '../../data/rooms';
import { ROOM } from './layout';
import { RoomCameraRig } from './RoomCameraRig';
import { Furniture, preloadFurniture } from './Furniture';

type Vec = [number, number, number];

/** Oak boards drawn in the floor shader: 19 cm boards, staggered joints, a slight tone change per board. */
function oakFloor(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: '#9a7a5c',
    roughness: 0.48,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFloor;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFloor = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vFloor;\nfloat h1(float n){return fract(sin(n*91.7)*43758.5);}',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float board = floor(vFloor.x / 0.19);
        float run = vFloor.z / 1.6 + h1(board) * 1.6;
        float fx = fract(vFloor.x / 0.19);
        float fr = fract(run);
        float seam = 1.0 - smoothstep(0.0, 0.03, min(fx, 1.0 - fx));
        float joint = 1.0 - smoothstep(0.0, 0.004, min(fr, 1.0 - fr));
        float tone = 0.9 + h1(board * 3.1 + floor(run)) * 0.18;
        float grain = 0.97 + 0.03 * sin(vFloor.x * 260.0 + sin(vFloor.z * 2.3 + h1(board) * 9.0) * 3.0); // fine grain along each board
        diffuseColor.rgb *= tone * grain * (1.0 - 0.3 * max(seam, joint));`,
      );
  };
  return material;
}

/** A restrained palette of warm oak, walnut, linen and brass, created once per visit and disposed when the room is left. */
function useMaterials() {
  const materials = useMemo(
    () => ({
      oak: oakFloor(),
      wall: new MeshStandardMaterial({ color: '#d9d2c7', roughness: 0.93 }),
      ceiling: new MeshStandardMaterial({ color: '#e6e1d9', roughness: 0.96 }),
      skirting: new MeshStandardMaterial({ color: '#cbc3b6', roughness: 0.7 }),
      walnut: new MeshStandardMaterial({ color: '#4d3727', roughness: 0.42 }),
      walnutDark: new MeshStandardMaterial({
        color: '#2f221a',
        roughness: 0.5,
      }),
      linen: new MeshStandardMaterial({ color: '#f1ece4', roughness: 0.95 }),
      duvet: new MeshStandardMaterial({ color: '#ebe5db', roughness: 0.97 }),
      throwBlanket: new MeshStandardMaterial({
        color: '#6c5a4b',
        roughness: 1,
      }),
      upholstery: new MeshStandardMaterial({
        color: '#8a7f72',
        roughness: 0.98,
      }),
      fabric: new MeshStandardMaterial({ color: '#7f7a72', roughness: 0.95 }),
      rug: new MeshStandardMaterial({ color: '#5f574e', roughness: 1 }),
      metal: new MeshStandardMaterial({
        color: '#2b2c30',
        roughness: 0.35,
        metalness: 0.85,
      }),
      brass: new MeshStandardMaterial({
        color: '#b08d57',
        roughness: 0.28,
        metalness: 0.95,
      }),
      stone: new MeshStandardMaterial({ color: '#cfc8bc', roughness: 0.72 }),
      marble: new MeshStandardMaterial({ color: '#e3ddd3', roughness: 0.25 }),
      globe: new MeshStandardMaterial({
        color: '#fff3df',
        emissive: '#ffcf8a',
        emissiveIntensity: 1.8,
        roughness: 0.4,
      }),
      cove: new MeshBasicMaterial({ color: '#ffd9a6' }),
      downlight: new MeshStandardMaterial({
        color: '#ffffff',
        emissive: '#fff1da',
        emissiveIntensity: 2.5,
      }),
      screen: new MeshStandardMaterial({
        color: '#0b0c0f',
        roughness: 0.15,
        metalness: 0.5,
      }),
      artA: new MeshStandardMaterial({ color: '#b89a7a', roughness: 0.9 }),
      artB: new MeshStandardMaterial({ color: '#5e6b70', roughness: 0.9 }),
      sheer: new MeshStandardMaterial({
        color: '#efe9df',
        roughness: 1,
        transparent: true,
        opacity: 0.82,
        side: DoubleSide,
      }),
      glass: new MeshStandardMaterial({
        color: '#b9c7d2',
        transparent: true,
        opacity: 0.1,
        roughness: 0.03,
        metalness: 0.6,
        depthWrite: false,
        side: DoubleSide,
      }),
    }),
    [],
  );
  useEffect(() => () => Object.values(materials).forEach((m: Material) => m.dispose()), [materials]);
  return materials;
}

type Materials = ReturnType<typeof useMaterials>;

function Box({ size, at, m, rotationY = 0 }: { size: Vec; at: Vec; m: Material; rotationY?: number }) {
  return (
    <mesh position={at} material={m} rotation-y={rotationY}>
      <boxGeometry args={size} />
    </mesh>
  );
}

function Soft({
  size,
  at,
  m,
  radius = 0.08,
  rotation,
}: {
  size: Vec;
  at: Vec;
  m: Material;
  radius?: number;
  rotation?: Vec;
}) {
  return <RoundedBox args={size} radius={radius} smoothness={4} position={at} rotation={rotation} material={m} />;
}

const HALF_W = ROOM.width / 2;
const { width: W, depth: D, height: H } = ROOM;

function Shell({ m }: { m: Materials }) {
  const bulkhead = 0.45; // lowered ceiling band that hides the cove light
  return (
    <>
      <Box size={[W, 0.02, D]} at={[0, -0.01, -D / 2]} m={m.oak} />
      <Box size={[W, 0.02, D]} at={[0, H + 0.01, -D / 2]} m={m.ceiling} />
      <Box size={[0.1, H, D]} at={[-HALF_W - 0.05, H / 2, -D / 2]} m={m.wall} />
      <Box size={[0.1, H, D]} at={[HALF_W + 0.05, H / 2, -D / 2]} m={m.wall} />
      <Box size={[W, H, 0.1]} at={[0, H / 2, -D - 0.05]} m={m.wall} />
      {/* Skirting */}
      <Box size={[0.02, 0.09, D]} at={[-HALF_W + 0.01, 0.045, -D / 2]} m={m.skirting} />
      <Box size={[0.02, 0.09, D]} at={[HALF_W - 0.01, 0.045, -D / 2]} m={m.skirting} />
      <Box size={[W, 0.09, 0.02]} at={[0, 0.045, -D + 0.01]} m={m.skirting} />
      {/* Lowered perimeter with a warm cove line along its inner edge */}
      {[-1, 1].map((side) => (
        <group key={side}>
          <Box size={[bulkhead, 0.18, D]} at={[side * (HALF_W - bulkhead / 2), H - 0.09, -D / 2]} m={m.ceiling} />
          <Box size={[0.015, 0.03, D - 0.1]} at={[side * (HALF_W - bulkhead - 0.01), H - 0.17, -D / 2]} m={m.cove} />
        </group>
      ))}
      {/* Entrance door, frame and handle */}
      <Box size={[1.08, 2.28, 0.04]} at={[2.3, 1.14, -D + 0.02]} m={m.walnutDark} />
      <Box size={[0.98, 2.2, 0.05]} at={[2.3, 1.1, -D + 0.04]} m={m.walnut} />
      <Box size={[0.025, 0.25, 0.04]} at={[1.92, 1.05, -D + 0.09]} m={m.brass} />
      {/* Recessed downlights in the central ceiling */}
      {[-6.6, -4.2, -1.8].map((z) => (
        <mesh key={z} position={[0.6, H - 0.005, z]} rotation-x={Math.PI / 2} material={m.downlight}>
          <circleGeometry args={[0.06, 20]} />
        </mesh>
      ))}
    </>
  );
}

/** Pleated sheer curtain, built once: a plane folded into soft waves. */
function pleated(width: number, height: number): PlaneGeometry {
  const g = new PlaneGeometry(width, height, 48, 1);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin((p.getX(i) / width) * Math.PI * 14) * 0.045);
  g.computeVertexNormals();
  return g;
}

function Curtains({ m }: { m: Materials }) {
  const geometry = useMemo(() => pleated(0.85, H - 0.12), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <>
      {[-1, 1].map((side) => (
        <mesh
          key={side}
          geometry={geometry}
          material={m.sheer}
          position={[side * (GLAZING.width / 2 - 0.4), (H - 0.12) / 2, -0.22]}
        />
      ))}
      <Box size={[GLAZING.width + 0.3, 0.05, 0.12]} at={[0, H - 0.07, -0.22]} m={m.metal} />
    </>
  );
}

/** Floor-to-ceiling glazing with a central sliding door, then the balcony outside it. */
function GlazingAndBalcony({ m }: { m: Materials }) {
  const sideSpan = BAY_WIDTH; // this bay's recessed balcony, between the limestone fins
  return (
    <>
      <mesh position={[0, H / 2, 0]} material={m.glass} renderOrder={2}>
        <planeGeometry args={[GLAZING.width, H]} />
      </mesh>
      {[-GLAZING.width / 2, -1.1, 1.1, GLAZING.width / 2].map((x) => (
        <Box key={x} size={[0.05, H, 0.08]} at={[x, H / 2, 0]} m={m.metal} />
      ))}
      <Box size={[GLAZING.width, 0.05, 0.1]} at={[0, 0.025, 0]} m={m.metal} />
      <Box size={[GLAZING.width, 0.06, 0.1]} at={[0, H - 0.03, 0]} m={m.metal} />

      {/* Balcony slab, the slab above, and the blade walls either side */}
      <Box
        size={[sideSpan, SLAB_THICKNESS, BALCONY_DEPTH]}
        at={[0, -SLAB_THICKNESS / 2, BALCONY_DEPTH / 2]}
        m={m.stone}
      />
      <Box
        size={[sideSpan, SLAB_THICKNESS, BALCONY_DEPTH]}
        at={[0, H + SLAB_THICKNESS / 2, BALCONY_DEPTH / 2]}
        m={m.stone}
      />
      {[-BAY_WIDTH / 2, BAY_WIDTH / 2].map((x) => (
        <Box key={x} size={[FIN_WIDTH, H, BALCONY_DEPTH]} at={[x, H / 2, BALCONY_DEPTH / 2]} m={m.stone} />
      ))}
      <mesh position={[0, RAILING_HEIGHT / 2, BALCONY_DEPTH - 0.05]} material={m.glass} renderOrder={2}>
        <planeGeometry args={[sideSpan, RAILING_HEIGHT]} />
      </mesh>
      <Box size={[sideSpan, 0.05, 0.07]} at={[0, RAILING_HEIGHT, BALCONY_DEPTH - 0.05]} m={m.metal} />
      {/* Two balcony chairs and a small table */}
      {[-1.7, -0.5].map((x) => (
        <group key={x} position={[x, 0, 1.0]} rotation-y={x < -1 ? 0.25 : -0.25}>
          <Soft size={[0.56, 0.07, 0.52]} at={[0, 0.44, 0]} m={m.fabric} radius={0.025} />
          <Soft size={[0.56, 0.42, 0.05]} at={[0, 0.7, -0.25]} m={m.fabric} radius={0.02} rotation={[-0.15, 0, 0]} />
          {[-0.25, 0.25].map((sx) => (
            <Box key={sx} size={[0.03, 0.03, 0.5]} at={[sx, 0.4, 0]} m={m.metal} />
          ))}
          {[-0.25, 0.25].flatMap((sx) =>
            [-0.22, 0.22].map((sz) => (
              <Box key={`${sx}${sz}`} size={[0.03, 0.4, 0.03]} at={[sx, 0.2, sz]} m={m.metal} />
            )),
          )}
        </group>
      ))}
      <mesh position={[-1.1, 0.26, 1.25]} material={m.metal}>
        <cylinderGeometry args={[0.22, 0.22, 0.03, 28]} />
      </mesh>
      <Box size={[0.03, 0.5, 0.03]} at={[-1.1, 0.25, 1.25]} m={m.metal} />
    </>
  );
}

function Pendant({ at, m }: { at: Vec; m: Materials }) {
  const drop = H - at[1];
  return (
    <group position={at}>
      <mesh position={[0, drop / 2, 0]} material={m.metal}>
        <cylinderGeometry args={[0.004, 0.004, drop, 6]} />
      </mesh>
      <mesh material={m.globe}>
        <sphereGeometry args={[0.11, 24, 16]} />
      </mesh>
    </group>
  );
}

function Bed({ m }: { m: Materials }) {
  // Headboard on the left wall; the bed faces across the room with a side view to the glazing.
  const z0 = -4.4;
  return (
    <group position={[-HALF_W, 0, z0]}>
      {/* Walnut wall panel behind the bed, with an upholstered, channel-tufted headboard */}
      <Box size={[0.03, H - 0.2, 3.6]} at={[0.015, (H - 0.2) / 2, 0]} m={m.walnut} />
      {Array.from({ length: 9 }, (_, i) => (
        <Soft key={i} size={[0.09, 1.15, 0.24]} at={[0.08, 1.05, -1.0 + i * 0.25]} m={m.upholstery} radius={0.04} />
      ))}
      {/* Recessed plinth, mattress, duvet that falls over the sides, a runner, pillows and cushions */}
      <Box size={[1.95, 0.22, 1.7]} at={[1.15, 0.11, 0]} m={m.walnutDark} />
      <Soft size={[2.05, 0.24, 1.95]} at={[1.15, 0.38, 0]} m={m.linen} radius={0.06} />
      <Soft size={[1.55, 0.08, 2.08]} at={[1.42, 0.5, 0]} m={m.duvet} radius={0.035} />
      <Soft size={[1.48, 0.26, 0.05]} at={[1.42, 0.38, 1.03]} m={m.duvet} radius={0.02} />
      <Soft size={[1.48, 0.26, 0.05]} at={[1.42, 0.38, -1.03]} m={m.duvet} radius={0.02} />
      <Soft size={[0.55, 0.1, 2.12]} at={[1.85, 0.56, 0]} m={m.throwBlanket} radius={0.04} />
      {[-0.45, 0.45].map((z) => (
        <Soft
          key={z}
          size={[0.42, 0.2, 0.78]}
          at={[0.32, 0.63, z]}
          m={m.linen}
          radius={0.09}
          rotation={[0, 0, -0.35]}
        />
      ))}
      {[-0.42, 0.42].map((z) => (
        <Soft
          key={z}
          size={[0.16, 0.36, 0.58]}
          at={[0.6, 0.69, z]}
          m={m.upholstery}
          radius={0.07}
          rotation={[0, 0, -0.2]}
        />
      ))}
      {/* Floating bedside tables with pendant lights */}
      {[-1.45, 1.45].map((z) => (
        <group key={z}>
          <Box size={[0.48, 0.2, 0.5]} at={[0.3, 0.5, z]} m={m.walnut} />
          <Box size={[0.48, 0.01, 0.5]} at={[0.3, 0.6, z]} m={m.marble} />
          <Pendant at={[0.32, 1.25, z]} m={m} />
          <pointLight position={[0.42, 1.2, z]} color="#ffc98a" intensity={1.4} distance={3.5} decay={2} />
        </group>
      ))}
      <Soft size={[3.2, 0.012, 3.0]} at={[1.6, 0.006, 0]} m={m.rug} radius={0.005} />
    </group>
  );
}

function DeskAndStorage({ m }: { m: Materials }) {
  const x = HALF_W;
  return (
    <>
      {/* Wall-hung desk with the laptop used later for the booking step */}
      <group position={[x - 0.3, 0, -2.6]}>
        <Box size={[0.56, 0.04, 1.5]} at={[0, 0.75, 0]} m={m.walnut} />
        <Box size={[0.56, 0.12, 0.04]} at={[0, 0.67, -0.73]} m={m.walnut} />
        <Box size={[0.56, 0.12, 0.04]} at={[0, 0.67, 0.73]} m={m.walnut} />
        <Box size={[0.24, 0.012, 0.34]} at={[-0.04, 0.776, 0]} m={m.metal} />
        <mesh position={[0.08, 0.885, 0]} rotation-z={-0.3} material={m.screen}>
          <boxGeometry args={[0.008, 0.23, 0.34]} />
        </mesh>
        {/* Brass desk lamp */}
        <mesh position={[0.08, 0.77 + 0.2, 0.55]} material={m.brass}>
          <cylinderGeometry args={[0.008, 0.008, 0.4, 8]} />
        </mesh>
        <mesh position={[0.02, 1.19, 0.55]} rotation-z={0.5} material={m.brass}>
          <coneGeometry args={[0.08, 0.12, 24, 1, true]} />
        </mesh>
        <pointLight position={[-0.05, 1.05, 0.55]} color="#ffd29c" intensity={0.8} distance={2.2} decay={2} />
      </group>
      <group position={[x - 0.95, 0, -2.6]} rotation-y={-Math.PI / 2}>
        <Soft size={[0.5, 0.09, 0.48]} at={[0, 0.46, 0]} m={m.upholstery} radius={0.035} />
        <Soft size={[0.5, 0.4, 0.07]} at={[0, 0.72, -0.22]} m={m.upholstery} radius={0.03} rotation={[-0.1, 0, 0]} />
        <mesh position={[0, 0.21, 0]} material={m.metal}>
          <cylinderGeometry args={[0.025, 0.025, 0.42, 10]} />
        </mesh>
        <mesh position={[0, 0.01, 0]} material={m.metal}>
          <cylinderGeometry args={[0.24, 0.24, 0.02, 24]} />
        </mesh>
      </group>
      {/* Framed print above the desk */}
      <group position={[x - 0.02, 1.65, -2.6]}>
        <Box size={[0.03, 0.74, 1.04]} at={[0, 0, 0]} m={m.walnutDark} />
        <Box size={[0.01, 0.62, 0.92]} at={[-0.016, 0, 0]} m={m.linen} />
        <Box size={[0.01, 0.36, 0.42]} at={[-0.022, 0.05, -0.14]} m={m.artA} />
        <Box size={[0.01, 0.22, 0.3]} at={[-0.024, -0.1, 0.18]} m={m.artB} />
      </group>
      {/* Media console and screen opposite the bed */}
      <Box size={[0.42, 0.42, 2.2]} at={[x - 0.21, 0.34, -5.0]} m={m.walnut} />
      <Box size={[0.43, 0.01, 2.21]} at={[x - 0.21, 0.555, -5.0]} m={m.marble} />
      <Box size={[0.03, 0.72, 1.25]} at={[x - 0.03, 1.4, -5.0]} m={m.screen} />
      {/* Full-height wardrobe by the entrance, with door seams and pulls */}
      <group position={[-HALF_W + 0.31, 0, -D + 1.1]}>
        <Box size={[0.6, H - 0.2, 1.8]} at={[0, (H - 0.2) / 2, 0]} m={m.walnut} />
        {[-0.3, 0.3].map((z) => (
          <Box key={z} size={[0.01, H - 0.3, 0.006]} at={[0.301, (H - 0.2) / 2, z * 1.0]} m={m.walnutDark} />
        ))}
        {[-0.75, -0.05, 0.65].map((z) => (
          <Box key={z} size={[0.02, 0.4, 0.02]} at={[0.31, 1.1, z]} m={m.brass} />
        ))}
      </group>
    </>
  );
}

/** Low modern sofa facing the glazing: recessed plinth, deep seat and back cushions, slim arms. */
function Sofa({ m, at }: { m: Materials; at: Vec }) {
  return (
    <group position={at}>
      <Box size={[2.1, 0.08, 0.8]} at={[0, 0.04, 0]} m={m.walnutDark} />
      <Soft size={[2.25, 0.24, 0.92]} at={[0, 0.2, 0]} m={m.upholstery} radius={0.05} />
      {[-0.5, 0.5].map((x) => (
        <Soft key={x} size={[0.98, 0.14, 0.72]} at={[x, 0.38, 0.07]} m={m.upholstery} radius={0.06} />
      ))}
      <Soft size={[2.25, 0.42, 0.2]} at={[0, 0.5, -0.36]} m={m.upholstery} radius={0.08} />
      {[-0.5, 0.5].map((x) => (
        <Soft key={x} size={[0.96, 0.36, 0.18]} at={[x, 0.6, -0.2]} m={m.upholstery} radius={0.08} rotation={[-0.18, 0, 0]} />
      ))}
      {[-1.06, 1.06].map((x) => (
        <Soft key={x} size={[0.14, 0.5, 0.92]} at={[x, 0.42, 0]} m={m.upholstery} radius={0.06} />
      ))}
      <Soft size={[0.42, 0.38, 0.14]} at={[-0.7, 0.62, -0.06]} m={m.throwBlanket} radius={0.06} rotation={[-0.2, 0.25, 0]} />
    </group>
  );
}

/** Each room type has its own lounge setting. Chairs and tables are CC0 models loaded only for that room. */
function Lounge({ room, m }: { room: VacantRoom; m: Materials }) {
  switch (room.type) {
    case 'Executive Suite':
      return (
        <>
          <Sofa m={m} at={[-1.6, 0, -2.25]} />
          <Furniture name="coffee_table_round_01" width={0.95} at={[-1.6, 0, -1.05]} rotationY={0} />
          <Furniture name="mid_century_lounge_chair" width={0.85} at={[0.35, 0, -1.25]} rotationY={-1.2} />
        </>
      );
    case 'Premium King':
      return (
        <>
          <Furniture name="mid_century_lounge_chair" width={0.85} at={[-2.55, 0, -1.55]} rotationY={0.45} />
          <Furniture name="mid_century_lounge_chair" width={0.85} at={[-0.75, 0, -1.55]} rotationY={-0.45} />
          <Furniture name="coffee_table_round_01" width={0.6} at={[-1.65, 0, -0.95]} rotationY={0} />
        </>
      );
    default:
      return (
        <>
          <Furniture name="ArmChair_01" width={0.8} at={[-2.55, 0, -1.4]} rotationY={0.55} />
          <Furniture name="coffee_table_round_01" width={0.5} at={[-1.7, 0, -0.85]} rotationY={0} />
        </>
      );
  }
}

/** Furniture for each room type, so the approach can start loading it before the cut inside. */
export function preloadRoom(id: RoomId) {
  const names = {
    'Executive Suite': ['coffee_table_round_01', 'mid_century_lounge_chair'],
    'Premium King': ['mid_century_lounge_chair', 'coffee_table_round_01'],
    'Deluxe King': ['ArmChair_01', 'coffee_table_round_01'],
  } as const;
  names[getRoom(id).type].forEach(preloadFurniture);
}

function Placed({ id, floor, children }: { id: RoomId; floor: number; children: ReactNode }) {
  const { origin, rotationY } = roomFrame(floor, roomIndexOf(id));
  return (
    <group position={origin} rotation-y={rotationY}>
      {children}
    </group>
  );
}

/** Interior for the selected room, placed at its true position in the tower so the balcony view matches its floor. */
export default function RoomScene({ id }: { id: RoomId }) {
  const m = useMaterials();
  const room = getRoom(id);
  return (
    <>
      <Placed id={id} floor={room.floor}>
        <Shell m={m} />
        <Curtains m={m} />
        <GlazingAndBalcony m={m} />
        <Bed m={m} />
        <DeskAndStorage m={m} />
        <Lounge room={room} m={m} />
        <pointLight position={[0.4, H - 0.9, -4.4]} color="#ffe2bd" intensity={1.6} distance={9} decay={2} />
        <pointLight position={[-1.4, H - 0.9, -1.6]} color="#ffe6c8" intensity={1.1} distance={6} decay={2} />
        {/* Soft bounce so the ceiling and far walls don't fall to black. */}
        <ambientLight intensity={0.32} color="#e8e2da" />
      </Placed>
      <RoomCameraRig id={id} floor={room.floor} />
    </>
  );
}
