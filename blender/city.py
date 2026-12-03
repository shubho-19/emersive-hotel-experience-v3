"""
The city around the hotel.

- build_city: the 3D neighbourhood within ZONE metres (streets, blocks of varied buildings, riverside parks,
  a marina, the far bank, lamps, parked cars and moored boats), baked and exported as one mesh.
- build_far_city: everything beyond, rendered only into the skyline panorama (render_backdrop).
Buildings are axis-aligned so the web app can draw windows procedurally from world position.
"""

import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

from common import B, Builder, ROOT, SPEC, T, material, rects_minus, srgb_to_linear

ZONE = 820  # half-size of the 3D city; the panorama takes over beyond it
FLOOR = 3.3
KERB = 0.15
AV = SPEC["avenue"]
RIVER = SPEC["river"]
CANAL = SPEC["canal"]
SITE = SPEC["site"]
ROAD = 5.0  # half-width of a side street
WALK = 3.5  # pavement width
STREETS_X = [-760, -625, -490, -355, -225, 240, 370, 500, 630, 765]
STREETS_Z = [-205, -340, -475, -610, -745]


def far_bank_z(x):
    """Must match farBankZ in src/scene/Surroundings.tsx."""
    return RIVER["farBank"] - RIVER["bend"] * (1 - math.exp(-((x / RIVER["bendSpan"]) ** 2)))


def rnd(*k):
    """Deterministic 0..1 from any numbers, so rebuilds are identical."""
    return (math.sin(sum(v * (12.9898 + 7.3 * i) for i, v in enumerate(k)) + 0.5) * 43758.5453) % 1.0


def make_city_materials():
    material("render_white", "#e4dfd5", 0.8)
    material("render_warm", "#d6c7ae", 0.8)
    material("concrete", "#a8a399", 0.9)
    material("glass_city", "#3f4c57", 0.12)
    material("glass_blue", "#3a5266", 0.1)
    material("mullion", "#2e3135", 0.5)
    material("marking", "#e6e2d8", 0.7)
    material("car_glass", "#101418", 0.1)
    material("tyre", "#141414", 0.9)
    material("boat_white", "#efede7", 0.4)
    material("teak", "#7d5a3b", 0.7)
    for name, colour in (("car_white", "#e6e6e3"), ("car_black", "#16171a"), ("car_silver", "#9ba0a6"), ("car_blue", "#263650"), ("car_red", "#7a201c")):
        material(name, colour, 0.35)
    # Distant city only: glass with randomly lit windows after dark, for the panorama render.
    m = material("glass_far", "#3c4955", 0.15, emit=("#ffc98c", 0.0, 1.0))
    nt = m.node_tree
    coord = nt.nodes.new("ShaderNodeTexCoord")
    bricks = nt.nodes.new("ShaderNodeTexBrick")
    bricks.inputs["Scale"].default_value = 1.0
    bricks.inputs["Brick Width"].default_value = 3.0
    bricks.inputs["Row Height"].default_value = FLOOR
    bricks.inputs["Mortar Size"].default_value = 0.5
    bricks.inputs["Color1"].default_value = (1, 1, 1, 1)
    bricks.inputs["Color2"].default_value = (0, 0, 0, 1)
    bricks.offset = 0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.74
    ramp.color_ramp.elements[1].position = 0.76
    ramp.color_ramp.interpolation = "CONSTANT"
    mix = nt.nodes.new("ShaderNodeMath")
    mix.operation = "MULTIPLY"
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    add = nt.nodes.new("ShaderNodeMath")
    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(coord.outputs["Object"], sep.inputs[0])
    nt.links.new(sep.outputs["X"], add.inputs[0])
    nt.links.new(sep.outputs["Y"], add.inputs[1])
    nt.links.new(add.outputs[0], comb.inputs["X"])
    nt.links.new(sep.outputs["Z"], comb.inputs["Y"])
    nt.links.new(comb.outputs[0], bricks.inputs["Vector"])
    nt.links.new(bricks.outputs["Color"], ramp.inputs["Fac"])
    bsdf = nt.nodes["Principled BSDF"]
    strength = nt.nodes.new("ShaderNodeValue")
    strength.name = "night"
    strength.outputs[0].default_value = 0.0
    nt.links.new(ramp.outputs["Color"], mix.inputs[0])
    nt.links.new(strength.outputs[0], mix.inputs[1])
    nt.links.new(mix.outputs[0], bsdf.inputs["Emission Strength"])
    nt.nodes.active = nt.nodes["LM"]


