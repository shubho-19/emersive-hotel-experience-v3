import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { CubeCamera, HalfFloatType, WebGLCubeRenderTarget, type Object3D, type Texture } from 'three';
import { daylight } from './daylight';

/**
 * One reflection probe for the whole exterior: the real scene captured from over the river, so the
 * water, the façade glass and the city's windows reflect the tower, the skyline and the sky instead of
 * a generic environment. It is captured once per time of day, never per frame.
 *
 * Two targets alternate, so nothing ever samples the cube it is being rendered into.
 */
const targets = [0, 1].map(() => new WebGLCubeRenderTarget(256, { type: HalfFloatType }));
let current = 0;
const probe = new CubeCamera(0.05, 4000, targets[0]!);
/** Over the river for the exterior; the room scene moves it into the room. */
export const RIVER_PROBE: [number, number, number] = [0, 4, 170];

/** Surfaces that must not appear in their own reflection (the water). */
export const hiddenFromProbe = new Set<Object3D>();
/** Setters called with the newest capture: materials and shaders that reflect it. */
export const reflectionUsers = new Set<(texture: Texture) => void>();

/** Captures after the scene has loaded, whenever the time-of-day blend comes to rest, and when the probe moves. */
export function ReflectionProbe({ at }: { at: [number, number, number] }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const captured = useRef(-1);

  useEffect(() => {
    probe.position.set(...at);
    captured.current = -1;
  }, [at[0], at[1], at[2]]);

  useEffect(
    () => () => {
      scene.environment = null;
      targets.forEach((t) => t.dispose());
    },
    [scene],
  );

  useFrame(() => {
    const t = daylight.value;
    if ((t !== 0 && t !== 1) || t === captured.current) return;
    captured.current = t;
    current = 1 - current;
    probe.renderTarget = targets[current]!;
    hiddenFromProbe.forEach((o) => (o.visible = false));
    probe.update(gl, scene);
    hiddenFromProbe.forEach((o) => (o.visible = true));
    const texture = targets[current]!.texture;
    texture.needsPMREMUpdate = true; // standard materials use a prefiltered copy; refresh it
    scene.environment = texture;
    reflectionUsers.forEach((use) => use(texture));
    invalidate();
  });

  return null;
}
