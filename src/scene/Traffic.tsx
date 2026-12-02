import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  BoxGeometry,
  BufferAttribute,
  Color,
  CylinderGeometry,
  Matrix4,
  type BufferGeometry,
  type InstancedMesh,
  type MeshBasicMaterial,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AVENUE } from '../data/building';
import { ambient } from './ambient';
import { eased } from './daylight';

/** The avenue behind the hotel: two lanes each way, traffic keeps left as it would on this riverside. */
export const ROAD_LENGTH = 2400;
const LANES = [2.0, 5.2]; // metres from the centre line
const PER_LANE = 5;
const PAINT = ['#2a2c30', '#4a4d52', '#8c8a85', '#d8d6d0', '#1c2330', '#5a2e2a', '#c9c2b4', '#16181b'];

function rand(n: number): number {
  const x = Math.sin(n * 91.345) * 47453.5453;
  return x - Math.floor(x);
}

interface Car {
  dir: 1 | -1;
  lane: number;
  phase: number;
  speed: number;
  paint: string;
}

const cars: Car[] = ([1, -1] as const).flatMap((dir, d) =>
  LANES.flatMap((lane, l) =>
    Array.from({ length: PER_LANE }, (_, i) => {
      const seed = d * 31 + l * 7 + i;
      return {
        dir,
        lane,
        phase: (i / PER_LANE + rand(seed) * 0.15) * ROAD_LENGTH,
        speed: (l === 0 ? 9 : 12) + rand(seed + 1) * 4, // 32 to 58 km/h
        paint: PAINT[Math.floor(rand(seed + 2) * PAINT.length)]!,
      };
    }),
  ),
);

/** Paints a geometry's vertices one shade; it multiplies the instance colour (white body, dark glass and tyres). */
function shade(g: BufferGeometry, value: number): BufferGeometry {
  const colours = new Float32Array(g.getAttribute('position').count * 3).fill(value);
  g.setAttribute('color', new BufferAttribute(colours, 3));
  return g;
}

/** Low-poly saloon, nose toward +X: tapered glasshouse over a body, four tyres. */
function bodyGeometry(): BufferGeometry {
  const body = shade(new BoxGeometry(4.5, 0.62, 1.82).translate(0, 0.58, 0), 1);
  const cabin = new BoxGeometry(2.4, 0.52, 1.62);
  const p = cabin.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) {
      p.setX(i, p.getX(i) * 0.78 - 0.15); // raked screens
      p.setZ(i, p.getZ(i) * 0.86);
    }
  }
  shade(cabin.translate(-0.25, 1.15, 0), 0.22);
  const parts = [body, cabin];
  for (const x of [-1.45, 1.45]) {
    for (const z of [-0.82, 0.82]) {
      parts.push(shade(new CylinderGeometry(0.34, 0.34, 0.22, 10).rotateX(Math.PI / 2).translate(x, 0.34, z), 0.06));
    }
  }
  const merged = mergeGeometries(parts)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

/** Headlamps (warm white, front) and tail lamps (red, rear) as one geometry with vertex colours. */
function lampGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (const [x, colour] of [
    [2.26, new Color('#fff1d6')],
    [-2.26, new Color('#ff2a1a')],
  ] as const) {
    for (const z of [-0.66, 0.66]) {
      const g = new BoxGeometry(0.04, 0.14, 0.34).translate(x, 0.7, z);
      const colours = new Float32Array(g.getAttribute('position').count * 3);
      for (let i = 0; i < colours.length; i += 3) colour.toArray(colours, i);
      g.setAttribute('color', new BufferAttribute(colours, 3));
      parts.push(g);
    }
  }
  const merged = mergeGeometries(parts)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

const m = new Matrix4();

/** Writes each car's position for a moment in time. Two draw calls for all traffic. */
function place(bodies: InstancedMesh, lamps: InstancedMesh, time: number) {
  cars.forEach((car, i) => {
    const along = ((((car.phase + time * car.speed) % ROAD_LENGTH) + ROAD_LENGTH) % ROAD_LENGTH) - ROAD_LENGTH / 2;
    // Keep left: heading +X uses the −Z side of the centre line.
    m.makeRotationY(car.dir === 1 ? 0 : Math.PI).setPosition(along * car.dir, 0, AVENUE.z - car.lane * car.dir);
    bodies.setMatrixAt(i, m);
    lamps.setMatrixAt(i, m);
  });
  bodies.instanceMatrix.needsUpdate = true;
  lamps.instanceMatrix.needsUpdate = true;
}

export function Traffic() {
  const bodyRef = useRef<InstancedMesh>(null);
  const lampRef = useRef<InstancedMesh>(null);
  const geometries = useMemo(() => ({ body: bodyGeometry(), lamp: lampGeometry() }), []);
  const placedAt = useRef(-1);

  useLayoutEffect(() => {
    const bodies = bodyRef.current;
    const lamps = lampRef.current;
    if (!bodies || !lamps) return;
    const colour = new Color();
    cars.forEach((car, i) => bodies.setColorAt(i, colour.set(car.paint)));
    place(bodies, lamps, ambient.time);
    return () => {
      geometries.body.dispose();
      geometries.lamp.dispose();
    };
  }, [geometries]);

  useFrame(() => {
    const lamps = lampRef.current;
    if (lamps) (lamps.material as MeshBasicMaterial).color.setScalar(1 - 0.75 * eased());
    // Only rewrite matrices when time has moved, so camera moves while paused cost nothing extra.
    if (!bodyRef.current || !lamps || placedAt.current === ambient.time) return;
    placedAt.current = ambient.time;
    place(bodyRef.current, lamps, ambient.time);
  });

  return (
    <>
      <instancedMesh
        ref={bodyRef}
        args={[geometries.body, undefined, cars.length]}
        raycast={() => null}
        frustumCulled={false /* traffic spans the whole avenue */}
      >
        <meshStandardMaterial vertexColors roughness={0.3} metalness={0.55} />
      </instancedMesh>
      <instancedMesh ref={lampRef} args={[geometries.lamp, undefined, cars.length]} raycast={() => null} frustumCulled={false}>
        <meshBasicMaterial vertexColors />
      </instancedMesh>
    </>
  );
}
