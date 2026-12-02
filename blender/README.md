# Blender sources

The hotel exterior is built, lit and exported by one script, so it can be rebuilt exactly. Blender is an authoring tool only: nothing from Blender ships except the exported GLB and lightmap images.

| File | What it is |
| --- | --- |
| `build_exterior.py` | Builds the tower, wings, podium, river terrace, pool and landscape from `src/data/building.json`, bakes golden-hour and night lighting with Cycles, and exports the web assets |
| `exterior.blend` | The scene the script saves, for inspection or hand edits. The lightmaps aren't packed into it; they're in `public/lightmaps/` |
| `build/` | Raw exports before compression (git-ignored) |

## Rebuild the exterior

Requires Blender 5.3 (tested with 5.3.0; Cycles uses OptiX or CUDA when an NVIDIA GPU is present) and Node.js. From the project root:

```bash
blender -b --factory-startup -P blender/build_exterior.py -- --samples 1024
npx @gltf-transform/cli@4 optimize blender/build/exterior.raw.glb public/models/exterior.glb \
  --compress meshopt --simplify false --instance false --texture-compress false \
  --flatten false --join false --prune false --palette false
```

On an RTX 5060 Ti the build and bake take about a minute. Use `--no-bake` to rebuild geometry only, while keeping the existing lightmaps.

The compression flags matter:

- `--prune false` keeps the lightmap UVs. No texture references them in the file, so pruning would drop them.
- `--palette false` keeps each material's own colour; the web app reads albedo from the material.
- Meshopt quantisation moves each mesh's scale and offset onto its node. `src/scene/Exterior.tsx` bakes that transform back into the vertices before instancing.

## What the script produces

| Output | Contents |
| --- | --- |
| `public/models/exterior.glb` | Nodes `module` (one balcony bay: limestone fins and slab edge, paving, bronze rail and mullions, planter, soffit downlights), `site` (tower ends and crown, wings' solid parts, podium, terrace, pool, landscape), `site_glass` (lobby glazing) and `pool_water` |
| `public/lightmaps/site_{golden,night}_{2048,1024}.webp` | Baked irradiance for the site |
| `public/lightmaps/module_{river,city}_{golden,night}_{512,256}.webp` | Baked irradiance for a bay on each façade, shared by every instance on that façade |
| `src/data/exterior-lightmaps.json` | Each map's scale. Maps are stored as irradiance divided by that scale, sRGB-encoded in 8 bits |

The web app loads the larger maps on desktop and the half-size maps on small or low-core devices.

## How the lighting works

- **Two bakes:** each surface is baked twice, once at golden hour and once at night. The browser crossfades between them with the time-of-day switch (`src/scene/baked.ts`).
- **Golden hour:** sun 11° above the horizon, 50° round from the river toward the west, warm. A gradient sky goes from peach at the horizon to blue overhead.
- **Night:** a faint moon and a dark sky. Lit soffit downlights, interior glow behind the glazing, lobby glow, pool light, lamp heads and the backlit crown provide the light.
- **What the bake stores:** the diffuse pass without colour, which is irradiance only. Albedo comes from each material's colour, and paving joints, limestone coursing and planting mottle are procedural in the shader, so the maps stay small.
- **Bay modules:** a bay is baked once per façade, at floor 18 in the middle of a full tower of copies, so it picks up shading from its neighbours. Every bay on that façade reuses that bake.
- **Not baked:** moving things (cars, boats, water, clouds) and glass are lit live in three.js.

## Sun direction

The sun direction is defined in two places that must match: `STATES` in `build_exterior.py`, and `SUN` in `src/scene/Surroundings.tsx`.
