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
 * the balcony), matching the Blender room (blender/build_room.py): the entry passage, the bedroom with the
 * bed and window, the window itself, and the balcony.
 */
export const VIEWPOINTS: Record<RoomView | 'entry', Viewpoint> = {
  entry: { position: [1.75, 1.6, -8.5], lookAt: [0.9, 1.35, -3.0] },
  overview: { position: [1.7, 1.6, -5.0], lookAt: [-1.4, 1.0, -1.6] },
  window: { position: [0.6, 1.6, -1.6], lookAt: [-0.4, 1.4, 8] },
  balcony: { position: [0.4, 1.65, 1.9], lookAt: [5, -2.5, 30] },
};

/** Converts a room-local point to world space for the given room. */
export function toWorld(id: RoomId, floor: number, p: Point): [number, number, number] {
  const { origin, rotationY } = roomFrame(floor, roomIndexOf(id));
  const c = Math.cos(rotationY);
  const s = Math.sin(rotationY);
  return [origin[0] + p[0] * c + p[2] * s, origin[1] + p[1], origin[2] - p[0] * s + p[2] * c];
}
