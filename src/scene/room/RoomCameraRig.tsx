import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { CameraControls, CameraControlsImpl } from '@react-three/drei';
import { CatmullRomCurve3, PerspectiveCamera, Vector3 } from 'three';
import type { RoomId } from '../../data/rooms';
import { useApp, type RoomView } from '../../state/appState';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { beat, fadeScene } from '../../lib/fade';
import { VIEWPOINTS, WALK, furnitureAt, inStructure, toLocal, toWorld, type Point } from './layout';
import { KEYS, held, onWalkInput, press, release } from './walk';

const { ACTION } = CameraControlsImpl;
/** The camera orbits a target this close in front of it, which reads as turning your head. */
const LOOK_DISTANCE = 0.05;
/** The walk-in: long enough to read each beat of the floor-plan path, short enough not to keep anyone waiting. */
const WALK_SECONDS = 6.5;
/** Moves to or from the entry pass the mouth of the passage, so the camera never cuts through the bathroom wall. */
const PASSAGE: Point = [1.65, 1.6, -5.3];
/** Which floor-plan space a room-local point is in. */
const zoneOf = (x: number, z: number): RoomView => (z < -5.6 ? (x > 1.2 ? 'entry' : 'bathroom') : z > 0.3 ? 'balcony' : 'bedroom');
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const eye = new Vector3();
const look = new Vector3();
/** A slow, unhurried walk (m/s) and head turn (rad/s); inertia eases into and out of both. */
const WALK_SPEED = 1.1;
const TURN_SPEED = 1.1;
const INERTIA = 5;
const step = new Vector3();
const facing = new Vector3();
const desired = new Vector3();

/**
 * The room's only camera controller. It owns the camera from the moment the room scene mounts
 * (the exterior rig is unmounted with the exterior scene), so there is never more than one.
 */
