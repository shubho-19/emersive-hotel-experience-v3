# Blender sources

The hotel exterior and its surroundings are built, lit and exported by script, so they can be rebuilt exactly. Blender is an authoring tool only: nothing from Blender ships except the exported GLB, lightmaps, foliage texture and skyline panoramas.

| File | What it is |
| --- | --- |
| `build_exterior.py` | Entry point. Builds the hotel (tower bay module, ends, crown, wings, podium, terrace, pool), then the city and trees, bakes every lightmap, renders the panoramas and exports |
| `common.py` | Shared helpers: the building spec, web-to-Blender frame conversion, materials, the mesh builder, lighting states and baking |
| `city.py` | The 3D city within 820 m (streets, buildings, riverbanks, marina, far bank, cars, boats, lamps), the distant city beyond it, and the panorama render |
| `vegetation.py` | The generated foliage texture and three tree types made from leaf cards (rain tree, street tree, palm) |
| `build_room.py` | Room 2106 from the reference floor plan, with CC0 textures from `textures/` and furniture from `models/`, baked for golden hour and night |
| `room.blend` | The room scene the script saves |
| `exterior.blend` | The scene the script saves, for inspection or hand edits. Lightmaps aren't packed into it |
| `build/` | Raw exports and panorama renders before processing (git-ignored) |

## Rebuild

Requires Blender 5.3 (tested with 5.3.0; Cycles uses OptiX or CUDA when an NVIDIA GPU is present) and Node.js. From the project root:

```bash
blender -b --factory-startup -P blender/build_exterior.py -- --samples 1024
npx @gltf-transform/cli@4 optimize blender/build/exterior.raw.glb public/models/exterior.glb \
  --compress meshopt --simplify false --instance false --texture-compress false \
  --flatten false --join false --prune false --palette false
```

A full build takes about 15 minutes on an RTX 5060 Ti. The flags:

- `--no-bake` rebuilds geometry only, for quick previews. UV packing differs between runs, so the existing lightmaps no longer line up afterwards: always rebake before publishing.
- `--no-backdrop` skips the panorama renders.

The compression flags matter:

- `--prune false` keeps the lightmap UVs. No texture references them in the file, so pruning would drop them.
- `--palette false` keeps each material's own colour; the web app reads albedo from the material.
- Meshopt quantisation moves each mesh's scale and offset onto its node. `src/scene/Exterior.tsx` bakes that transform back into the vertices.

## Rebuild the room

```bash
blender -b --factory-startup -P blender/build_room.py -- --samples 2048
npx @gltf-transform/cli@4 optimize blender/build/room.raw.glb public/models/room.glb \n  --compress meshopt --simplify false --instance false --texture-compress false \n  --flatten false --join false --prune false --palette false
```

The room build takes about 2 minutes.

It writes `public/models/room.glb` with two UV sets: textures (TEXCOORD_0) and lightmap (TEXCOORD_1), the room's textures embedded as WebP.

It also writes `public/lightmaps/room_{golden,night}_{2048,1024}.webp` and `src/data/room-lightmaps.json`.

The bake scene includes the bay module around the room (its own bay and the bays beside, above and below), so the balcony slab, the fins and the slab above shade the room correctly.

The bake's lights:

- **Night:** ceiling downlights, bedside and desk lamps, the cove strip and the mirror backlight.
- **Golden hour:** the same lamps at a low level.

## What the build produces

| Output | Contents |
| --- | --- |
| `public/models/exterior.glb` | The nodes listed in the next table |
| `public/lightmaps/{site,city}_{golden,night}_{2048,1024}.webp`, `module_{river,city}_{golden,night}_{512,256}.webp` | Baked irradiance |
| `src/data/exterior-lightmaps.json` | Each map's scale. Maps store irradiance divided by that scale, sRGB-encoded in 8 bits |
| `public/textures/foliage.webp` | Generated leaf clusters and a palm frond, with alpha |
| `public/backdrop/{golden,night}.webp` | The city beyond 820 m, rendered as an equirectangular band from above the hotel and hazed with the web app's fog |
| `src/data/trees.json` | Every tree as `[type, x, y, z, yaw, scale]` |

The nodes in `exterior.glb`:

| Node | Contents | Lighting |
| --- | --- | --- |
| `module` | One balcony bay | Baked |
| `site` | The hotel's unique geometry and grounds | Baked |
| `city` | Large city surfaces | Baked |
| `city_detail` | Cars, markings, lamps, railings, boats | Live |
| `tree_rain`, `tree_slim`, `palm` | One tree of each type | Live |
| `site_glass`, `pool_water` | Lobby glazing and pool surface | Drawn by the web app |

The web app loads the larger maps on desktop and the smaller ones on small or low-core devices.

## How the lighting works

- **Two bakes:** each surface is baked once at golden hour and once at night. The browser crossfades them with the time-of-day switch (`src/scene/baked.ts`).
- **Golden hour:** sun 11° up, 50° round from the river toward the west, warm, under a peach-to-blue gradient sky.
- **Night:** a faint moon. Light comes from soffit downlights, interior glow, lobby and pool light, lamp heads and the crown.
- **What the bake stores:** the diffuse pass without colour, which is irradiance only. The web app adds albedo and procedural detail:
  - paving joints, limestone coursing and planting mottle
  - punched windows on rendered façades and mullion grids on curtain walls, both lit at random after dark
- **Bay modules:** a bay is baked once per façade, among a full tower of copies, and every bay on that façade reuses that bake.
- **Trees and city details:** they're lit live, but they're in the bake scene, so their shadows land on the baked ground and buildings.
- **Reflections:** water and glass reflect a cube capture of the real scene, taken in the browser once per time of day (`src/scene/reflections.ts`).

## Values that must match

The sun direction and the far-bank curve are each defined twice, and both copies must agree:

| Value | Python | TypeScript |
| --- | --- | --- |
| Sun direction | `STATES` in `common.py` | `SUN` in `src/scene/Surroundings.tsx` |
| Far-bank curve | `far_bank_z` in `city.py` | `farBankZ` in `src/scene/Water.tsx` |

Both read their numbers from `src/data/building.json`, which also holds the haze colours and fog densities used by the panorama and the browser.