# ---------------------------------------------------------------------------------------------
# Building types. Origin at the footprint centre on the plot (y = KERB).
# ---------------------------------------------------------------------------------------------


def residential_tower(b, x, z, w, d, floors, seed, glass="glass_city"):
    """Podium with a shopfront, then a glass tower wrapped in white floor bands and corner piers (reference 1)."""
    y0 = KERB
    pod = 3 * FLOOR + 1
    b.box(x - w / 2, x + w / 2, y0, y0 + 4.5, z - d / 2 + 0.6, z + d / 2 - 0.6, glass)
    b.box(x - w / 2, x + w / 2, y0 + 4.5, y0 + pod, z - d / 2, z + d / 2, "render_warm")
    tw, td = w * (0.55 + 0.15 * rnd(seed)), d * (0.55 + 0.15 * rnd(seed, 1))
    top = y0 + pod + floors * FLOOR
    b.box(x - tw / 2, x + tw / 2, y0 + pod, top, z - td / 2, z + td / 2, glass)
    for f in range(floors):
        y = y0 + pod + (f + 1) * FLOOR
        b.box(x - tw / 2 - 0.9, x + tw / 2 + 0.9, y - 0.28, y, z - td / 2 - 0.9, z + td / 2 + 0.9, "render_white")
    for sx in (-1, 1):
        for sz in (-1, 1):
            b.box(x + sx * tw / 2 - 0.7, x + sx * tw / 2 + 0.7, y0 + pod, top + 1.2, z + sz * td / 2 - 0.7, z + sz * td / 2 + 0.7, "render_white")
    b.box(x - tw / 2 + 2, x + tw / 2 - 2, top, top + 4.5, z - td / 2 + 2, z + td / 2 - 2, "render_white")
    b.box(x - tw / 4, x + tw / 4, top + 4.5, top + 6, z - td / 4, z + td / 4, "concrete")


def office_tower(b, x, z, w, d, floors, seed):
    """Blue glass slab with a stepped top and a stone base."""
    y0 = KERB
    b.box(x - w / 2, x + w / 2, y0, y0 + 6, z - d / 2, z + d / 2, "concrete")
    top = y0 + 6 + floors * FLOOR
    step = top - FLOOR * max(3, int(floors * 0.18))
    b.box(x - w / 2 + 1, x + w / 2 - 1, y0 + 6, step, z - d / 2 + 1, z + d / 2 - 1, "glass_blue")
    inset = 3 + 3 * rnd(seed)
    b.box(x - w / 2 + inset, x + w / 2 - inset, step, top, z - d / 2 + inset, z + d / 2 - inset, "glass_blue")
    b.box(x - w / 2 + inset, x + w / 2 - inset, top, top + 3, z - d / 2 + inset, z + d / 2 - inset, "mullion")


