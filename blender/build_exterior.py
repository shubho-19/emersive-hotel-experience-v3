"""
Builds the hotel exterior in Blender, bakes golden-hour and night lighting, and exports web assets.

Run from the project root (Blender 5.3):

    blender -b --factory-startup -P blender/build_exterior.py -- [--samples 512] [--no-bake]

Reads   src/data/building.json      (the same numbers the web app uses)
Writes  blender/exterior.blend      (editable source; lightmaps are saved beside it, not packed)
        blender/build/exterior.raw.glb   (then compressed to public/models/exterior.glb, see blender/README.md)
        public/lightmaps/*.webp     (baked irradiance, 8-bit sRGB-encoded, scaled per map)
        src/data/exterior-lightmaps.json (each map's scale, to restore the light level in the shader)

Everything is modelled here from primitives, so there is nothing external to licence.

Coordinates: the script thinks in the web app's frame (metres, Y up, +Z toward the river) and
converts to Blender's Z-up frame in B(). The glTF exporter converts back on export.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa: E402,F403  (spec, Builder, materials, baking)
from city import ZONE, build_city, build_far_city, car, make_city_materials, render_backdrop  # noqa: E402
from vegetation import build_trees, plant  # noqa: E402

BACKDROP_RENDER = "--no-backdrop" not in argv
# Trees on the hotel grounds, drawn by the web app as instances (type, x, y, z, yaw, scale).
SITE_TREES = []



# ---------------------------------------------------------------------------------------------
# The balcony bay module: one room's deep limestone frame, balcony, planter, rail and mullions.
# Local frame: origin on the glazing line at floor level, +Z outward, X along the façade.
# ---------------------------------------------------------------------------------------------


def build_module(col):
    b = Builder("module")
    hw = BW / 2
    fin_in = hw - FIN / 2
    top = FH - SLAB
    b.box(-hw, hw, -SLAB, 0, 0, BD, "paving", bevel=0.01)
    b.box(-hw, hw, -SLAB - 0.12, 0.12, BD, BD + FD, "stone", bevel=0.015)
    for s in (-1, 1):
        b.box(s * fin_in, s * hw, -SLAB, top, 0, BD + FD, "stone", bevel=0.015)
        b.box(s * (hw - 0.035), s * hw, -SLAB, top, BD + FD, BD + FD + 0.02, "bronze")
    # Balustrade: bronze shoe and handrail (the glass between them is drawn by the web app).
    b.box(-fin_in, fin_in, 0, 0.1, BD - 0.14, BD - 0.02, "bronze", bevel=0.01)
    b.box(-fin_in, fin_in, 1.04, 1.1, BD - 0.12, BD - 0.04, "bronze", bevel=0.01)
    # Glazing frame: jambs, sliding-door mullions, head and sill.
    for x in (-fin_in + 0.03, -0.95, 0.95, fin_in - 0.03):
        b.box(x - 0.03, x + 0.03, 0, top, -0.08, 0.04, "bronze")
    b.box(-fin_in, fin_in, top - 0.15, top, -0.08, 0.04, "bronze")
    b.box(-fin_in, fin_in, 0, 0.05, -0.08, 0.06, "bronze")
    # Planter with a clipped hedge, as on the reference balconies.
    b.box(1.45, fin_in - 0.05, 0, 0.6, 1.45, BD - 0.2, "stone_dark", bevel=0.02, drop_bottom=True)
    b.box(1.5, fin_in - 0.1, 0.6, 0.95, 1.5, BD - 0.25, "hedge", bevel=0.09)
    # Downlights in the soffit light the balcony below at night.
    for x in (-1.4, 1.4):
        b.cylinder(x, -SLAB - 0.012, 1.3, 0.09, 0.012, "lamp", segments=10)
    obj = b.build(col)

    inner = Builder("module_interior")  # bake only: a dim room face behind the glass
    inner.box(-fin_in, fin_in, 0, top, -0.4, -0.06, "interior")
    return obj, inner.build(col)


# ---------------------------------------------------------------------------------------------
# Unique site geometry: tower ends and crown, wings, podium, terrace, pool, landscape.
# ---------------------------------------------------------------------------------------------




def lounger(b, x, z, yaw):
    xf = T(x, RAISE, z, yaw)
    b.box(-0.35, 0.35, 0.1, 0.32, -0.95, 0.95, "wood", xf=xf, bevel=0.02)
    b.box(-0.33, 0.33, 0.32, 0.42, -0.95, 0.45, "fabric", xf=xf, bevel=0.03)
    back = xf @ Matrix.Translation(B(0, 0.36, 0.55)) @ Matrix.Rotation(-0.75, 4, "X")
    b.box(-0.33, 0.33, 0, 0.1, 0, 0.75, "fabric", xf=back, bevel=0.03)


def umbrella(b, x, z):
    b.cylinder(x, RAISE, z, 0.04, 2.4, "bronze", segments=6)
    b.cylinder(x, RAISE + 2.15, z, 1.5, 0.45, "fabric", r1=0.05, segments=12)


def build_site(col):
    b = Builder("site")
    site = SPEC["site"]
    pod = SPEC["podium"]
    pool = SPEC["pool"]

    # -- Tower: solid limestone ends with bronze slots, roof, and a backlit louvred crown.
    for s in (-1, 1):
        b.box(s * HALF_X, s * (HALF_X + END), PODIUM, TH, -OUT, OUT, "stone", bevel=0.02)
        for zz in (-1.6, 0.0, 1.6):
            b.box(s * (HALF_X + END), s * (HALF_X + END + 0.03), PODIUM + 3, TH - 2, zz - 0.35, zz + 0.35, "bronze")
    b.box(-HALF_X - END, HALF_X + END, TH - SLAB, TH + 1.0, -OUT, OUT, "stone", bevel=0.02)
    b.box(-HALF_X + 3, HALF_X - 3, TH + 1.0, TH + SPEC["crownHeight"], -GZ + 2, GZ - 2, "crown_glow")
    n = 0
    x = -HALF_X + 3.3
    while x < HALF_X - 3:
        for zs in (-1, 1):
            b.box(x - 0.08, x + 0.08, TH + 1.0, TH + SPEC["crownHeight"] + 0.4, zs * (GZ - 1.7), zs * (GZ - 1.3), "bronze")
        x += 0.75
        n += 1
    z = -GZ + 2.3
    while z < GZ - 2:
        for xs in (-1, 1):
            b.box(xs * (HALF_X - 2.7), xs * (HALF_X - 2.3), TH + 1.0, TH + SPEC["crownHeight"] + 0.4, z - 0.08, z + 0.08, "bronze")
        z += 0.75

    # -- Stepped wings: end walls, roofs and roof gardens. Their façades are module instances.
    for w in SPEC["wings"]:
        x0, x1 = w["x0"], w["x0"] + w["bays"] * BW
        top = PODIUM + w["floors"] * FH
        b.box(x1, x1 + END, PODIUM, top, w["cityFace"], w["riverFace"], "stone", bevel=0.02)
        b.box(x0, x1 + END, top - SLAB, top + 0.25, w["cityFace"], w["riverFace"], "paving")
        b.box(x0, x1 + END, top + 0.25, top + 1.2, w["riverFace"] - 0.3, w["riverFace"], "stone")
        b.box(x0, x1 + END, top + 0.25, top + 1.2, w["cityFace"], w["cityFace"] + 0.3, "stone")
        b.box(x1 + END - 0.3, x1 + END, top + 0.25, top + 1.2, w["cityFace"], w["riverFace"], "stone")
        # Roof garden: hedge beds along the parapets, a lawn and a bronze pergola.
        b.box(x0 + 1, x1 - 1, top + 0.25, top + 1.1, w["riverFace"] - 2.0, w["riverFace"] - 0.4, "hedge", bevel=0.15)
        b.box(x0 + 2, x1 - 2, top + 0.25, top + 0.3, w["cityFace"] + 4, w["riverFace"] - 3, "grass")
        px = (x0 + x1) / 2
        for dx in (-4, 4):
            for dz in (-3, 3):
                b.box(px + dx - 0.08, px + dx + 0.08, top + 0.25, top + 3.0, (w["riverFace"] + w["cityFace"]) / 2 + dz - 0.08, (w["riverFace"] + w["cityFace"]) / 2 + dz + 0.08, "bronze")
        for k in range(12):
            b.box(px - 4.4, px + 4.4, top + 2.9, top + 3.1, (w["riverFace"] + w["cityFace"]) / 2 - 3.3 + k * 0.6 - 0.04, (w["riverFace"] + w["cityFace"]) / 2 - 3.3 + k * 0.6 + 0.04, "bronze")
    # Where a wing's façade steps back, the taller neighbour's end wall (full depth) is the return.

    # -- Podium: limestone colonnade, deep canopy, roof terrace.
    b.box(pod["x0"], pod["x1"], PODIUM - 0.6, PODIUM, pod["z0"], pod["z1"] + 3.0, "stone", bevel=0.03)
    b.box(pod["x0"], pod["x1"], RAISE, PODIUM - 0.6, pod["z0"] + 3, pod["z0"] + 3.6, "stone_dark")
    for end in (pod["x0"], pod["x1"] - 1.2):
        b.box(end, end + 1.2, RAISE, PODIUM - 0.6, pod["z0"], pod["z1"] + 3.0, "stone", bevel=0.03)
    x = pod["x0"] + 6
    while x < pod["x1"] - 3:
        b.box(x - 0.45, x + 0.45, RAISE, PODIUM - 0.6, pod["z1"] + 1.6, pod["z1"] + 2.5, "stone", bevel=0.03, drop_bottom=True)
        b.box(x - 0.45, x + 0.45, RAISE, PODIUM - 0.6, pod["z0"] + 0.5, pod["z0"] + 1.4, "stone", bevel=0.03, drop_bottom=True)
        x += 6.0
    b.box(pod["x0"], pod["x1"], PODIUM, PODIUM + 0.15, pod["z0"], pod["z1"], "paving")
    b.box(pod["x0"], pod["x1"], PODIUM + 0.15, PODIUM + 1.1, pod["z1"] - 0.3, pod["z1"], "stone")
    for px0, px1 in ((pod["x0"] + 2, -HALF_X - 3), (HALF_X + 3, SPEC["wings"][0]["x0"] - 1)):
        if px1 > px0:
            b.box(px0, px1, PODIUM + 0.15, PODIUM + 1.0, pod["z1"] - 3, pod["z1"] - 0.6, "hedge", bevel=0.12)
    # Porte-cochère on the city side.
    b.box(-16, 22, 5.4, 6.1, pod["z0"] - 12, pod["z0"], "stone", bevel=0.03)
    for cx in (-14, 20):
        for cz in (pod["z0"] - 10.5,):
            b.box(cx - 0.5, cx + 0.5, RAISE, 5.4, cz - 0.5, cz + 0.5, "stone", bevel=0.03, drop_bottom=True)

    # -- Ground: raised hotel site with a pool cut into the river terrace.
    sx0, sx1, sz0, sz1 = site["x0"], site["x1"], site["z0"], site["z1"]
    holes = [
        (pod["x0"] + 1.2, pod["x1"] - 1.2, pod["z0"] + 3.6, pod["z1"] - 1.0),  # under the podium
        (pool["x0"] - 0.4, pool["x1"] + 0.4, pool["z0"] - 0.4, pool["z1"] + 0.4),
    ]
    lawns = [
        (sx0 + 4, sx1 - 4, sz1 - 20, sz1 - 7),
        (sx0 + 4, pod["x0"] - 4, sz0 + 4, pod["z1"] + 6),
        (pod["x1"] + 4, sx1 - 4, sz0 + 4, pod["z1"] + 6),
        (-40, -30, sz0 + 3, sz0 + 10),  # verge either side of the drive, never across it
        (36, 70, sz0 + 3, sz0 + 10),
    ]
    drive = (-30, 36, sz0, pod["z0"] - 1)
    for r in lawns:
        b.plane(r[0], r[1], RAISE, r[2], r[3], "grass")
    b.plane(drive[0], drive[1], RAISE, drive[2], drive[3], "stone_dark")  # stone setts, as hotel forecourts are laid
    for r in rects_minus((sx0, sx1, sz0, sz1), holes + lawns + [drive]):
        b.plane(r[0], r[1], RAISE, r[2], r[3], "paving")
    # Kerbs where the raised site meets the street and the neighbouring plot.
    b.box(sx0, sx1, -0.05, RAISE + 0.03, sz0, sz0 + 0.3, "stone", drop_bottom=True)
    b.box(sx1 - 0.3, sx1, -0.05, RAISE + 0.03, sz0, sz1, "stone", drop_bottom=True)
    # Pool coping, tiled basin.
    b.box(pool["x0"] - 0.4, pool["x1"] + 0.4, RAISE, RAISE + 0.04, pool["z0"] - 0.4, pool["z0"], "stone")
    b.box(pool["x0"] - 0.4, pool["x1"] + 0.4, RAISE, RAISE + 0.04, pool["z1"], pool["z1"] + 0.4, "stone")
    b.box(pool["x0"] - 0.4, pool["x0"], RAISE, RAISE + 0.04, pool["z0"], pool["z1"], "stone")
    b.box(pool["x1"], pool["x1"] + 0.4, RAISE, RAISE + 0.04, pool["z0"], pool["z1"], "stone")
    b.box(pool["x0"], pool["x1"], -1.45, -1.35, pool["z0"], pool["z1"], "pool_tile")
    for zz in (pool["z0"], pool["z1"]):
        b.box(pool["x0"], pool["x1"], -1.45, RAISE, zz - 0.4 if zz == pool["z0"] else zz, zz if zz == pool["z0"] else zz + 0.4, "pool_tile")
    for xx in (pool["x0"], pool["x1"]):
        b.box(xx - 0.4 if xx == pool["x0"] else xx, xx if xx == pool["x0"] else xx + 0.4, -1.45, RAISE, pool["z0"], pool["z1"], "pool_tile")
    # Lawns and planting beds.
    b.box(pool["x0"], pool["x1"], RAISE, RAISE + 1.0, pool["z0"] - 3.2, pool["z0"] - 2.2, "hedge", bevel=0.15)
    b.box(sx0 + 2, sx1 - 2, RAISE, RAISE + 1.0, sz1 - 21.2, sz1 - 20.2, "hedge", bevel=0.15)
    # Promenade railing at the quay, and the quay walls down to the water.
    lvl = SPEC["river"]["level"]
    b.box(sx0, sx1, lvl - 0.6, RAISE, sz1, sz1 + 0.6, "stone_dark")
    b.box(sx0, sx1, RAISE + 1.0, RAISE + 1.06, sz1 + 0.2, sz1 + 0.3, "bronze")
    canal = SPEC["canal"]
    b.box(sx0 - 0.6, sx0, lvl - 0.6, RAISE, sz0, sz1 + 0.6, "stone_dark")
    b.box(sx0 + 0.2, sx0 + 0.3, RAISE + 1.0, RAISE + 1.06, sz0, sz1, "bronze")
    x = sx0 + 6
    while x < sx1:
        b.cylinder(x, RAISE, sz1 - 1.2, 0.05, 3.6, "bronze", segments=6)
        b.box(x - 0.14, x + 0.14, RAISE + 3.6, RAISE + 3.9, sz1 - 1.34, sz1 - 1.06, "lamp")
        x += 14

    # Loungers and umbrellas on the river side of the pool, palms in white pots, shade trees on the lawn.
    for i in range(10):
        x = pool["x0"] + 2.2 + i * 4.8
        lounger(b, x - 0.6, pool["z1"] + 3.0, math.pi)
        lounger(b, x + 0.6, pool["z1"] + 3.0, math.pi)
        if i % 2 == 0:
            umbrella(b, x, pool["z1"] + 4.6)
    pots = [(pool["x0"] - 4, pool["z0"] - 1), (pool["x1"] + 4, pool["z0"] - 1), (pool["x0"] - 4, pool["z1"] + 2),
            (pool["x1"] + 4, pool["z1"] + 2), (pool["x1"] + 12, pool["z0"] + 4), (pool["x1"] + 20, pool["z1"] - 2),
            (pool["x0"] - 12, pool["z0"] + 5), (pool["x0"] - 20, pool["z1"] - 3), (30, 28), (40, 31), (-50, 28)]
    for k, (px, pz) in enumerate(pots):
        b.cylinder(px, RAISE, pz, 0.75, 1.1, "planter_white", r1=0.6, segments=16)
        b.cylinder(px, RAISE + 1.1, pz, 0.7, 0.04, "lamp", segments=10)  # uplight ring at night
        SITE_TREES.append(("palm", px, RAISE + 1.1, pz, k * 1.7, 0.8 + (k % 3) * 0.12))
    for k in range(12):
        SITE_TREES.append(("tree_rain", sx0 + 12 + k * 18.5, RAISE, sz1 - 13.5 + (k % 2) * 3, k * 2.3, 0.85 + (k % 3) * 0.1))
    for k in range(5):
        SITE_TREES.append(("tree_rain", sx0 + 12 + (k % 2) * 16, RAISE, -10 - k * 9, k * 1.1, 0.9))
        SITE_TREES.append(("tree_rain", pod["x1"] + 10 + (k % 2) * 12, RAISE, -10 - k * 9, k * 0.7, 0.85))
    for x in (-36, -33, 42, 50, 58, 66):  # on the verges, clear of the drive
        SITE_TREES.append(("tree_slim", x, RAISE, sz0 + 6.5, x * 0.9, 0.9))

    # Arrival court on the city side: a fountain on the drive, palms along it, a hedge to the avenue, cars at the door.
    fx, fz = 3.0, (sz0 + pod["z0"] - 12) / 2
    b.cylinder(fx, RAISE, fz, 5.2, 0.55, "stone", segments=40)
    b.cylinder(fx, RAISE + 0.55, fz, 4.8, 0.02, "pool_tile", segments=40)
    b.cylinder(fx, RAISE + 0.55, fz, 0.6, 0.9, "stone", r1=0.4, segments=16)
    b.cylinder(fx, RAISE + 1.45, fz, 1.3, 0.12, "stone", segments=24)
    for z in range(int(sz0) + 3, int(pod["z0"]) - 13, 6):
        SITE_TREES.append(("palm", -33.0, RAISE, float(z), z * 0.7, 0.85))
        SITE_TREES.append(("palm", 39.0, RAISE, float(z), z * 1.3, 0.85))
    for x0, x1 in ((sx0 + 2, -32), (38, sx1 - 2)):
        b.box(x0, x1, RAISE, RAISE + 1.2, sz0 + 0.8, sz0 + 2.0, "hedge", bevel=0.15)
    for k, x in enumerate((-6.0, 9.0)):
        car(b, x, pod["z0"] - 6.5, 0.0, 300 + k, y=RAISE)
    # Guest parking along both edges of the drive, a few bays left empty.
    for k, (x, z) in enumerate([(-26.5, -57.0), (-26.5, -50.5), (-26.5, -44.0), (32.5, -57.0), (32.5, -44.0), (32.5, -37.5)]):
        car(b, x, z, math.pi / 2 if x < 0 else -math.pi / 2, 310 + k, y=RAISE)

    # A fuller garden: clipped box balls along the colonnade and lawns, benches on the quay promenade.
    for x in range(int(pod["x0"]) + 3, int(pod["x1"]) - 2, 6):
        if -30 < x < 36:
            continue  # the porte-cochère and drive
        b.box(x - 0.55, x + 0.55, RAISE, RAISE + 1.0, pod["z0"] - 2.2, pod["z0"] - 1.1, "hedge", bevel=0.4)
    for k in range(16):
        x = sx0 + 9 + k * 13.3
        z = sz1 - 17.0 + (k % 3) * 1.6
        if pool["x0"] - 6 < x < pool["x1"] + 6:
            continue
        b.box(x - 0.7, x + 0.7, RAISE, RAISE + 1.1, z - 0.7, z + 0.7, "hedge", bevel=0.45)
    x = sx0 + 13
    while x < sx1 - 4:
        b.box(x - 0.9, x + 0.9, RAISE + 0.42, RAISE + 0.48, sz1 - 2.3, sz1 - 1.85, "wood")
        for dx in (-0.75, 0.75):
            b.box(x + dx - 0.06, x + dx + 0.06, RAISE, RAISE + 0.42, sz1 - 2.3, sz1 - 1.85, "stone", drop_bottom=True)
        x += 14

    # Podium roof garden around the tower: lawn panels framed by hedges, with small trees.
    roof = PODIUM + 0.15
    for x0, x1, z0, z1 in ((pod["x0"] + 3, -HALF_X - END - 3, pod["z0"] + 3, pod["z1"] - 4),
                           (-HALF_X + 2, HALF_X - 2, OUT + 2, pod["z1"] - 4),
                           (-HALF_X + 2, HALF_X - 2, pod["z0"] + 3, -OUT - 2)):
        if x1 - x0 < 4 or z1 - z0 < 3:
            continue
        b.plane(x0, x1, roof + 0.02, z0, z1, "grass")
        b.box(x0 - 0.6, x1 + 0.6, roof, roof + 0.7, z0 - 0.6, z0, "hedge", bevel=0.12)
        b.box(x0 - 0.6, x1 + 0.6, roof, roof + 0.7, z1, z1 + 0.6, "hedge", bevel=0.12)
        for x in range(int(x0) + 3, int(x1) - 1, 8):
            SITE_TREES.append(("tree_slim", float(x), roof, (z0 + z1) / 2, x * 0.4, 0.7))

    obj = b.build(col)

    # Bake-only light sources and context: lobby interior, pool light, surrounding ground and water.
    extra = Builder("bake_context")
    extra.box(pod["x0"] + 1.5, pod["x1"] - 1.5, RAISE, PODIUM - 0.6, pod["z1"] - 1.2, pod["z1"] - 1.0, "lobby_glow")
    extra.box(-16, 22, RAISE, 5.4, pod["z0"] + 0.8, pod["z0"] + 1.0, "lobby_glow")
    extra.box(pool["x0"], pool["x1"], -1.36, -1.3, pool["z0"], pool["z1"], "pool_glow")
    # Ground and water out to the edge of the panorama; the 3D city covers the near part.
    extra.box(-3500, 3500, -0.2, 0.0, -3500, sz0, "ground")
    extra.box(-3500, canal["x0"], -0.2, 0.0, sz0, sz1, "ground")
    extra.box(sx1, 3500, -0.2, 0.0, sz0, sz1, "ground")
    extra.box(-3500, 3500, lvl - 0.2, lvl, sz1, SPEC["river"]["farBank"], "water")
    extra.box(canal["x0"], canal["x1"], lvl - 0.2, lvl, -3500, sz1, "water")
    extra.box(-3500, 3500, -0.2, 0.0, SPEC["river"]["farBank"], 3500, "ground")
    ctx = extra.build(col)

    glass = Builder("site_glass")  # lobby glazing, drawn with the web app's glass material
    glass.box(pod["x0"] + 1.2, pod["x1"] - 1.2, RAISE, PODIUM - 0.6, pod["z1"] - 0.95, pod["z1"] - 0.9, "glass")
    glass.box(-16, 22, RAISE, 5.4, pod["z0"] + 1.05, pod["z0"] + 1.1, "glass")
    glass_obj = glass.build(col)

    water = Builder("pool_water")
    water.box(pool["x0"], pool["x1"], RAISE - 0.12, RAISE - 0.1, pool["z0"], pool["z1"], "pool_tile")
    water_obj = water.build(col)
    return obj, ctx, glass_obj, water_obj


# ---------------------------------------------------------------------------------------------
# Placement of module instances: tower façades and wing façades.
# ---------------------------------------------------------------------------------------------


def module_placements():
    """(x, floorBaseY, z_glazing, yaw, face) for every bay."""
    out = []
    for f in range(1, FLOORS + 1):
        for k in range(BAYS):
            x = -HALF_X + BW * (k + 0.5)
            out.append((x, floor_base(f), GZ, 0.0, "river"))
            out.append((x, floor_base(f), -GZ, math.pi, "city"))
    for w in SPEC["wings"]:
        for f in range(1, w["floors"] + 1):
            for k in range(w["bays"]):
                x = w["x0"] + BW * (k + 0.5)
                out.append((x, floor_base(f), w["riverFace"] - BD - FD, 0.0, "river"))
                out.append((x, floor_base(f), w["cityFace"] + BD + FD, math.pi, "city"))
    return out


def place_modules(module, interior, col):
    heroes = {}
    for x, y, z, yaw, face in module_placements():
        for src in (module, interior):
            o = bpy.data.objects.new(src.name + "_inst", src.data)
            o.matrix_world = T(x, y, z, yaw)
            col.objects.link(o)
            if src is module and face not in heroes and y == floor_base(18) and abs(x - (-BW / 2)) < 0.01:
                heroes[face] = o
    return heroes


# ---------------------------------------------------------------------------------------------

def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    make_materials()
    make_city_materials()
    scene = bpy.context.scene
    col = scene.collection
    scene.render.engine = "CYCLES"
    scene.cycles.samples = SAMPLES
    scene.cycles.use_denoising = False
    scene.render.bake.use_selected_to_active = False
    enable_gpu()

    module, interior = build_module(col)
    site, ctx, glass, water = build_site(col)
    trees = build_trees(col)
    city, buildings, detail, placements = build_city(col)
    placements += SITE_TREES
    far = build_far_city(col)
    unwrap(module, 0.006)
    unwrap(site, 0.0015)
    unwrap(city, 0.001)
    heroes = place_modules(module, interior, col)
    plant(trees, placements, col)
    # The originals stay at the origin for export; hide them from the bake so they don't shade the podium.
    module.hide_render = interior.hide_render = True
    for t in trees.values():
        t.hide_render = True
    far.hide_render = True  # panorama only
    glass.hide_render = water.hide_render = True

    sun_data = bpy.data.lights.new("sun", "SUN")
    sun_data.angle = math.radians(1.2)
    sun = bpy.data.objects.new("sun", sun_data)
    col.objects.link(sun)

    scales = {}
    if BAKE:
        for state in STATES:
            apply_state(state, sun)
            scales[f"site_{state}"] = bake(site, 4096, f"site_{state}", state, divs=(1, 2, 4))
            for face, hero in heroes.items():
                scales[f"module_{face}_{state}"] = bake(hero, 512, f"module_{face}_{state}", state)
            scales[f"city_{state}"] = bake(city, 2048, f"city_{state}", state)
        with open(os.path.join(ROOT, "src", "data", "exterior-lightmaps.json"), "w", encoding="utf-8") as fh:
            json.dump({"scales": scales, "sizes": {"site": [4096, 2048, 1024], "module": [512, 256], "city": [2048, 1024]}}, fh, indent=2)
    if BACKDROP_RENDER:
        # Only what lies beyond the 3D city goes into the panorama.
        near = [o for o in col.objects if o.name.startswith(("site", "city", "module", "tree", "palm"))]
        for o in near:
            o.hide_render = True
        far.hide_render = False
        for state, atmos in SPEC["atmosphere"].items():
            apply_state(state, sun)
            MATERIALS["glass_far"].node_tree.nodes["night"].outputs[0].default_value = 2.0 if state == "night" else 0.0
            render_backdrop(state, atmos["horizon"], atmos["fog"])
        far.hide_render = True
        for o in near:
            o.hide_render = o.name in ("module", "module_interior") or o.name in trees
    with open(os.path.join(ROOT, "src", "data", "trees.json"), "w", encoding="utf-8") as fh:
        rows = [[k, round(x, 2), round(y, 2), round(z, 2), round(yaw, 2), round(s, 2)] for k, x, y, z, yaw, s in placements if abs(x) < ZONE + 60]
        json.dump(rows, fh, separators=(",", ":"))
    apply_state("golden", sun)

    # Export only the web geometry: the module at the origin, the site, lobby glass and pool water.
    module.hide_render = False
    bpy.ops.object.select_all(action="DESELECT")
    for o in (module, site, glass, water, city, buildings, detail, *trees.values()):
        o.select_set(True)
    os.makedirs(os.path.join(ROOT, "blender", "build"), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(ROOT, "blender", "build", "exterior.raw.glb"),
        export_format="GLB",
        use_selection=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="NONE",
        export_vertex_color="NONE",
        export_yup=True,
        export_apply=False,
        export_extras=False,
    )
    for img in list(bpy.data.images):
        if img.users == 0 or img.name.startswith(("site_", "module_")):
            bpy.data.images.remove(img)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "blender", "exterior.blend"), compress=True)
    print("DONE", scales)


if __name__ == "__main__":  # build_room.py imports the bay module from here
    main()
