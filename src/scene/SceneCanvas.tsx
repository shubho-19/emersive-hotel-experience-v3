import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import { useProgress } from '@react-three/drei';
import { sceneFor, useApp } from '../state/appState';
import { maxPixelRatio } from '../lib/webgl';
import { useReducedMotion } from '../lib/useReducedMotion';
import { AmbientClock } from './ambient';
import { DaylightBlend } from './daylight';
import { fadeScene } from '../lib/fade';
import { failRoomLoad, loadRoomAssets, useRoomLoad } from '../lib/roomAssets';
import { RoomLoader } from '../ui/RoomLoader';
import { Surroundings } from './Surroundings';
import { City, Site, TowerBays, Trees } from './Exterior';
import { RIVER_PROBE, ReflectionProbe } from './reflections';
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
  const interiorId = state.stage !== 'exterior' ? state.selectedRoomId : null;
  const roomLoad = useRoomLoad();

  // Preload the room as soon as one is selected: by the time the visitor enters, it is usually here.
  useEffect(() => {
    if (!state.selectedRoomId) return;
    void import('./room/RoomScene');
    void loadRoomAssets();
  }, [state.selectedRoomId]);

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
        <DaylightBlend
          day={state.daylight}
          instant={reducedMotion}
          // Night couldn't load: put the switch back rather than claim night while the scene stays golden.
          onNightFailed={() => dispatch({ type: 'nightFailed' })}
        />
        {/* The Blender-built world: held on black, with progress, until its model, lightmaps and panorama arrive. */}
        <Suspense fallback={<CutToBlack />}>
          <Surroundings />
          <Site />
          <City />
          <Trees />
          {/* The façade stays in both scenes: from inside, it is the room's own balcony and its neighbours. */}
          <TowerBays />
          <FacadeWindows />
          {scene === 'exterior' ? (
            <>
              <VacantRooms />
              <CameraRig />
              {/* Outside, reflections come from over the river; the room captures its own once it has loaded. */}
              <ReflectionProbe at={RIVER_PROBE} />
            </>
          ) : (
            !roomLoad.urls && <CutToBlack />
          )}
          {/* The room mounts from the start of the approach, in one place, so the cut inside never remounts it. */}
          {interiorId && roomLoad.urls && (
            <RoomErrorBoundary key={roomLoad.urls.model}>
              <Suspense fallback={scene === 'room' ? <CutToBlack /> : null}>
                <RoomScene id={interiorId} urls={roomLoad.urls} explore={scene === 'room'} />
              </Suspense>
            </RoomErrorBoundary>
          )}
        </Suspense>
      </Canvas>
      <SceneFade roomId={interiorId && !roomLoad.shown ? interiorId : null} inRoom={interiorId !== null} />
      {state.stage !== 'exterior' && <RoomLoader />}
    </>
  );
}

/**
 * Black cut while the exterior loads or a downloaded room is prepared. The exterior's progress counts files
 * (the loaders don't report bytes), and says so.
 */
function SceneFade({ roomId, inRoom }: { roomId: string | null; inRoom: boolean }) {
  const { active, loaded, total } = useProgress();
  // The cut into a room that is already built is a plain fade: nothing to report.
  if (inRoom && !roomId) return <div id="scene-fade" className="scene-fade" aria-hidden="true" />;
  return (
    <div id="scene-fade" className="scene-fade" aria-hidden="true">
      {roomId ? (
        <p>Preparing room {roomId}…</p>
      ) : (
        <p>{active ? `Loading the hotel: ${loaded} of ${total} files` : 'Loading the hotel…'}</p>
      )}
      {active && !roomId ? <progress max={total} value={loaded} /> : <progress />}
    </div>
  );
}

/** A room that downloaded but can't be built (a corrupt file, a decoder failure) shows the loader's retry instead. */
class RoomErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    failRoomLoad();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** While the room loads (for example after a skipped or reduced-motion entry), hold on black rather than an empty sky. */
function CutToBlack() {
  useEffect(() => {
    void fadeScene(1, 0);
    // If what replaces this never fades in itself, don't stay black.
    return () => void fadeScene(0, 250);
  }, []);
  return null;
}
