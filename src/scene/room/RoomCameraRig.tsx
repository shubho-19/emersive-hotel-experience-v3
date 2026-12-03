import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { CameraControls, CameraControlsImpl } from '@react-three/drei';
import { CatmullRomCurve3, PerspectiveCamera, Vector3 } from 'three';
import type { RoomId } from '../../data/rooms';
import { useApp, type RoomView } from '../../state/appState';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { beat, fadeScene } from '../../lib/fade';
import { VIEWPOINTS, WALK, toWorld, type Point } from './layout';

const { ACTION } = CameraControlsImpl;
/** The camera orbits a target this close in front of it, which reads as turning your head. */
const LOOK_DISTANCE = 0.05;
/** The walk-in: long enough to read each beat of the floor-plan path, short enough not to keep anyone waiting. */
const WALK_SECONDS = 6.5;
/** Moves to or from the entry pass the mouth of the passage, so the camera never cuts through the bathroom wall. */
const PASSAGE: Point = [1.65, 1.6, -5.3];
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const eye = new Vector3();
const look = new Vector3();

/**
 * The room's only camera controller. It owns the camera from the moment the room scene mounts
 * (the exterior rig is unmounted with the exterior scene), so there is never more than one.
 */
export function RoomCameraRig({ id, floor }: { id: RoomId; floor: number }) {
  const ref = useRef<CameraControlsImpl>(null);
  const camera = useThree((s) => s.camera);
  const { state, dispatch, cameraApi } = useApp();
  const reducedMotion = useReducedMotion();
  const smooth = !reducedMotion;

  const lookFrom = (position: Point, lookAt: Point, transition: boolean) => {
    const controls = ref.current;
    if (!controls) return Promise.resolve();
    const [px, py, pz] = toWorld(id, floor, position);
    const [tx, ty, tz] = toWorld(id, floor, lookAt);
    const len = Math.hypot(tx - px, ty - py, tz - pz);
    const k = LOOK_DISTANCE / len;
    return controls.setLookAt(px, py, pz, px + (tx - px) * k, py + (ty - py) * k, pz + (tz - pz) * k, transition);
  };
  const goTo = (view: RoomView, transition: boolean) => lookFrom(VIEWPOINTS[view].position, VIEWPOINTS[view].lookAt, transition);
  const lastView = useRef<RoomView>(state.roomView);

  // The walk-in path in world space: eye positions, and look directions interpolated so the head turns smoothly.
  const walk = useMemo(() => {
    const eyes = WALK.map((p) => new Vector3(...toWorld(id, floor, p.position)));
    const dirs = WALK.map((p, i) => new Vector3(...toWorld(id, floor, p.lookAt)).sub(eyes[i]!).normalize());
    return { eyes: new CatmullRomCurve3(eyes, false, 'centripetal'), dirs: new CatmullRomCurve3(dirs, false, 'centripetal') };
  }, [id, floor]);
  /** When the walk started (performance.now), or null when not walking. Wall-clock, so slow devices skip frames, not time. */
  const walkStart = useRef<number | null>(null);
  const invalidate = useThree((s) => s.invalidate);

  useFrame(() => {
    const controls = ref.current;
    if (walkStart.current === null || !controls) return;
    if (state.stage !== 'entry') {
      walkStart.current = null; // skipped
      return;
    }
    const progress = Math.min(1, (performance.now() - walkStart.current) / 1000 / WALK_SECONDS);
    const t = easeInOut(progress);
    walk.eyes.getPointAt(t, eye);
    walk.dirs.getPointAt(t, look).normalize().multiplyScalar(LOOK_DISTANCE).add(eye);
    void controls.setLookAt(eye.x, eye.y, eye.z, look.x, look.y, look.z, false);
    if (progress < 1) invalidate();
    else {
      walkStart.current = null;
      dispatch({ type: 'entryDone' });
    }
  });

  // Interior lens: wider and with a near plane that suits a room. Restored for the exterior on unmount.
  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.fov = 52;
    camera.near = 0.05;
    camera.updateProjectionMatrix();
    return () => {
      camera.fov = 35;
      camera.near = 1;
      camera.updateProjectionMatrix();
    };
  }, [camera]);

  // Arrival: walk in along the floor-plan path, or cut straight to the room when motion is reduced or skipped.
  useEffect(() => {
    const controls = ref.current;
    if (!controls) return;
    if (state.stage === 'entry') {
      controls.enabled = false;
      void lookFrom(WALK[0]!.position, WALK[0]!.lookAt, false);
      void fadeScene(0, 500);
      walkStart.current = performance.now();
      invalidate();
    } else {
      void goTo(state.roomView, false);
      void fadeScene(0, smooth ? 250 : 0);
    }
    // Mount only: later changes are handled below.
  }, []);

  // Free exploration once arrived; moving between stops reads as a few calm steps.
  useEffect(() => {
    const controls = ref.current;
    if (!controls || state.stage !== 'room') return;
    controls.enabled = true;
    controls.smoothTime = 0.55;
    const from = lastView.current;
    lastView.current = state.roomView;
    let cancelled = false;
    if (smooth && from !== state.roomView && (from === 'entry' || state.roomView === 'entry')) {
      const to = VIEWPOINTS[state.roomView];
      void beat(lookFrom(PASSAGE, to.lookAt, true), 650).then(() => {
        if (!cancelled) void goTo(state.roomView, true);
      });
    } else {
      void goTo(state.roomView, smooth);
    }
    return () => {
      cancelled = true;
    };
  }, [state.stage, state.roomView]);

  useEffect(() => {
    cameraApi.current = {
      // Buttons say "look left/right"; orbiting a near target turns the opposite way, so invert.
      rotate: (azimuth, polar) => void ref.current?.rotate(-azimuth, -polar, smooth),
      zoom: () => undefined,
      reset: () => void goTo(state.roomView, smooth),
      focusSelected: () => void goTo(state.roomView, smooth),
    };
    return () => {
      cameraApi.current = null;
    };
  }, [cameraApi, smooth, state.roomView]);

  return (
    <CameraControls
      ref={ref}
      makeDefault
      minDistance={LOOK_DISTANCE}
      maxDistance={LOOK_DISTANCE}
      // Rest sooner at the end of a move so rendering stops; the remaining drift is imperceptible indoors.
      restThreshold={0.05}
      azimuthRotateSpeed={-0.35}
      polarRotateSpeed={-0.35}
      minPolarAngle={Math.PI / 2 - 0.55}
      maxPolarAngle={Math.PI / 2 + 0.45}
      mouseButtons={{ left: ACTION.ROTATE, middle: ACTION.NONE, right: ACTION.NONE, wheel: ACTION.NONE }}
      touches={{ one: ACTION.TOUCH_ROTATE, two: ACTION.NONE, three: ACTION.NONE }}
    />
  );
}
