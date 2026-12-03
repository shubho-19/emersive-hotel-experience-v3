import { useApp, type RoomView } from '../state/appState';
import { PLAN, VIEWPOINTS, type Rect } from '../scene/room/layout';

/**
 * The room's floor plan as a navigator, after the reference plan: each stop is a real button placed on its
 * zone, and a dot marks where the camera stands and which way it faces. Drawn landscape (balcony on the
 * right) so it fits the panel and small screens. Plan units are the room's own metres: x across the bay,
 * z from the corridor (−9.2) to the balcony edge (+2.55).
 */
const Z0 = -9.3;
const LENGTH = 11.9;
const WIDTH = 5.7;
const sx = (z: number) => z - Z0;
const sy = (x: number) => x + WIDTH / 2;
const pct = (v: number, of: number) => `${(v / of) * 100}%`;

const STOPS: { id: RoomView; label: string; at: [x: number, z: number] }[] = [
  { id: 'entry', label: 'Entry', at: [1.95, -8.1] },
  { id: 'bathroom', label: 'Bathroom', at: [-1.3, -7.0] },
  { id: 'bedroom', label: 'Bedroom', at: [-1.5, -3.2] },
  { id: 'lounge', label: 'Lounge', at: [1.05, -1.3] },
  { id: 'balcony', label: 'Balcony', at: [0, 1.3] },
];

/** Plan rectangles as [x0, x1, z0, z1] in room metres. */
const rect = ([x0, x1, z0, z1]: Rect, className: string, key?: number) => (
  <rect key={key} x={sx(z0)} y={sy(x0)} width={z1 - z0} height={x1 - x0} className={className} />
);

function Plan() {
  return (
    <svg viewBox={`0 0 ${LENGTH} ${WIDTH}`} aria-hidden="true" className="floor-plan-drawing">
      {rect([-PLAN.halfWidth, PLAN.halfWidth, 0, PLAN.balconyEdge], 'fp-balcony')}
      {rect([-PLAN.halfWidth, PLAN.halfWidth, PLAN.back, 0], 'fp-room')}
      {PLAN.walls.map((r, i) => rect(r, 'fp-wall', i))}
      {PLAN.fixtures.map((r, i) => rect(r, 'fp-fixture', i))}
      <ellipse cx={sx(PLAN.tub.z)} cy={sy(PLAN.tub.x)} rx={PLAN.tub.rz} ry={PLAN.tub.rx} className="fp-fixture" />
      {PLAN.furniture.map((r, i) => rect(r, 'fp-furniture', i))}
      {rect(PLAN.pillows, 'fp-detail')}
      {PLAN.round.map(([x, z, r], i) => (
        <circle key={i} cx={sx(z)} cy={sy(x)} r={r} className="fp-furniture" />
      ))}
      {rect(PLAN.planter, 'fp-planter')}
      {/* Glazing with its sliding doors. */}
      <path className="fp-glass" d={`M${sx(0)} ${sy(-2.75)} V${sy(2.75)}`} />
    </svg>
  );
}

export function FloorPlan() {
  const { state, dispatch } = useApp();
  const here = VIEWPOINTS[state.roomView];
  // Facing, in plan space: +z points right on the plan, +x points down.
  const [x, z, angle] = state.walkAt ?? [here.position[0], here.position[2], Math.atan2(here.lookAt[0] - here.position[0], here.lookAt[2] - here.position[2])];

  return (
    <section aria-labelledby="plan-heading" className="floor-plan">
      <h2 id="plan-heading">Floor plan</h2>
      <div className="floor-plan-frame">
        <Plan />
        <span
          className="floor-plan-here"
          aria-hidden="true"
          style={{ left: pct(sx(z), LENGTH), top: pct(sy(x), WIDTH), ['--facing' as string]: `${angle}rad` }}
        />
        {STOPS.map((stop) => (
          <button
            key={stop.id}
            type="button"
            className="floor-plan-stop"
            aria-pressed={!state.walkAt && state.roomView === stop.id}
            style={{ left: pct(sx(stop.at[1]), LENGTH), top: pct(sy(stop.at[0]), WIDTH) }}
            onClick={() => dispatch({ type: 'setRoomView', view: stop.id })}
          >
            {stop.label}
          </button>
        ))}
      </div>
    </section>
  );
}