def midrise(b, x, z, w, d, floors, seed):
    """Rendered block with punched windows, a glazed ground floor and plant on the roof."""
    y0 = KERB
    tone = "render_white" if rnd(seed) > 0.4 else "render_warm"
    b.box(x - w / 2 + 0.5, x + w / 2 - 0.5, y0, y0 + 4.2, z - d / 2 + 0.5, z + d / 2 - 0.5, "glass_city")
    top = y0 + 4.2 + floors * FLOOR
    b.box(x - w / 2, x + w / 2, y0 + 4.2, top, z - d / 2, z + d / 2, tone)
    b.box(x - w / 2, x + w / 2, top, top + 1.1, z - d / 2, z - d / 2 + 0.3, tone)
    b.box(x - w / 2, x + w / 2, top, top + 1.1, z + d / 2 - 0.3, z + d / 2, tone)
    for k in range(2):
        ux, uz = x + (rnd(seed, k) - 0.5) * w * 0.5, z + (rnd(seed, k, 3) - 0.5) * d * 0.5
        b.box(ux - 2.5, ux + 2.5, top, top + 2.2, uz - 1.8, uz + 1.8, "concrete")


def lowrise(b, x, z, w, d, floors, seed):
    """Two to four storeys: shophouses or a riverside villa with a deep glazed front."""
    y0 = KERB
    top = y0 + floors * FLOOR
    b.box(x - w / 2, x + w / 2, y0, top, z - d / 2, z + d / 2, "render_warm" if rnd(seed) > 0.5 else "render_white")
    b.box(x - w / 2 - 0.6, x + w / 2 + 0.6, top, top + 0.35, z - d / 2 - 0.6, z + d / 2 + 0.6, "concrete")
    if rnd(seed, 9) > 0.5:  # a roof terrace pavilion
        b.box(x - w / 4, x + w / 4, top + 0.35, top + 3.2, z - d / 4, z + d / 4, "glass_city")


def building(b, x, z, w, d, distance, seed, near_river=False):
    """Picks a type and height from distance to the hotel: low near it and along the water, taller beyond."""
    r = rnd(seed, 2)
    if near_river:
        return lowrise(b, x, z, w, d, 2 + int(rnd(seed) * 3), seed) if r < 0.6 else midrise(b, x, z, w, d, 4 + int(rnd(seed) * 5), seed)
    grow = min(1.0, max(0.0, (distance - 180) / 500))
    if r < 0.35 - 0.25 * grow:
        return lowrise(b, x, z, w, d, 2 + int(rnd(seed) * 3), seed)
    if r < 0.7 - 0.2 * grow:
        return midrise(b, x, z, w, d, 5 + int(rnd(seed) * (6 + 8 * grow)), seed)
    if r < 0.85:
        return residential_tower(b, x, z, w, d, 14 + int(rnd(seed, 4) * (12 + 18 * grow)), seed)
    return office_tower(b, x, z, w, d, 16 + int(rnd(seed, 5) * (10 + 20 * grow)), seed)


