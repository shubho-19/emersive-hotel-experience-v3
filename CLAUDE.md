# Emersive Hotel Experience

## Product brief

Build a fictional premium hotel booking experience. The visual direction is minimal; the building and rooms should feel realistic, while the overall experience feels cinematic and refined. The website combines interactive 3D scenes with a short scroll-led introduction. Booking and availability are simulated.

The hotel has 35 floors. Exactly three rooms are vacant and selectable; every other room is occupied:

| Floor | Room | Type | View |
| --- | --- | --- | --- |
| 12 | 1208 | Deluxe King | City |
| 21 | 2106 | Premium King | Skyline |
| 32 | 3203 | Executive Suite | Panoramic |

The journey is: discover the exterior, select one of the three rooms, enter through a cinematic walkthrough, explore the room and balcony view, then complete a simulated booking through a laptop-style transition.

## Project boundaries

- This folder is the project root. Do not create a second project folder or nest the application in another directory.
- Keep the hotel fictional. Do not add real hotel branding or claim a real reservation has been made.
- Use local sample data only. Do not connect booking, inventory, payment, or analytics services.
- The booking flow must be clearly labelled as a demo. Do not request or store card details.
- Keep all three available rooms and their details in one typed source of truth.
- Use real HTML controls for room selection and booking. Every 3D action must have a keyboard-accessible equivalent.
- Respect reduced-motion preferences and provide a usable non-3D fallback.
- Record the licence and source for every external model, texture, font, or sound before adding it.
- Do not add, remove, or replace project files without checking the current folder first.

## Suggested technical direction

For the first implementation, prefer Vite, strict TypeScript, three.js, GSAP with ScrollTrigger, and camera-controls. Keep the UI in semantic HTML and CSS, separate from the WebGL canvas. Use one application state model to coordinate the camera, scene, room selection, and booking steps. Avoid adding a UI framework or runtime dependency unless a concrete need is demonstrated.

## Experience and rendering rules

- Keep the interface quiet so the hotel remains the focus.
- Use one camera controller at a time. Hand off explicitly between the introductory scroll, cinematic timeline, and user orbit controls.
- Build repeated tower details from shared or instanced geometry.
- Load room interiors only when needed and show loading progress.
- On unsupported or lost WebGL, retain the room list and a static visual fallback.
- Keep scene changes interruptible and let visitors skip cinematic movement.

## Working cadence

Before implementation, inspect the current files and explain the proposed changes. Work in small, reviewable phases. For this project, the first code phase should cover the app foundation, exterior tower, three-room selection, and baseline accessibility/performance only. Stop after presenting that work plan and wait for approval before coding. Later phases also require approval before they begin.

## Skill routing and recommended stack

Use the project skills already in `.claude/skills/` as the source of truth for the 3D experience: `3d-scene-builder` for scene structure and interactions, `cinematic-animation` for camera and scroll choreography, and `3d-performance-optimisation` for rendering budgets, asset loading, and cleanup. Read only the relevant skills for each task.

Use optional design and engineering skills selectively; do not ask every skill to redesign the same UI. Treat this project brief and existing project skills as authoritative if external skill advice conflicts with them.

- **Art direction and initial UX:** `ui-ux-pro-max` for the design system and interaction patterns; `design-taste-frontend` for reference-led art direction; adapt its hotel guidance to this project's intentional, restrained 3D journey rather than applying generic company-site assumptions.
- **Animation design and review:** Emil Kowalski skills (`animate`, `choreograph`, `review-animations`, `animation-performance`, and `remove-animations`) when planning or reviewing motion. Preserve the camera-ownership and reduced-motion rules in `cinematic-animation`.
- **Visual critique:** Impeccable to refine hierarchy, typography, spacing, and interaction polish after a section exists. Hallmark is an optional anti-generic-design review; use its audit/review ideas, but do not replace this 3D React app with its standalone HTML starter workflow.
- **Implementation:** Vercel `vercel-react-best-practices` for React/Next.js implementation and performance; `web-design-guidelines` for accessibility and UX review; `vercel-react-view-transitions` only for route/component transitions that complement, rather than compete with, GSAP camera choreography; `vercel-composition-patterns` for reusable React component APIs.
- **Engineering discipline:** Ponytail when simplifying a change and reviewing for unnecessary code or dependencies. Keep this project's staged approval cadence and the user's explicit instruction about whether checks should be run.
- **3D implementation:** Use the existing `3d-scene-builder` and `3d-performance-optimisation` skills. Three.js with React Three Fiber and Drei is the preferred React-based 3D path. Use Blender-authored, optimized GLB/GLTF assets, loaded on demand with clear progress and licensed-source records.

