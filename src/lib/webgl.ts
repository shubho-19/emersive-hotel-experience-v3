/** True when the browser can create a WebGL context. */
export function hasWebgl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

/** Simple quality tier: small screens and low-core devices get a lower pixel ratio and half-size lightmaps. */
export function lowDetail(): boolean {
  const small = window.matchMedia('(max-width: 767px)').matches;
  const lowCore = (navigator.hardwareConcurrency ?? 8) <= 4;
  return small || lowCore;
}

export function maxPixelRatio(): number {
  return lowDetail() ? 1.25 : 1.5;
}
