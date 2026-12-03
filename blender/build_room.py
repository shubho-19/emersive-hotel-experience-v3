"""
Builds room 2106 (Premium King, river façade, floor 21) in Blender, bakes golden-hour and night lighting,
and exports it for the web viewer.

Run from the project root (Blender 5.3):

    blender -b --factory-startup -P blender/build_room.py -- [--samples 1024] [--no-bake]

Writes  blender/room.blend             (editable source)
        blender/build/room.raw.glb     (compressed to public/models/room.glb, see blender/README.md)
        public/lightmaps/room_{golden,night}_{4096,2048}.webp
        src/data/room-lightmaps.json

Room-local frame (the web app places it with roomFrame): origin on the glazing line at floor level,
+Z out to the balcony, X along the façade, Y up. Layout follows the reference floor plan, widened to the
6 m bay: entry and bathroom at the corridor end, bedroom and lounge toward the glazing, balcony outside.
Textures are Poly Haven CC0 (see ASSETS.md); the lounge chair and coffee table are CC0 models in
blender/models, merged into the room mesh.
"""

import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa: E402,F403
from build_exterior import build_module  # noqa: E402

W = BW / 2 - FIN / 2  # 2.75: half the clear width between the fins
D = 9.2  # glazing to corridor wall
H = FH - SLAB  # 3.1 clear height
H_LOW = 2.7  # entry and bathroom ceiling, lowered for services
Z_BATH = -5.6  # bathroom / bedroom partition
X_ENTRY = 1.2  # bathroom / entry passage partition
TEX = os.path.join(ROOT, "blender", "textures")
# Real-world size of one texture repeat, in metres, for the planar texture UVs: each source's published scan size
# (Poly Haven "dimensions"), so planks, grain, weave and veining read at their true scale.
TEXTURE_SIZE = {"floor_oak": 3.4, "travertine": 1.5, "stone_vanity": 1.5, "walnut": 1.0, "plaster": 3.0,
                "linen_ivory": 0.27, "linen_charcoal": 0.27, "velvet_taupe": 0.28}


# Recessed downlights: the fittings drawn in the ceiling and the spot lights baked from them.
DOWNLIGHTS = [(x, H, z) for x in (-1.0, 1.4) for z in (-4.6, -2.6, -0.9)] + [
    (1.7, H_LOW, -7.6), (1.7, H_LOW, -6.2), (-0.6, H_LOW, -6.75), (-2.3, H_LOW, -6.8), (-2.1, H_LOW, -8.5)]


def textured(name, rough):
    """A material whose albedo is one of the prepared CC0 textures; the exporter embeds it in the GLB."""
    m = material(name, "#ffffff", rough)
    nt = m.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(os.path.join(TEX, f"{name}.webp"))
    nt.links.new(tex.outputs["Color"], nt.nodes["Principled BSDF"].inputs["Base Color"])
    nt.nodes.active = nt.nodes["LM"]
    return m


def make_room_materials():
    for name, rough in (("floor_oak", 0.35), ("travertine", 0.4), ("stone_vanity", 0.2), ("walnut", 0.45), ("plaster", 0.9),
                        ("linen_ivory", 0.95), ("linen_charcoal", 1.0), ("velvet_taupe", 0.8)):
        textured(name, rough)
    material("ceramic", "#f2f0eb", 0.15)
    material("bath_water", "#9cc3c0", 0.05)
    material("brass", "#b08d57", 0.3)
    material("black_glass", "#0b0c0e", 0.1)
    material("shadow_gap", "#15130f", 0.95)  # recessed reveals: skirting, door architrave, ceiling diffuser
    material("downlight", "#f3eee6", 0.5)  # recessed downlight trims; glow after dark
    material("art_a", "#b89a7a", 0.9)
    material("art_b", "#5e6b70", 0.9)
    # Self-lit at night (strengths: golden, night); the room's other light comes from lamps below.
    material("cove", "#fff2dc", 0.5, emit=("#ffd29a", 0.4, 6.0))
    material("shade", "#f3eadc", 0.9, emit=("#ffcf94", 0.6, 5.0))
    material("mirror_glow", "#fff2dc", 0.5, emit=("#ffe2bd", 0.5, 4.0))
    material("glass_clear", "#cfd8dc", 0.02)
    material("mirror", "#c8ccd0", 0.02)


