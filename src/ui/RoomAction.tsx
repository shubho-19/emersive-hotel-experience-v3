import { getRoom } from '../data/rooms';
import { shows3d, useApp } from '../state/appState';
import { useReducedMotion } from '../lib/useReducedMotion';

/** The panel's one main action, pinned to its foot: the selected room and the way in. */
export function RoomAction() {
  const { state, dispatch } = useApp();
  const reducedMotion = useReducedMotion();
  const room = state.selectedRoomId ? getRoom(state.selectedRoomId) : null;

  return (
    <section className="room-action" aria-label="Selected room">
      {room ? (
        <>
          <p className="room-action-summary">
            <strong>Room {room.id}</strong>
            <span>
              {room.type}, floor {room.floor}
            </span>
          </p>
          <button
            type="button"
            className="button-primary"
            onClick={() => dispatch({ type: 'enterRoom', skipMotion: reducedMotion || !shows3d(state) })}
          >
            Enter room {room.id}
          </button>
        </>
      ) : (
        <p className="hint">Pick a room above, or click a lit window on the tower.</p>
      )}
      <p className="demo-note">Demo only. No booking is made and no payment is taken.</p>
    </section>
  );
}
