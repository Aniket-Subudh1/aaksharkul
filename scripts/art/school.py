"""The school artwork in public/art (17 Dec 2026), modelled and rendered with Blender 5.1 on macOS:

    blender -b --factory-startup -P scripts/art/school.py -- <scene> [samples]

Scenes: plot, walls, individual, institute, university, and tile-individual, tile-institute, tile-university; M20b (20 Dec
2026): tile-both, tile-courses and tile-tests, the pictures of what a workspace is for (an exam's desks and clock).
Each writes public/art/<scene>.webp. It also prints where the camera saw the name board (shares of the picture's width
and height: the top left, top right and bottom left corners), which components/school-art.tsx repeats.
"""

import json
import math
import os
import random
import sys
import tempfile

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1 :]
what = argv[0]
samples = int(argv[1]) if len(argv) > 1 else 160
W, H = (320, 320) if what.startswith('tile-') else (1680, 1440)
random.seed(7)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def mat(name, hexs, rough=0.55, emit=0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    c = tuple(lin(int(hexs[i : i + 2], 16) / 255) for i in (1, 3, 5)) + (1,)
    b.inputs['Base Color'].default_value = c
    b.inputs['Roughness'].default_value = rough
    if emit:
        b.inputs['Emission Color'].default_value = c
        b.inputs['Emission Strength'].default_value = emit
    return m


SAFF = mat('saff', '#FF812E')
DEEP = mat('deep', '#E8641A')
PEACH = mat('peach', '#FFC59B')
PALE = mat('pale', '#FFE3CF')
WHITE = mat('white', '#FFFAF5', 0.6)
PAGE = mat('page', '#FFF7EF', 0.7)
PAGE2 = mat('page2', '#F3DCC8', 0.8)
INK = mat('ink', '#2A211C', 0.5)
LINE = mat('line', '#F6CBAA', 0.8)
GLOW = mat('glow', '#FFC46B', 0.5, 1.6)
BOARD = mat('board', '#2F3A36', 0.8)
WOOD = mat('wood', '#B9733F', 0.6)
CHALK = mat('chalk', '#FFFFFF', 0.9, 0.3)


def fin(o, m, bevel=0, seg=3, smooth=True):
    o.data.materials.append(m)
    if bevel:
        b = o.modifiers.new('b', 'BEVEL')
        b.width = bevel
        b.segments = seg
        b.limit_method = 'ANGLE'
        b.harden_normals = True
    if smooth:
        for p in o.data.polygons:
            p.use_smooth = True
    return o


def box(size, loc, m, bevel=0.04, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return fin(o, m, bevel)


def cyl(r, h, loc, m, rot=(0, 0, 0), v=32, bevel=0, r2=None):
    if r2 is None:
        bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=h, location=loc, rotation=rot, vertices=v)
    else:
        bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=r2, depth=h, location=loc, rotation=rot, vertices=v)
    o = bpy.context.object
    if v > 8:
        o.data.materials.append(m)
        bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
        if bevel:
            b = o.modifiers.new('b', 'BEVEL')
            b.width = bevel
            b.segments = 3
            b.limit_method = 'ANGLE'
        return o
    return fin(o, m, bevel or 0.01, 2, False)


def rod(a, b, r, m):
    a, b = Vector(a), Vector(b)
    d = b - a
    o = cyl(r, d.length, (a + b) / 2, m, v=16)
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = d.to_track_quat('Z', 'Y')
    return o


def ball(r, loc, m, squash=1, noise=0):
    bpy.ops.mesh.primitive_ico_sphere_add(radius=r, subdivisions=5, location=loc)
    o = bpy.context.object
    o.scale = (1, 1, squash)
    fin(o, m)
    if noise:
        t = bpy.data.textures.new('n', 'CLOUDS')
        t.noise_scale = 0.22
        d = o.modifiers.new('d', 'DISPLACE')
        d.texture = t
        d.strength = noise
        d.texture_coords = 'GLOBAL'
    return o


