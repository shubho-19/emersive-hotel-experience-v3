/**
 * Waits for a camera transition, but no longer than `ms`: camera-controls eases out for a long tail,
 * and the next beat should start while that tail settles so the sequence stays brief.
 */
export function beat(transition: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([transition, new Promise((resolve) => setTimeout(resolve, ms))]).then(() => undefined);
}

/** Fades the black overlay above the 3D view, used for the motivated cut through the glazing. */
export function fadeScene(opacity: 0 | 1, ms: number): Promise<void> {
  const el = document.getElementById('scene-fade');
  if (!el) return Promise.resolve();
  const from = getComputedStyle(el).opacity;
  // The newest fade wins: an older one finishing later must never leave the view black.
  el.getAnimations().forEach((a) => a.cancel());
  const animation = el.animate([{ opacity: from }, { opacity: String(opacity) }], {
    duration: ms,
    easing: 'ease-in-out',
    fill: 'forwards',
  });
  return animation.finished.then(
    () => undefined,
    () => undefined, // cancelled by a newer fade
  );
}