# ---------------------------------------------------------------------------------------------
# Interior
# ---------------------------------------------------------------------------------------------


def shell(b):
    # Floors: oak in the bedroom, travertine in the entry and bathroom.
    b.plane(-W, W, 0, Z_BATH, 0, "floor_oak")
    b.plane(-W, W, 0, -D, Z_BATH, "travertine")
    # Walls, with plaster in the bedroom and travertine in the bathroom.
    b.box(-W - 0.1, -W, 0, H, Z_BATH, 0, "plaster")
    b.box(W, W + 0.1, 0, H, -D, 0, "plaster")
    b.box(-W - 0.1, -W, 0, H, -D, Z_BATH, "travertine")
    b.box(-W, W, 0, H, -D - 0.1, -D, "plaster")
    b.box(-W, X_ENTRY, 0, H_LOW, -D, -D + 0.02, "travertine")
    # Ceilings: lowered over the entry and bathroom, with a cove bulkhead around the bedroom.
    b.box(-W, W, H, H + 0.1, Z_BATH, 0, "plaster")
    b.box(-W, W, H_LOW, H_LOW + 0.1, -D, Z_BATH - 0.15, "plaster")  # stops at the bulkhead: no coplanar overlap
    b.box(-W, W, H_LOW, H, Z_BATH - 0.15, Z_BATH, "plaster")
    for x0, x1 in ((-W, -W + 0.35), (W - 0.35, W)):  # bulkheads along both side walls, LED strip on the inner edge
        b.box(x0, x1, H - 0.25, H, Z_BATH, -0.2, "plaster")
        edge = x1 if x0 < 0 else x0
        b.box(edge - 0.01, edge + 0.01, H - 0.27, H - 0.24, Z_BATH + 0.1, -0.3, "cove")
    # Shadow-gap skirting: a dark 20 mm reveal where the walls meet the floor, instead of a skirting board.
    b.box(-W, -W + 0.004, 0, 0.02, Z_BATH, 0, "shadow_gap")
    b.box(W - 0.004, W, 0, 0.02, -D, 0, "shadow_gap")
    # Linear supply diffuser in the ceiling along the glazing, and recessed downlights where the bake's spots are.
    b.box(-2.0, 2.0, H - 0.004, H, -0.62, -0.58, "shadow_gap")
    for x, y, z in DOWNLIGHTS:
        b.cylinder(x, y - 0.003, z, 0.055, 0.002, "shadow_gap", segments=20)  # dark trim ring, seen around the lens
        b.cylinder(x, y - 0.006, z, 0.045, 0.002, "downlight", segments=20)