# The page it stands on: a ruled notebook with a saffron cover.
def notebook(w=8.2, d=6.4):
    box((w + 0.36, d + 0.36, 0.16), (0, 0, -0.62), SAFF, 0.07)
    n = 9
    h = 0.5 / n
    for i in range(n):
        j = 0.035 if i % 2 else 0
        box((w - j, d - j, h * 0.97), (0, 0, -0.54 + h * (i + 0.5)), PAGE if i % 2 == 0 else PAGE2, 0.012)
    box((w, d, 0.06), (0, 0, -0.03), PAGE, 0.02)
    for k in range(13):
        y = -d / 2 + 0.45 + k * 0.45
        if y < d / 2 - 0.2:
            box((w - 0.02, 0.022, 0.006), (0, y, 0.002), LINE, 0)
    box((0.03, d - 0.02, 0.007), (-w / 2 + 0.75, 0, 0.003), SAFF, 0)
    box((0.42, 0.03, 0.72), (2.9, -d / 2 - 0.02, -0.5), DEEP, 0.01)


def pencil(x, y, h, r=0.13, z=0):
    cyl(r * 1.02, 0.16, (x, y, z + 0.08), PEACH, v=24, bevel=0.03)
    cyl(r * 1.06, 0.12, (x, y, z + 0.22), INK, v=24)
    cyl(r, h - 0.28, (x, y, z + 0.28 + (h - 0.28) / 2), SAFF, v=6)


def peg(x, y, h=0.55, r=0.09):
    cyl(r, h, (x, y, h / 2), SAFF, v=6)
    cyl(r, 0.2, (x, y, h + 0.1), PALE, v=12, r2=0.03)
    cyl(0.035, 0.07, (x, y, h + 0.2), INK, v=12, r2=0.0)


def tree(x, y, s=1.0, full=True):
    rod((x, y, -0.02), (x + 0.06 * s, y, 1.25 * s), 0.15 * s, WOOD)
    rod((x + 0.05 * s, y, 1.0 * s), (x + 0.55 * s, y - 0.15, 1.9 * s), 0.085 * s, WOOD)
    rod((x + 0.05 * s, y, 1.05 * s), (x - 0.5 * s, y + 0.1, 1.95 * s), 0.085 * s, WOOD)
    if not full:
        return
    masses = [
        (0, 0, 2.45, 0.9),
        (0.85, -0.15, 2.2, 0.62),
        (-0.85, 0.1, 2.2, 0.65),
        (0.35, -0.5, 2.0, 0.5),
        (-0.35, -0.45, 2.05, 0.52),
        (0.2, 0.2, 3.0, 0.58),
        (-0.5, 0, 2.85, 0.5),
        (0.7, 0.1, 2.75, 0.48),
    ]
    bpy.ops.mesh.primitive_ico_sphere_add(radius=1, subdivisions=3)
    src = bpy.context.object
    src.location = (0, 0, -50)
    for q in src.data.polygons:
        q.use_smooth = True
    for dx, dy, dz, r in masses:
        ball(r * 0.9 * s, (x + dx * s, y + dy * s, dz * s), DEEP, 0.9)
        for _ in range(int(150 * r)):
            v = Vector((random.gauss(0, 1), random.gauss(0, 1), random.gauss(0, 1))).normalized()
            k = random.uniform(0.1, 0.17) * s
            o = src.copy()
            sc.collection.objects.link(o)
            o.location = (x + (dx + v.x * r * 0.92) * s, y + (dy + v.y * r * 0.92) * s, (dz + v.z * r * 0.84) * s)
            o.scale = (k, k, k * 0.6)
            o.rotation_euler = (random.uniform(-0.6, 0.6), random.uniform(-0.6, 0.6), 0)
            o.data.materials or o.data.materials.append(SAFF)
            o.material_slots[0].link = 'OBJECT'
            o.material_slots[0].material = random.choices([SAFF, PEACH, DEEP], [6, 2, 2])[0]
    for _ in range(16):
        a = random.uniform(0, 6.28)
        q = random.uniform(0.5, 1.7) * s
        ball(0.055, (x + math.cos(a) * q, y + math.sin(a) * q - 0.3, 0.02), random.choice([SAFF, PEACH, DEEP]), 0.35)


