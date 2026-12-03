import { useEffect, useRef, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Vector3 } from 'three';
import { ROOMS, roomIndexOf, type VacantRoom } from '../data/rooms';
import { BALCONY_DEPTH, GLAZING, floorBase, roomSlot } from '../data/building';
import { useApp } from '../state/appState';
import { useReducedMotion } from '../lib/useReducedMotion';
import { GLAZING_CENTRE_Y, WINDOW_OFFSET } from './FacadeWindows';

/** The frame is the full glazing; the lit pane sits inset within it so vacant rooms read by shape, not only colour. */
const FRAME_SIZE = [GLAZING.width, GLAZING.height] as const;
const EDGE = 0.22;
/** Four outline bars as [width, height, x, y]. */
const OUTLINE = [
  [FRAME_SIZE[0], EDGE, 0, FRAME_SIZE[1] / 2 - EDGE / 2],
  [FRAME_SIZE[0], EDGE, 0, -FRAME_SIZE[1] / 2 + EDGE / 2],
  [EDGE, FRAME_SIZE[1], -FRAME_SIZE[0] / 2 + EDGE / 2, 0],
  [EDGE, FRAME_SIZE[1], FRAME_SIZE[0] / 2 - EDGE / 2, 0],
] as const;
const toCamera = new Vector3();

function VacantRoomMarker({ room }: { room: VacantRoom }) {
  const { state, dispatch } = useApp();
  const [hovered, setHovered] = useState(false);
  const reducedMotion = useReducedMotion();
  const labelRef = useRef<HTMLSpanElement>(null);
  const selected = state.selectedRoomId === room.id;
  // On the approach the real room is behind the glass; the marker would only cover it.
  const approaching = selected && state.stage === 'approach';
  const slot = roomSlot(room.floor, roomIndexOf(room.id));
  const [nx, , nz] = slot.normal;
  const position: [number, number, number] = [
    slot.position[0] + nx * WINDOW_OFFSET,
    floorBase(room.floor) + GLAZING_CENTRE_Y,
    slot.position[2] + nz * WINDOW_OFFSET,
  ];

  useEffect(() => {
    if (!hovered) return;
    document.body.style.cursor = 'pointer';
    return () => {
      document.body.style.cursor = '';
    };
  }, [hovered]);

  // Hide the label when its façade faces away from the camera, so it never shows through the tower.
  useFrame(({ camera }) => {
    const label = labelRef.current;
    if (!label) return;
    toCamera.set(camera.position.x - position[0], 0, camera.position.z - position[2]);
    label.style.visibility = toCamera.x * nx + toCamera.z * nz > 0 ? 'visible' : 'hidden';
  });

  // First click (or tap) selects; clicking the selected room again enters it, like the Enter button.
  const select = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    dispatch(selected ? { type: 'enterRoom', skipMotion: reducedMotion } : { type: 'selectRoom', id: room.id });
  };

  return (
    <group
      position={position}
      rotation-y={slot.rotationY}
      onClick={select}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
      visible={!approaching}
    >
      {/* Warm interior glow behind the glass, inside a brass outline: a shape cue, not only colour. */}
      <mesh position-z={0.02}>
        <planeGeometry args={FRAME_SIZE} />
        <meshBasicMaterial color="#e9b97a" toneMapped={false} />
      </mesh>
      {OUTLINE.map(([w, h, x, y], i) => (
        <mesh key={i} position={[x, y, 0.06]}>
          <planeGeometry args={[w, h]} />
          <meshBasicMaterial color={selected ? '#fbf6ee' : hovered ? '#f0d3a2' : '#b98d4f'} toneMapped={false} />
        </mesh>
      ))}
      {/* HTML labels ignore the group's visibility, so the label is left out instead. */}
      {!approaching && (
        <Html position={[0, FRAME_SIZE[1] / 2 + 0.5, BALCONY_DEPTH + 0.3]} center zIndexRange={[10, 0]} aria-hidden="true">
          <span ref={labelRef} className={selected ? 'tower-label is-selected' : 'tower-label'}>
            {room.id}
            {selected && <span className="tower-label-action"> · Enter</span>}
          </span>
        </Html>
      )}
    </group>
  );
}

export function VacantRooms() {
  return (
    <>
      {ROOMS.map((room) => (
        <VacantRoomMarker key={room.id} room={room} />
      ))}
    </>
  );
}