def bathroom(b):
    # Partitions: bathroom / bedroom with a wide opening framing the tub; bathroom / entry passage.
    b.box(-W, -1.35, 0, H_LOW, Z_BATH - 0.12, Z_BATH, "travertine")
    b.box(0.15, X_ENTRY, 0, H_LOW, Z_BATH - 0.12, Z_BATH, "travertine")
    b.box(-1.35, 0.15, 2.35, H_LOW, Z_BATH - 0.12, Z_BATH, "walnut")
    b.box(X_ENTRY, X_ENTRY + 0.12, 0, H_LOW, -D, Z_BATH, "travertine")
    # WC and shower compartments along the corridor wall.
    b.box(-1.6, -1.5, 0, H_LOW, -D, -7.9, "travertine")
    b.box(-2.35, -1.95, 0.32, 0.7, -D, -8.62, "ceramic", bevel=0.08)
    b.box(-2.75, -1.6, 0.9, 1.15, -D, -9.05, "stone_vanity")
    b.box(-1.5, 0.0, 0, 0.04, -D, -7.9, "stone_vanity")
    b.cylinder(-0.75, H_LOW - 0.04, -8.55, 0.15, 0.03, "brass", segments=20)
    b.box(-0.8, -0.7, 1.0, 1.25, -D, -9.17, "brass")
    # Floating double vanity: dark stone top, walnut drawers, vessel basins, brass taps, backlit mirror.
    b.box(-W, -2.2, 0.85, 0.9, -7.75, -5.9, "stone_vanity", bevel=0.01)
    b.box(-W, -2.25, 0.45, 0.85, -7.7, -5.95, "walnut")
    for z in (-7.25, -6.4):
        b.cylinder(-2.47, 0.9, z, 0.2, 0.13, "ceramic", r1=0.17, segments=24)
        b.box(-2.72, -2.62, 0.9, 1.15, z - 0.02, z + 0.02, "brass")
        b.box(-2.72, -2.55, 1.13, 1.15, z - 0.02, z + 0.02, "brass")
    b.box(-W, -W + 0.02, 1.05, 2.2, -7.78, -5.87, "mirror_glow")
    for z in (-7.95, -5.7):
        b.cylinder(-W + 0.06, 1.55, z, 0.04, 0.3, "brass", segments=10)
    # Freestanding oval tub, centred on the opening, with a floor-mounted brass filler.
    tub = Matrix.Translation(B(-0.6, 0, -6.75)) @ Matrix.Diagonal((1.0, 0.47, 1.0, 1))
    b.cylinder(0, 0, 0, 0.85, 0.6, "ceramic", r1=0.9, segments=40, xf=tub)
    b.cylinder(0, 0.6, 0, 0.76, 0.005, "bath_water", segments=40, xf=tub)  # filled, as in the reference
    b.cylinder(0.45, 0, -6.15, 0.025, 1.0, "brass", segments=8)
    b.box(0.32, 0.47, 0.96, 1.0, -6.17, -6.13, "brass")
    for x in (-1.9, -1.6, -1.3):  # towel shelf
        b.box(x - 0.13, x + 0.13, 1.5, 1.52, -D + 0.02, -D + 0.3, "walnut")


def entry(b):
    # Door, frame and handle; full-height wardrobe along the passage.
    b.box(1.45, 2.45, 0, 2.3, -D + 0.0, -D + 0.05, "walnut")
    b.box(1.4, 2.5, 2.3, 2.38, -D, -D + 0.07, "walnut")
    for x0, x1 in ((1.38, 1.4), (2.5, 2.52)):  # shadow-gap architrave: the flush frame sits in a dark reveal
        b.box(x0, x1, 0, 2.4, -D, -D + 0.004, "shadow_gap")
    b.box(1.38, 2.52, 2.38, 2.4, -D, -D + 0.004, "shadow_gap")
    b.box(1.55, 1.58, 1.0, 1.25, -D + 0.05, -D + 0.09, "brass")
    b.box(2.15, W, 0, H_LOW, -8.9, -6.2, "walnut")
    for z in (-8.0, -7.1):
        b.box(2.145, 2.15, 0.1, H_LOW - 0.1, z - 0.004, z + 0.004, "black_glass")
    b.box(2.12, 2.15, 1.0, 1.4, -8.5, -8.48, "brass")