def sapling(x, y):
    ball(0.42, (x, y, 0), PEACH, 0.32)
    rod((x, y, 0.05), (x + 0.03, y, 0.75), 0.035, WOOD)
    for a, z, l in [(0.3, 0.72, 0.26), (2.9, 0.66, 0.26), (1.6, 0.5, 0.2), (4.5, 0.82, 0.2)]:
        o = ball(l, (x + math.cos(a) * l * 0.9, y + math.sin(a) * l * 0.4, z + 0.1), SAFF, 0.28)
        o.rotation_euler = (0, -0.5 if math.cos(a) > 0 else 0.5, 0)


def easel(x, y, rot=0.0):
    c, s = math.cos(rot), math.sin(rot)
    P = lambda px, py, pz: (x + px * c - py * s, y + px * s + py * c, pz)
    rod(P(-0.45, 0, 0), P(-0.3, 0.1, 1.5), 0.035, WOOD)
    rod(P(0.45, 0, 0), P(0.3, 0.1, 1.5), 0.035, WOOD)
    rod(P(0, 0.6, 0), P(0, 0.12, 1.45), 0.035, WOOD)
    box((1.2, 0.06, 0.86), P(0, 0.0, 0.98), WOOD, 0.02, (-0.07, 0, rot))
    box((1.08, 0.06, 0.74), P(0, -0.02, 0.98), BOARD, 0.01, (-0.07, 0, rot))
    f = bpy.data.fonts.load('/System/Library/Fonts/Kohinoor.ttc')
    cu = bpy.data.curves.new('a', 'FONT')
    cu.body = 'अ'
    cu.font = f
    cu.size = 0.66
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    cu.extrude = 0.004
    o = bpy.data.objects.new('a', cu)
    sc.collection.objects.link(o)
    o.location = P(0, -0.065, 0.98)
    o.rotation_euler = (math.pi / 2 - 0.07, 0, rot)
    cu.materials.append(CHALK)


def books(x, y, rot=0):
    z = 0
    for w, d, h, m, r in [
        (0.95, 0.66, 0.15, SAFF, rot),
        (0.86, 0.6, 0.13, WHITE, rot + 0.16),
        (0.74, 0.54, 0.14, DEEP, rot - 0.1),
    ]:
        box((w, d, h), (x, y, z + h / 2), m, 0.025, (0, 0, r))
        z += h


# Roof tiles: ridge along x, rounded rows running down the slope.
def roof(x0, x1, yf, yb, zeave, rise, m=SAFF):
    ym = (yf + yb) / 2
    for y0 in (yf, yb):
        n = round((x1 - x0) / 0.2)
        for i in range(n + 1):
            x = x0 + (x1 - x0) * i / n
            rod((x, y0, zeave), (x, ym, zeave + rise), 0.115, m if i % 2 else DEEP)
    rod((x0 - 0.12, ym, zeave + rise + 0.05), (x1 + 0.12, ym, zeave + rise + 0.05), 0.15, DEEP)


def gable(x, yf, yb, z, rise, t, m):
    me = bpy.data.meshes.new('g')
    ym = (yf + yb) / 2
    v = [
        (x - t / 2, yf, z),
        (x - t / 2, yb, z),
        (x - t / 2, ym, z + rise),
        (x + t / 2, yf, z),
        (x + t / 2, yb, z),
        (x + t / 2, ym, z + rise),
    ]
    me.from_pydata(v, [], [(0, 2, 1), (3, 4, 5), (0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)])
    o = bpy.data.objects.new('g', me)
    sc.collection.objects.link(o)
    o.data.materials.append(m)


def window(x, y, z, w=0.55, h=0.7, side=False, lit=True):
    s = (0.08, w + 0.16, h + 0.16) if side else (w + 0.16, 0.08, h + 0.16)
    g = (0.1, w, h) if side else (w, 0.1, h)
    box(s, (x, y, z), SAFF, 0.02)
    box(g, (x, y, z), GLOW if lit else PALE, 0.01)
    if side:
        box((0.12, 0.04, h), (x, y, z), SAFF, 0)
        box((0.12, w, 0.04), (x, y, z), SAFF, 0)
    else:
        box((0.04, 0.12, h), (x, y, z), SAFF, 0)
        box((w, 0.12, 0.04), (x, y, z), SAFF, 0)


