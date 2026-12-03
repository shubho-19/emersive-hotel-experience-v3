"""
Trees for the hotel grounds and the city: a generated foliage texture and three tree types built from
textured leaf cards (rain tree, slim street tree, palm). Each type is exported once; the web app
instances it at the positions in src/data/trees.json.
"""

import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

from common import B, MATERIALS, ROOT, material, srgb_to_linear

ATLAS = 1024
CELL = ATLAS // 2
# Atlas quadrants (column, row from the top): broadleaf cluster, small-leaf cluster, palm frond.
RAIN, SLIM, FROND = (0, 0), (1, 0), (0, 1)


def _hsv_green(rng, base, spread):
    h = np.array(srgb_to_linear(base))
    return np.clip(h * (1 + rng.normal(0, spread, 3)) * rng.uniform(0.75, 1.25), 0, 1)


def _leaf(img, cx, cy, a, b, angle, colour):
    """An ellipse leaf, slightly darker along its midrib, written into the RGBA array."""
    r = int(max(a, b)) + 2
    x0, x1 = max(int(cx) - r, 0), min(int(cx) + r, img.shape[1])
    y0, y1 = max(int(cy) - r, 0), min(int(cy) + r, img.shape[0])
    if x0 >= x1 or y0 >= y1:
        return
    ys, xs = np.mgrid[y0:y1, x0:x1]
    dx, dy = xs - cx, ys - cy
    c, s = math.cos(angle), math.sin(angle)
    u = (dx * c + dy * s) / a
    v = (-dx * s + dy * c) / b
    inside = u * u + v * v <= 1
    shade = (0.82 + 0.18 * np.abs(v))[..., None]
    img[y0:y1, x0:x1, :3] = np.where(inside[..., None], colour * shade, img[y0:y1, x0:x1, :3])
    img[y0:y1, x0:x1, 3] = np.where(inside, 1.0, img[y0:y1, x0:x1, 3])


def _cluster(img, cell, rng, count, size, base, radius):
    """A rounded clump of leaves with a ragged outline, lighter where the sun reaches the top."""
    ox, oy = cell[0] * CELL, cell[1] * CELL
    lobes = [(rng.uniform(-0.17, 0.17) * CELL, rng.uniform(-0.15, 0.15) * CELL, rng.uniform(0.5, 0.62) * radius) for _ in range(6)]
    for _ in range(count):
        lx, ly, lr = lobes[rng.integers(len(lobes))]
        d = rng.uniform(0, lr) ** 0.7 * lr ** 0.3
        t = rng.uniform(0, math.tau)
        x, y = CELL / 2 + lx + math.cos(t) * d, CELL / 2 + ly + math.sin(t) * d
        top = 1.0 - (y / CELL)
        colour = _hsv_green(rng, base, 0.08) * (0.7 + 0.5 * top)
        _leaf(img, ox + x, oy + y, size * rng.uniform(0.8, 1.3), size * 0.45, rng.uniform(0, math.pi), colour)


def _frond(img, cell, rng):
    """A palm frond: a curved rachis with leaflets tapering toward the tip."""
    ox, oy = cell[0] * CELL, cell[1] * CELL
    for i in range(48):
        t = i / 48
        x = 12 + t * (CELL - 24)
        y = CELL / 2 + 10 * t * t
        length = (1 - t) * 0.85 * CELL * 0.42 + 12
        for side in (-1, 1):
            ang = side * (0.75 + 0.25 * t)
            cx = x + math.cos(ang) * length * 0.5 * 0.4
            cy = y + math.sin(ang) * length * 0.5
            colour = _hsv_green(rng, "#5b7a2e", 0.06) * (0.8 + 0.25 * (side > 0))
            _leaf(img, ox + cx, oy + cy, length * 0.52, 2.4, ang, colour)
    _leaf(img, ox + CELL / 2, oy + CELL / 2 + 3, CELL * 0.47, 3.5, 0.02, np.array(srgb_to_linear("#7a7040")))