def bedroom(b):
    # Bed wall: vertical walnut slats behind an upholstered headboard.
    for k in range(34):
        z = -4.95 + k * 0.1
        b.box(-W, -W + 0.04, 0, 2.6, z, z + 0.07, "walnut")
    for z0 in (-4.2, -3.53, -2.86):  # channel-tufted headboard: three upholstered panels
        b.box(-W + 0.04, -W + 0.16, 0.45, 1.5, z0 + 0.01, z0 + 0.66, "velvet_taupe", bevel=0.05, soft=True)
    # Bed: recessed walnut plinth, mattress, duvet falling over the sides, runner and pillows.
    b.box(-2.55, -0.45, 0.0, 0.25, -4.1, -2.3, "walnut")
    b.box(-2.6, -0.4, 0.25, 0.55, -4.2, -2.2, "linen_ivory", bevel=0.07, soft=True)
    b.box(-2.0, -0.35, 0.5, 0.6, -4.25, -2.15, "linen_ivory", bevel=0.045, soft=True)
    b.box(-1.05, -0.65, 0.48, 0.64, -4.28, -2.12, "linen_charcoal", bevel=0.035, soft=True)
    for z in (-3.65, -2.75):
        b.box(-2.55, -2.25, 0.55, 0.95, z - 0.4, z + 0.4, "linen_ivory", bevel=0.09, soft=True)
        b.box(-2.3, -2.12, 0.55, 0.85, z - 0.32, z + 0.32, "linen_charcoal", bevel=0.06, soft=True)
    # Nightstands with linen-shaded lamps.
    for z in (-4.7, -1.7):
        b.box(-W + 0.05, -2.2, 0.15, 0.55, z - 0.25, z + 0.25, "walnut", bevel=0.01)
        b.box(-W + 0.05, -2.2, 0.55, 0.57, z - 0.25, z + 0.25, "stone_vanity")
        b.cylinder(-2.45, 0.57, z, 0.07, 0.35, "brass", r1=0.05, segments=16)
        b.cylinder(-2.45, 0.9, z, 0.19, 0.28, "shade", r1=0.16, segments=24)
    # Media console and screen opposite the bed; desk by the window with the laptop for booking.
    b.box(2.3, W, 0.12, 0.55, -4.4, -2.0, "walnut", bevel=0.01)
    b.box(2.71, 2.74, 0.95, 1.7, -3.85, -2.55, "black_glass")
    b.box(2.15, W, 0.73, 0.77, -1.65, -0.35, "walnut", bevel=0.01)
    for z in (-1.6, -0.4):
        b.box(2.18, 2.22, 0, 0.73, z - 0.02, z + 0.02, "brass")
    b.box(2.32, 2.58, 0.77, 0.785, -1.17, -0.83, "black_glass")
    b.box(2.56, 2.58, 0.785, 1.0, -1.17, -0.83, "black_glass")
    b.cylinder(2.45, 0.77, -0.6, 0.06, 0.02, "brass", segments=12)
    b.cylinder(2.45, 0.79, -0.6, 0.015, 0.35, "brass", segments=6)
    b.cylinder(2.45, 1.14, -0.6, 0.11, 0.14, "shade", r1=0.08, segments=16)
    # Framed print above the console.
    b.box(2.72, W, 1.9, 2.55, -3.6, -2.8, "walnut")
    b.box(2.71, 2.72, 1.95, 2.5, -3.55, -2.85, "art_a")
    b.box(2.705, 2.71, 2.05, 2.3, -3.4, -3.05, "art_b")
    # Daybed along the glazing and a linen rug under the bed.
    b.box(-2.6, -0.95, 0.0, 0.3, -1.05, -0.3, "walnut", bevel=0.01)
    b.box(-2.6, -0.95, 0.3, 0.44, -1.05, -0.3, "velvet_taupe", bevel=0.05, soft=True)
    for x in (-2.3, -1.9):
        b.box(x - 0.18, x + 0.18, 0.44, 0.8, -1.02, -0.88, "linen_charcoal", bevel=0.06, soft=True)
    b.box(-1.95, 1.75, 0.0, 0.012, -4.7, -1.4, "linen_charcoal")
    # Curtain track, recessed in the ceiling; the drapes hang from it (drapes()).
    b.box(-W, W, H - 0.02, H, -0.21, -0.11, "shadow_gap")


