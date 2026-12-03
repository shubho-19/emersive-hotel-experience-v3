import { useSyncExternalStore } from 'react';
import lightmaps from '../data/room-lightmaps.json';
import { lowDetail } from './webgl';

/**
 * Downloads the room interior (model and lightmaps) with real byte progress, as blobs, so the 3D loaders
 * read them from memory and nothing is fetched twice. All three vacant rooms share these files.
 */
const BASE = import.meta.env.BASE_URL;
const low = lowDetail();
const size = lightmaps.sizes[low ? 1 : 0];
/** Low-detail devices get the same room with 1K textures and half-size lightmaps. */
export const ROOM_FILES = {
  model: `${BASE}models/${low ? 'room_low' : 'room'}.glb`,
  golden: `${BASE}lightmaps/room_golden_${size}.webp`,
  night: `${BASE}lightmaps/room_night_${size}.webp`,
} as const;
type FileKey = keyof typeof ROOM_FILES;

/** Each file's byte size, recorded at build time (vite.config.ts). */
declare const __ROOM_FILE_SIZES__: Record<string, number>;

/** No bytes for this long counts as a failed download. */
const STALL_MS = 15000;

export interface RoomLoad {
  status: 'idle' | 'loading' | 'ready' | 'error';
  loaded: number;
  /** Sum of the files' sizes (Content-Length, or the size recorded at build); null when unknown, so no percentage is shown. */
  total: number | null;
  urls: Record<FileKey, string> | null;
  /** The interior is parsed and mounted in the scene. */
  shown: boolean;
}

let snapshot: RoomLoad = { status: 'idle', loaded: 0, total: null, urls: null, shown: false };
let pending: Promise<void> | null = null;
let abort: AbortController | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<RoomLoad>) {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((l) => l());
}

async function download(url: string, signal: AbortSignal, onBytes: (n: number) => void, onLength: (n: number | null) => void) {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`${url}: ${response.status}`);
  // A compressed response's length is not the length of the bytes the reader yields; the build recorded the real one.
  const built = __ROOM_FILE_SIZES__[url.slice(BASE.length)] ?? null;
  const length = response.headers.get('content-encoding') ? built : Number(response.headers.get('content-length')) || built;
  onLength(length);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    onBytes(value.byteLength);
  }
  return URL.createObjectURL(new Blob(chunks as BlobPart[], { type: response.headers.get('content-type') ?? '' }));
}

/** Starts (or joins) the download. Safe to call repeatedly; after an error it retries. */
export function loadRoomAssets(): Promise<void> {
  if (pending) return pending;
  if (snapshot.status === 'ready') return Promise.resolve();
  const controller = new AbortController();
  abort = controller;
  let lastByte = performance.now();
  const stall = setInterval(() => {
    if (performance.now() - lastByte > STALL_MS) controller.abort(new Error('stalled'));
  }, 1000);
  const lengths: (number | null | undefined)[] = [];
  const keys = Object.keys(ROOM_FILES) as FileKey[];
  set({ status: 'loading', loaded: 0, total: null, urls: null });

  pending = Promise.all(
    keys.map((key, i) =>
      download(
        ROOM_FILES[key],
        controller.signal,
        (n) => {
          lastByte = performance.now();
          set({ loaded: snapshot.loaded + n });
        },
        (length) => {
          lengths[i] = length;
          const known = lengths.filter((l) => l !== undefined).length === keys.length;
          if (known && lengths.every((l) => l)) set({ total: lengths.reduce<number>((a, l) => a + (l ?? 0), 0) });
        },
      ),
    ),
  )
    .then((blobs) => set({ status: 'ready', urls: Object.fromEntries(keys.map((k, i) => [k, blobs[i]!])) as RoomLoad['urls'] }))
    .catch(() => {
      controller.abort();
      set({ status: 'error' });
    })
    .finally(() => {
      clearInterval(stall);
      pending = null;
    });
  return pending;
}

/** Marks a load as failed, for example when the downloaded model can't be parsed, so the loader offers a retry. */
export function failRoomLoad() {
  abort?.abort();
  snapshot.urls && Object.values(snapshot.urls).forEach((u) => URL.revokeObjectURL(u));
  set({ status: 'error', urls: null });
}

export function useRoomLoad(): RoomLoad {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}

/** Set by the room scene while its interior is built and drawn (after download and parsing). */
export function setRoomShown(shown: boolean) {
  set({ shown });
}

/** Resolves once the room is downloaded and its interior is in the scene, however many retries that takes. */
export function whenRoomShown(): Promise<void> {
  if (snapshot.shown) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (!snapshot.shown) return;
      listeners.delete(check);
      resolve();
    };
    listeners.add(check);
  });
}
