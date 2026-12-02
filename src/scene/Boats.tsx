import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  BoxGeometry,
  BufferAttribute,
  Color,
  DoubleSide,
  Matrix4,
  PlaneGeometry,
  ShaderMaterial,
  type BufferGeometry,
  type InstancedMesh,
  type MeshBasicMaterial,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RIVER } from '../data/building';
import { ambient } from './ambient';
import { eased } from './daylight';

/** Three river boats, a long ferry and two smaller launches, cruising the river with a soft wake. */
const BOATS = [
  { z: 150, dir: 1, speed: 5.5, phase: 0, length: 1.6, paint: '#e9e3d6' },
  { z: 245, dir: -1, speed: 4.2, phase: 900, length: 1.0, paint: '#7a2f28' },
  { z: 330, dir: 1, speed: 3.6, phase: 1700, length: 1.25, paint: '#d8d2c4' },
] as const;
const SPAN = 2600;

function shade(g: BufferGeometry, value: number): BufferGeometry {
  g.setAttribute('color', new BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(value), 3));
  return g;
}

/** Hull with a raked bow, a long cabin with dark windows, and a flat roof. Bow toward +X, 14 m long at scale 1. */
function hullGeometry(): BufferGeometry {
  const hull = new BoxGeometry(14, 1.2, 3.2, 4, 1, 1);
  const p = hull.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    if (x > 4) p.setZ(i, p.getZ(i) * (1 - ((x - 4) / 3) * 0.85)); // pointed bow
    if (p.getY(i) < 0) p.setZ(i, p.getZ(i) * 0.7); // narrower keel
  }
  hull.computeVertexNormals();
  const parts = [
    shade(hull.translate(0, 0.3, 0), 1),
    shade(new BoxGeometry(8, 1.1, 2.6).translate(-1.2, 1.45, 0), 0.25),
    shade(new BoxGeometry(8.6, 0.12, 3.0).translate(-1.2, 2.06, 0), 0.95),
  ];
  const merged = mergeGeometries(parts)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

/** Cabin window strip, lit warm at night. */
function windowGeometry(): BufferGeometry {
  return new BoxGeometry(7.6, 0.45, 2.66).translate(-1.2, 1.55, 0);
}

/** A V-shaped wake trailing the stern, fading with distance from the boat. */
const wakeMaterial = new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: DoubleSide,
  uniforms: { uTime: { value: 0 }, uStrength: { value: 0.5 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform float uStrength;
    varying vec2 vUv;
    void main() {
      float behind = vUv.x;               // 0 at the stern, 1 far behind
      float spread = 0.08 + behind * 0.42;
      float across = abs(vUv.y - 0.5);
      float arms = smoothstep(0.06, 0.0, abs(across - spread * 0.9)) + smoothstep(spread * 0.6, 0.0, across) * 0.5;
      float foam = 0.6 + 0.4 * sin(behind * 60.0 - uTime * 4.0 + across * 30.0);
      float a = arms * foam * (1.0 - behind) * uStrength;
      gl_FragColor = vec4(vec3(0.92, 0.94, 0.95), a);
    }`,
});

const m = new Matrix4();
const s = new Matrix4();

function place(hulls: InstancedMesh, windows: InstancedMesh, wakes: InstancedMesh, time: number) {
  BOATS.forEach((b, i) => {
    const x = ((((b.phase + time * b.speed) % SPAN) + SPAN) % SPAN - SPAN / 2) * b.dir;
    m.makeRotationY(b.dir === 1 ? 0 : Math.PI).setPosition(x, RIVER.level, b.z);
    m.multiply(s.makeScale(b.length, 1, 1));
    hulls.setMatrixAt(i, m);
    windows.setMatrixAt(i, m);
    // The wake plane starts at the stern and trails 60 m behind.
    m.makeRotationY(b.dir === 1 ? 0 : Math.PI).setPosition(x - b.dir * (7 * b.length + 30), RIVER.level + 0.05, b.z);
    wakes.setMatrixAt(i, m);
  });
  hulls.instanceMatrix.needsUpdate = true;
  windows.instanceMatrix.needsUpdate = true;
  wakes.instanceMatrix.needsUpdate = true;
}

export function Boats() {
  const hullRef = useRef<InstancedMesh>(null);
  const windowRef = useRef<InstancedMesh>(null);
  const wakeRef = useRef<InstancedMesh>(null);
  const geometries = useMemo(() => {
    // Wake plane: 60 m long, 24 m wide, lying on the water; UV x runs from the stern backward.
    const wake = new PlaneGeometry(60, 24).rotateX(-Math.PI / 2).rotateY(Math.PI);
    return { hull: hullGeometry(), window: windowGeometry(), wake };
  }, []);
  const placedAt = useRef(-1);

  useLayoutEffect(() => {
    const hulls = hullRef.current;
    if (!hulls || !windowRef.current || !wakeRef.current) return;
    const c = new Color();
    BOATS.forEach((b, i) => hulls.setColorAt(i, c.set(b.paint)));
    place(hulls, windowRef.current, wakeRef.current, ambient.time);
    return () => Object.values(geometries).forEach((g) => g.dispose());
  }, [geometries]);

  useFrame(() => {
    const night = 1 - eased();
    const windows = windowRef.current;
    if (windows) (windows.material as MeshBasicMaterial).color.setRGB(0.08 + 0.9 * night, 0.07 + 0.62 * night, 0.06 + 0.32 * night);
    wakeMaterial.uniforms.uTime!.value = ambient.time;
    wakeMaterial.uniforms.uStrength!.value = 0.55 - 0.35 * night;
    if (!hullRef.current || !windows || !wakeRef.current || placedAt.current === ambient.time) return;
    placedAt.current = ambient.time;
    place(hullRef.current, windows, wakeRef.current, ambient.time);
  });

  return (
    <>
      <instancedMesh ref={hullRef} args={[geometries.hull, undefined, BOATS.length]} raycast={() => null} frustumCulled={false}>
        <meshStandardMaterial vertexColors roughness={0.5} />
      </instancedMesh>
      <instancedMesh ref={windowRef} args={[geometries.window, undefined, BOATS.length]} raycast={() => null} frustumCulled={false}>
        <meshBasicMaterial />
      </instancedMesh>
      <instancedMesh
        ref={wakeRef}
        args={[geometries.wake, wakeMaterial, BOATS.length]}
        raycast={() => null}
        frustumCulled={false}
        renderOrder={1}
      />
    </>
  );
}