def balcony(b):
    """Bistro table, two chairs and a lounger beside the bay's planter (the planter is part of the façade module)."""
    b.cylinder(-1.45, 0, 1.2, 0.03, 0.72, "brass", segments=8)
    b.cylinder(-1.45, 0.7, 1.2, 0.32, 0.03, "stone_vanity", segments=28)
    for x, yaw in ((-2.15, 0.35 + math.pi), (-0.75, -0.35 + math.pi)):
        teak_armchair(b, T(x, 0, 1.3, yaw))
    # Lounger: slatted teak frame on four legs, a thin cushion and a raised back.
    xf = T(0.5, 0, 1.2, 0.0)
    for sx in (-0.31, 0.31):
        b.box(sx - 0.03, sx + 0.03, 0.24, 0.3, -0.92, 0.92, "walnut", xf=xf, bevel=0.01)
        for sz in (-0.85, 0.85):
            b.box(sx - 0.03, sx + 0.03, 0, 0.24, sz - 0.03, sz + 0.03, "walnut", xf=xf)
    for k in range(14):
        z = -0.88 + k * 0.125
        b.box(-0.3, 0.3, 0.27, 0.3, z, z + 0.09, "walnut", xf=xf)
    b.box(-0.29, 0.29, 0.3, 0.37, -0.9, 0.35, "linen_ivory", xf=xf, bevel=0.03, soft=True)
    back = xf @ Matrix.Translation(B(0, 0.32, 0.38)) @ Matrix.Rotation(-0.75, 4, "X")
    b.box(-0.29, 0.29, 0, 0.07, 0, 0.62, "linen_ivory", xf=back, bevel=0.03, soft=True)


def drapes(b):
    """Linen curtains stacked either side of the sliding doors, hung from a ceiling track: pleated closed shells."""
    for x0, x1 in ((-W + 0.02, -1.95), (1.95, W - 0.02)):
        drape(b, x0, x1)


def drape(b, x0, x1, zc=-0.16, y0=0.02, y1=H - 0.02, pleat=0.15, depth=0.05):
    bm = b.bm
    n = max(4, int((x1 - x0) / 0.025))
    rows = []
    for off in (0.0, -0.02):  # the cloth's two faces
        row = []
        for i in range(n + 1):
            x = x0 + (x1 - x0) * i / n
            z = zc + off + depth / 2 * math.sin(2 * math.pi * (x - x0) / pleat)
            row.append((bm.verts.new(B(x, y0, z)), bm.verts.new(B(x, y1, z))))
        rows.append(row)
    front, back = rows
    faces = []
    for i in range(n):
        for row in (front, back):
            faces.append(bm.faces.new((row[i][0], row[i + 1][0], row[i + 1][1], row[i][1])))
        faces.append(bm.faces.new((front[i][1], front[i + 1][1], back[i + 1][1], back[i][1])))
        faces.append(bm.faces.new((front[i][0], back[i][0], back[i + 1][0], front[i + 1][0])))
    for i in (0, n):
        faces.append(bm.faces.new((front[i][0], front[i][1], back[i][1], back[i][0])))
    bmesh.ops.recalc_face_normals(bm, faces=faces)
    b._finish([v for row in rows for pair in row for v in pair], "linen_ivory")


def teak_armchair(b, xf):
    """Low outdoor armchair (reference balcony): teak legs and arms, deep seat and back cushions. Faces local +Z."""
    for sx in (-0.31, 0.31):
        for sz in (-0.27, 0.27):
            b.box(sx - 0.025, sx + 0.025, 0, 0.62 if sz < 0 else 0.56, sz - 0.025, sz + 0.025, "walnut", xf=xf)
        b.box(sx - 0.035, sx + 0.035, 0.56, 0.6, -0.3, 0.32, "walnut", xf=xf, bevel=0.01)
    b.box(-0.29, 0.29, 0.2, 0.24, -0.28, 0.28, "walnut", xf=xf)
    b.box(-0.28, 0.28, 0.24, 0.38, -0.25, 0.28, "linen_ivory", xf=xf, bevel=0.04, soft=True)
    back = xf @ Matrix.Translation(B(0, 0.36, -0.24)) @ Matrix.Rotation(0.22, 4, "X")
    b.box(-0.27, 0.27, 0, 0.42, -0.07, 0.07, "linen_ivory", xf=back, bevel=0.04, soft=True)