### Stack selection

No application/package manifest exists yet. At the first approved app-foundation phase, choose one framework and record the choice before installing dependencies. The existing project direction favors Vite with strict TypeScript, so retain that as the default unless a concrete routing or rendering need justifies Next.js with React; Three.js through React Three Fiber and Drei; GSAP with ScrollTrigger for authored camera/scroll sequences; Motion for restrained DOM/UI transitions; Theatre.js only if a visual timeline materially helps art direction; Tailwind only if it fits the selected UI structure; Playwright for browser-level checks when requested; and Vercel as a deployment option. Blender is an authoring tool, not a runtime dependency.

If the existing project direction is deliberately kept on Vite, retain Vite rather than migrating just to match this recommendation; the same React, Three.js/R3F, Drei, GSAP, Motion, asset, accessibility, and performance principles apply. Do not install any runtime or development dependency until the app framework is selected and its package setup is inspected. Do not add deployment configuration or publish anything without an explicit request.

**Recorded stack decision (Phase 1, approved 2026-12-02):** Vite + strict TypeScript + React + React Three Fiber, with selective Drei imports (Drei `CameraControls` wraps camera-controls). No Next.js, Tailwind, or global store; app state is a React reducer + context. GSAP/ScrollTrigger is deferred to the scroll-intro phase. Façade assumption: 10 rooms per floor (`ROOMS_PER_FLOOR` in `src/data/building.ts`). Typography: system font stack.

**Recorded decision (Phase 2, approved 2026-12-02):** The room walkthrough uses camera-controls transitions (time-boxed beats plus a fade cut through the glazing), not GSAP, so no animation dependency was added. One canvas mounts one scene at a time (`sceneFor` in `src/state/appState.tsx`), so only one camera controller exists. Room interiors, balconies and the surrounding city are procedural three.js geometry until licensed Blender GLB assets replace them. Playwright journey tests live in `tests/`.

**Recorded decision (visual upgrade, 2026-12-02):**
- **Atmosphere:** shader-based, with no new rendering library:
  - a drifting cloud deck inside the sky dome
  - a depth-fade haze ring that follows the camera
  - exponential fog in the same horizon colour
- **Background motion (clouds and traffic):**
  - runs from `src/scene/ambient.ts` at up to 30 fps
  - pauses with the visible "Pause background motion" control (WCAG 2.2.2)
  - is off under reduced motion
  - the canvas still renders on demand, so with motion paused, nothing renders while the scene is still
- **Interior:** chairs and tables are CC0 Poly Haven GLBs (meshopt + WebP, registered in `ASSETS.md`), loaded only for the entered room and preloaded during the approach. The shell, bed, sofa and joinery stay procedural.
- **Controls:** scene controls are map-style floating groups in `src/ui/ViewControls.tsx`.

**Recorded decision (realism Stage 1: tower and waterfront, approved 2026-12-03):** this supersedes the Phase 1 façade assumption.
- **Building:**
  - a slab tower of 35 guest floors on a 7 m lobby podium
  - 12 rooms per floor: six on the river façade (+Z, rooms 01–06) and six on the city façade (−Z, rooms 07–12); the ends are solid stone
  - 6 m bays with 2.4 m balconies recessed into deep limestone frames
  - two lower stepped wings with roof gardens
  - all dimensions live in `src/data/building.json`, read by both the app and Blender
  - the three vacant rooms keep their numbers, floors and types