def fill_block(b, bb, x0, x1, z0, z1, seed, trees, near_river=False):
    """Splits a block into plots along its long side; some plots become small parks. Ground goes in b, buildings in bb."""
    long_x = (x1 - x0) >= (z1 - z0)
    span = (x1 - x0) if long_x else (z1 - z0)
    n = max(1, int(span // (38 + 20 * rnd(seed))))
    for i in range(n):
        a0 = (x0 if long_x else z0) + span * i / n
        a1 = (x0 if long_x else z0) + span * (i + 1) / n
        px0, px1, pz0, pz1 = (a0, a1, z0, z1) if long_x else (x0, x1, a0, a1)
        cx, cz = (px0 + px1) / 2, (pz0 + pz1) / 2
        s = seed * 31 + i
        if rnd(s, 7) < 0.14:  # a pocket park
            b.plane(px0 + 2, px1 - 2, KERB + 0.01, pz0 + 2, pz1 - 2, "grass")
            for k in range(3):
                trees.append(("tree_rain", px0 + 6 + rnd(s, k) * (px1 - px0 - 12), KERB, pz0 + 6 + rnd(s, k, 1) * (pz1 - pz0 - 12), rnd(s, k, 2) * 6.3, 0.8 + 0.3 * rnd(s, k, 3)))
            continue
        w = (px1 - px0) * (0.62 + 0.25 * rnd(s, 1))
        d = (pz1 - pz0) * (0.62 + 0.25 * rnd(s, 2))
        building(bb, cx, cz, w, d, math.hypot(cx, cz), s, near_river)


# ---------------------------------------------------------------------------------------------
# Street furniture, cars and boats.
# ---------------------------------------------------------------------------------------------


def lamp_post(b, x, z, facing):
    b.cylinder(x, KERB, z, 0.08, 7.2, "mullion", r1=0.06, segments=6)
    xf = T(x, KERB + 7.1, z, facing)
    b.box(-0.06, 0.06, 0, 0.08, 0, 1.4, "mullion", xf=xf)
    b.box(-0.18, 0.18, -0.12, 0.02, 1.15, 1.6, "lamp", xf=xf)


def car(b, x, z, yaw, seed, y=0.0):
    paint = ("car_white", "car_black", "car_silver", "car_blue", "car_red", "car_white", "car_silver")[int(rnd(seed) * 7)]
    xf = T(x, y, z, yaw)
    b.box(-2.25, 2.25, 0.32, 0.95, -0.9, 0.9, paint, xf=xf, bevel=0.12)
    b.box(-1.3, 0.95, 0.95, 1.45, -0.8, 0.8, "car_glass", xf=xf, bevel=0.14)
    b.box(-1.15, 0.75, 1.42, 1.5, -0.74, 0.74, paint, xf=xf)
    for wx in (-1.45, 1.45):
        for wz in (-0.86, 0.86):
            m = xf @ Matrix.Translation(B(wx, 0.33, wz)) @ Matrix.Rotation(math.pi / 2, 4, "X")
            b.cylinder(0, -0.11, 0, 0.33, 0.22, "tyre", segments=10, xf=m)


def boat(b, x, z, yaw, length, seed):
    """Motor yacht or launch: pointed white hull, teak deck, cabin with a dark window band."""
    y = RIVER["level"]
    xf = T(x, y, z, yaw) @ Matrix.Diagonal((length / 12, length / 12, length / 12, 1))
    # Hull: a box with its bow pulled to a point.
    bm = b.bm
    verts = bmesh_hull(bm, xf)
    b._finish(verts, "boat_white")
    b.box(-5.6, 4.2, 0.6, 0.76, -1.6, 1.6, "teak", xf=xf)  # deck stands proud of the hull top
    b.box(-3.6, 2.2, 0.7, 2.3, -1.3, 1.3, "boat_white", xf=xf, bevel=0.15)
    b.box(-3.5, 2.3, 1.3, 1.9, -1.32, 1.32, "car_glass", xf=xf)
    if rnd(seed) > 0.5:
        b.box(-3.2, 0.5, 2.3, 3.2, -1.1, 1.1, "boat_white", xf=xf, bevel=0.12)


def bmesh_hull(bm, xf):
    plan = [(-6, -1.8), (3.5, -1.8), (6.2, 0.0), (3.5, 1.8), (-6, 1.8)]
    top = [bm.verts.new(xf @ B(px, 0.7, pz)) for px, pz in plan]
    bottom = [bm.verts.new(xf @ B(px * 0.92, -0.5, pz * 0.6)) for px, pz in plan]
    n = len(plan)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bottom[i], bottom[j], top[j], top[i]))
    bm.faces.new(list(reversed(bottom)))
    bm.faces.new(top)
    bmesh.ops.recalc_face_normals(bm, faces=list({f for v in top + bottom for f in v.link_faces}))
    return top + bottom


def pier(b, x0, x1, z0, z1):
    lvl = RIVER["level"]
    b.box(x0, x1, lvl + 0.5, lvl + 0.8, z0, z1, "teak")


# ---------------------------------------------------------------------------------------------
# The 3D city.
# ---------------------------------------------------------------------------------------------