def glass(g):
    """Not baked: glazing with its sliding doors, the shower screen and the vanity mirror."""
    g.box(-W, W, 0.05, H - 0.15, -0.03, -0.02, "glass_clear")
    g.box(-0.02, 0.0, 0.04, 2.2, -D, -7.9, "glass_clear")
    g.box(-1.5, -0.7, 0.04, 2.2, -7.92, -7.9, "glass_clear")
    g.box(-W + 0.02, -W + 0.03, 1.1, 2.15, -7.73, -5.92, "mirror")


def import_furniture(name, width, at, yaw, col):
    """Imports one of the CC0 furniture GLBs, scaled to a real-world width and stood on the floor."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT, "blender", "models", f"{name}.glb"))
    objs = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    for o in objs:
        o.data.transform(o.matrix_world)
        o.parent = None
        o.matrix_world = Matrix.Identity(4)
        if o.data.uv_layers:
            o.data.uv_layers[0].name = "UVMap"
    lo = Vector((min(v.co.x for o in objs for v in o.data.vertices), min(v.co.y for o in objs for v in o.data.vertices), min(v.co.z for o in objs for v in o.data.vertices)))
    hi = Vector((max(v.co.x for o in objs for v in o.data.vertices), max(v.co.y for o in objs for v in o.data.vertices), max(v.co.z for o in objs for v in o.data.vertices)))
    k = width / (hi.x - lo.x)
    centre = Matrix.Translation(-Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z)))
    place = T(*at, yaw) @ Matrix.Scale(k, 4) @ centre
    for o in objs:
        o.data.transform(place)
        for m in o.data.materials:  # every material needs a bake target node
            if m and "LM" not in m.node_tree.nodes:
                node = m.node_tree.nodes.new("ShaderNodeTexImage")
                node.name = "LM"
                MATERIALS[m.name] = m
    for o in list(bpy.data.objects):  # drop the importer's empties
        if o not in before and o.type != "MESH":
            bpy.data.objects.remove(o)
    return objs


def planar_uvs(obj):
    """Texture UVs projected along each face's dominant axis, scaled to each texture's real size."""
    mesh = obj.data
    if "UVMap" not in mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv = mesh.uv_layers["UVMap"].data
    for poly in mesh.polygons:
        name = mesh.materials[poly.material_index].name
        size = TEXTURE_SIZE.get(name)
        if size is None:
            continue
        n = poly.normal
        ax = (0, 1) if abs(n.z) >= max(abs(n.x), abs(n.y)) else ((1, 2) if abs(n.x) >= abs(n.y) else (0, 2))
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            uv[li].uv = (co[ax[0]] / size, co[ax[1]] / size)


def add_lights(col):
    """Lamps for the bake: ceiling downlights, bedside and desk lamps. Energies per state in LIGHTS."""
    warm = srgb_to_linear("#ffc98c")
    spots = [(x, y - 0.02, z) for x, y, z in DOWNLIGHTS] + [(-0.75, H_LOW - 0.02, -8.55)]  # and the rain shower
    lights = []
    for p in spots:
        d = bpy.data.lights.new("downlight", "SPOT")
        d.spot_size = math.radians(80)
        d.spot_blend = 0.6
        d.shadow_soft_size = 0.05
        d.color = warm
        o = bpy.data.objects.new("downlight", d)
        o.location = B(*p)  # spot lights point down their local -Z, which is already down
        col.objects.link(o)
        lights.append(("spot", d))
    for p in ((-2.45, 1.0, -4.7), (-2.45, 1.0, -1.7), (2.45, 1.16, -0.6)):
        d = bpy.data.lights.new("lamp", "POINT")
        d.shadow_soft_size = 0.12
        d.color = warm
        o = bpy.data.objects.new("lamp", d)
        o.location = B(*p)
        col.objects.link(o)
        lights.append(("lamp", d))
    return lights


# Watts per light: at golden hour the lamps are on softly, as a hotel room would be; at night the room is lit by them.
LIGHTS = {"golden": {"spot": 14.0, "lamp": 16.0}, "night": {"spot": 45.0, "lamp": 22.0}}


def context(module, interior, col):
    """The façade around the room for the bake: its own bay (balcony, slab, fins) and the bays beside, above and below."""
    for dx in (-BW, 0.0, BW):
        for dy in (-FH, 0.0, FH):
            o = bpy.data.objects.new("bay", module.data)
            o.matrix_world = T(dx, dy, 0.0)
            col.objects.link(o)
            if dx or dy:  # neighbours have a dim room behind their glass; this room is the real interior
                i = bpy.data.objects.new("bay_interior", interior.data)
                i.matrix_world = T(dx, dy, 0.0)
                col.objects.link(i)
    module.hide_render = interior.hide_render = True


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    make_materials()
    make_room_materials()
    scene = bpy.context.scene
    col = scene.collection
    scene.render.engine = "CYCLES"
    scene.cycles.samples = SAMPLES
    scene.cycles.use_denoising = False
    enable_gpu()

    b = Builder("room")
    shell(b)
    bathroom(b)
    entry(b)
    bedroom(b)
    balcony(b)
    drapes(b)
    room = b.build(col)
    g = Builder("room_glass")
    glass(g)
    glass_obj = g.build(col)
    glass_obj.hide_render = True

    # The CC0 lounge chair and coffee table join the room mesh so they share its lighting.
    pieces = import_furniture("mid_century_lounge_chair", 0.85, (0.75, 0, -1.35), -2.6, col)
    pieces += import_furniture("coffee_table_round_01", 0.7, (-0.15, 0, -0.95), 0.0, col)
    bpy.ops.object.select_all(action="DESELECT")
    for o in pieces + [room]:
        o.select_set(True)
    bpy.context.view_layer.objects.active = room
    bpy.ops.object.join()
    planar_uvs(room)
    unwrap(room, 0.003)

    module, interior = build_module(col)
    context(module, interior, col)
    lights = add_lights(col)
    sun_data = bpy.data.lights.new("sun", "SUN")
    sun_data.angle = math.radians(1.2)
    sun = bpy.data.objects.new("sun", sun_data)
    col.objects.link(sun)

    scales = {}
    if BAKE:
        for state in STATES:
            apply_state(state, sun)
            for kind, light in lights:
                light.energy = LIGHTS[state][kind]
            scales[f"room_{state}"] = bake(room, 4096, f"room_{state}", state)
        with open(os.path.join(ROOT, "src", "data", "room-lightmaps.json"), "w", encoding="utf-8") as fh:
            json.dump({"scales": scales, "sizes": [4096, 2048]}, fh, indent=2)

    # Texture UVs first (TEXCOORD_0), lightmap second (TEXCOORD_1); the exporter follows layer order.
    room.data.uv_layers.active_index = 0
    room.data.uv_layers["UVMap"].active_render = True
    bpy.ops.object.select_all(action="DESELECT")
    room.select_set(True)
    glass_obj.select_set(True)
    os.makedirs(os.path.join(ROOT, "blender", "build"), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(ROOT, "blender", "build", "room.raw.glb"),
        export_format="GLB",
        use_selection=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_vertex_color="NONE",
        export_yup=True,
    )
    for img in list(bpy.data.images):
        if img.name.startswith("room_"):
            bpy.data.images.remove(img)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "blender", "room.blend"), compress=True)
    print("DONE", scales)


if __name__ == "__main__":
    main()