export function RoomCameraRig({ id, floor }: { id: RoomId; floor: number }) {
  const ref = useRef<CameraControlsImpl>(null);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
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
  const walkedOff = useRef(false);

  // The walk-in path in world space: eye positions, and look directions interpolated so the head turns smoothly.
  const walk = useMemo(() => {
    const eyes = WALK.map((p) => new Vector3(...toWorld(id, floor, p.position)));
    const dirs = WALK.map((p, i) => new Vector3(...toWorld(id, floor, p.lookAt)).sub(eyes[i]!).normalize());
    return { eyes: new CatmullRomCurve3(eyes, false, 'centripetal'), dirs: new CatmullRomCurve3(dirs, false, 'centripetal') };
  }, [id, floor]);
  /** When the walk started (performance.now), or null when not walking. Wall-clock, so slow devices skip frames, not time. */
  const walkStart = useRef<number | null>(null);
  const invalidate = useThree((s) => s.invalidate);

  const velocity = useRef(new Vector3());
  const turnRate = useRef(0);
  const walking = useRef(false);

  // Walking with the keys or the walk buttons: camera-controls stays the only controller; this only moves it.
  useFrame((_, delta) => {
    const controls = ref.current;
    if (!controls || state.stage !== 'room') return;
    const dt = Math.min(delta, 0.05);
    const k = 1 - Math.exp(-dt * INERTIA);
    const ahead = (held.has('forward') ? 1 : 0) - (held.has('back') ? 1 : 0);
    const side = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
    const turn = (held.has('turnRight') ? 1 : 0) - (held.has('turnLeft') ? 1 : 0);
    controls.getPosition(eye);
    controls.getTarget(look);
    facing.subVectors(look, eye);
    const flat = Math.hypot(facing.x, facing.z) || 1;
    const fx = facing.x / flat;
    const fz = facing.z / flat;
    desired.set(fx * ahead - fz * side, 0, fz * ahead + fx * side);
    if (desired.lengthSq() > 0) desired.normalize().multiplyScalar(reducedMotion ? WALK_SPEED * 0.8 : WALK_SPEED);
    // Reduced motion: no easing in or out, so movement starts and stops with the key.
    velocity.current.lerp(desired, reducedMotion ? 1 : k);
    turnRate.current += (turn * TURN_SPEED - turnRate.current) * (reducedMotion ? 1 : k);

    if (held.size === 0 && velocity.current.lengthSq() < 1e-4 && Math.abs(turnRate.current) < 1e-3) {
      velocity.current.set(0, 0, 0);
      turnRate.current = 0;
      if (walking.current) {
        walking.current = false;
        const [x, z] = toLocal(id, floor, eye.x, eye.z);
        const [ox, oz] = toLocal(id, floor, 0, 0);
        const [dx, dz] = toLocal(id, floor, fx, fz);
        dispatch({ type: 'walked', at: [x, z, Math.atan2(dx - ox, dz - oz)] });
      }
      return;
    }
    walking.current = true;

    // Collisions in plan: try the full step, then slide along each axis.
    step.copy(velocity.current).multiplyScalar(dt);
    // Walls, glazing and the rail are never crossed; furniture only matters if not already standing in it.
    const standingIn = furnitureAt(...toLocal(id, floor, eye.x, eye.z));
    const free = (wx: number, wz: number) => {
      const [x, z] = toLocal(id, floor, wx, wz);
      const piece = furnitureAt(x, z);
      return !inStructure(x, z) && (piece < 0 || piece === standingIn);
    };
    if (!free(eye.x + step.x, eye.z + step.z)) {
      if (free(eye.x + step.x, eye.z)) step.z = 0;
      else if (free(eye.x, eye.z + step.z)) step.x = 0;
      else step.set(0, 0, 0);
      velocity.current.set(step.x ? velocity.current.x : 0, 0, step.z ? velocity.current.z : 0);
    }
    const a = -turnRate.current * dt;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const lx = facing.x * c + facing.z * sn;
    const lz = -facing.x * sn + facing.z * c;
    eye.add(step);
    void controls.setLookAt(eye.x, eye.y, eye.z, eye.x + lx, eye.y + facing.y, eye.z + lz, false);
    invalidate();
  });

  // Keys act only while the room view has focus, so arrow keys still scroll and edit everywhere else.
  useEffect(() => {
    const view = gl.domElement.closest<HTMLElement>('.stage-view');
    if (!view) return;
    const down = (e: KeyboardEvent) => {
      const move = KEYS[e.code];
      if (e.key === 'Escape') {
        release();
        velocity.current.set(0, 0, 0); // stop dead, no drift
        turnRate.current = 0;
      }
      if (!move || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      press(move);
    };
    const up = (e: KeyboardEvent) => {
      const move = KEYS[e.code];
      if (move) release(move);
    };
    const stop = () => release();
    view.addEventListener('keydown', down);
    view.addEventListener('keyup', up);
    view.addEventListener('blur', stop);
    onWalkInput(invalidate);
    return () => {
      view.removeEventListener('keydown', down);
      view.removeEventListener('keyup', up);
      view.removeEventListener('blur', stop);
      onWalkInput(null);
      release();
    };
  }, [gl, invalidate]);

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
    if (state.walkAt) {
      // Stay where the visitor walked to; the next move starts from the space they are in.
      lastView.current = zoneOf(state.walkAt[0], state.walkAt[1]);
      walkedOff.current = true;
      return;
    }
    controls.smoothTime = 0.55;
    const from = lastView.current;
    const to = state.roomView;
    lastView.current = to;
    const walked = walkedOff.current;
    walkedOff.current = false;
    // Waypoints that keep the camera out of walls: out of the bathroom through its opening, and via the passage mouth.
    const route: Point[] = [];
    if (smooth && from !== to) {
      if (from === 'bathroom' && walked) route.push(VIEWPOINTS.bathroom.position); // walked in deep
      if (from === 'entry' || to === 'entry') route.push(PASSAGE);
    }
    let cancelled = false;
    void (async () => {
      for (const p of route) {
        await beat(lookFrom(p, VIEWPOINTS[to].lookAt, true), 650);
        if (cancelled) return;
      }
      void goTo(to, smooth);
    })();
    return () => {
      cancelled = true;
    };
  }, [state.stage, state.roomView, state.walkAt === null]);

  useEffect(() => {
    cameraApi.current = {
      // Buttons say "look left/right"; orbiting a near target turns the opposite way, so invert.
      rotate: (azimuth, polar) => void ref.current?.rotate(-azimuth, -polar, smooth),
      zoom: () => undefined,
      // After walking, back to the current stop (which also puts the plan's dot back).
      reset: () => (state.walkAt ? dispatch({ type: 'setRoomView', view: state.roomView }) : void goTo(state.roomView, smooth)),
      focusSelected: () => void goTo(state.roomView, smooth),
    };
    return () => {
      cameraApi.current = null;
    };
  }, [cameraApi, smooth, state.roomView, state.walkAt]);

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