- **Pipeline:** `blender/build_exterior.py` (Blender 5.3) builds the exterior and bakes two Cycles lightmap sets, then exports a meshopt GLB (see `blender/README.md`).
  - The browser crossfades the bakes in an unlit material (`src/scene/baked.ts`), with procedural paving, stone and planting detail.
  - One balcony-bay module is instanced over every bay, baked once per façade.
  - Exterior budget: 3 MB at most. Measured: about 1.0 MB on desktop, 0.69 MB on mobile.
- **Time of day:** the switch is golden hour (on, the default) or night (off). Baked surfaces, the sky, haze, fog, water, city, glass and lamps all follow the same value.
- **Setting:** a river bend in front of the river façade, a canal to the west and one avenue behind the hotel, loosely based on a reference map and left unnamed. The near bank has only a few low villas, and a hazy skyline sits across the river.
  - Water is a shader with no reflection pass.
  - Cars on the avenue and boats on the river are instanced and pause with background motion.

**Recorded decision (realism Stages 1b and 2, approved 2026-12-03):** realism comes first, judged against the user's reference renders; the 3 MB exterior budget was relaxed, and sizes are reported as measured.
- **City (`blender/city.py`):**
  - within 820 m, built in Blender: streets, blocks of varied buildings, riverbanks, a marina and the far bank
  - beyond 820 m, a Cycles panorama per time of day, hazed to match the fog (`public/backdrop/`)
  - only the city ground is baked into an atlas; buildings are shader-lit from the same sun and sky, because their thin parts would waste an atlas
  - cars, markings, lamps, railings and boats are static and lit live; moving traffic and boats were removed, as the user allowed
- **Trees (`blender/vegetation.py`):** leaf-card rain trees, street trees and palms using a generated foliage texture, instanced from `src/data/trees.json`.
- **Reflections (`src/scene/reflections.ts`):** one cube capture of the real scene, taken once per time of day. It sits over the river outside and in the middle of the room inside, and feeds the water, glass and polished surfaces.
- **Room (`blender/build_room.py`):**
  - room 2106 follows the reference floor plan in the 6 m bay: entry, bathroom (enclosed toilet, glass shower, double vanity, backlit mirror, freestanding tub), bedroom, lounge and balcony
  - Poly Haven CC0 textures, recorded in `ASSETS.md`; lighting baked for golden hour and night
  - all three vacant rooms share this interior for now (the lighting is baked for the river façade)
  - the façade stays mounted inside, so the balcony and the neighbouring bays are the real exterior

**Recorded decision (Stage 3: walk-in and floor-plan navigation, approved 2026-12-03):**
- **The walk-in** follows the reference floor plan's camera path (`WALK` in `src/scene/room/layout.ts`): through the door, past the bathroom to the bedroom reveal, across the lounge, and out to the balcony.
  - It glides on one smooth curve, interpolating the look direction for the head turn.
  - It takes 6.5 s of wall-clock time, so slow devices drop frames rather than slow down.
  - It uses camera-controls only (no GSAP), and stays skippable; a skip or reduced motion lands in the bedroom.
- **Room views** are the floor-plan stops: `entry`, `bathroom`, `bedroom`, `lounge` and `balcony`.
  - Moves to or from the entry pass the mouth of the passage, so the camera never cuts through the bathroom wall.
- **The navigator** (`src/ui/FloorPlan.tsx`) replaces the Room/Window/Balcony buttons.
  - It's an HTML/SVG plan with one real button per stop and a dot that marks the camera position and its facing.
  - The dot glides between stops with a CSS transition, which reduced motion turns off.