def _bleed(img, steps=10):
    """Spread leaf colour into transparent texels so filtering never pulls in black fringes."""
    rgb, a = img[..., :3], img[..., 3]
    filled = a > 0
    for _ in range(steps):
        acc = np.zeros_like(rgb)
        cnt = np.zeros(a.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            m = np.roll(np.roll(filled, dy, 0), dx, 1)
            acc += np.roll(np.roll(rgb, dy, 0), dx, 1) * m[..., None]
            cnt += m
        grow = (~filled) & (cnt > 0)
        rgb[grow] = acc[grow] / cnt[grow][..., None]
        filled |= grow


def foliage_atlas():
    """Generates the foliage texture, saves it for the web app, and returns it as a Blender image."""
    rng = np.random.default_rng(11)
    img = np.zeros((ATLAS, ATLAS, 4), np.float32)
    _cluster(img, RAIN, rng, 3000, 11, "#4f6b2c", CELL * 0.4)
    _cluster(img, SLIM, rng, 6500, 7, "#3e5a2a", CELL * 0.4)
    _frond(img, FROND, rng)
    _bleed(img)
    srgb = np.where(img[..., :3] <= 0.0031308, img[..., :3] * 12.92, 1.055 * np.power(img[..., :3], 1 / 2.4) - 0.055)
    out = np.concatenate([srgb, img[..., 3:]], axis=2)[::-1]  # Blender rows start at the bottom
    image = bpy.data.images.new("foliage", ATLAS, ATLAS, alpha=True)
    image.colorspace_settings.name = "sRGB"
    image.pixels.foreach_set(out.astype(np.float32).ravel())
    path = os.path.join(ROOT, "public", "textures", "foliage.webp")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    image.file_format = "WEBP"
    image.filepath_raw = path
    image.save(filepath=path, quality=85)
    image.pack()
    return image


def foliage_materials(image):
    """Leaves and fronds use the atlas colour and alpha, so baked shadows fall through the gaps."""
    for name in ("leaves", "frond"):
        m = material(name, "#4f6b2c", 0.9)
        nt = m.node_tree
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        bsdf = nt.nodes["Principled BSDF"]
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
        nt.nodes.active = nt.nodes["LM"]
    material("bark", "#5e4d3e", 0.9)


class TreeMesh:
    """Bark tubes and UV-mapped leaf cards in one bmesh with two material slots."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")

    def tube(self, p0, p1, r0, r1, segments=7):
        p0, p1 = Vector(p0), Vector(p1)
        axis = B(*(p1 - p0))
        rot = axis.to_track_quat("Z", "Y").to_matrix().to_4x4()
        m = Matrix.Translation(B(*((p0 + p1) / 2))) @ rot
        verts = bmesh.ops.create_cone(self.bm, cap_ends=False, segments=segments, radius1=r0, radius2=r1, depth=axis.length, matrix=m)["verts"]
        for f in {f for v in verts for f in v.link_faces}:
            f.material_index = 0

    def card(self, centre, size, yaw, pitch, roll, cell):
        """A square leaf card mapped to one atlas quadrant, rotated freely about its centre."""
        r = Matrix.Rotation(yaw, 3, "Z") @ Matrix.Rotation(pitch, 3, "X") @ Matrix.Rotation(roll, 3, "Y")
        h = size / 2
        corners = [r @ Vector(v) for v in ((-h, 0, -h), (h, 0, -h), (h, 0, h), (-h, 0, h))]
        c = B(*centre)
        f = self.bm.faces.new([self.bm.verts.new(c + v) for v in corners])
        f.material_index = 1
        u0, v0 = cell[0] * 0.5, 1 - (cell[1] + 1) * 0.5
        for loop, (u, v) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop[self.uv].uv = (u0 + u * 0.5, v0 + v * 0.5)

    def strip(self, points, widths, side, cell):
        """A drooping frond mapped along the atlas quadrant: root at the left edge, tip at the right."""
        rows = []
        for p, w in zip(points, widths):
            rows.append((self.bm.verts.new(B(*(Vector(p) - side * w / 2))), self.bm.verts.new(B(*(Vector(p) + side * w / 2)))))
        u0, v0 = cell[0] * 0.5, 1 - (cell[1] + 1) * 0.5
        n = len(rows) - 1
        for i, ((a0, b0), (a1, b1)) in enumerate(zip(rows, rows[1:])):
            f = self.bm.faces.new((a0, b0, b1, a1))
            f.material_index = 1
            for loop, (u, v) in zip(f.loops, ((i / n, 0), (i / n, 1), ((i + 1) / n, 1), ((i + 1) / n, 0))):
                loop[self.uv].uv = (u0 + u * 0.5, v0 + v * 0.5)

    def build(self, collection, leaf_material):
        mesh = bpy.data.meshes.new(self.name)
        self.bm.normal_update()
        self.bm.to_mesh(mesh)
        self.bm.free()
        mesh.materials.append(MATERIALS["bark"])
        mesh.materials.append(MATERIALS[leaf_material])
        obj = bpy.data.objects.new(self.name, mesh)
        collection.objects.link(obj)
        return obj


def _rain_tree(col, rng):
    """Spreading rain tree, about 11 m tall and 12 m across."""
    t = TreeMesh("tree_rain")
    t.tube((0, 0, 0), (0, 3.2, 0), 0.38, 0.28, 9)
    for k in range(5):
        a = k / 5 * math.tau + rng.uniform(-0.3, 0.3)
        tip = (math.cos(a) * 3.4, 6.2 + rng.uniform(-0.5, 0.5), math.sin(a) * 3.4)
        t.tube((0, 3.0, 0), tip, 0.2, 0.08, 6)
    for _ in range(95):
        a, e = rng.uniform(0, math.tau), rng.uniform(0.05, 1.0)
        r = rng.uniform(0.6, 1.0)
        p = (math.cos(a) * 5.6 * r * math.sqrt(1 - e * e * 0.5), 7.0 + 2.4 * e * r - 0.6, math.sin(a) * 5.6 * r * math.sqrt(1 - e * e * 0.5))
        t.card(p, rng.uniform(2.6, 3.4), rng.uniform(0, math.tau), rng.uniform(-0.6, 0.6), rng.uniform(-0.5, 0.5), RAIN)
    return t.build(col, "leaves")


def _slim_tree(col, rng):
    """Upright street tree, about 10 m tall and 5 m across."""
    t = TreeMesh("tree_slim")
    t.tube((0, 0, 0), (0, 5.5, 0), 0.22, 0.12, 7)
    for _ in range(60):
        a, h = rng.uniform(0, math.tau), rng.uniform(-1, 1)
        r = rng.uniform(0.5, 1.0) * math.sqrt(1 - h * h * 0.8)
        p = (math.cos(a) * 2.5 * r, 7.0 + 3.0 * h, math.sin(a) * 2.5 * r)
        t.card(p, rng.uniform(1.8, 2.4), rng.uniform(0, math.tau), rng.uniform(-0.7, 0.7), rng.uniform(-0.5, 0.5), SLIM)
    return t.build(col, "leaves")


def _palm(col, rng):
    """Coconut palm, about 9 m tall with a gently curved trunk and drooping fronds."""
    t = TreeMesh("palm")
    pts = [(0.06 * i * i, i * 1.45, 0.0) for i in range(7)]
    for i, (p0, p1) in enumerate(zip(pts, pts[1:])):
        t.tube(p0, p1, 0.22 - i * 0.012, 0.21 - (i + 1) * 0.012, 8)
    top = Vector(pts[-1])
    for k in range(14):
        a = k / 14 * math.tau + rng.uniform(-0.15, 0.15)
        d = Vector((math.cos(a), 0, math.sin(a)))
        side = Vector((-d.z, 0, d.x))
        length = rng.uniform(4.2, 5.2)
        lift = rng.uniform(0.6, 1.4)
        droop = rng.uniform(2.0, 3.0)
        points = [top + d * (length * s) + Vector((0, lift * s - droop * s * s, 0)) for s in (0, 0.25, 0.5, 0.75, 1.0)]
        t.strip([tuple(p) for p in points], [1.3, 1.6, 1.5, 1.1, 0.4], side, FROND)
    return t.build(col, "frond")


def build_trees(col):
    """Builds the three tree types at the origin. Returns {type name: object}."""
    image = foliage_atlas()
    foliage_materials(image)
    rng = np.random.default_rng(5)
    return {"tree_rain": _rain_tree(col, rng), "tree_slim": _slim_tree(col, rng), "palm": _palm(col, rng)}


def plant(trees, placements, col):
    """Places linked copies of each tree for the bake, so their shadows land on the ground and buildings."""
    for kind, x, y, z, yaw, scale in placements:
        o = bpy.data.objects.new(f"{kind}_inst", trees[kind].data)
        o.matrix_world = Matrix.Translation(B(x, y, z)) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Scale(scale, 4)
        col.objects.link(o)
