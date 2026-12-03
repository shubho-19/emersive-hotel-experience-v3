import { useState } from 'react';
import { useApp } from '../state/appState';

/** Shown once per visit: dismissed, or gone once the visitor has walked. */
let dismissed = false;

export function WalkHint() {
  const { state } = useApp();
  const [, rerender] = useState(0);
  if (dismissed || state.walkAt) {
    dismissed = true;
    return null;
  }
  return (
    <div className="walk-hint">
      <p>
        Click the room, then walk with <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> or the arrow keys. On touch, hold the walk
        buttons.
      </p>
      <button
        type="button"
        onClick={() => {
          dismissed = true;
          rerender((n) => n + 1);
        }}
      >
        Got it
      </button>
    </div>
  );
}
