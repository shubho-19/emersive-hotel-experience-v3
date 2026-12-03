import { getRoom } from '../data/rooms';
import { useApp } from '../state/appState';
import { FloorPlan } from './FloorPlan';
import { RoomFacts } from './RoomDetails';

/** Panel while walking in: the only actions are to skip or go back. */
export function WalkthroughPanel() {
  const { state, dispatch } = useApp();
  return (
    <>
      <h1 id="panel-heading" tabIndex={-1}>
        Entering room {state.selectedRoomId}
      </h1>
      <p className="lede">Taking you from the tower to the room.</p>
      <div className="button-row">
        <button type="button" className="button-primary" id="skip-walkthrough" onClick={() => dispatch({ type: 'skipWalkthrough' })}>
          Skip to the room
        </button>
        <button type="button" className="button-quiet" onClick={() => dispatch({ type: 'exitRoom' })}>
          Back to the tower
        </button>
      </div>
    </>
  );
}

/** Panel inside the room: where to look, and the way back out. */
export function RoomPanel() {
  const { state, dispatch } = useApp();
  if (!state.selectedRoomId) return null;
  const room = getRoom(state.selectedRoomId);

  return (
    <>
      <h1 id="panel-heading" tabIndex={-1}>
        Room {room.id}
      </h1>
      <div id="panel-body" className="sheet-body">
        <p className="lede">
          {room.type} on floor {room.floor}. Drag to look around, walk with the keys, or choose a spot on the plan.
        </p>
        <FloorPlan />
        <section className="room-details" aria-label="Room details">
          <RoomFacts />
          <p className="demo-note">Demo only. No booking is made and no payment is taken.</p>
        </section>
      </div>

      <button type="button" className="button-quiet" onClick={() => dispatch({ type: 'exitRoom' })}>
        Back to the tower
      </button>
    </>
  );
}
