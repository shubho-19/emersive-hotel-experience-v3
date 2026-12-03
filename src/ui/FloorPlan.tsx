import { useApp, type RoomView } from '../state/appState';
import { VIEWPOINTS } from '../scene/room/layout';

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
const rect = ([x0, x1, z0, z1]: [number, number, number, number], className: string) => (
  <rect x={sx(z0)} y={sy(x0)} width={z1 - z0} height={x1 - x0} className={className} />
);

function Plan() {
  return (
    <svg viewBox={`0 0 ${LENGTH} ${WIDTH}`} aria-hidden="true" className="floor-plan-drawing">
      {rect([-2.75, 2.75, 0, 2.55], 'fp-balcony')}
      {rect([-2.75, 2.75, -9.2, 0], 'fp-room')}
      {/* Partitions: bathroom / bedroom with the tub opening, bathroom / entry passage, WC and shower. */}
      <path
        className="fp-wall"
        d={`M${sx(-5.6)} ${sy(-2.75)} V${sy(-1.35)} M${sx(-5.6)} ${sy(0.15)} V${sy(1.2)} M${sx(-9.2)} ${sy(1.2)} H${sx(-5.6)} M${sx(-9.2)} ${sy(-1.55)} H${sx(-7.9)}`}
      />
      {rect([-1.5, 0, -9.2, -7.9], 'fp-fixture')}
      {rect([-2.35, -1.95, -9.2, -8.62], 'fp-fixture')}
      {rect([-2.75, -2.2, -7.75, -5.9], 'fp-fixture')}
      <ellipse cx={sx(-6.75)} cy={sy(-0.6)} rx={0.45} ry={0.85} className="fp-fixture" />
      {rect([2.15, 2.75, -8.9, -6.2], 'fp-fixture')}
      {/* Bedroom: bed, nightstands, console, desk, daybed, lounge chair and table. */}
      {rect([-2.6, -0.4, -4.2, -2.2], 'fp-furniture')}
      {rect([-2.3, -1.9, -4.2, -2.2], 'fp-detail')}
      {rect([2.3, 2.75, -4.4, -2.0], 'fp-furniture')}
      {rect([2.15, 2.75, -1.65, -0.35], 'fp-furniture')}
      {rect([-2.6, -0.95, -1.05, -0.3], 'fp-furniture')}
      <circle cx={sx(-1.35)} cy={sy(0.75)} r={0.38} className="fp-furniture" />
      <circle cx={sx(-0.95)} cy={sy(-0.15)} r={0.35} className="fp-furniture" />
      {/* Balcony: bistro table, lounger, planter. */}
      <circle cx={sx(1.2)} cy={sy(-1.45)} r={0.32} className="fp-furniture" />
      {rect([0.15, 0.85, 0.3, 2.1], 'fp-furniture')}
      {rect([1.45, 2.65, 1.45, 2.2], 'fp-planter')}
      {/* Glazing with its sliding doors. */}
      <path className="fp-glass" d={`M${sx(0)} ${sy(-2.75)} V${sy(2.75)}`} />
    </svg>
  );
}

export function FloorPlan() {
  const { state, dispatch } = useApp();
  const here = VIEWPOINTS[state.roomView];
  const [x, , z] = here.position;
  // Facing, in plan space: +z points right on the plan, +x points down.
  const angle = Math.atan2(here.lookAt[0] - x, here.lookAt[2] - z);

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
            aria-pressed={state.roomView === stop.id}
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
