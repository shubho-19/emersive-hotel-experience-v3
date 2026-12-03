import { ROOMS } from '../data/rooms';
import { useApp } from '../state/appState';

/** The three vacant rooms as radio cards: number first, then type and view; the state is in words, not only colour. */
export function RoomList() {
  const { state, dispatch } = useApp();

  return (
    <fieldset className="room-list" id="rooms">
      <legend className="visually-hidden">Available rooms</legend>
      <ul>
        {ROOMS.map((room) => {
          const selected = state.selectedRoomId === room.id;
          return (
            <li key={room.id}>
              <label className="room-option room-card">
                <input
                  type="radio"
                  name="room"
                  value={room.id}
                  checked={selected}
                  onChange={() => dispatch({ type: 'selectRoom', id: room.id })}
                />
                <span className="room-option-body">
                  <span className="room-card-number">
                    <span className="visually-hidden">Room </span>
                    {room.id}
                  </span>
                  <span className="room-option-meta">
                    {room.type} · {room.view} view · Floor {room.floor}
                  </span>
                </span>
                <span className="room-card-state" aria-hidden="true">
                  {selected ? 'Selected' : 'Free'}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="hint room-list-note">Every other room is occupied.</p>
    </fieldset>
  );
}
