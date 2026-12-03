import { useLayoutEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, DoubleSide, ShaderMaterial, type InstancedMesh } from 'three';
import { BALCONY_DEPTH, BAYS, GLAZING, type Bay } from '../data/building';
import { ROOMS } from '../data/rooms';
import { writeInstances, type InstanceTransform } from './instancing';
import { eased } from './daylight';

/** Glazing sits just outside the bronze frame line, 5 cm above the floor. */
export const WINDOW_OFFSET = 0.05;
export const GLAZING_CENTRE_Y = 0.05 + GLAZING.height / 2;

const vacant = new Set<string>(ROOMS.map((r) => r.id));
const roomId = (bay: Bay) => bay.room && `${bay.room.floor}${String(bay.room.index).padStart(2, '0')}`;

/** Deterministic 0..1 value per bay so the façade looks lived-in but never changes between loads. */
function hash(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function transformOf(bay: Bay, out = 0): InstanceTransform {
  const [x, y, z] = bay.position;
  const s = Math.sin(bay.rotationY);
  const c = Math.cos(bay.rotationY);
  const d = WINDOW_OFFSET + out;
  return { position: [x + s * d, y + GLAZING_CENTRE_Y, z + c * d], rotationY: bay.rotationY };
}

const glass: InstanceTransform[] = [];
const tints: Color[] = [];
const lit: InstanceTransform[] = [];
const litTones: Color[] = [];
const tintA = new Color('#78828c');
const tintB = new Color('#949ca4');
const warm = new Color('#ffcf98');

BAYS.forEach((bay, i) => {
  const id = roomId(bay);
  if (id && vacant.has(id)) return; // vacant rooms are drawn by VacantRooms
  const h = hash(i);
  glass.push(transformOf(bay));
  tints.push(tintA.clone().lerp(tintB, h));
  // About a third of rooms have lights on after dark.
  if (h < 0.34) {
    lit.push(transformOf(bay, 0.01));
    litTones.push(warm.clone().multiplyScalar(0.45 + h * 1.6));
  }
});

/** Glass balustrade on every balcony, between the bronze shoe and handrail of the Blender bay (0.1 m to 1.04 m). */
const RAIL_HEIGHT = 0.94;
const railAt = (bay: Bay, along: number): InstanceTransform => {
  const [x, y, z] = bay.position;
  const s = Math.sin(bay.rotationY);
  const c = Math.cos(bay.rotationY);
  const d = BALCONY_DEPTH - 0.08;
  return { position: [x + s * d + c * along, y + 0.1 + RAIL_HEIGHT / 2, z + c * d - s * along], rotationY: bay.rotationY };
};
const rails = BAYS.map((bay) => railAt(bay, 0));
/** Bronze posts clamping the glass, about every 1.4 m. */
const posts = BAYS.flatMap((bay) => [-2.05, -0.7, 0.7, 2.05].map((along) => railAt(bay, along)));

/**
 * Night glow behind sheer curtains: brighter low down, soft vertical pleats, faded at the edges.
 * Opacity follows the time of day, so the panes vanish into the glass at golden hour.
 */
const litMaterial = new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: { uNight: { value: 0 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vTone;
    void main() {
      vUv = uv;
      vTone = instanceColor;
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform float uNight;
    varying vec2 vUv;
    varying vec3 vTone;
    void main() {
      float pleats = 0.85 + 0.15 * sin(vUv.x * 90.0);
      float fall = mix(1.0, 0.65, vUv.y);
      float edge = smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.94, vUv.x);
      gl_FragColor = vec4(vTone * pleats * fall, uNight * edge);
      #include <colorspace_fragment>
    }`,
});

/** All occupied windows and every balcony balustrade in four draw calls. They are not interactive. */
export function FacadeWindows() {
  const glassRef = useRef<InstancedMesh>(null);
  const litRef = useRef<InstancedMesh>(null);
  const railRef = useRef<InstancedMesh>(null);
  const postRef = useRef<InstancedMesh>(null);

  useLayoutEffect(() => {
    const g = glassRef.current;
    const l = litRef.current;
    if (g) {
      writeInstances(g, glass);
      tints.forEach((c, i) => g.setColorAt(i, c));
      if (g.instanceColor) g.instanceColor.needsUpdate = true;
    }
    if (railRef.current) writeInstances(railRef.current, rails);
    if (postRef.current) writeInstances(postRef.current, posts);
    if (l) {
      writeInstances(l, lit);
      litTones.forEach((c, i) => l.setColorAt(i, c));
      if (l.instanceColor) l.instanceColor.needsUpdate = true;
    }
  }, []);

  useFrame(() => {
    litMaterial.uniforms.uNight!.value = 1 - eased();
  });

  return (
    <>
      <instancedMesh ref={glassRef} args={[undefined, undefined, glass.length]} raycast={() => null}>
        <planeGeometry args={[GLAZING.width, GLAZING.height]} />
        <meshStandardMaterial roughness={0.07} metalness={1} envMapIntensity={0.9} />
      </instancedMesh>
      <instancedMesh
        ref={litRef}
        args={[undefined, litMaterial, lit.length]}
        raycast={() => null}
        renderOrder={2}
      >
        <planeGeometry args={[GLAZING.width - 0.1, GLAZING.height - 0.1]} />
      </instancedMesh>
      <instancedMesh ref={railRef} args={[undefined, undefined, rails.length]} raycast={() => null} renderOrder={3}>
        <planeGeometry args={[GLAZING.width, RAIL_HEIGHT]} />
        <meshStandardMaterial color="#b9cbcf" roughness={0.04} metalness={0.5} transparent opacity={0.38} depthWrite={false} side={DoubleSide} />
      </instancedMesh>
      <instancedMesh ref={postRef} args={[undefined, undefined, posts.length]} raycast={() => null}>
        <boxGeometry args={[0.05, RAIL_HEIGHT, 0.05]} />
        <meshStandardMaterial color="#6b5338" roughness={0.35} metalness={0.8} />
      </instancedMesh>
    </>
  );
}
