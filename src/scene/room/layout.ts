import { roomFrame } from '../../data/building';
import { roomIndexOf, type RoomId } from '../../data/rooms';
import type { RoomView } from '../../state/appState';

export type Point = readonly [number, number, number];
interface Viewpoint {
  position: Point;
  lookAt: Point;
}

/**
 * Eye-height camera positions in room-local metres (origin on the glazing line at floor level, +Z toward
 * the balcony), matching the Blender room (blender/build_room.py) and the stops on the floor plan.
 */
export const VIEWPOINTS: Record<RoomView, Viewpoint> = {
  entry: { position: [1.75, 1.6, -8.5], lookAt: [0.9, 1.35, -3.0] },
  bathroom: { position: [-0.45, 1.6, -5.25], lookAt: [-1.9, 1.15, -7.6] },
  bedroom: { position: [1.7, 1.6, -5.0], lookAt: [-1.4, 1.0, -1.6] },
  lounge: { position: [0.9, 1.55, -2.7], lookAt: [-0.9, 1.15, 1.5] },
  balcony: { position: [0.4, 1.65, 1.9], lookAt: [5, -2.5, 30] },
};

/**
 * The walk-in, traced from the floor plan's camera path: through the door, past the bathroom to the bedroom
 * reveal, across the lounge and out through the sliding doors to the balcony. Each point pairs where the
 * eye is with where it looks; the camera glides through them on one smooth curve.
 */
export const WALK: readonly Viewpoint[] = [
  { position: [1.85, 1.62, -8.9], lookAt: [1.4, 1.45, -4.0] },
  { position: [1.6, 1.6, -6.4], lookAt: [0.2, 1.3, -3.0] },
  { position: [0.8, 1.6, -4.4], lookAt: [-1.8, 0.9, -3.2] },
  { position: [0.35, 1.58, -2.2], lookAt: [-0.6, 1.3, 2.0] },
  { position: [0.1, 1.6, -0.4], lookAt: [0.6, 1.2, 8.0] },
  VIEWPOINTS.balcony,
];

/** Converts a room-local point to world space for the given room. */
export function toWorld(id: RoomId, floor: number, p: Point): [number, number, number] {
  const { origin, rotationY } = roomFrame(floor, roomIndexOf(id));
  const c = Math.cos(rotationY);
  const s = Math.sin(rotationY);
  return [origin[0] + p[0] * c + p[2] * s, origin[1] + p[1], origin[2] - p[0] * s + p[2] * c];
}