**Recorded decision (audit fixes: loading, walking, room pane, 2026-12-03):**
- **Room loading** (`src/lib/roomAssets.ts`): the room model and lightmaps download as blobs with byte progress from `Content-Length` (no percentage is shown when the server sends none). The download starts when a room is selected; the approach holds on the façade with the loader until it is ready, so the view never cuts to an empty black room. A stall of 15 s or a parse error shows Try again, the simplified view and Back to the tower. `fadeScene` cancels earlier fades, so the newest always wins.
- **Night maps** (`src/scene/nightMaps.ts`): night lightmaps and the night panorama load in the background after the golden-hour scene shows; switching to night waits for them before fading.
- **Walking** (`src/scene/room/walk.ts`, `RoomCameraRig.tsx`): W A S D and the arrow keys walk at standing height with inertia while the focused room view has the keys; hold-to-walk buttons serve touch. camera-controls stays the only controller. Collisions use the floor-plan geometry in `PLAN` (`src/scene/room/layout.ts`), the same data the navigator draws. Reset returns to the current stop.
- **Room pane:** radio cards with the room number first, the selected room and Enter pinned at the foot, one demo note. On narrow screens the panel is a bottom sheet over a full-screen scene that folds down to its heading and main action. Clicking the selected room on the tower enters it.
- **Blender:** bevel faces now take their box's material (they took the first material, which put parquet on pillows and trim).
- **No coplanar surfaces:** the build scripts keep overlapping surfaces apart: lawn strips stop at the drive, kerbs and boat decks stand proud, piers and bridge decks butt rather than overlap, and wing returns use the neighbouring end wall. The arrival drive is laid in stone setts, and asphalt is a weathered grey (about 10% reflectance).
- **Room and balcony:** linen drapes stack either side of the doors, every balcony has a glass balustrade (instanced in `FacadeWindows.tsx`), and the balcony stop stands just outside the doors so the rail frames the view. The skyline panorama samples without `fract()`, which had drawn a seam line.

**Recorded decision (realism pass, 2026-12-03):** the user raised the total budget to 10–20 MB for realism; the first view stays light and heavier assets load on demand.
- **Room:**
  - 2K Poly Haven colour maps at their published real-world scale (`TEXTURE_SIZE` in `blender/build_room.py`).
  - Lightmaps baked at 4096 for desktop, with 2048 on low-detail devices.
  - `room_low.glb` carries 1024 px textures for low-detail devices.
  - Modern detailing: shadow-gap skirting and architraves, recessed downlights that glow after dark, a linear ceiling diffuser, a channel-tufted headboard and pleated drapes.
  - Only glossy finishes (mirror, glass, brass, polished stone, ceramic, water) reflect the probe; wood, parquet, tiles and fabrics are lit by the bake alone.
  - Normal and roughness maps are not shipped: matte surfaces have no runtime specular to show them.
- **Approach:** the room interior mounts when entering starts and the approach waits until it is drawn, so the camera looks into the furnished room through the glass.
- **Exterior:** the hotel grounds bake at 4096. The first view uses the 2048 set; on desktop the 4096 set replaces it a few seconds later.

### Experience, motion, performance, and access

- Keep the interface minimal, premium, cinematic, and grounded in realistic architecture and interiors. Favor believable scale, material response, lighting, and considered composition over decorative effects.
- Keep navigation, room details, availability, and booking controls in semantic HTML. 3D interactions supplement equivalent keyboard-operable controls; never make the canvas the only way to use the experience.
- Keep motion purposeful, brief, interruptible, and skippable. Respect `prefers-reduced-motion`, avoid scroll/gesture conflicts, and offer a useful static or non-3D fallback.
- Preserve clear loading, error, occupied, selected, focus, and booking-demo states. Never imply a real reservation or collect payment details.
- Load heavy scenes on demand; reuse/instance repeated geometry; compress appropriately sized textures and GLB/GLTF assets; cap pixel ratio; avoid continuous rendering while idle; dispose GPU resources and listeners on scene changes. Measure before optimizing and report observed limits rather than claiming unverified performance.
- Keep modules and components reusable where repetition or separate responsibilities justify them. Maintain one typed source of truth for room inventory and coordinated application/scene state. Avoid speculative abstractions and dependencies.
- Use Playwright or other checks only when the user requests verification or the approved phase calls for it. Report what was and was not checked.


## Skill availability
Before invoking or relying on an optional external skill, confirm its skill folder exists under .claude/skills/. If it is not installed, use the project guidance and available project skills, and do not claim the external skill was applied. Setup instructions and current install status are in .claude/skills/INSTALL.md.


