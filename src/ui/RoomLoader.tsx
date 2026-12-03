import { loadRoomAssets, useRoomLoad } from '../lib/roomAssets';
import { useApp } from '../state/appState';

const MB = (bytes: number) => (bytes / 1048576).toFixed(1);

/**
 * Elevation of a room bay, drawn in the order it would be built: slab, walls, glazing, balcony, rail.
 * Each line is drawn as far as the download has got, so the drawing is the progress bar.
 */
const LINES = [
  'M8 92 H112', // floor slab
  'M8 20 H112', // slab above
  'M14 92 V20', // party walls
  'M106 92 V20',
  'M30 86 V28 H90 V86', // glazing frame
  'M60 28 V86', // sliding door meeting stile
  'M8 86 H112', // balcony edge
  'M8 72 H112', // rail
  'M22 72 V86 M38 72 V86 M54 72 V86 M70 72 V86 M86 72 V86 M102 72 V86', // balusters
];

function Drawing({ progress }: { progress: number | null }) {
  return (
    <svg viewBox="0 0 120 100" className={progress === null ? 'room-loader-drawing is-indeterminate' : 'room-loader-drawing'} aria-hidden="true">
      {LINES.map((d, i) => {
        // Line i draws across its own slice of the download; with no total, the lines trace in a loop.
        const share = progress === null ? 1 : Math.min(1, Math.max(0, progress * LINES.length - i));
        return <path key={i} d={d} pathLength={1} style={{ strokeDashoffset: 1 - share, ['--i' as string]: i }} />;
      })}
    </svg>
  );
}

/** Over the 3D view while the room downloads: what is happening, how far it has got, and the ways out. */
export function RoomLoader() {
  const { state, dispatch } = useApp();
  const load = useRoomLoad();
  if (load.status === 'ready') return null;
  const failed = load.status === 'error';
  const progress = load.total ? Math.min(1, load.loaded / load.total) : null;

  return (
    <div className="room-loader" role="region" aria-label="Room loading">
      <Drawing progress={failed ? 0 : progress} />
      {failed ? (
        <p role="alert">Room {state.selectedRoomId} didn’t load. Check your connection and try again.</p>
      ) : (
        <>
          <p>Loading room {state.selectedRoomId}</p>
          <p className="room-loader-figure">
            {progress === null
              ? `${MB(load.loaded)} MB received`
              : `${Math.round(progress * 100)}% · ${MB(load.loaded)} of ${MB(load.total!)} MB`}
          </p>
          <progress
            aria-label="Room download"
            max={load.total ?? undefined}
            value={progress === null ? undefined : load.loaded}
          />
        </>
      )}
      <div className="room-loader-actions">
        {failed && (
          <>
            <button type="button" className="button-primary" onClick={() => void loadRoomAssets()}>
              Try again
            </button>
            <button type="button" className="button-quiet" onClick={() => dispatch({ type: 'setViewMode', mode: 'static' })}>
              Use the simplified view
            </button>
          </>
        )}
        <button type="button" className="button-quiet" onClick={() => dispatch({ type: 'exitRoom' })}>
          Back to the tower
        </button>
      </div>
    </div>
  );
}