sign = None


def house(stage, ox=0.75, oy=0.7):
    global sign
    w, d = 4.6, 2.3
    F = oy - d / 2
    h = 1.85 if stage == 3 else 1.0
    box((w + 0.5, d + 1.35, 0.22), (ox, oy - 0.48, 0.11), WHITE, 0.05)
    box((1.5, 0.36, 0.11), (ox, F - 1.33, 0.055), PALE, 0.03)
    if stage == 3:
        box((w, d, h), (ox, oy, 0.22 + h / 2), WHITE, 0.03)
    else:
        for sx, sy, px, py in [
            (w, 0.18, ox, oy + d / 2 - 0.09),
            (0.18, d, ox - w / 2 + 0.09, oy),
            (0.18, d, ox + w / 2 - 0.09, oy),
        ]:
            box((sx, sy, h), (px, py, 0.22 + h / 2), WHITE, 0.03)
        for cx, cw in [(-1.42, 1.36), (1.42, 1.36)]:
            box((cw, 0.18, h), (ox + cx, F + 0.09, 0.22 + h / 2), WHITE, 0.03)
    xs = [ox - w / 2 + 0.05, ox - 0.95, ox + 0.95, ox + w / 2 - 0.05]
    for x in xs:
        pencil(x, F - 0.85, 1.95, 0.12, 0.22)
    if stage == 3:
        box((w + 0.3, 0.2, 0.16), (ox, F - 0.85, 2.25), WHITE, 0.03)
        box((0.95, 0.1, 1.45), (ox, F - 0.01, 0.22 + 0.72), SAFF, 0.02)
        box((0.8, 0.12, 1.36), (ox, F - 0.02, 0.22 + 0.68), INK, 0.02)
        ball(0.04, (ox + 0.28, F - 0.1, 0.95), GLOW)
        for x in (-1.5, 1.5):
            window(ox + x, F - 0.01, 1.25, 0.75, 0.75)
        window(ox + w / 2 + 0.01, oy - 0.35, 1.2, 0.6, 0.75, True)
        gable(ox + w / 2 - 0.06, F - 0.95, oy + d / 2 + 0.2, 2.05, 1.35, 0.12, WHITE)
        gable(ox - w / 2 + 0.06, F - 0.95, oy + d / 2 + 0.2, 2.05, 1.35, 0.12, WHITE)
        cyl(0.24, 0.1, (ox + w / 2 + 0.03, oy - 0.4, 2.75), SAFF, (0, math.pi / 2, 0))
        cyl(0.17, 0.13, (ox + w / 2 + 0.03, oy - 0.4, 2.75), GLOW, (0, math.pi / 2, 0))
        roof(ox - w / 2 - 0.22, ox + w / 2 + 0.22, F - 1.15, oy + d / 2 + 0.35, 2.2, 1.45)
        sign = (ox, F - 1.28, 2.62, 3.7, 0.74)
        x, y, z, sw, sh = sign
        box((sw + 0.16, 0.1, sh + 0.16), (x, y + 0.04, z), DEEP, 0.04)
        box((sw, 0.1, sh), (x, y, z), WHITE, 0.03)
        for k in (-1, 1):
            rod((x + k * 1.3, y + 0.1, z), (x + k * 1.3, y + 0.75, z + 0.1), 0.04, INK)
    else:
        for x in xs:
            rod((x, F - 0.85, 2.2), (x, oy + d / 2 - 0.1, 2.2), 0.05, WOOD)
        for y in (F - 0.85, oy + d / 2 - 0.1):
            rod((xs[0] - 0.15, y, 2.24), (xs[-1] + 0.15, y, 2.24), 0.06, WOOD)
        for x in (xs[1], xs[2]):
            rod((x, oy + d / 2 - 0.1, 0.2), (x, oy + d / 2 - 0.1, 2.2), 0.05, WOOD)
        for i, x in enumerate(xs):
            rod((x, F - 0.85, 2.2), (x, oy - 0.4, 3.4), 0.05, WOOD)
            rod((x, oy + d / 2 - 0.1, 2.2), (x, oy - 0.4, 3.4), 0.05, WOOD)
        rod((xs[0] - 0.15, oy - 0.4, 3.42), (xs[-1] + 0.15, oy - 0.4, 3.42), 0.06, WOOD)
        a, b = Vector((ox + w / 2 + 0.95, F - 0.2, 0)), Vector((ox + w / 2 + 0.12, F - 0.2, 2.2))
        for s in (-0.2, 0.2):
            rod(a + Vector((0, s, 0)), b + Vector((0, s, 0)), 0.035, SAFF)
        for i in range(1, 8):
            p = a.lerp(b, i / 8)
            rod(p + Vector((0, -0.2, 0)), p + Vector((0, 0.2, 0)), 0.025, SAFF)
        for i in range(3):
            for j in range(4 - i):
                box(
                    (0.4, 0.2, 0.14),
                    (1.5 + j * 0.43 + i * 0.2, -2.6, 0.07 + i * 0.145),
                    DEEP if (i + j) % 2 else SAFF,
                    0.02,
                )


