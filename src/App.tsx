import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { HOTEL_NAME, FLOORS } from './data/building';
import { ROOMS } from './data/rooms';
import { sceneFor, shows3d, useApp, type AppState } from './state/appState';
import { RoomList } from './ui/RoomList';
import { RoomAction } from './ui/RoomAction';
import { RoomPanel, WalkthroughPanel } from './ui/RoomPanel';
import { ViewControls, ViewModeButton } from './ui/ViewControls';
import { LiveRegion } from './ui/LiveRegion';
import { StaticTower } from './ui/StaticTower';
import { WalkHint } from './ui/WalkHint';

const SceneCanvas = lazy(() => import('./scene/SceneCanvas'));

function fallbackMessage(state: AppState): string | undefined {
  if (sceneFor(state.stage) === 'room') return 'The 3D room view isn’t showing. The room’s details are in the panel.';
  if (state.webgl === 'unsupported') return 'Your browser can’t show the 3D view, so here is a simplified drawing of the tower.';
  if (state.webgl === 'lost') return 'The 3D view stopped. You can keep choosing rooms here.';
  return undefined;
}

/** Moves focus to the new panel's heading (or the skip button) whenever the stage changes, never on first load. */
function useStageFocus(stage: AppState['stage']) {
  const previous = useRef(stage);
  useEffect(() => {
    if (previous.current === stage) return;
    const entering = previous.current === 'exterior' && stage === 'approach';
    previous.current = stage;
    if (stage === 'entry') return; // still walking in; focus stays on the skip button
    document.getElementById(entering ? 'skip-walkthrough' : 'panel-heading')?.focus();
  }, [stage]);
}

/** Publishes the bottom sheet's height, so the scene controls can sit above it on narrow screens. */
function useSheetHeight() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => document.documentElement.style.setProperty('--sheet-height', `${el.offsetHeight}px`));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return ref;
}

export function App() {
  const { state } = useApp();
  const use3d = shows3d(state);
  const inRoom = sceneFor(state.stage) === 'room';
  useStageFocus(state.stage);
  // Narrow screens: the panel is a bottom sheet that can fold down to its heading and main action.
  const [sheetOpen, setSheetOpen] = useState(true);
  const panel = useSheetHeight();

  return (
    <>
      <a className="skip-link" href={inRoom || state.stage === 'approach' ? '#panel-heading' : '#rooms'}>
        {inRoom ? 'Skip to room controls' : 'Skip to room list'}
      </a>
      <header className="site-header">
        <p className="brand">{HOTEL_NAME}</p>
      </header>

      <main className="layout">
        <section className="stage" aria-labelledby="stage-heading">
          <h2 id="stage-heading" className="visually-hidden">
            {inRoom ? 'Room view' : 'Tower view'}
          </h2>
          <p className="visually-hidden">
            {inRoom
              ? 'A 3D view of the room and its balcony. Use the room controls to look around.'
              : `A ${FLOORS}-floor tower. The ${ROOMS.length} available rooms are marked with a framed, lit window and their room number. Use the room list to choose a room.`}
          </p>
          <div
            className="stage-view"
            // In the room, the view takes focus (click it or Tab to it) so W A S D and the arrow keys walk.
            {...(inRoom && use3d && state.stage === 'room'
              ? { tabIndex: 0, role: 'group', 'aria-label': 'Room view. Walk with W, A, S, D or the arrow keys; Escape stops.' }
              : {})}
          >
            {use3d ? (
              <Suspense fallback={<StaticTower message="Loading the 3D view…" />}>
                  {/* Unmounted on context loss, so "Try again" always gets a fresh renderer. */}
                  <SceneCanvas />
                </Suspense>
            ) : (
              <StaticTower message={fallbackMessage(state)} />
            )}
          </div>
          <ViewControls />
          {inRoom && use3d && state.stage === 'room' && <WalkHint />}
        </section>

        <aside className="panel" ref={panel} data-open={sheetOpen}>
          <button
            type="button"
            className="sheet-toggle"
            aria-expanded={sheetOpen}
            aria-controls={state.stage === 'exterior' || state.stage === 'room' ? 'panel-body' : undefined}
            onClick={() => setSheetOpen(!sheetOpen)}
          >
            {sheetOpen ? 'Fold down' : 'Show details'}
          </button>
          {state.stage === 'exterior' && (
            <>
              <h1 id="panel-heading" tabIndex={-1}>
                Choose your room
              </h1>
              <div id="panel-body" className="sheet-body">
                <p className="lede">Three rooms are free across {FLOORS} floors.</p>
                <RoomList />
              </div>
              <RoomAction />
            </>
          )}
          {(state.stage === 'approach' || state.stage === 'entry') && <WalkthroughPanel />}
          {state.stage === 'room' && <RoomPanel />}
          <div className="panel-footer sheet-body">
            <ViewModeButton />
          </div>
        </aside>
      </main>

      <LiveRegion />
    </>
  );
}
