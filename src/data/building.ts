/**
 * Building and site dimensions. The numbers live in building.json so the Blender build script
 * (blender/build_exterior.py) reads exactly the same values. World units are metres, Y is up,
 * the origin is the centre of the tower footprint at ground level, and +Z faces the river.
 */
import spec from './building.json';

export const HOTEL_NAME = 'The Hotel'; // Placeholder until a fictional name is chosen.

export const FLOORS = spec.floors;
export const FLOOR_HEIGHT = spec.floorHeight;
/** Guest floors sit on a double-height lobby podium. */
export const PODIUM_HEIGHT = spec.podiumHeight;
export const BAY_WIDTH = spec.bayWidth;
export const SLAB_THICKNESS = spec.slabThickness;
export const TOWER_HEIGHT = PODIUM_HEIGHT + FLOORS * FLOOR_HEIGHT;
export const CROWN_HEIGHT = spec.crownHeight;
/** Each room's balcony is recessed into a deep limestone frame, between full-height fins. */
export const BALCONY_DEPTH = spec.balconyDepth;
export const FRAME_DEPTH = spec.frameDepth;
export const FIN_WIDTH = spec.finWidth;
export const RAILING_HEIGHT = spec.railingHeight;
/** Floor-to-ceiling glazing inside each bay, between the fins. */
export const GLAZING = {
  width: BAY_WIDTH - FIN_WIDTH,
  height: FLOOR_HEIGHT - SLAB_THICKNESS - 0.15,
} as const;

/**
 * Assumption (recorded in CLAUDE.md): a slab tower with 12 rooms per floor, six on the river
 * façade (+Z, rooms 01–06) and six on the city façade (−Z, rooms 07–12). The narrow ends are
 * solid stone. Within a façade rooms are numbered left to right as seen from outside facing it.
 */
export const FACADES = [
  { name: 'river', bays: spec.baysPerFacade, normal: [0, 0, 1] },
  { name: 'city', bays: spec.baysPerFacade, normal: [0, 0, -1] },
] as const;

export const ROOMS_PER_FLOOR = FACADES.reduce((sum, f) => sum + f.bays, 0);

/** Tower length along X, and the distance between the two glazing lines along Z. */
export const WIDTH = spec.baysPerFacade * BAY_WIDTH;
export const DEPTH = spec.glazingHalfDepth * 2;
/** Outer face of the limestone frame, beyond the balconies. */
export const OUTER_HALF_DEPTH = spec.glazingHalfDepth + BALCONY_DEPTH + FRAME_DEPTH;

export const SITE = spec.site;
export const RIVER = spec.river;
export const CANAL = spec.canal;
export const AVENUE = spec.avenue;
export const POOL = spec.pool;
export const WINGS = spec.wings;

export type Vec3 = readonly [number, number, number];

/** Height of a guest floor's finished floor level. */
export function floorBase(floor: number): number {
  return PODIUM_HEIGHT + (floor - 1) * FLOOR_HEIGHT;
}

export interface RoomSlot {
  /** Centre of the room's glazing, on the glazing line. Its balcony extends outward from here. */
  position: Vec3;
  /** Outward façade normal. */
  normal: Vec3;
  /** Rotation about Y that turns a +Z-facing plane to face outward. */
  rotationY: number;
}

/** Glazing centre for a room on a floor (1-based floor and room index). */
export function roomSlot(floor: number, roomIndex: number): RoomSlot {
  if (floor < 1 || floor > FLOORS || roomIndex < 1 || roomIndex > ROOMS_PER_FLOOR) {
    throw new RangeError(`No room ${roomIndex} on floor ${floor}`);
  }

  let remaining = roomIndex - 1;
  let facadeIndex = 0;
  while (remaining >= FACADES[facadeIndex]!.bays) {
    remaining -= FACADES[facadeIndex]!.bays;
    facadeIndex += 1;
  }
  const facade = FACADES[facadeIndex]!;
  const [nx, , nz] = facade.normal;

  // "Right" as seen by someone outside looking at the façade.
  const rightX = -nz;
  const rightZ = nx;
  const span = facade.bays * BAY_WIDTH;
  const along = -span / 2 + BAY_WIDTH * (remaining + 0.5);
  const halfExtent = DEPTH / 2; // rooms are only on the long river and city façades

  const y = floorBase(floor) + FLOOR_HEIGHT / 2;
  return {
    position: [nx * halfExtent + rightX * along, y, nz * halfExtent + rightZ * along],
    normal: facade.normal,
    rotationY: Math.atan2(nx, nz),
  };
}

export const TOWER_CENTRE: Vec3 = [0, TOWER_HEIGHT / 2, 0];

/** One balcony bay of the façade: the baked module is instanced at each of these. */
export interface Bay {
  /** Glazing-line centre at floor level. */
  position: Vec3;
  rotationY: number;
  face: 'river' | 'city';
  /** Set for guest rooms in the tower; wing bays are other parts of the hotel. */
  room?: { floor: number; index: number };
}

/** Every bay on the tower and the stepped wings. blender/build_exterior.py places its bake copies the same way. */
export const BAYS: readonly Bay[] = (() => {
  const bays: Bay[] = [];
  for (let floor = 1; floor <= FLOORS; floor++) {
    for (let index = 1; index <= ROOMS_PER_FLOOR; index++) {
      const { origin, rotationY } = roomFrame(floor, index);
      bays.push({ position: origin, rotationY, face: index <= FACADES[0].bays ? 'river' : 'city', room: { floor, index } });
    }
  }
  for (const wing of WINGS) {
    for (let floor = 1; floor <= wing.floors; floor++) {
      for (let k = 0; k < wing.bays; k++) {
        const x = wing.x0 + BAY_WIDTH * (k + 0.5);
        const y = floorBase(floor);
        bays.push({ position: [x, y, wing.riverFace - BALCONY_DEPTH - FRAME_DEPTH], rotationY: 0, face: 'river' });
        bays.push({ position: [x, y, wing.cityFace + BALCONY_DEPTH + FRAME_DEPTH], rotationY: Math.PI, face: 'city' });
      }
    }
  }
  return bays;
})();

/** Room-local frame: origin on the glazing line at floor level, +Z outward (balcony), X along the façade. */
export function roomFrame(floor: number, roomIndex: number): { origin: Vec3; rotationY: number } {
  const slot = roomSlot(floor, roomIndex);
  return { origin: [slot.position[0], floorBase(floor), slot.position[2]], rotationY: slot.rotationY };
}