def build_city(col):
    """
    Returns the city ground, buildings and details, and tree placements [(type, x, y, z, yaw, scale)].
    - city: streets, plots, quays and parks, baked into one lightmap atlas (building shadows land here).
    - city_buildings: lit in the shader from the same sun and sky (thin floor bands would waste an atlas).
    - city_detail: cars, markings, lamps, railings and boats, lit live.
    """
    b = Builder("city")
    d = Builder("city_detail")
    bb = Builder("city_buildings")
    trees = []
    lvl = RIVER["level"]
    bank = RIVER["bank"]
    canal = (CANAL["x0"], CANAL["x1"])

    # -- Inland grid behind the avenue: blocks raised on kerbs, roads between them.
    av_edge = AV["z"] - AV["halfWidth"]
    xs = [-ZONE] + STREETS_X + [ZONE]
    zs = [av_edge] + STREETS_Z + [-ZONE]
    blocks = []
    for i in range(len(xs) - 1):
        for j in range(len(zs) - 1):
            bx0, bx1 = xs[i] + (ROAD if i else 0), xs[i + 1] - (ROAD if i + 1 < len(xs) - 1 else 0)
            bz1, bz0 = zs[j] - (ROAD if j else 0), zs[j + 1] + (ROAD if j + 1 < len(zs) - 1 else 0)
            for r in rects_minus((bx0, bx1, bz0, bz1), [(canal[0] - 4, canal[1] + 4, -ZONE - 10, bank + 10)]):
                blocks.append(r)
    roads = rects_minus((-ZONE, ZONE, -ZONE, av_edge), [r for r in blocks] + [(canal[0], canal[1], -ZONE - 10, bank + 10)])
    for r in roads:
        b.plane(r[0], r[1], 0.0, r[2], r[3], "asphalt")
    for k, (x0, x1, z0, z1) in enumerate(blocks):
        b.box(x0, x1, -0.3, KERB, z0, z1, "paving", drop_bottom=True)
        fill_block(b, bb, x0 + WALK, x1 - WALK, z0 + WALK, z1 - WALK, 100 + k, trees)
        # Street trees and lamps along the pavements.
        for n, x in enumerate(np.arange(x0 + 6, x1 - 4, 12)):  # alternate sides, 24 m apart on each
            zz = z1 - 1.6 if n % 2 else z0 + 1.6
            trees.append(("tree_slim", float(x), KERB, zz, rnd(x, zz) * 6.3, 0.85 + 0.3 * rnd(zz, x)))
        for x in np.arange(x0 + 12, x1 - 4, 32):
            lamp_post(d, float(x), z1 - 0.6, 0.0)
            lamp_post(d, float(x) + 16, z0 + 0.6, math.pi)

    # -- The avenue: four lanes with markings, pavements, lamps and stopped traffic at the lights.
    b.plane(-ZONE, ZONE, 0.0, av_edge, AV["z"] + AV["halfWidth"], "asphalt")
    for x in np.arange(-ZONE, ZONE, 9.0):
        for lane in (-3.5, 3.5):
            d.box(float(x), float(x) + 3.0, 0.0, 0.02, AV["z"] + lane - 0.07, AV["z"] + lane + 0.07, "marking")
    d.box(-ZONE, ZONE, 0.0, 0.02, AV["z"] - 0.25, AV["z"] - 0.12, "marking")
    d.box(-ZONE, ZONE, 0.0, 0.02, AV["z"] + 0.12, AV["z"] + 0.25, "marking")
    for sx in STREETS_X:  # zebra crossings where each street meets the avenue
        for k in range(8):
            zz = av_edge + 1 + k * 1.6
            d.box(sx - 3.5, sx + 3.5, 0.0, 0.02, zz, zz + 0.8, "marking")
    for k in range(60):
        x = -ZONE + 20 + rnd(k, 1) * (2 * ZONE - 40)
        lane = (-5.2, -1.8, 1.8, 5.2)[k % 4]
        car(d, x, AV["z"] + lane, 0.0 if lane > 0 else math.pi, k)
    for sx in STREETS_X:  # parked cars along side streets
        for k in range(16):
            zz = av_edge - 12 - k * 6.4
            if rnd(sx, k) < 0.55 and zz > -ZONE + 10:
                car(d, sx + (ROAD - 1.3) * (1 if k % 2 else -1), zz, math.pi / 2, sx * 7 + k)

    # -- Near riverbank either side of the hotel: promenade, park and low buildings.
    near = av_edge + 2 * AV["halfWidth"]
    for x0, x1 in ((-ZONE, canal[0]), (SITE["x1"], ZONE)):
        b.box(x0, x1 - (0.6 if x1 == canal[0] else 0), -0.3, KERB, near, bank, "paving", drop_bottom=True)  # stops at the quay wall
        b.plane(x0 + 2, x1 - 2, KERB + 0.01, bank - 46, bank - 13, "grass")
        b.box(x0, x1, lvl - 0.6, KERB, bank, bank + 0.6, "stone_dark")
        d.box(x0, x1, KERB + 1.0, KERB + 1.06, bank + 0.2, bank + 0.3, "bronze")
        for x in np.arange(x0 + 8, x1 - 4, 16):
            trees.append(("palm", float(x), KERB, bank - 8, rnd(x) * 6.3, 0.9 + 0.25 * rnd(x, 1)))
        for x in np.arange(x0 + 10, x1 - 6, 23):
            trees.append(("tree_rain", float(x) + rnd(x) * 6, KERB, bank - 30 + rnd(x, 2) * 10, rnd(x, 3) * 6.3, 0.9 + 0.3 * rnd(x, 4)))
        for x in np.arange(x0 + 14, x1 - 4, 30):
            lamp_post(d, float(x), bank - 2, math.pi / 2)
        x = x0 + 20
        k = 0
        while x < x1 - 40:
            w = 26 + rnd(x0, k) * 22
            building(bb, x + w / 2, near + 26, w, 34 + rnd(k, x0) * 10, math.hypot(x, 0), 900 + k, near_river=True)
            x += w + 14 + rnd(k) * 20
            k += 1

    # -- Canal: quay walls, railings and a bridge for each street that crosses it.
    for cx in canal:
        z_end = SITE["z0"] if cx == canal[1] else bank
        b.box(cx - 0.6 if cx == canal[0] else cx, cx if cx == canal[0] else cx + 0.6, lvl - 0.6, KERB, -ZONE, z_end, "stone_dark")
    # Bridge decks sit just under the road surface; the avenue's own plane already crosses the canal.
    for zz, half in [(AV["z"], AV["halfWidth"] + 3)] + [(z, ROAD + WALK) for z in STREETS_Z]:
        b.box(canal[0] - 1, canal[1] + 1, -0.6, -0.03, zz - half, zz + half, "concrete")
        if zz != AV["z"]:
            b.plane(canal[0], canal[1], 0.0, zz - half, zz + half, "asphalt")  # the roads meet it at the quay edge

    # -- Marina west of the canal mouth: a jetty with finger piers and moored yachts.
    mx = -330
    pier(b, mx - 2, mx + 2, bank, bank + 52)
    for k in range(5):
        pz = bank + 10 + k * 9
        for px0, px1 in ((mx - 22, mx - 2), (mx + 2, mx + 22)):  # finger piers either side of the jetty
            pier(b, px0, px1, pz - 0.9, pz + 0.9)
        for side in (-1, 1):
            if rnd(k, side) < 0.8:
                boat(d, mx + side * 12, pz + 4.2, 0.0 if side > 0 else math.pi, 10 + rnd(k, side, 2) * 7, k * 3 + side)
    pier(b, 300 - 2, 300 + 2, bank, bank + 26)  # a ferry landing east of the hotel, meeting its head
    pier(b, 290, 330, bank + 26, bank + 34)
    boat(d, 310, bank + 40, math.pi, 22, 77)
    boat(d, -90, 210, 0.15, 26, 78)  # river traffic, held still
    boat(d, 260, 300, math.pi - 0.1, 14, 79)

    # -- Far bank: embankment and promenade following the bend, a riverside road, then city blocks.
    xs_bank = np.arange(-ZONE, ZONE + 1, 20.0)
    for xa, xb in zip(xs_bank, xs_bank[1:]):
        za, zb = far_bank_z(xa), far_bank_z(xb)
        z = min(za, zb)
        b.box(float(xa), float(xb), lvl - 0.6, KERB, z - 0.6, z, "stone_dark")
        b.box(float(xa), float(xb), -0.3, KERB, z, z + 14, "paving", drop_bottom=True)
        b.plane(float(xa), float(xb), 0.0, z + 14, z + 26, "asphalt")
        d.box(float(xa), float(xb), KERB + 1.0, KERB + 1.06, z + 0.2, z + 0.3, "bronze")
    for x in np.arange(-ZONE + 6, ZONE, 17):
        trees.append(("palm" if rnd(x, 8) > 0.5 else "tree_rain", float(x), KERB, far_bank_z(x) + 7, rnd(x, 2) * 6.3, 0.9 + 0.3 * rnd(x)))
    far_end = RIVER["farBank"] + 430
    fx = list(range(-ZONE, ZONE + 1, 130))
    for i, (x0, x1) in enumerate(zip(fx, fx[1:])):
        zb = max(far_bank_z(x0), far_bank_z(x1)) + 26
        b.plane(x0, x1, 0.0, zb, far_end, "asphalt")
        for j, (z0, z1) in enumerate(((zb + ROAD, zb + 125), (zb + 125 + 2 * ROAD, far_end))):
            bx0, bx1 = x0 + ROAD, x1 - ROAD
            if z1 - z0 < 40:
                continue
            b.box(bx0, bx1, -0.3, KERB, z0, z1, "paving", drop_bottom=True)
            fill_block(b, bb, bx0 + WALK, bx1 - WALK, z0 + WALK, z1 - WALK, 500 + i * 7 + j, trees)
            # The far bank is the skyline across the river: bias it taller.
            if rnd(i, j) > 0.45:
                cx = (bx0 + bx1) / 2
                residential_tower(bb, cx, (z0 + z1) / 2, (bx1 - bx0) * 0.5, (z1 - z0) * 0.45, 24 + int(rnd(i, j, 3) * 20), 700 + i * 7 + j)

    return b.build(col), bb.build(col), d.build(col), trees