# M20b: a desk set for an exam, with its paper, a pencil and a stool, and a standing clock at ten.
def desk(x, y, rot=0.0):
    c, s_ = math.cos(rot), math.sin(rot)
    P = lambda px, py, pz: (x + px * c - py * s_, y + px * s_ + py * c, pz)
    box((1.0, 0.62, 0.08), P(0, 0, 0.72), WHITE, 0.025, (0, 0, rot))
    box((1.04, 0.66, 0.04), P(0, 0, 0.67), SAFF, 0.015, (0, 0, rot))
    for dx in (-0.42, 0.42):
        for dy in (-0.24, 0.24):
            rod(P(dx, dy, 0), P(dx, dy, 0.66), 0.035, WOOD)
    # The paper, three ruled lines on it, and a pencil beside it.
    box((0.46, 0.34, 0.012), P(-0.08, -0.02, 0.77), PAGE, 0.004, (0, 0, rot + 0.12))
    for k in range(3):
        box((0.32, 0.018, 0.004), P(-0.08, 0.08 - k * 0.075, 0.778), LINE, 0, (0, 0, rot + 0.12))
    rod(P(0.26, -0.18, 0.79), P(0.3, 0.16, 0.79), 0.022, SAFF)
    cyl(0.02, 0.06, P(0.258, -0.2, 0.79), INK, (math.pi / 2, 0, rot - 0.12), v=12, r2=0.002)
    # The stool behind it.
    cyl(0.2, 0.07, P(0, 0.62, 0.44), PEACH, v=32, bevel=0.02)
    for a in (0.6, 2.2, 3.8, 5.4):
        rod(P(math.cos(a) * 0.13, 0.62 + math.sin(a) * 0.13, 0), P(math.cos(a) * 0.15, 0.62 + math.sin(a) * 0.15, 0.42), 0.025, WOOD)


def clock(x, y, r=0.5, rot=0.0):
    rod((x - 0.3, y + 0.05, 0), (x - 0.12, y + 0.05, r + 0.7), 0.035, WOOD)
    rod((x + 0.3, y + 0.05, 0), (x + 0.12, y + 0.05, r + 0.7), 0.035, WOOD)
    rod((x, y + 0.55, 0), (x, y + 0.1, r + 0.6), 0.035, WOOD)
    cyl(r + 0.07, 0.1, (x, y, r + 1.0), SAFF, (math.pi / 2, 0, rot), v=48, bevel=0.02)
    cyl(r, 0.12, (x, y - 0.01, r + 1.0), WHITE, (math.pi / 2, 0, rot), v=48)
    z = r + 1.0
    for i in range(12):
        a = i * math.pi / 6
        box((0.03, 0.02, 0.09 if i % 3 == 0 else 0.05), (x + math.sin(a) * r * 0.8, y - 0.075, z + math.cos(a) * r * 0.8), INK, 0, (0, -a, 0))
    # Ten o'clock: the short hand up and to the left, the long hand at twelve.
    a = -math.pi / 3
    rod((x, y - 0.085, z), (x + math.sin(a) * r * 0.48, y - 0.085, z + math.cos(a) * r * 0.48), 0.026, INK)
    rod((x, y - 0.09, z), (x, y - 0.09, z + r * 0.74), 0.018, INK)
    ball(0.04, (x, y - 0.1, z), DEEP)


