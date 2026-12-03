"""Shared helpers for the Blender build scripts: building spec, frame conversion, materials, mesh builder, baking."""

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
    material("paving", "#b7b4ae", 0.7)
    material("bronze", "#5b4532", 0.45)
    material("hedge", "#43592e", 0.95)
    material("grass", "#5f7341", 0.95)
    material("canopy", "#4c6233", 0.95)
    material("palm", "#58702f", 0.9)
    material("trunk", "#7d6a55", 0.9)
    material("planter_white", "#e6e0d4", 0.6)
    material("fabric", "#ece7dd", 0.95)
    material("wood", "#8a6142", 0.6)
    material("asphalt", "#55575a", 0.9)  # weathered asphalt, about 10% reflectance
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

    def _finish(self, verts, mat, bevel=0.0, drop_bottom=False, segments=1):
        faces = {f for v in verts for f in v.link_faces}
        for f in faces:
            f.material_index = self._slot(mat)
        if drop_bottom:
            low = min(v.co.z for v in verts)
            doomed = [f for f in faces if f.normal.z < -0.99 and f.calc_center_median().z <= low + 1e-4]
            bmesh.ops.delete(self.bm, geom=doomed, context="FACES_ONLY")
        if bevel > 0:
            edges = list({e for v in verts if v.is_valid for e in v.link_edges})
            res = bmesh.ops.bevel(
                self.bm, geom=edges, offset=bevel, segments=segments, profile=0.5, affect="EDGES", clamp_overlap=True
            )
            # New bevel faces default to slot 0 (whatever material came first, e.g. the oak floor).
            for f in res["faces"]:
                f.material_index = self._slot(mat)

    def box(self, x0, x1, y0, y1, z0, z1, mat, xf=None, bevel=0.0, drop_bottom=False, soft=False):
        """soft: rounded edges (three bevel segments) for upholstery and bedding; otherwise a single chamfer."""
        size = (abs(x1 - x0), abs(z1 - z0), abs(y1 - y0), 1)
        m = Matrix.Translation(B((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)) @ Matrix.Diagonal(size)
        if xf is not None:
            m = xf @ m
        verts = bmesh.ops.create_cube(self.bm, size=1.0, matrix=m)["verts"]
        self._finish(verts, mat, bevel, drop_bottom, 3 if soft else 1)

    def plane(self, x0, x1, y, z0, z1, mat):
        """An upward-facing quad: ground surfaces need no hidden sides or bottoms in the lightmap."""
        vs = [self.bm.verts.new(B(x, y, z)) for x, z in ((x0, z0), (x1, z0), (x1, z1), (x0, z1))]
        f = self.bm.faces.new(vs)
        f.normal_update()  # a new face's normal isn't computed yet; without this the check below never flips it
        if f.normal.z < 0:
            f.normal_flip()
        self._finish(vs, mat)

    def cylinder(self, x, y0, z, r0, h, mat, r1=None, segments=12, xf=None):
        m = Matrix.Translation(B(x, y0 + h / 2, z))
        if xf is not None:
            m = xf @ m
        verts = bmesh.ops.create_cone(
            self.bm, cap_ends=True, segments=segments, radius1=r0, radius2=r0 if r1 is None else r1, depth=h, matrix=m
        )["verts"]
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


# UVs, lighting states, baking and export.
# ---------------------------------------------------------------------------------------------


def unwrap(obj, margin):
    """Adds the lightmap UV set (exported after any texture UVs) and unwraps it as the active layer."""
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    obj.data.uv_layers.new(name="Lightmap")
    obj.data.uv_layers.active_index = len(obj.data.uv_layers) - 1  # bake and unwrap into this layer
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=margin, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()  # same texel density everywhere: big surfaces get the most texels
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
        "sky": [(0.0, "#3b3229"), (0.25, "#e4b79c"), (0.42, "#c9b6a6"), (0.7, "#7e9cc4"), (1.0, "#4a6fa3")],
        "sky_strength": 1.0,
        "sun": sun_from(50, 11),
        "sun_colour": "#ffb877",
        "sun_strength": 3.4,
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


def bake(obj, size, name, state, divs=(1, 2)):
    img = bpy.data.images.new(name, size, size, alpha=False, float_buffer=True)
    set_bake_target(img)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.bake(
        type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, margin=max(4, size // 128), margin_type="EXTEND",
        use_clear=True, target="IMAGE_TEXTURES",
    )
    return save_lightmap(img, name, STATES[state]["percentile"], divs)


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


def save_lightmap(img, name, percentile, divs=(1, 2)):
    """Saves the bake at full size and each downsized copy in `divs` (2 = half size, 4 = quarter)."""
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
    for div in divs:
        ww, hh = w // div, h // div
        data = srgb if div == 1 else srgb.reshape(hh, div, ww, div, 3).mean(axis=(1, 3))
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