# ---------------------------------------------------------------------------------------------
# Beyond the 3D city: rendered into a panorama only.
# ---------------------------------------------------------------------------------------------


def build_far_city(col):
    b = Builder("far_city")
    for gx in range(-3200, 3201, 75):
        for gz in range(-3200, 3201, 75):
            x, z = gx + (rnd(gx, gz) - 0.5) * 30, gz + (rnd(gz, gx) - 0.5) * 30
            r = math.hypot(x, z)
            if r > 3300 or (abs(x) < ZONE + 40 and -ZONE - 40 < z < RIVER["farBank"] + 470):
                continue
            if RIVER["bank"] - 20 < z < far_bank_z(x) + 40 or rnd(x, z, 1) < 0.3:
                continue
            w, d = 22 + rnd(x, 2) * 26, 22 + rnd(z, 3) * 26
            t = rnd(x, z, 4)
            if t > 0.88:
                residential_tower(b, x, z, w, d, 20 + int(rnd(x, z, 5) * 30), int(x + z), glass="glass_far")
            else:
                floors = 3 + int(t ** 2 * 18)
                b.box(x - w / 2, x + w / 2, 0, floors * FLOOR, z - d / 2, z + d / 2, "render_white" if t > 0.5 else "render_warm")
                b.box(x - w / 2 + 0.4, x + w / 2 - 0.4, 0.6, floors * FLOOR - 0.6, z - d / 2 - 0.05, z + d / 2 + 0.05, "glass_far")
    return b.build(col)