def block(ox, oy, w, d, floors, cols, fh=0.85, m=WHITE):
    H_ = floors * fh
    box((w, d, H_), (ox, oy, 0.2 + H_ / 2), m, 0.04)
    for f in range(floors):
        z = 0.2 + f * fh + fh * 0.52
        if f:
            box((w + 0.06, d + 0.06, 0.07), (ox, oy, 0.2 + f * fh), PEACH, 0.015)
        for c in range(cols):
            x = ox - w / 2 + w * (c + 0.5) / cols
            if not (f == 0 and c == cols // 2 and cols % 2):
                window(x, oy - d / 2 - 0.005, z, min(0.5, w / cols * 0.55), 0.42)
        for c in range(2):
            window(ox + w / 2 + 0.005, oy - d / 2 + d * (c + 0.5) / 2, z, 0.42, 0.42, True)
    box((w + 0.16, d + 0.16, 0.14), (ox, oy, 0.2 + H_ + 0.05), SAFF, 0.04)
    return 0.2 + H_ + 0.12


def door(ox, y, h=0.75):
    box((0.72, 0.1, h), (ox, y - 0.02, 0.2 + h / 2), SAFF, 0.02)
    box((0.56, 0.12, h - 0.08), (ox, y - 0.03, 0.2 + (h - 0.08) / 2), INK, 0.02)
    box((1.1, 0.4, 0.1), (ox, y - 0.22, 0.05), PALE, 0.03)
    box((1.1, 0.5, 0.08), (ox, y - 0.2, 0.2 + h + 0.06), DEEP, 0.02)


def institute():
    global sign
    box((5.0, 2.9, 0.2), (0.4, 0.5, 0.1), WHITE, 0.05)
    top = block(0.4, 0.6, 4.4, 2.2, 3, 5)
    door(0.4, -0.5)
    sign = (0.4, -0.46, top + 0.42, 3.7, 0.7)
    x, y, z, w, h = sign
    for k in (-1.3, 1.3):
        rod((x + k, y + 0.1, top - 0.02), (x + k, y + 0.1, z), 0.05, INK)
    box((w + 0.16, 0.1, h + 0.16), (x, y + 0.04, z), DEEP, 0.04)
    box((w, 0.1, h), (x, y, z), WHITE, 0.03)


def university():
    global sign
    box((7.2, 3.0, 0.2), (0.1, 0.5, 0.1), WHITE, 0.05)
    block(-2.15, 0.75, 2.5, 1.9, 2, 3)
    block(2.35, 0.75, 2.5, 1.9, 2, 3)
    top = block(0.1, 0.55, 2.2, 2.5, 2, 1, 1.0)
    F = 0.55 - 1.25
    for x in (-0.75, -0.25, 0.45, 0.95):
        pencil(x, F - 0.45, 1.85, 0.1, 0.2)
    box((2.35, 0.75, 0.16), (0.1, F - 0.3, 2.12), WHITE, 0.03)
    me = bpy.data.meshes.new('p')
    v = [
        (-1.05, F - 0.62, 2.2),
        (1.25, F - 0.62, 2.2),
        (0.1, F - 0.62, 2.78),
        (-1.05, F + 0.6, 2.2),
        (1.25, F + 0.6, 2.2),
        (0.1, F + 0.6, 2.78),
    ]
    me.from_pydata(v, [], [(0, 1, 2), (3, 5, 4), (0, 2, 5, 3), (1, 4, 5, 2), (0, 3, 4, 1)])
    o = bpy.data.objects.new('p', me)
    sc.collection.objects.link(o)
    o.data.materials.append(WHITE)
    an = math.atan2(0.58, 1.15)
    L = math.hypot(0.58, 1.15) + 0.16
    for k in (-1, 1):
        box((L, 1.4, 0.1), (0.1 + k * 0.62, F - 0.06, 2.51), SAFF, 0.02, (0, k * an, 0))
    cyl(0.14, 0.06, (0.1, F - 0.64, 2.42), SAFF, (math.pi / 2, 0, 0))
    cyl(0.85, 0.45, (0.1, 0.7, top + 0.2), WHITE, bevel=0.03)
    for i in range(10):
        a = i / 10 * 6.28
        box((0.14, 0.14, 0.28), (0.1 + math.cos(a) * 0.83, 0.7 + math.sin(a) * 0.83, top + 0.2), GLOW, 0.01)
    cyl(0.95, 0.1, (0.1, 0.7, top + 0.46), PEACH, bevel=0.03)
    ball(0.86, (0.1, 0.7, top + 0.5), SAFF, 0.95)
    cyl(0.07, 0.4, (0.1, 0.7, top + 1.45), DEEP, v=16, r2=0.01)
    ball(0.1, (0.1, 0.7, top + 1.32), DEEP)
    sign = (0.1, F - 0.75, 1.0, 0, 0)


if what == 'plot':
    notebook()
    sapling(-2.7, 0.9)
    easel(-2.35, -2.0, 0.3)
    books(3.0, -2.2, 0.3)
    P = [(-1.7, -0.9), (2.0, -0.9), (2.0, 2.1), (-1.7, 2.1)]
    for x, y in P:
        peg(x, y)
    for a, b in zip(P, P[1:] + P[:1]):
        rod((*a, 0.42), (*b, 0.42), 0.018, DEEP)
elif what == 'walls':
    notebook()
    house(2)
    tree(-2.75, 1.3, 0.8, False)
    sapling(-2.85, -0.2)
    easel(-2.35, -2.0, 0.3)
elif what == 'individual':
    notebook()
    house(3)
    tree(-2.8, 1.1, 1.12)
    easel(-2.35, -2.0, 0.3)
    books(3.1, -2.5, 0.3)
elif what == 'institute':
    notebook()
    institute()
    tree(-3.0, 0.6, 0.95)
elif what == 'university':
    notebook()
    university()
    tree(-3.3, -1.6, 0.42)
    tree(3.4, -2.0, 0.42)
elif what == 'tile-individual':
    house(3, 0, 0.6)
elif what == 'tile-courses':
    house(3, 0, 0.6)
    easel(-3.05, -1.55, 0.3)
elif what == 'tile-tests':
    box((4.6, 2.9, 0.16), (0.2, 0.35, -0.08), WHITE, 0.05)
    for x, y in [(-1.2, -0.45), (0.3, -0.45), (-1.2, 0.95), (0.3, 0.95)]:
        desk(x, y)
    clock(1.75, 0.75, 0.5)
elif what == 'tile-both':
    house(3, 0.4, 1.6)
    box((5.1, 1.9, 0.12), (0.4, -1.65, -0.06), PAGE, 0.04)
    easel(-2.75, -0.2, 0.3)
    for x in (-0.75, 1.55):
        desk(x, -1.95)
elif what == 'tile-institute':
    institute()
elif what == 'tile-university':
    university()

# Camera: 30 degrees round from the front, so a name on the board reads.
az, el = math.radians(30), math.radians(27)
thumb = what.startswith('tile-')
tgt = Vector(
    {
        'tile-individual': (0, 0.1, 1.75),
        'tile-institute': (0.4, 0.4, 1.6),
        'tile-university': (0.1, 0.3, 1.55),
        'tile-courses': (-0.6, 0.1, 1.6),
        'tile-tests': (0.35, 0.5, 0.8),
        'tile-both': (0.2, 0.0, 1.4),
    }.get(
        what, (0, 0, 1.35)
    )
)
d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
cam = bpy.data.cameras.new('c')
co = bpy.data.objects.new('c', cam)
sc.collection.objects.link(co)
co.location = tgt + d * 30
co.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
cam.type = 'ORTHO'
cam.ortho_scale = {
    'tile-individual': 7.0,
    'tile-institute': 6.0,
    'tile-university': 8.1,
    'tile-courses': 8.6,
    'tile-tests': 7.6,
    'tile-both': 9.6,
}.get(what, 11.8)
sc.camera = co
not thumb and bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.71))
g = bpy.context.object
g.is_shadow_catcher = not thumb


