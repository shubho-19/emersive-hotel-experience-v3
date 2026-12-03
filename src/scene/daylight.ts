import { useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { loadNightMaps, nightMaps } from './nightMaps';

/**
 * Time of day as one number: 0 is night, 1 is golden hour. Scene parts read it each frame and blend
 * their colours and intensities, so a single toggle crossfades the whole scene.
 */
export const daylight = { value: 1 }; // the experience opens at golden hour

const BLEND_SECONDS = 1.4;

/** Eases `daylight.value` toward the target, requesting frames only while the blend is moving. */
export function DaylightBlend({ day, instant, onNightFailed }: { day: boolean; instant: boolean; onNightFailed: () => void }) {
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    // Night waits for its maps (normally already loaded in the background), then fades in.
    if (!day) void loadNightMaps().then(() => invalidate(), onNightFailed);
    if (instant && (day || nightMaps.ready)) daylight.value = day ? 1 : 0;
    invalidate();
  }, [day, instant, invalidate]);

  useFrame((_, delta) => {
    const target = day || !nightMaps.ready ? 1 : 0;
    if (instant) daylight.value = target;
    const gap = target - daylight.value;
    if (gap === 0) return;
    const step = Math.min(delta, 0.1) / BLEND_SECONDS;
    daylight.value = Math.abs(gap) <= step ? target : daylight.value + Math.sign(gap) * step;
    invalidate();
  }, -2);

  return null;
}

/** Smooth 0..1 curve for the blend, so it starts and lands gently. */
export const eased = () => daylight.value * daylight.value * (3 - 2 * daylight.value);
