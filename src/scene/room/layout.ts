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
  // Just out through the doors, so the rail, planter and bistro table frame the view.
  balcony: { position: [-0.2, 1.62, 0.75], lookAt: [2.5, -7.5, 30] },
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

/** The inverse of toWorld, on the floor: room-local [x, z] of a world position. */
export function toLocal(id: RoomId, floor: number, wx: number, wz: number): [number, number] {
  const { origin, rotationY } = roomFrame(floor, roomIndexOf(id));
  const c = Math.cos(rotationY);
  const s = Math.sin(rotationY);
  const dx = wx - origin[0];
  const dz = wz - origin[2];
  return [dx * c - dz * s, dx * s + dz * c];
}

/** [x0, x1, z0, z1] in room metres. */
export type Rect = readonly [number, number, number, number];
/** [x, z, radius]. */
export type Round = readonly [number, number, number];

/**
 * The floor plan, matching blender/build_room.py: drawn by the floor-plan navigator and used as the
 * walls and furniture a walking visitor bumps into. Room: x across the bay (±2.75), z from the corridor
 * wall (−9.2) to the glazing (0); the balcony runs to its rail.
 */
export const PLAN = {
  halfWidth: 2.75,
  back: -9.2,
  balconyEdge: 2.55,
  /** Inside face of the balcony rail, and the fins either side of the balcony. */
  rail: 2.26,
  balconyHalfWidth: 2.5,
  /** Sliding doors in the glazing: the opening's half-width. */
  doorHalfWidth: 0.9,
  /** Partitions as thin rectangles: bathroom/bedroom (with the tub opening), bathroom/passage, WC. */
  walls: [
    [-2.75, -1.35, -5.66, -5.54],
    [0.15, 1.2, -5.66, -5.54],
    [1.14, 1.26, -9.2, -5.6],
    [-1.61, -1.49, -9.2, -7.9],
  ] as Rect[],
  /** Shower, WC, vanity, wardrobe; the tub is round. */
  fixtures: [
    [-1.5, 0, -9.2, -7.9],
    [-2.35, -1.95, -9.2, -8.62],
    [-2.75, -2.2, -7.75, -5.9],
    [2.15, 2.75, -8.9, -6.2],
  ] as Rect[],
  tub: { x: -0.6, z: -6.75, rx: 0.85, rz: 0.45 },
  /** Bed, console, desk, daybed; on the balcony, the lounger. */
  furniture: [
    [-2.6, -0.4, -4.2, -2.2],
    [2.3, 2.75, -4.4, -2.0],
    [2.15, 2.75, -1.65, -0.35],
    [-2.6, -0.95, -1.05, -0.3],
    [0.15, 0.85, 0.3, 2.1],
  ] as Rect[],
  /** Lounge chair and side table; on the balcony, the bistro table and its two chairs. */
  round: [
    [0.75, -1.35, 0.38],
    [-0.15, -0.95, 0.35],
    [-1.45, 1.2, 0.32],
    [-2.15, 1.3, 0.3],
    [-0.75, 1.3, 0.3],
  ] as Round[],
  planter: [1.45, 2.65, 1.45, 2.2] as Rect,
  /** Pillows on the bed: drawn only. */
  pillows: [-2.3, -1.9, -4.2, -2.2] as Rect,
} as const;

/** Half the width of a standing visitor, for collisions. */
const BODY = 0.3;

const hitsRect = (x: number, z: number, [x0, x1, z0, z1]: Rect) =>
  Math.hypot(x - Math.max(x0, Math.min(x, x1)), z - Math.max(z0, Math.min(z, z1))) < BODY;

/** The building itself at room-local [x, z]: walls, partitions, the glazing beside the doors and the balcony rail. Never crossed. */
export function inStructure(x: number, z: number): boolean {
  const half = z > 0 ? PLAN.balconyHalfWidth : PLAN.halfWidth;
  if (Math.abs(x) > half - BODY || z < PLAN.back + BODY || z > PLAN.rail - BODY) return true;
  if (Math.abs(z) < BODY && Math.abs(x) > PLAN.doorHalfWidth - BODY) return true;
  return PLAN.walls.some((r) => hitsRect(x, z, r));
}

const RECTS = [...PLAN.fixtures, ...PLAN.furniture, PLAN.planter];

/**
 * Which piece of furniture or fixture a visitor at room-local [x, z] would stand in: an index, or -1 for none.
 * Someone who starts inside one may step out of it, but not into another, and never through the structure.
 */
export function furnitureAt(x: number, z: number): number {
  const { tub } = PLAN;
  if (((x - tub.x) / (tub.rx + BODY)) ** 2 + ((z - tub.z) / (tub.rz + BODY)) ** 2 < 1) return 0;
  const r = RECTS.findIndex((rect) => hitsRect(x, z, rect));
  if (r >= 0) return 1 + r;
  const c = PLAN.round.findIndex(([cx, cz, rad]) => Math.hypot(x - cx, z - cz) < rad + BODY);
  return c >= 0 ? 1 + RECTS.length + c : -1;
}

/** Self-check: the rail, side walls and glazing hold; the doorway and stops are open. */
if (import.meta.env.DEV) {
  console.assert(inStructure(0, PLAN.rail) && inStructure(0, 3) && inStructure(2.5, 1) && inStructure(1.5, 0), 'balcony bounds');
  console.assert(!inStructure(0, 0), 'doorway open');
  for (const [view, { position: p }] of Object.entries(VIEWPOINTS)) {
    console.assert(!inStructure(p[0], p[2]) && furnitureAt(p[0], p[2]) < 0, 'stop stands clear: ' + view);
  }
}
