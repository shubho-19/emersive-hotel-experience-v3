import { createContext, useContext, useReducer, useRef, type ReactNode, type RefObject } from 'react';
import { ROOMS, describeRoom, getRoom, type RoomId } from '../data/rooms';

export type WebglStatus = 'pending' | 'ready' | 'unsupported' | 'lost';
export type ViewMode = '3d' | 'static';

/**
 * exterior: orbiting the tower.  approach: camera flies to the selected façade (exterior scene).
 * entry: the room scene has loaded and the camera walks in.  room: free exploration.
 */
export type Stage = 'exterior' | 'approach' | 'entry' | 'room';
/** The stops on the room's floor plan, in walking order. */
export type RoomView = 'entry' | 'bathroom' | 'bedroom' | 'lounge' | 'balcony';

export interface AppState {
  stage: Stage;
  selectedRoomId: RoomId | null;
  roomView: RoomView;
  /** Where a visitor walked to with the keys, in room metres [x, z, facing]; null while at a floor-plan stop. */
  walkAt: readonly [number, number, number] | null;
  webgl: WebglStatus;
  viewMode: ViewMode;
  /** Background motion (clouds, traffic). Visitors can pause it; reduced motion keeps it off regardless. */
  motion: boolean;
  /** Time of day for the 3D scene: night (false) or golden hour (true). */
  daylight: boolean;
  announcement: string;
}

export type Action =
  | { type: 'selectRoom'; id: RoomId }
  | { type: 'enterRoom'; skipMotion: boolean }
  | { type: 'approachDone' }
  | { type: 'entryDone' }
  | { type: 'skipWalkthrough' }
  | { type: 'exitRoom' }
  | { type: 'setRoomView'; view: RoomView }
  | { type: 'walked'; at: readonly [number, number, number] }
  | { type: 'setWebgl'; status: WebglStatus }
  | { type: 'setViewMode'; mode: ViewMode }
  | { type: 'setMotion'; on: boolean }
  | { type: 'setDaylight'; on: boolean }
  | { type: 'nightFailed' };

const VACANT_IDS = new Set<string>(ROOMS.map((r) => r.id));

const VIEW_NAMES: Record<RoomView, string> = {
  entry: 'Entry',
  bathroom: 'Bathroom',
  bedroom: 'Bedroom',
  lounge: 'Lounge',
  balcony: 'Balcony view',
};

/** Arrival: the walk-in ends on the balcony, as the floor-plan path does; a skip or cut lands in the bedroom. */
function arrived(state: AppState, view: RoomView = 'bedroom'): AppState {
  const room = state.selectedRoomId ? getRoom(state.selectedRoomId) : null;
  return {
    ...state,
    stage: 'room',
    roomView: view,
    walkAt: null,
    announcement: room ? `Inside room ${room.id}, ${room.type}. ${VIEW_NAMES[view]}. Use the floor plan to move around.` : '',
  };
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'enterRoom':
      if (state.stage !== 'exterior' || !state.selectedRoomId) return state;
      if (action.skipMotion) return arrived(state);
      return { ...state, stage: 'approach', announcement: `Entering room ${state.selectedRoomId}.` };
    case 'approachDone':
      return state.stage === 'approach' ? { ...state, stage: 'entry' } : state;
    case 'entryDone':
      return state.stage === 'entry' ? arrived(state, 'balcony') : state;
    case 'skipWalkthrough':
      return state.stage === 'approach' || state.stage === 'entry' ? arrived(state) : state;
    case 'exitRoom':
      return state.stage === 'exterior'
        ? state
        : { ...state, stage: 'exterior', announcement: 'Back at the tower view.' };
    case 'setRoomView':
      return state.stage === 'room' && (state.roomView !== action.view || state.walkAt)
        ? { ...state, roomView: action.view, walkAt: null, announcement: `${VIEW_NAMES[action.view]}.` }
        : state;
    case 'walked':
      return state.stage === 'room' ? { ...state, walkAt: action.at } : state;
    case 'selectRoom': {
      if (state.stage !== 'exterior' || !VACANT_IDS.has(action.id) || state.selectedRoomId === action.id) return state;
      return {
        ...state,
        selectedRoomId: action.id,
        announcement: `${describeRoom(getRoom(action.id))} selected.`,
      };
    }
    case 'setWebgl': {
      if (state.webgl === action.status) return state;
      const announcement =
        action.status === 'lost'
          ? 'The 3D view stopped. Showing the simplified view.'
          : state.announcement;
      const walking = state.stage === 'approach' || state.stage === 'entry';
      const base = action.status === 'lost' && walking ? arrived(state) : state;
      return { ...base, webgl: action.status, announcement };
    }
    case 'setViewMode':
      return {
        // No camera to walk in with: arrive straight away.
        ...(action.mode === 'static' && (state.stage === 'approach' || state.stage === 'entry') ? arrived(state) : state),
        viewMode: action.mode,
        announcement: action.mode === 'static' ? 'Simplified view on.' : '3D view on.',
      };
    case 'setDaylight':
      return { ...state, daylight: action.on, announcement: action.on ? 'Golden hour.' : 'Night.' };
    case 'nightFailed':
      return { ...state, daylight: true, announcement: 'Night lighting couldn’t load. Staying at golden hour.' };
    case 'setMotion':
      return { ...state, motion: action.on, announcement: action.on ? 'Background motion on.' : 'Background motion paused.' };
  }
}

/** Imperative camera API registered by the 3D scene, used by the HTML view controls. */
export interface CameraApi {
  rotate(azimuthRad: number, polarRad: number): void;
  zoom(factor: number): void;
  reset(): void;
  focusSelected(): void;
}

interface AppContextValue {
  state: AppState;
  dispatch: (action: Action) => void;
  cameraApi: RefObject<CameraApi | null>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ initialWebgl, children }: { initialWebgl: WebglStatus; children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, {
    stage: 'exterior',
    selectedRoomId: null,
    roomView: 'bedroom',
    walkAt: null,
    webgl: initialWebgl,
    viewMode: '3d',
    motion: true,
    daylight: true,
    announcement: '',
  });
  const cameraApi = useRef<CameraApi | null>(null);
  return <AppContext value={{ state, dispatch, cameraApi }}>{children}</AppContext>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider');
  return value;
}

/** The 3D view is shown only when WebGL works and the visitor has not chosen the simplified view. */
export function shows3d(state: AppState): boolean {
  return state.viewMode === '3d' && (state.webgl === 'pending' || state.webgl === 'ready');
}

/** Which 3D scene is mounted. Only one scene, and so one camera controller, exists at a time. */
export function sceneFor(stage: Stage): 'exterior' | 'room' {
  return stage === 'exterior' || stage === 'approach' ? 'exterior' : 'room';
}
