import { useEffect, useRef } from 'react';
import { CameraControls, CameraControlsImpl } from '@react-three/drei';
import { BALCONY_DEPTH, floorBase, roomSlot, TOWER_HEIGHT } from '../data/building';
import { getRoom, roomIndexOf, type RoomId } from '../data/rooms';
import { useApp } from '../state/appState';
import { useReducedMotion } from '../lib/useReducedMotion';
import { beat, fadeScene } from '../lib/fade';
import { loadRoomAssets, whenRoomShown } from '../lib/roomAssets';
import { loadNightMaps } from './nightMaps';

const { ACTION } = CameraControlsImpl;

/** Opening overview: from over the river, the sunlit river façade and west end at golden hour. */
const HOME = { position: [-165, 38, 255], target: [8, TOWER_HEIGHT * 0.42, 0] } as const;
const MIN_ORBIT_DISTANCE = 20;

/** Window centre, outward normal and façade-right vector for a room. */
function facade(id: RoomId) {
  const room = getRoom(id);
  const { position, normal } = roomSlot(room.floor, roomIndexOf(id));
  const [nx, , nz] = normal;
  return { p: position, eye: floorBase(room.floor) + 1.6, nx, nz, rx: -nz, rz: nx };
}

/**
 * The exterior's only camera controller. During the approach it disables user input and
 * hands over by fading to black; the room scene's rig then owns the camera.
 */
export function CameraRig() {
  const controlsRef = useRef<CameraControlsImpl>(null);
  const { state, dispatch, cameraApi } = useApp();
  const reducedMotion = useReducedMotion();
  const smooth = !reducedMotion;
  const selectedRef = useRef(state.selectedRoomId);
  selectedRef.current = state.selectedRoomId;

  /** An angled three-quarter view of the room's façade, so its balcony and neighbours read in context. */
  const focusSelected = (transition: boolean) => {
    const controls = controlsRef.current;
    const id = selectedRef.current;
    if (!controls || !id) return Promise.resolve();
    const { p, nx, nz, rx, rz } = facade(id);
    // Starting a new transition cancels any move already in progress.
    return controls.setLookAt(
      p[0] + nx * 70 + rx * 28,
      p[1] + 14,
      p[2] + nz * 70 + rz * 28,
      p[0],
      p[1],
      p[2],
      transition,
    );
  };

  // Initial framing, saved as the reset state.
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    void controls.setLookAt(...HOME.position, ...HOME.target, false);
    controls.saveState();
    if (selectedRef.current) void focusSelected(false);
    void fadeScene(0, smooth ? 450 : 0); // first load, or returning from a room
    // The golden-hour scene is showing: fetch the night set in the background.
    const night = setTimeout(() => void loadNightMaps().catch(() => undefined), 1500);
    return () => clearTimeout(night);
  }, []);

  useEffect(() => {
    if (state.stage === 'exterior') void focusSelected(smooth);
    // Only re-run when the selection changes.
  }, [state.selectedRoomId]);

  // Approach: settle on the façade, glide to the balcony edge at eye height, then fade for the cut inside.
  useEffect(() => {
    const controls = controlsRef.current;
    const id = selectedRef.current;
    if (state.stage !== 'approach' || !controls || !id) return;
    let cancelled = false;
    const { p, eye, nx, nz, rx, rz } = facade(id);
    controls.enabled = false;
    controls.minDistance = 1;
    // Download the room while the camera moves (usually already done on selection).
    void import('./room/RoomScene');
    void loadRoomAssets();

    // Beats are time-boxed (about 3 s in total) so the walk-in stays brief; Skip ends it at any point.
    void (async () => {
      controls.smoothTime = 0.45;
      await beat(focusSelected(true), 1100);
      if (cancelled) return;
      // Hold on the façade, with the loader showing, until the room is in the scene: the glide then looks into
      // the furnished room, never through an empty bay, and the cut never lands on an empty view.
      await whenRoomShown();
      if (cancelled) return;
      controls.smoothTime = 0.5;
      const out = BALCONY_DEPTH + 2.2;
      await beat(controls.setLookAt(
        p[0] + nx * out + rx * 0.6,
        eye,
        p[2] + nz * out + rz * 0.6,
        p[0] - nx * 4,
        eye - 0.2,
        p[2] - nz * 4,
        true,
      ), 1300);
      if (cancelled) return;
      await fadeScene(1, 350);
      if (!cancelled) dispatch({ type: 'approachDone' });
    })();

    return () => {
      cancelled = true;
      controls.enabled = true;
      controls.minDistance = MIN_ORBIT_DISTANCE;
      controls.smoothTime = 0.6;
    };
  }, [state.stage]);

  useEffect(() => {
    cameraApi.current = {
      rotate: (azimuth, polar) => void controlsRef.current?.rotate(azimuth, polar, smooth),
      zoom: (factor) => {
        const controls = controlsRef.current;
        if (controls) void controls.dollyTo(controls.distance * factor, smooth);
      },
      reset: () => void controlsRef.current?.reset(smooth),
      focusSelected: () => void focusSelected(smooth),
    };
    return () => {
      cameraApi.current = null;
    };
  }, [cameraApi, smooth]);

  return (
    <CameraControls
      ref={controlsRef}
      makeDefault
      minDistance={MIN_ORBIT_DISTANCE}
      maxDistance={650}
      minPolarAngle={0.15}
      maxPolarAngle={Math.PI / 2 - 0.04}
      smoothTime={0.6}
      // Keep the tower centred: no panning; one-finger touch rotates, two fingers zoom.
      mouseButtons={{ left: ACTION.ROTATE, middle: ACTION.DOLLY, right: ACTION.NONE, wheel: ACTION.DOLLY }}
      touches={{ one: ACTION.TOUCH_ROTATE, two: ACTION.TOUCH_DOLLY, three: ACTION.NONE }}
    />
  );
}
