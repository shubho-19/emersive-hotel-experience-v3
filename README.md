# Emersive Hotel Experience

A fictional, premium hotel booking experience built with interactive 3D. Visitors discover a 35-floor riverside tower at golden hour or by night, choose one of three vacant rooms, walk into it through a short cinematic sequence, and explore the room and its balcony view.

**This is a demonstration.** The hotel is fictional, availability is simulated from local data, and no reservation is ever made. No payment or personal details are collected.

## Status

| Journey step | State |
| --- | --- |
| 1. Discover the exterior | Done: Blender-built tower and riverside city with baked golden-hour and night lighting, a rendered skyline panorama, leaf-card trees, parked cars and moored boats, reflections of the real scene in water and glass |
| 2. Select one of three rooms | Done: HTML room list and clickable tower windows, kept in sync |
| 3. Cinematic walk-in | Done: the approach to the façade, then a 6.5 s glide along the floor plan's camera path (entry, bedroom reveal, lounge, balcony); skippable, and cut instantly with reduced motion |
| 4. Explore room and balcony | Done: a Blender-built, baked room from the reference floor plan, explored with an HTML floor-plan navigator (Entry, Bathroom, Bedroom, Lounge, Balcony) with a you-are-here marker, drag to look around, and walk with W A S D, the arrow keys or hold-to-walk buttons (with collisions) |
| Short scroll-led introduction | Not started |
| 5–6. Laptop transition and simulated booking | Not started |

The three vacant rooms live in [`src/data/rooms.ts`](src/data/rooms.ts), the single source of truth:

| Floor | Room | Type | View |
| --- | --- | --- | --- |
| 12 | 1208 | Deluxe King | City |
| 21 | 2106 | Premium King | Skyline |
| 32 | 3203 | Executive Suite | Panoramic |

## Stack

Vite, strict TypeScript, React 19, three.js through React Three Fiber, and selected Drei helpers (CameraControls, Environment, RoundedBox, Html, useGLTF, useProgress). Playwright runs the end-to-end checks. There is no backend.

## Getting started

Requires Node.js 22 or newer.

```bash
npm install
npm run dev          # http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with hot reload |
| `npm run typecheck` | TypeScript strict check |
| `npm run build` | Typecheck and production build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run test:e2e` | Playwright journey tests on desktop and mobile viewports (first run: `npx playwright install chromium`) |

## Project structure

```
src/
  data/        rooms.ts (inventory), building.ts (tower dimensions and room positions)
  state/       appState.tsx: one reducer for stage, selection, room view and WebGL status
  scene/       SceneCanvas (one canvas, one scene at a time), Blender exterior (Exterior, baked),
               water, boats, traffic, surroundings, camera rig
  scene/room/  lazily loaded room interior, its camera rig and viewpoints
  ui/          semantic HTML panels, room list, view controls, live announcements, static fallback
  lib/         reduced-motion hook, WebGL detection, fade helper
tests/         Playwright journey tests
blender/       build_exterior.py, city.py, vegetation.py, build_room.py and their .blend files: build, bake and export the 3D world (see blender/README.md)
.claude/       Claude Code project skills (see .claude/skills/INSTALL.md)
```

## Accessibility and motion

- Scene controls float at the edges of the scene in map-style groups:
  - **Right:** show the selected room, zoom +/−, rotate left/right, and reset.
  - **Left:** the 3D/Simplified view switch and a pause button for background motion.
  - Every control is a real button with a name, a 44 px target and a visible focus ring. Icon buttons also show their name on hover or focus.
- Every 3D action has an HTML equivalent: radio buttons for rooms, buttons for orbit, zoom, look-around, viewpoints and walking, and arrow keys on the view controls. Clicking the selected room on the tower enters it, like the Enter button.
- Drifting clouds, river boats and street traffic can be paused at any time, and are off when `prefers-reduced-motion` is set.
- Focus moves to the new panel heading at each stage, and changes are announced through a live region.
- `prefers-reduced-motion` replaces camera flights with instant cuts.
- If WebGL is unavailable or lost, or the visitor chooses **Simplified view**, a static drawing of the tower replaces the canvas and the whole journey still works.

## Performance

The 3D code loads separately from the initial page. The room interior (a 0.7 MB GLB and two lightmaps) loads only when a room is entered, preloading during the approach. Frames render only while something moves. Background motion (clouds and water) is capped at 30 fps, and with it paused or reduced, the canvas stops rendering. The tower bays and trees are instanced, and the pixel ratio is capped. Light is baked in Blender for the hotel, city ground and room; city buildings, trees and small details are lit in the shader from the same sun and sky. Water and glass reflect a cube capture of the scene taken once per time of day, never per frame. Measured downloads: exterior about 3.2 MB on desktop (1.2 MB model, 1.3 MB lightmaps, 0.3 MB panoramas, foliage) and 1.9 MB on small or low-core devices, which get half-size lightmaps and fewer distant trees; the room adds about 1.2 MB. Measured in development at 1440 × 900: about 80 draw calls and 660k triangles on the exterior.

## Deployment

Each push to `main` runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which builds the site and publishes `dist/` to GitHub Pages. The Vite `base` is relative, so the site works under any repository path. To deploy a fork, enable **Settings → Pages → Source: GitHub Actions**.

## Assets and licences

Interior textures and the lounge chair and coffee table are CC0 assets from Poly Haven, merged into the baked room model. The exterior, city, trees and room are modelled and lit by Blender scripts ([`blender/README.md`](blender/README.md)); the sky, water and clouds are drawn in shaders. No fonts or sounds. Sources and licences are in [`ASSETS.md`](ASSETS.md).

## Working with Claude Code

[`CLAUDE.md`](CLAUDE.md) holds the product brief, project boundaries and phase cadence. Project skills live in `.claude/skills/` and are pinned in `skills-lock.json`.
