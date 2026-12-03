import { lazy, Suspense, useEffect, useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { useProgress } from '@react-three/drei';
import { sceneFor, useApp } from '../state/appState';
import { maxPixelRatio } from '../lib/webgl';
import { useReducedMotion } from '../lib/useReducedMotion';
import { AmbientClock } from './ambient';
import { DaylightBlend } from './daylight';
import { fadeScene } from '../lib/fade';
import { Surroundings } from './Surroundings';
import { City, Site, TowerBays, Trees } from './Exterior';
import { RIVER_PROBE, ReflectionProbe } from './reflections';
import { toWorld } from './room/layout';
import { getRoom } from '../data/rooms';
import { FacadeWindows } from './FacadeWindows';
import { VacantRooms } from './VacantRooms';
import { CameraRig } from './CameraRig';

/** Interiors load only when a visitor enters a room. */
const RoomScene = lazy(() => import('./room/RoomScene'));

/** Loaded lazily so three.js stays out of the initial bundle. One canvas hosts one scene at a time. */
export default function SceneCanvas() {
  const { state, dispatch } = useApp();
  // Aborted on unmount, so the deliberate context release when leaving 3D isn't reported as a loss.
  const listeners = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    listeners.current = controller;
    return () => controller.abort();
  }, []);

  const scene = sceneFor(state.stage);
  const reducedMotion = useReducedMotion();
  const roomId = scene === 'room' ? state.selectedRoomId : null;
  // Reflections come from over the river outside, and from the middle of the room inside.
  const probeAt = roomId ? toWorld(roomId, getRoom(roomId).floor, [0, 1.5, -3.2]) : RIVER_PROBE;

  return (
    <>
      <Canvas
        className="tower-canvas"
        aria-hidden="true"
        frameloop="demand"
        dpr={[1, maxPixelRatio()]}
        camera={{ fov: 35, near: 1, far: 4000, position: [150, 70, 215] }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        onCreated={({ gl, scene, get }) => {
          gl.domElement.addEventListener(
            'webglcontextlost',
            (event) => {
              event.preventDefault();
              dispatch({ type: 'setWebgl', status: 'lost' });
            },
            { signal: listeners.current.signal },
          );
          if (import.meta.env.DEV) {
            // Development-only measurement hook: draw calls and triangles of the last frame.
            (window as unknown as { __renderInfo: () => unknown }).__renderInfo = () => ({ ...gl.info.render });
            Object.assign(window, { __scene: scene, __r3f: get });
          }
          dispatch({ type: 'setWebgl', status: 'ready' });
        }}
      >
        <AmbientClock active={state.motion && !reducedMotion} />
        <DaylightBlend day={state.daylight} instant={reducedMotion} />
        {/* The Blender-built world: held on black, with progress, until its model, lightmaps and panorama arrive. */}
        <Suspense fallback={<CutToBlack />}>
          <Surroundings />
          <Site />
          <City />
          <Trees />
          <ReflectionProbe at={probeAt} />
          {/* The façade stays in both scenes: from inside, it is the room's own balcony and its neighbours. */}
          <TowerBays />
          <FacadeWindows />
          {scene === 'exterior' ? (
            <>
              <VacantRooms />
              <CameraRig />
            </>
          ) : (
            roomId && (
              <Suspense fallback={<CutToBlack />}>
                <RoomScene id={roomId} />
              </Suspense>
            )
          )}
        </Suspense>
      </Canvas>
      <SceneFade roomId={state.selectedRoomId} />
    </>
  );
}

/** Black cut while the exterior or a room loads, with real loading progress. */
function SceneFade({ roomId }: { roomId: string | null }) {
  const { active, progress } = useProgress();
  return (
    <div id="scene-fade" className="scene-fade" aria-hidden="true">
      <p>{roomId ? `Preparing room ${roomId}…` : 'Loading the hotel…'}</p>
      {active ? <progress max={100} value={progress} /> : <progress />}
    </div>
  );
}

/** While the room loads (for example after a skipped or reduced-motion entry), hold on black rather than an empty sky. */
function CutToBlack() {
  useEffect(() => {
    void fadeScene(1, 0);
  }, []);
  return null;
}
