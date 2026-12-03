import { TextureLoader, type Texture } from 'three';

/**
 * Night lightmaps and the night skyline load after the golden-hour scene is showing (about 1 MB the first
 * view doesn't need). Materials hold a shared uniform slot per file, filled in when it arrives; the
 * time-of-day blend waits for them before fading to night, so night never shows unlit surfaces.
 */
type Slot = { value: Texture | null };
const slots = new Map<string, { slot: Slot; prepare: (t: Texture) => void }>();
let pending: Promise<void> | null = null;

export const nightMaps = { ready: false };

/** The uniform slot for a night texture, filled once loadNightMaps() has fetched it. */
export function nightSlot(url: string, prepare: (t: Texture) => void): Slot {
  let entry = slots.get(url);
  if (!entry) {
    entry = { slot: { value: null }, prepare };
    slots.set(url, entry);
  }
  return entry.slot;
}

/** Fetches every registered night texture once. A failed file is retried on the next call. */
export function loadNightMaps(): Promise<void> {
  if (nightMaps.ready) return Promise.resolve();
  if (pending) return pending;
  const loader = new TextureLoader();
  pending = Promise.all(
    [...slots].map(async ([url, { slot, prepare }]) => {
      if (slot.value) return;
      const texture = await loader.loadAsync(url);
      prepare(texture);
      slot.value = texture;
    }),
  )
    .then(() => {
      nightMaps.ready = true;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
