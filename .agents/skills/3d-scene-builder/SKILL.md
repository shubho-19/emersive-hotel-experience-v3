---
name: 3d-scene-builder
description: Plan and build the hotel experience's three.js exterior, room, and laptop scenes with reusable geometry, accessible controls, and clean resource lifecycles.
---

# 3D Scene Builder

## Use this skill for

Creating or revising a three.js scene, its models, lighting, materials, scene transitions, object selection, or cleanup.

## Project scene rules

- Keep scene and renderer code modular. Separate exterior, room, and balcony scene setup from application state and HTML UI.
- Use metres as world units, Y as up, and a consistent building origin. Record dimensions in one place so floor and room positions do not drift.
- Derive selectable room positions from the inventory data. Only rooms 1208, 2106, and 3203 can be selected; mark all other windows and floors as occupied and non-interactive.
- Use shared geometry or InstancedMesh for repeated windows, mullions, and façade details. Avoid one mesh per repeated element.
- Prefer a small number of restrained, high-quality materials over many unique materials. Keep transparent glass layers to a minimum.
- Keep the visual direction minimal, premium, and realistic. Do not add decorative UI or architectural details without a reason in the experience.
- Treat the 3D canvas as a visual surface, not the only interface. Provide a matching semantic HTML room list and keyboard-operable controls for every selection.
- Make the laptop a visual transition only. Place the real booking form in accessible HTML aligned with the laptop screen; do not bake form text into a texture.
- Keep booking data local and illustrative. The UI must say the flow is a demo and must not collect payment details.

## Scene construction workflow

1. Inspect existing scene, inventory, coordinate, and asset files before editing.
2. Write down the scene bounds, origin, floor height, and camera targets before building geometry.
3. Build the exterior from reusable primitives or a reviewed model. Make the 35-floor structure legible at the user's viewing distance.
4. Add the three selectable room markers and their occupied/selectable states from the same inventory data used by the HTML list.
5. Add lighting and materials in small passes. Test silhouette, readability, and contrast before fine detail.
6. Load room and balcony assets on demand. Show progress and preserve a stable fallback while loading.
7. Dispose geometries, materials, textures, render targets, listeners, and controls when a scene is replaced.
8. Summarise what changed, what assets were added with licences, and any remaining visual gaps.

## Interaction and accessibility

- Use raycasting only as an additional input path; mirror it with buttons or links in the DOM.
- Provide visible hover, focus, selected, occupied, loading, and error states.
- Never use colour alone to distinguish vacant rooms.
- Preserve keyboard focus through scene changes and announce meaningful state changes through the HTML layer.
- Make scene entry skippable and provide a reduced-motion route that does not require traversing a camera flight.

## Review checklist

- The same room is selected through both the 3D scene and HTML list.
- Occupied rooms cannot be selected.
- The scene works at desktop and narrow viewport sizes.
- Missing or failed assets produce a graceful fallback.
- Leaving a scene releases its GPU resources and event listeners.
- All external assets have a recorded source and licence.
