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

import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPEC = json.load(open(os.path.join(ROOT, "src", "data", "building.json"), encoding="utf-8"))

argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
SAMPLES = int(argv[argv.index("--samples") + 1]) if "--samples" in argv else 512
BAKE = "--no-bake" not in argv

FH = SPEC["floorHeight"]
PODIUM = SPEC["podiumHeight"]
FLOORS = SPEC["floors"]
BW = SPEC["bayWidth"]
BAYS = SPEC["baysPerFacade"]
GZ = SPEC["glazingHalfDepth"]
BD = SPEC["balconyDepth"]
FD = SPEC["frameDepth"]
FIN = SPEC["finWidth"]
SLAB = SPEC["slabThickness"]
TH = PODIUM + FLOORS * FH  # top of the last guest floor
OUT = GZ + BD + FD  # outer face of the limestone frame
HALF_X = BAYS * BW / 2
END = SPEC["endWall"]
RAISE = SPEC["site"]["raise"]


def floor_base(f):
    return PODIUM + (f - 1) * FH


def B(x, y, z):
    """Web frame (Y up, +Z river) to Blender frame (Z up)."""
    return Vector((x, -z, y))


def T(x=0.0, y=0.0, z=0.0, yaw=0.0):
    """A placement in the web frame as a Blender matrix. Yaw about web +Y equals rotation about Blender +Z."""
    return Matrix.Translation(B(x, y, z)) @ Matrix.Rotation(yaw, 4, "Z")


def srgb_to_linear(hex_colour):
    h = hex_colour.lstrip("#")
    c = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


# ---------------------------------------------------------------------------------------------
# Materials. Names matter: the web app maps them to its own baked or live materials.
# ---------------------------------------------------------------------------------------------

MATERIALS = {}
EMISSIVE = {}  # name -> (colour hex, golden strength, night strength)


def material(name, colour, rough=0.8, emit=None):
    m = bpy.data.materials.new(name)
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*srgb_to_linear(colour), 1)
    bsdf.inputs["Roughness"].default_value = rough
    if emit:
        bsdf.inputs["Emission Color"].default_value = (*srgb_to_linear(emit[0]), 1)
        EMISSIVE[name] = emit
    # Unconnected image node: the bake target. Its image is swapped before each bake.
    node = m.node_tree.nodes.new("ShaderNodeTexImage")
    node.name = "LM"
    m.node_tree.nodes.active = node
    MATERIALS[name] = m
    return m


def make_materials():
    # Albedo: warm limestone, bronze, honed paving, planting. Kept slightly below true white so bakes don't clip.
    material("stone", "#cdbfa6", 0.75)
    material("stone_dark", "#8a7f6f", 0.8)
    material("paving", "#bfb4a2", 0.7)
    material("bronze", "#5b4532", 0.45)
    material("hedge", "#43592e", 0.95)
    material("grass", "#5f7341", 0.95)
    material("canopy", "#4c6233", 0.95)
    material("palm", "#58702f", 0.9)
    material("trunk", "#7d6a55", 0.9)
    material("planter_white", "#e6e0d4", 0.6)
    material("fabric", "#ece7dd", 0.95)
    material("wood", "#8a6142", 0.6)
    material("asphalt", "#3d3e40", 0.9)
    material("pool_tile", "#6fb9bd", 0.3)
    material("lamp", "#fff2dc", 0.4, emit=("#ffd29a", 0.0, 70.0))
    material("crown_glow", "#3b3530", 0.6, emit=("#ffcf96", 0.0, 2.5))
    # Bake-only surfaces (never exported).
    material("interior", "#2a2622", 0.9, emit=("#ffc98c", 0.0, 0.35))
    material("lobby_glow", "#2a2622", 0.9, emit=("#ffd6a3", 0.0, 1.6))
    material("pool_glow", "#6fb9bd", 0.3, emit=("#7fe3ee", 0.0, 1.2))
    material("water", "#2d3a3a", 0.2)
    material("ground", "#6d6a62", 1.0)
    # Unbaked glass, exported for the web app's own reflective material.
    material("glass", "#30363c", 0.05)


# ---------------------------------------------------------------------------------------------
# Mesh builder: primitives in the web frame, accumulated into one bmesh with material slots.
# ---------------------------------------------------------------------------------------------