def area(loc, size, power, col):
    l = bpy.data.lights.new('l', 'AREA')
    l.size = size
    l.energy = power
    l.color = col
    o = bpy.data.objects.new('l', l)
    sc.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = (tgt - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()


area((-5, -8, 15), 4, 2700, (1, 0.95, 0.88))
area((10, -6, 6), 8, 420, (1, 0.9, 0.82))
w = bpy.data.worlds.new('w')
sc.world = w
w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (1, 0.93, 0.87, 1)
w.node_tree.nodes['Background'].inputs[1].default_value = 0.42
sc.render.engine = 'CYCLES'
pr = bpy.context.preferences.addons['cycles'].preferences
pr.compute_device_type = 'METAL'
pr.get_devices()
for dv in pr.devices:
    dv.use = True
sc.cycles.device = 'GPU'
sc.cycles.samples = samples
sc.cycles.use_denoising = True
sc.render.film_transparent = True
sc.view_settings.view_transform = 'Khronos PBR Neutral'
sc.render.resolution_x, sc.render.resolution_y = W, H
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_mode = 'RGBA'
sc.render.filepath = os.path.join(tempfile.mkdtemp(), 'render.png')
bpy.context.view_layer.update()
if sign and sign[3]:
    x, y, z, sw, sh = sign
    yy = y - 0.06
    p = [
        world_to_camera_view(sc, co, Vector(v))
        for v in ((x - sw / 2, yy, z + sh / 2), (x + sw / 2, yy, z + sh / 2), (x - sw / 2, yy, z - sh / 2))
    ]
    print('SIGN', what, json.dumps([[round(q.x, 5), round(1 - q.y, 5)] for q in p]))
bpy.ops.render.render(write_still=True)

# The shadow on the ground becomes a light warm brown that fades out before the picture's edge, and the faint haze the
# shadow catcher leaves elsewhere goes.
image = bpy.data.images.load(sc.render.filepath)
image.colorspace_settings.name = 'Non-Color'
px = np.array(image.pixels[:], dtype=np.float32).reshape(H, W, 4)
alpha = px[..., 3]
shadow = (alpha < 0.97) & (px[..., :3].max(axis=2) < 60 / 255)
ys, xs = np.mgrid[0:H, 0:W]
edge = np.clip(np.minimum.reduce([xs, ys, W - 1 - xs, H - 1 - ys]) / (W * 0.07), 0, 1)
px[..., 3] = np.where(
    shadow, np.clip((alpha - 0.07) / 0.93, 0, 1) * 0.5 * edge * edge * (3 - 2 * edge), np.where(alpha < 0.08, 0, alpha)
)
px[shadow, :3] = (118 / 255, 58 / 255, 22 / 255)
if what.startswith('tile-'):
    # A tile is the building alone: cut to it, centred on a square, 256 pixels wide.
    rows, cols = np.nonzero(px[..., 3] > 0.02)
    cut = px[rows.min() : rows.max() + 1, cols.min() : cols.max() + 1]
    side = max(cut.shape[:2])
    px = np.zeros((side, side, 4), dtype=np.float32)
    top, left = (side - cut.shape[0]) // 2, (side - cut.shape[1]) // 2
    px[top : top + cut.shape[0], left : left + cut.shape[1]] = cut
    image = bpy.data.images.new('tile', side, side, alpha=True)
    image.colorspace_settings.name = 'Non-Color'
image.pixels[:] = px.ravel()
if what.startswith('tile-'):
    image.scale(256, 256)
image.file_format = 'WEBP'
image.filepath_raw = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'art', f'{what}.webp')
image.save(quality=82)