def render_backdrop(state, horizon_hex, fog_density, samples=96):
    """
    Renders everything beyond the 3D city as an equirectangular band seen from above the hotel, hazes it
    with the web app's fog, and saves public/backdrop/<state>.webp (RGBA: the live sky shows above it).
    """
    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new("pano")
    cam_data.type = "PANO"
    cam_data.panorama_type = "EQUIRECTANGULAR"
    cam_data.latitude_min = math.radians(BACKDROP["latMin"])
    cam_data.latitude_max = math.radians(BACKDROP["latMax"])
    cam_data.clip_end = 8000
    cam = bpy.data.objects.new("pano", cam_data)
    # Panorama cameras look along their local -Z; aim at web +X so the image starts at -X like three's SphereGeometry.
    cam.matrix_world = Matrix.Translation(B(0, BACKDROP["height"], 0)) @ Matrix.Rotation(math.pi / 2, 4, "X")
    scene.collection.objects.link(cam)
    scene.camera = cam
    w = BACKDROP["width"]
    scene.render.resolution_x = w
    scene.render.resolution_y = int(w * (BACKDROP["latMax"] - BACKDROP["latMin"]) / 360)
    scene.render.film_transparent = True
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    out_dir = os.path.join(ROOT, "blender", "build")
    os.makedirs(out_dir, exist_ok=True)

    def render_exr(name):
        scene.render.image_settings.file_format = "OPEN_EXR"
        scene.render.image_settings.color_depth = "32"
        path = os.path.join(out_dir, name)
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        px = np.empty(img.size[0] * img.size[1] * 4, np.float32)
        img.pixels.foreach_get(px)
        w, h = img.size
        bpy.data.images.remove(img)
        return px.reshape(h, w, 4)

    colour = render_exr(f"backdrop_{state}.exr")
    # Distance per pixel, from a quick second render with every surface emitting its view distance.
    depth_mat = bpy.data.materials.new("depth")
    depth_mat.use_nodes = True
    nt = depth_mat.node_tree
    nt.nodes.clear()
    cd = nt.nodes.new("ShaderNodeCameraData")
    div = nt.nodes.new("ShaderNodeMath")
    div.operation = "DIVIDE"
    div.inputs[1].default_value = 10000.0
    em = nt.nodes.new("ShaderNodeEmission")
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(cd.outputs["View Distance"], div.inputs[0])
    nt.links.new(div.outputs[0], em.inputs["Color"])
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    layer = scene.view_layers[0]
    layer.material_override = depth_mat
    scene.cycles.samples = 4
    scene.cycles.use_denoising = False
    depth = render_exr(f"backdrop_{state}_depth.exr")[..., 0] * 10000.0
    layer.material_override = None
    scene.render.film_transparent = False

    alpha = colour[..., 3:4]
    rgb = np.where(alpha > 1e-4, colour[..., :3] / np.maximum(alpha, 1e-4), 0)  # EXR is premultiplied
    haze = 1 - np.exp(-((fog_density * depth) ** 2))
    rgb = rgb * (1 - haze[..., None]) + np.array(srgb_to_linear(horizon_hex)) * haze[..., None]
    rgb = np.clip(rgb, 0, 1)
    srgb = np.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * np.power(rgb, 1 / 2.4) - 0.055)
    final = np.concatenate([srgb, alpha], axis=2).astype(np.float32)
    h, w = final.shape[:2]
    img = bpy.data.images.new(f"backdrop_{state}", w, h, alpha=True)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(final.ravel())
    path = os.path.join(ROOT, "public", "backdrop", f"{state}.webp")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.file_format = "WEBP"
    img.filepath_raw = path
    img.save(filepath=path, quality=80)
    bpy.data.objects.remove(cam)
    print("saved", path)


BACKDROP = SPEC["backdrop"]