class Builder:
    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.mats = []

    def _slot(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _finish(self, verts, mat, bevel=0.0, drop_bottom=False):
        faces = {f for v in verts for f in v.link_faces}
        for f in faces:
            f.material_index = self._slot(mat)
        if drop_bottom:
            low = min(v.co.z for v in verts)
            doomed = [f for f in faces if f.normal.z < -0.99 and f.calc_center_median().z <= low + 1e-4]
            bmesh.ops.delete(self.bm, geom=doomed, context="FACES_ONLY")
        if bevel > 0:
            edges = list({e for v in verts if v.is_valid for e in v.link_edges})
            bmesh.ops.bevel(
                self.bm, geom=edges, offset=bevel, segments=1, profile=0.5, affect="EDGES", clamp_overlap=True
            )

    def box(self, x0, x1, y0, y1, z0, z1, mat, xf=None, bevel=0.0, drop_bottom=False):
        size = (abs(x1 - x0), abs(z1 - z0), abs(y1 - y0), 1)
        m = Matrix.Translation(B((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)) @ Matrix.Diagonal(size)
        if xf is not None:
            m = xf @ m
        verts = bmesh.ops.create_cube(self.bm, size=1.0, matrix=m)["verts"]
        self._finish(verts, mat, bevel, drop_bottom)

    def plane(self, x0, x1, y, z0, z1, mat):
        """An upward-facing quad: ground surfaces need no hidden sides or bottoms in the lightmap."""
        vs = [self.bm.verts.new(B(x, y, z)) for x, z in ((x0, z0), (x1, z0), (x1, z1), (x0, z1))]
        f = self.bm.faces.new(vs)
        if f.normal.z < 0:
            f.normal_flip()
        self._finish(vs, mat)

    def cylinder(self, x, y0, z, r0, h, mat, r1=None, segments=12, xf=None, lean=None):
        m = Matrix.Translation(B(x, y0 + h / 2, z))
        if lean is not None:
            m = Matrix.Translation(B(x, y0, z)) @ lean @ Matrix.Translation((0, 0, h / 2))
        if xf is not None:
            m = xf @ m
        verts = bmesh.ops.create_cone(
            self.bm, cap_ends=True, segments=segments, radius1=r0, radius2=r0 if r1 is None else r1, depth=h, matrix=m
        )["verts"]
        self._finish(verts, mat)

    def blob(self, x, y, z, r, mat, squash=0.8, xf=None):
        m = Matrix.Translation(B(x, y, z)) @ Matrix.Diagonal((r, r, r * squash, 1))
        if xf is not None:
            m = xf @ m
        verts = bmesh.ops.create_icosphere(self.bm, subdivisions=2, radius=1.0, matrix=m)["verts"]
        self._finish(verts, mat)

    def quad_strip(self, points, widths, side, mat):
        """A drooping ribbon (palm frond) through web-frame points, `side` is the across direction."""
        verts = []
        rows = []
        for p, w in zip(points, widths):
            a = self.bm.verts.new(B(*(Vector(p) - side * w / 2)))
            b = self.bm.verts.new(B(*(Vector(p) + side * w / 2)))
            rows.append((a, b))
            verts += [a, b]
        for (a0, b0), (a1, b1) in zip(rows, rows[1:]):
            self.bm.faces.new((a0, b0, b1, a1))
        self._finish(verts, mat)

    def build(self, collection):
        mesh = bpy.data.meshes.new(self.name)
        self.bm.normal_update()
        self.bm.to_mesh(mesh)
        self.bm.free()
        for m in self.mats:
            mesh.materials.append(MATERIALS[m])
        obj = bpy.data.objects.new(self.name, mesh)
        collection.objects.link(obj)
        return obj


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


def rects_minus(outer, holes):
    """Splits an (x0, x1, z0, z1) rectangle on every hole edge and keeps the cells outside all holes."""
    xs = sorted({outer[0], outer[1], *[v for h in holes for v in h[:2] if outer[0] < v < outer[1]]})
    zs = sorted({outer[2], outer[3], *[v for h in holes for v in h[2:] if outer[2] < v < outer[3]]})
    inside = lambda x, z: any(h[0] <= x <= h[1] and h[2] <= z <= h[3] for h in holes)
    out = []
    for z0, z1 in zip(zs, zs[1:]):
        row = [(x0, x1) for x0, x1 in zip(xs, xs[1:]) if not inside((x0 + x1) / 2, (z0 + z1) / 2)]
        merged = []
        for x0, x1 in row:  # merge neighbours along the row
            if merged and abs(merged[-1][1] - x0) < 1e-6:
                merged[-1] = (merged[-1][0], x1)
            else:
                merged.append((x0, x1))
        out += [(x0, x1, z0, z1) for x0, x1 in merged]
    return out


def palm(b, x, z, height, seed):
    rnd = lambda k: (math.sin(seed * 12.9898 + k * 78.233) * 43758.5453) % 1.0
    lean = Matrix.Rotation(0.08 * (rnd(1) - 0.5), 4, "X") @ Matrix.Rotation(0.08 * (rnd(2) - 0.5), 4, "Y")
    b.cylinder(x, 0.6 + RAISE, z, 0.17, height, "trunk", r1=0.12, segments=7, lean=lean)
    top = Vector((x, RAISE + 0.6 + height, z))
    for i in range(9):
        a = i / 9 * math.tau + rnd(3) * 2
        d = Vector((math.cos(a), 0, math.sin(a)))
        side = Vector((-d.z, 0, d.x))
        length = 2.2 + rnd(i + 4) * 0.6
        pts = [top + d * (length * t) + Vector((0, 0.35 * t - 1.25 * t * t, 0)) for t in (0, 0.33, 0.66, 1.0)]
        b.quad_strip([tuple(p) for p in pts], [0.15, 0.55, 0.45, 0.06], side, "palm")


def tree(b, x, z, scale, seed):
    rnd = lambda k: (math.sin(seed * 7.13 + k * 3.71) * 43758.5453) % 1.0
    b.cylinder(x, RAISE, z, 0.22 * scale, 3.0 * scale, "trunk", r1=0.14 * scale, segments=7)
    for k in range(4):
        a = k * 1.9 + rnd(k)
        b.blob(
            x + math.cos(a) * 1.4 * scale,
            RAISE + (4.2 + rnd(k + 9) * 1.2) * scale,
            z + math.sin(a) * 1.4 * scale,
            (2.0 + rnd(k + 5) * 0.6) * scale,
            "canopy",
            squash=0.7,
        )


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
        if x0 > HALF_X + END + 0.01:  # the end wall shared with the taller neighbour is hidden
            pass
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
        if w["riverFace"] < OUT - 0.01:  # the taller block's exposed river-side return
            pass
    # Stone returns where a wing's façade steps back from the block beside it.
    prev_face = OUT
    prev_x = HALF_X + END
    prev_top = TH
    for w in SPEC["wings"]:
        b.box(w["x0"] - 0.6 if w["x0"] > prev_x else prev_x - END, w["x0"], PODIUM, min(prev_top, PODIUM + w["floors"] * FH), w["riverFace"], prev_face, "stone")
        prev_face, prev_x, prev_top = w["riverFace"], w["x0"] + w["bays"] * BW, PODIUM + w["floors"] * FH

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
        (-40, 70, sz0 + 3, sz0 + 10),
    ]
    drive = (-30, 36, sz0, pod["z0"] - 1)
    for r in lawns:
        b.plane(r[0], r[1], RAISE, r[2], r[3], "grass")
    b.plane(drive[0], drive[1], RAISE, drive[2], drive[3], "asphalt")
    for r in rects_minus((sx0, sx1, sz0, sz1), holes + lawns + [drive]):
        b.plane(r[0], r[1], RAISE, r[2], r[3], "paving")
    # Kerbs where the raised site meets the street and the neighbouring plot.
    b.box(sx0, sx1, -0.05, RAISE, sz0, sz0 + 0.3, "stone", drop_bottom=True)
    b.box(sx1 - 0.3, sx1, -0.05, RAISE, sz0, sz1, "stone", drop_bottom=True)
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
        palm(b, px, pz, 6.5 + (k % 3) * 1.1, k + 1)
    for k in range(12):
        tree(b, sx0 + 12 + k * 18.5, sz1 - 13.5 + (k % 2) * 3, 1.0 + (k % 3) * 0.12, k + 11)
    for k in range(5):
        tree(b, sx0 + 12 + (k % 2) * 16, -10 - k * 9, 1.1, k + 31)
        tree(b, pod["x1"] + 10 + (k % 2) * 12, -10 - k * 9, 1.0, k + 41)
    for k in range(7):
        tree(b, -36 + k * 15, sz0 + 6.5, 0.8, k + 51)

    obj = b.build(col)

    # Bake-only light sources and context: lobby interior, pool light, surrounding ground and water.
    extra = Builder("bake_context")
    extra.box(pod["x0"] + 1.5, pod["x1"] - 1.5, RAISE, PODIUM - 0.6, pod["z1"] - 1.2, pod["z1"] - 1.0, "lobby_glow")
    extra.box(-16, 22, RAISE, 5.4, pod["z0"] + 0.8, pod["z0"] + 1.0, "lobby_glow")
    extra.box(pool["x0"], pool["x1"], -1.36, -1.3, pool["z0"], pool["z1"], "pool_glow")
    extra.box(-1500, 1500, -0.2, 0.0, -1500, sz0, "ground")
    extra.box(-1500, canal["x0"], -0.2, 0.0, sz0, sz1, "ground")
    extra.box(sx1, 1500, -0.2, 0.0, sz0, sz1, "ground")
    extra.box(-1500, 1500, lvl - 0.2, lvl, sz1, SPEC["river"]["farBank"], "water")
    extra.box(canal["x0"], canal["x1"], lvl - 0.2, lvl, -1500, sz1, "water")
    extra.box(-1500, 1500, -0.2, 0.0, SPEC["river"]["farBank"], 1500, "ground")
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
# UVs, lighting states, baking and export.
# ---------------------------------------------------------------------------------------------


def unwrap(obj, margin):
    """One UV set, used only for the lightmap (exported as TEXCOORD_0). Albedo is per material, detail is procedural."""
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    obj.data.uv_layers.new(name="Lightmap")
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=margin, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin=margin, shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")


def gradient_world(stops, strength):
    world = bpy.data.worlds.new("sky")
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    remap = nt.nodes.new("ShaderNodeMapRange")
    bg = nt.nodes.new("ShaderNodeBackground")
    out = nt.nodes.new("ShaderNodeOutputWorld")
    remap.inputs["From Min"].default_value = -0.25
    remap.inputs["From Max"].default_value = 0.75
    nt.links.new(coord.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], remap.inputs["Value"])
    nt.links.new(remap.outputs["Result"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs[0], out.inputs[0])
    els = ramp.color_ramp.elements
    while len(els) > 1:
        els.remove(els[-1])
    els[0].position, els[0].color = stops[0][0], (*srgb_to_linear(stops[0][1]), 1)
    for pos, col in stops[1:]:
        e = els.new(pos)
        e.color = (*srgb_to_linear(col), 1)
    bg.inputs["Strength"].default_value = strength
    return world


def sun_from(azimuth_from_river_deg, elevation_deg):
    """Direction toward the sun in the web frame: azimuth measured from +Z (river) toward −X."""
    a, e = math.radians(azimuth_from_river_deg), math.radians(elevation_deg)
    return Vector((-math.sin(a) * math.cos(e), math.sin(e), math.cos(a) * math.cos(e)))


# Golden hour: low warm sun across the river from the west-north-west. Night: soft moon, lamps on.
STATES = {
    "golden": {
        "sky": [(0.0, "#3b3229"), (0.25, "#f0a777"), (0.42, "#c9b6a6"), (0.7, "#7e9cc4"), (1.0, "#4a6fa3")],
        "sky_strength": 0.9,
        "sun": sun_from(50, 11),
        "sun_colour": "#ffb877",
        "sun_strength": 4.2,
        "percentile": 99.6,
    },
    "night": {
        "sky": [(0.0, "#07080b"), (0.25, "#2b2630"), (0.4, "#141a2b"), (1.0, "#060a14")],
        "sky_strength": 0.45,
        "sun": sun_from(-30, 42),
        "sun_colour": "#9fb4ff",
        "sun_strength": 0.08,
        "percentile": 97.0,
    },
}


def apply_state(name, sun):
    s = STATES[name]
    bpy.context.scene.world = gradient_world(s["sky"], s["sky_strength"])
    d = B(*s["sun"])
    sun.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    sun.data.color = srgb_to_linear(s["sun_colour"])
    sun.data.energy = s["sun_strength"]
    for mname, (colour, golden, night) in EMISSIVE.items():
        bsdf = MATERIALS[mname].node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Emission Strength"].default_value = golden if name == "golden" else night


def set_bake_target(image):
    for m in MATERIALS.values():
        node = m.node_tree.nodes["LM"]
        node.image = image
        m.node_tree.nodes.active = node


def bake(obj, size, name, state):
    img = bpy.data.images.new(name, size, size, alpha=False, float_buffer=True)
    set_bake_target(img)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.bake(
        type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, margin=max(4, size // 128), margin_type="EXTEND",
        use_clear=True, target="IMAGE_TEXTURES",
    )
    return save_lightmap(img, name, STATES[state]["percentile"])


def blur_inside_islands(px, mask, radius=1):
    """Light noise reduction: average each texel with covered neighbours only, so islands don't bleed."""
    acc = np.zeros_like(px)
    cnt = np.zeros(mask.shape, np.float32)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            m = np.roll(np.roll(mask, dy, 0), dx, 1)
            acc += np.roll(np.roll(px, dy, 0), dx, 1) * m[..., None]
            cnt += m
    return np.where(cnt[..., None] > 0, acc / np.maximum(cnt, 1)[..., None], px)


def save_lightmap(img, name, percentile):
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)[..., :3]
    mask = (px.max(axis=2) > 1e-6).astype(np.float32)
    px = blur_inside_islands(px, mask, 1)
    lum = px.max(axis=2)
    scale = float(np.percentile(lum[lum > 1e-6], percentile)) if (lum > 1e-6).any() else 1.0
    enc = np.clip(px / scale, 0, 1)
    srgb = np.where(enc <= 0.0031308, enc * 12.92, 1.055 * np.power(enc, 1 / 2.4) - 0.055)
    out_dir = os.path.join(ROOT, "public", "lightmaps")
    os.makedirs(out_dir, exist_ok=True)
    for div in (1, 2):
        ww, hh = w // div, h // div
        data = srgb if div == 1 else srgb.reshape(hh, 2, ww, 2, 3).mean(axis=(1, 3))
        out = bpy.data.images.new(f"{name}_{ww}", ww, hh, alpha=False)
        out.colorspace_settings.name = "Non-Color"
        rgba = np.concatenate([data, np.ones((hh, ww, 1), np.float32)], axis=2).astype(np.float32)
        out.pixels.foreach_set(rgba.ravel())
        out.file_format = "WEBP"
        path = os.path.join(out_dir, f"{name}_{ww}.webp")
        out.filepath_raw = path
        out.save(filepath=path, quality=88)
        print("saved", path, "scale", scale)
    return scale


def enable_gpu():
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            devices = [d for d in prefs.devices if d.type == kind]
            if devices:
                for d in prefs.devices:
                    d.use = d.type == kind
                bpy.context.scene.cycles.device = "GPU"
                print("Cycles on", kind, [d.name for d in devices])
                return
        except TypeError:
            continue
    print("Cycles on CPU")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    make_materials()
    scene = bpy.context.scene
    col = scene.collection
    scene.render.engine = "CYCLES"
    scene.cycles.samples = SAMPLES
    scene.cycles.use_denoising = False
    scene.render.bake.use_selected_to_active = False
    enable_gpu()

    module, interior = build_module(col)
    site, ctx, glass, water = build_site(col)
    unwrap(module, 0.006)
    unwrap(site, 0.0015)
    heroes = place_modules(module, interior, col)
    # The originals stay at the origin for export; hide them from the bake so they don't shade the podium.
    module.hide_render = interior.hide_render = True
    glass.hide_render = water.hide_render = True

    sun_data = bpy.data.lights.new("sun", "SUN")
    sun_data.angle = math.radians(1.2)
    sun = bpy.data.objects.new("sun", sun_data)
    col.objects.link(sun)

    scales = {}
    if BAKE:
        for state in STATES:
            apply_state(state, sun)
            scales[f"site_{state}"] = bake(site, 2048, f"site_{state}", state)
            for face, hero in heroes.items():
                scales[f"module_{face}_{state}"] = bake(hero, 512, f"module_{face}_{state}", state)
        with open(os.path.join(ROOT, "src", "data", "exterior-lightmaps.json"), "w", encoding="utf-8") as fh:
            json.dump({"scales": scales, "sizes": {"site": [2048, 1024], "module": [512, 256]}}, fh, indent=2)
    apply_state("golden", sun)

    # Export only the web geometry: the module at the origin, the site, lobby glass and pool water.
    module.hide_render = False
    bpy.ops.object.select_all(action="DESELECT")
    for o in (module, site, glass, water):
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


main()
