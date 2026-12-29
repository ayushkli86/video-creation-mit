"""Small modelling tools used by the three offline Cycles scenes."""

from math import cos, pi, sin
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector

scene = bpy.context.scene
tau = 2 * pi


def rgb(code):
    if not isinstance(code, str):
        return code
    return tuple((int(code[i : i + 2], 16) / 255) ** 2.2 for i in [0, 2, 4]) + (1,)


def mix(a, b, t):
    return a + (b - a) * t


def smooth(t):
    t = min(1, max(0, t))
    return t * t * (3 - 2 * t)


def surface(name, color, rough=0.42, metal=0, glow=0, coat=0, grain=0, scale=170):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = rgb(color)
    mat.use_nodes = True
    tree = mat.node_tree
    bs = tree.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = rgb(color)
    bs.inputs["Metallic"].default_value = metal
    bs.inputs["Roughness"].default_value = rough
    bs.inputs["Coat Weight"].default_value = coat
    if glow:
        bs.inputs["Emission Color"].default_value = rgb(color)
        bs.inputs["Emission Strength"].default_value = glow
    if grain:
        tex = tree.nodes.new("ShaderNodeTexNoise")
        tex.inputs["Scale"].default_value = scale
        tex.inputs["Detail"].default_value = 2.0
        coord = tree.nodes.new("ShaderNodeTexCoord")
        tree.links.new(coord.outputs["Object"], tex.inputs[0])
        bump = tree.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = grain
        bump.inputs["Distance"].default_value = 0.003
        tree.links.new(tex.outputs["Fac"], bump.inputs["Height"])
        tree.links.new(bump.outputs["Normal"], bs.inputs["Normal"])
    return mat


def place(data, location, parent=None, mat=None):
    obj = bpy.data.objects.new(data.name if data else "Pivot", data)
    scene.collection.objects.link(obj)
    obj.location = location
    if parent:
        obj.parent = parent
    if mat:
        data.materials.append(mat)
    return obj


def mesh(name, verts, faces, mat, at=(0, 0, 0), parent=None, rounded=False):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.update()
    if rounded:
        for face in data.polygons:
            face.use_smooth = True
    return place(data, at, parent, mat)


def bevel(obj, radius, segments=4):
    if radius > 0:
        mod = obj.modifiers.new("Machined edge", "BEVEL")
        mod.width, mod.segments = radius, segments
        mod.limit_method = "ANGLE"
        mod.angle_limit = 0.36
        mod.harden_normals = True
        mod = obj.modifiers.new("Surface normals", "WEIGHTED_NORMAL")
        mod.keep_sharp = True
    return obj


def box(at, size, mat, r=0, parent=None, edge=None, steps=10):
    """Round the footprint independently from the top and bottom lips."""
    w, h, z = (s / 2 for s in size)
    r = min(r, w, h)
    ring = []
    for i, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for j in range(steps + 1 if r else 1):
            a = (i + j / steps) * pi / 2
            ring.append(((w - r) * sx + r * cos(a), (h - r) * sy + r * sin(a)))
    n = len(ring)
    verts = [(x, y, d) for d in (-z, z) for x, y in ring]
    faces = [list(range(n - 1, -1, -1)), list(range(n, 2 * n))]
    faces += [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)]
    obj = mesh("Housing", verts, faces, mat, at, parent)
    for p in list(obj.data.polygons)[2:]:
        p.use_smooth = True
    return bevel(obj, min(r, z * 0.86) if edge is None else edge)


def lathe(at, profile, mat, parent=None, n=96, flute=None):
    """Profile runs from the underside up, with an optional radial function."""
    verts, faces = [], []
    for j, (r, z) in enumerate(profile):
        for i in range(n):
            angle = tau * i / n
            radius = flute(i, j, r) if flute else r
            verts.append((radius * cos(angle), radius * sin(angle), z))
            if j:
                p = (j - 1) * n
                a, b = p + i, p + (i + 1) % n
                faces.append((a, b, b + n, a + n))
    faces.extend((list(reversed(range(n))), list(range(len(verts) - n, len(verts)))))
    obj = mesh("Turned", verts, faces, mat, at, parent, True)
    obj.data.polygons[-1].use_smooth = obj.data.polygons[-2].use_smooth = False
    return obj


def disc(at, radius, height, mat, r=0, parent=None, n=96):
    p = [(radius, -height / 2), (radius, height / 2)]
    return bevel(lathe(at, p, mat, parent, n), r)


def line(points, mat, width=0.005, parent=None, cyclic=False):
    path = bpy.data.curves.new("Stroke", "CURVE")
    path.dimensions = "3D"
    path.bevel_resolution = 2
    path.bevel_depth = width
    spline = path.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for p, coord in zip(spline.points, points):
        p.co = (*coord, 1)
    spline.use_cyclic_u = cyclic
    return place(path, (0, 0, 0), parent, mat)


def sphere(at, radius, mat, parent=None, detail=24):
    profile = [
        (radius * sin(pi * i / detail), -radius * cos(pi * i / detail))
        for i in range(1, detail)
    ]
    return lathe(at, profile, mat, parent, detail * 2)


def text(value, at, size, mat, parent=None, align="CENTER", spacing=1, font=None):
    data = bpy.data.curves.new("Print", type="FONT")
    data.body = str(value)
    data.size = size
    data.space_character = spacing
    data.align_x, data.align_y = align, "CENTER"
    if font:
        data.font = font
    return place(data, at, parent, mat)


def typeface(path):
    return bpy.data.fonts.load(
        str(Path(__file__).resolve().parents[2] / "node_modules" / path)
    )


def point(obj, target, roll=0):
    direction = Vector(target) - obj.location
    q = direction.to_track_quat("-Z", "Y")
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = q @ Quaternion((0, 0, 1), roll)
    return direction.length


def softbox(at, aim, color, power, size, side=None):
    data = bpy.data.lights.new("Softbox", type="AREA")
    data.color = rgb(color)[:3]
    data.energy = power
    data.shape = "RECTANGLE" if side else "DISK"
    data.size = size
    if side:
        data.size_y = side
    lamp = place(data, at)
    point(lamp, aim)
    return lamp


def sky(color, power):
    bg = scene.world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = rgb(color)
    bg.inputs[1].default_value = power


scene.camera = camera = place(bpy.data.cameras.new("Lens"), (0, 0, 0))
camera.data.clip_start = 0.005


def frame(at, target, lens, shift=0, roll=0, aperture=0, focus=0, shift_y=0):
    camera.location = at
    distance = point(camera, target, roll)
    cam = camera.data
    cam.lens = lens
    cam.shift_x, cam.shift_y = shift, shift_y
    cam.dof.use_dof = aperture > 0
    cam.dof.aperture_fstop = max(0.01, aperture)
    cam.dof.aperture_blades = 8
    cam.dof.focus_distance = distance + focus
