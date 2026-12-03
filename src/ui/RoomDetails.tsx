import { getRoom } from '../data/rooms';
import { useApp } from '../state/appState';

/** Floor, type and view of the selected room, shared by the tower and room panels. */
export function RoomFacts() {
  const { state } = useApp();
  if (!state.selectedRoomId) return null;
  const room = getRoom(state.selectedRoomId);
  return (
    <dl className="room-facts">
      <div>
        <dt>Floor</dt>
        <dd>{room.floor}</dd>
      </div>
      <div>
        <dt>Room type</dt>
        <dd>{room.type}</dd>
      </div>
      <div>
        <dt>View</dt>
        <dd>{room.view}</dd>
      </div>
    </dl>
  );
}
