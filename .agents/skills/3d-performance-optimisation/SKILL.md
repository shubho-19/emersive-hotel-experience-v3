---
name: 3d-performance-optimisation
description: Keep the hotel's three.js experience responsive through measured rendering budgets, adaptive quality, efficient assets, and reliable GPU cleanup.
---

# 3D Performance Optimisation

## Use this skill for

Reviewing or changing renderer settings, geometry, materials, textures, loading, frame scheduling, quality tiers, and GPU resource lifecycles.

## Measure before tuning

- Capture a baseline for desktop and a representative mobile-sized device before and after a performance change.
- Track frame time, draw calls, triangles, texture memory, initial JavaScript transfer, and model download sizes.
- Keep diagnostic overlays development-only. Do not leave performance tooling in the visitor interface.
- Treat these starting budgets as targets to measure and refine: fewer than 150 exterior draw calls, fewer than 100 for one interior scene, initial JavaScript under 350 KB gzip, and each room model under 4 MB before transfer compression.

## Rendering

- Render only while something moves or changes. Stop or idle the animation loop when the scene is static.
- Cap device pixel ratio; begin at 1.5 and reduce it on constrained devices or sustained slow frames.
- Use InstancedMesh or merged geometry for repeated windows and façade details.
- Reuse materials and textures. Avoid needless unique materials, stacked transparent surfaces, high-cost post-processing, and multiple shadow-casting lights.
- Use compressed, appropriately sized textures and glTF assets. Load room scenes on demand rather than downloading all scenes at startup.
- Keep a static image fallback available for unsupported, lost, or low-performance WebGL.

## Adaptive quality

- Start with a simple quality tier based on device capability and viewport.
- Reduce pixel ratio, shadow quality, texture resolution, and optional effects before reducing interaction clarity.
- If frame time stays above the target for a short sustained window, step down one tier; allow recovery only after performance is stable.
- Keep quality changes visually predictable and avoid switching tiers every frame.

## Lifecycle and loading

- Report loading progress and handle missing, corrupt, or failed assets without breaking room selection.
- When unloading a scene, dispose geometries, materials, textures, render targets, controls, and event listeners.
- Check that context loss and scene changes do not leave duplicate canvases or animation loops.
- Keep external assets licensed and sized for the scene in which they are used.

## Review checklist

- Record the same metrics on the same device before and after changes.
- Verify idle scenes stop unnecessary rendering.
- Verify repeated geometry is instanced or shared.
- Verify room scenes load only when requested.
- Verify cleanup after switching scenes and after WebGL context restoration.
- Verify the fallback remains useful when 3D is unavailable.
