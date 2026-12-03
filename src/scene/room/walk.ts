/**
 * Held walking inputs, shared by the keyboard (on the focused room view) and the on-screen walk buttons.
 * The room's camera rig reads them every frame; nothing else moves the camera.
 */
export type Move = 'forward' | 'back' | 'left' | 'right' | 'turnLeft' | 'turnRight';

export const held = new Set<Move>();

/** W A S D walk and step sideways; arrow keys walk and turn. */
export const KEYS: Record<string, Move> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'back',
  ArrowDown: 'back',
  KeyA: 'left',
  KeyD: 'right',
  ArrowLeft: 'turnLeft',
  ArrowRight: 'turnRight',
};

let wake: (() => void) | null = null;
/** The rig registers how to start rendering again when a key goes down (the canvas renders on demand). */
export function onWalkInput(fn: (() => void) | null) {
  wake = fn;
}

export function press(move: Move) {
  held.add(move);
  wake?.();
}

export function release(move?: Move) {
  if (move) held.delete(move);
  else held.clear();
}
