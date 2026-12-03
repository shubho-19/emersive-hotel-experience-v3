import type { KeyboardEvent, ReactNode } from 'react';
import { shows3d, useApp, type CameraApi } from '../state/appState';
import { useReducedMotion } from '../lib/useReducedMotion';
import { press, release, type Move } from '../scene/room/walk';

const STEP = Math.PI / 8;

/** Line icons drawn inline (one set, 18 px, 1.5 stroke) so no icon font or package is needed. */
const ICONS: Record<string, ReactNode> = {
  locate: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  forward: <path d="M12 19V5M6 11l6-6 6 6" />,
  back: <path d="M12 5v14M6 13l6 6 6-6" />,
  minus: <path d="M5 12h14" />,
  left: (
    <>
      <path d="M4 12a8 8 0 1 0 2.3-5.6" />
      <path d="M4 4v4h4" />
    </>
  ),
  right: (
    <>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20 4v4h-4" />
    </>
  ),
  // A house: back to the opening view (corner brackets read as fullscreen).
  reset: (
    <>
      <path d="M4 11l8-7 8 7" />
      <path d="M6 9.5V20h12V9.5" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  pause: <path d="M9 5v14M15 5v14" />,
  play: <path d="M8 5l11 7-11 7z" />,
};

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  );
}

/** An icon-only control: its accessible name is also shown as a tooltip on hover and keyboard focus. */
function IconButton({ label, icon, onClick, pressed }: { label: string; icon: string; onClick: () => void; pressed?: boolean }) {
  return (
    <button type="button" className="map-button" aria-label={label} aria-pressed={pressed} data-tip={label} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}

/** Walks while held, by pointer, touch, or Space/Enter, like the W and S keys. */
function HoldButton({ label, icon, move }: { label: string; icon: string; move: Move }) {
  const stop = () => release(move);
  return (
    <button
      type="button"
      className="map-button"
      aria-label={label}
      data-tip={label}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        press(move);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          press(move);
        }
      }}
      onKeyUp={stop}
      onBlur={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Icon name={icon} />
    </button>
  );
}

/**
 * Floating scene controls, grouped like a map: camera tools on the right (locate, zoom, rotate, reset),
 * the view mode and background motion on the left. Every control is a real button with an accessible name.
 */
export function ViewControls() {
  const { state, dispatch, cameraApi } = useApp();
  const reducedMotion = useReducedMotion();
  const live3d = shows3d(state) && state.webgl === 'ready';
  const exploring = live3d && (state.stage === 'exterior' || state.stage === 'room');

  const camera = (fn: (api: CameraApi) => void) => () => {
    if (cameraApi.current) fn(cameraApi.current);
  };

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const api = cameraApi.current;
    if (!api) return;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => api.rotate(-STEP, 0),
      ArrowRight: () => api.rotate(STEP, 0),
      ArrowUp: () => api.rotate(0, -STEP / 2),
      ArrowDown: () => api.rotate(0, STEP / 2),
      '+': () => api.zoom(0.8),
      '=': () => api.zoom(0.8),
      '-': () => api.zoom(1.25),
    };
    const action = keys[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  }

  const inRoom = state.stage === 'room';

  return (
    <div className="map-controls">
      {exploring && (
        <div
          className="map-stack map-stack--camera"
          role="group"
          aria-label={inRoom ? 'Look around' : 'Camera'}
          aria-describedby="view-keys"
          onKeyDown={onKeyDown}
        >
          {!inRoom && state.selectedRoomId && (
            <IconButton
              label={`Show room ${state.selectedRoomId}`}
              icon="locate"
              onClick={camera((api) => api.focusSelected())}
            />
          )}
          {!inRoom && (
            <div className="map-group" role="group" aria-label="Zoom">
              <IconButton label="Zoom in" icon="plus" onClick={camera((api) => api.zoom(0.8))} />
              <IconButton label="Zoom out" icon="minus" onClick={camera((api) => api.zoom(1.25))} />
            </div>
          )}
          {inRoom && (
            <div className="map-group" role="group" aria-label="Walk">
              <HoldButton label="Walk forward (hold)" icon="forward" move="forward" />
              <HoldButton label="Walk back (hold)" icon="back" move="back" />
            </div>
          )}
          <div className="map-group" role="group" aria-label={inRoom ? 'Turn' : 'Rotate'}>
            <IconButton
              label={inRoom ? 'Look left' : 'Rotate left'}
              icon="left"
              onClick={camera((api) => api.rotate(-STEP, 0))}
            />
            <IconButton
              label={inRoom ? 'Look right' : 'Rotate right'}
              icon="right"
              onClick={camera((api) => api.rotate(STEP, 0))}
            />
          </div>
          <IconButton label="Reset view" icon="reset" onClick={camera((api) => api.reset())} />
          <p id="view-keys" className="visually-hidden">
            {inRoom
              ? 'When a control has focus, arrow keys look left, right, up and down.'
              : 'When a control has focus, arrow keys rotate and tilt, plus and minus zoom.'}
          </p>
        </div>
      )}

      <div className="map-stack map-stack--view">
        {state.webgl === 'lost' ? (
          <button type="button" className="map-pill" onClick={() => dispatch({ type: 'setWebgl', status: 'pending' })}>
            Try the 3D view again
          </button>
        ) : live3d ? (
          <DaylightSwitch on={state.daylight} onChange={(on) => dispatch({ type: 'setDaylight', on })} />
        ) : null}
        {live3d && !reducedMotion && (
          <IconButton
            label={state.motion ? 'Pause background motion' : 'Play background motion'}
            icon={state.motion ? 'pause' : 'play'}
            onClick={() => dispatch({ type: 'setMotion', on: !state.motion })}
          />
        )}
      </div>
    </div>
  );
}

/** Slide toggle between night and golden hour. A real switch: Space or Enter toggles it, and its state is announced. */
function DaylightSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Golden hour"
      data-tip="Golden hour"
      className="day-switch map-button"
      onClick={() => onChange(!on)}
    >
      <span className="day-switch-track" aria-hidden="true">
        <Icon name="moon" />
        <Icon name="sun" />
        <span className="day-switch-thumb" />
      </span>
    </button>
  );
}

/** Switches between the 3D scene and the static, non-3D drawing. Lives in the panel, away from the scene tools. */
export function ViewModeButton() {
  const { state, dispatch } = useApp();
  if (state.webgl === 'unsupported' || state.webgl === 'lost') return null;
  const simplified = state.viewMode === 'static';
  return (
    <button
      type="button"
      className="button-quiet"
      onClick={() => dispatch({ type: 'setViewMode', mode: simplified ? '3d' : 'static' })}
    >
      {simplified ? 'Show the 3D view' : 'Use the simplified view'}
    </button>
  );
}
