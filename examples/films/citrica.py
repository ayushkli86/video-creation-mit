"""Cítrica. A fizzy blood-orange spot staged in a bright studio set."""

import subprocess
import tempfile
from math import atan2, cos, pi, sin
from pathlib import Path
from random import Random

import bpy
from stage import (
    box,
    disc,
    frame,
    lathe,
    line,
    mesh,
    place,
    point,
    scene,
    sky,
    smooth,
    softbox,
    sphere,
    surface,
    tau,
)

rand = Random(53)
scene.view_settings.exposure = -0.86
scene.view_settings.look = "AgX - High Contrast"
foil = surface("Spun alloy", "e5e6e6", 0.25, 0.92, grain=0.05)
rim = surface("Rolled edge", "efeeec", 0.16, 0.95)
ink = surface("Lid inset", "786655", 0.28, 0.85)
shell = surface("Printed alloy", "f0430a", 0.28, 0.23, coat=0.34, grain=0.048)
rind = surface("Citrus peel", "ff8710", 0.48, grain=1, scale=88)
flesh = surface("Flesh", "ff8116", 0.27, coat=0.29)
leaf = surface("Orange leaf", "3d791e", 0.38, coat=0.12, grain=0.27)
midrib = surface("Midrib", "9ea62a", 0.49)
water = surface("Dew", "fbffff", 0.08, 0.04)
water_bs = water.node_tree.nodes.get("Principled BSDF")
water_bs.inputs["Transmission Weight"].default_value = 0.95
water_bs.inputs["IOR"].default_value = 1.335


def image_map(mat, file, height=None):
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    pic = nodes.new("ShaderNodeTexImage")
    pic.image = bpy.data.images.load(str(file))
    pic.image.pack()
    pic.extension = "EXTEND"
    shader = nodes.get("Principled BSDF")
    links.new(pic.outputs["Color"], shader.inputs["Base Color"])
    if height:
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Distance"].default_value = height
        bump.inputs["Strength"].default_value = 0.47
        links.new(pic.outputs["Color"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], shader.inputs["Normal"])


with tempfile.TemporaryDirectory() as temp:
    subprocess.run(
        ["node", str(Path(__file__).with_name("label.js")), temp], check=True
    )
    image_map(shell, Path(temp) / "paper.png")
    image_map(flesh, Path(temp) / "pulp.png", 0.037)

hero = place(None, (0, 0, 0))
can = lathe(
    (0, 0, 0),
    [
        (0.834, -1.99),
        (0.846, -1.97),
        (0.895, -1.9),
        (0.96, -1.84),
        (0.988, -1.796),
        (1, -1.75),
        (1, 1.668),
        (0.991, 1.718),
        (0.97, 1.78),
        (0.903, 1.878),
        (0.881, 1.92),
        (0.866, 1.986),
        (0.838, 1.942),
    ],
    shell,
    hero,
    256,
)
uv = can.data.uv_layers.new()
for poly in can.data.polygons:
    if poly.loop_total != 4:
        continue
    coords = [can.data.vertices[i].co for i in poly.vertices]
    us = [(atan2(v.x, -v.y) / tau + 0.5) % 1 for v in coords]
    across = max(us) - min(us) > 0.5
    for i, u, v in zip(poly.loop_indices, us, coords):
        uv.data[i].uv = (u + 1 if across and u < 0.5 else u, 0.5 + v.z / 4)

lathe(
    (0, 0, 0),
    [(0.824, -2.046), (0.846, -2.035), (0.857, -2.016), (0.855, -2), (0.846, -1.975)],
    rim,
    hero,
    160,
)
lathe(
    (0, 0, 0),
    [
        (0.853, 1.98),
        (0.895, 1.996),
        (0.898, 2.055),
        (0.884, 2.073),
        (0.85, 2.08),
        (0.83, 2.07),
        (0.816, 2.048),
        (0.803, 1.976),
        (0.784, 1.952),
        (0.76, 1.953),
        (0.738, 1.976),
        (0.71, 2.003),
        (0.66, 2.01),
    ],
    foil,
    hero,
    192,
)


def ellipse(x, y, z, w, h, color, size, parent):
    line(
        [(x + w * sin(tau * i / 80), y + h * cos(tau * i / 80), z) for i in range(80)],
        color,
        size,
        parent,
        True,
    )


ellipse(0, -0.33, 2.012, 0.342, 0.241, ink, 0.007, hero)
ellipse(0, -0.33, 2.016, 0.32, 0.22, foil, 0.016, hero)
# The aperture grows from the pull ring at the first audible snap.
opening = disc((0, -0.33, 2.014), 1, 0.003, surface("Mouth", "221404", 0.42), 0, hero)
spume = []
for k in range(38):
    droplet = sphere((0, 0, 0), 0.024, water, hero, 7)
    spume.append(
        (
            droplet,
            rand.uniform(-1.3, 1.3),
            rand.uniform(-0.58, 0.48),
            rand.uniform(0.54, 2.08),
            rand.random(),
        )
    )
ellipse(0, 0, 2.016, 0.663, 0.663, foil, 0.01, hero)
tab = place(None, (0, 0, 2.038), hero)
ellipse(0, 0.287, 0.007, 0.206, 0.234, rim, 0.056, tab)
ellipse(0, 0.286, 0.051, 0.19, 0.228, foil, 0.014, tab)
box((0, 0.012, 0.002), (0.491, 0.33, 0.072), rim, 0.128, tab, 0.026)
box((0, 0.012, 0.037), (0.325, 0.158, 0.005), ink, 0.075, tab, 0.001)
disc((0, 0.038, 0.049), 0.085, 0.027, foil, 0.011, tab)
disc((0, 0.038, 0.065), 0.067, 0.009, rim, 0.004, tab)

# Linked geometry for hundreds of beads, with a handful of larger highlights.
bead = sphere((0, 0, 0), 1, water, detail=11)
bead.hide_render = True
occupied = []
for k in range(820):
    a = rand.uniform(-2.44, 2.44)
    z = rand.uniform(-1.72, 1.65)
    size = 0.006 + 0.061 * rand.random() ** 5
    if 0.34 < z < 1.19 and abs(a) < 1.02:
        size *= 0.48
    if any((a - u) ** 2 + (z - v) ** 2 < (r + size) ** 2 for u, v, r in occupied):
        continue
    occupied.append((a, z, size))
    obj = place(bead.data, (1.001 * sin(a), -1.001 * cos(a), z), hero)
    obj.rotation_euler.z = a
    obj.scale = (size, size * rand.uniform(0.52, 0.94), size * rand.uniform(0.89, 1.52))


def slice_of_orange():
    citrus = place(None, (0, 0, 0))
    lathe(
        (0, 0, 0),
        [
            (0.966, -0.12),
            (0.99, -0.109),
            (1, -0.081),
            (1, 0.081),
            (0.99, 0.109),
            (0.966, 0.12),
        ],
        rind,
        citrus,
        144,
    )
    for side in (-1, 1):
        cap = disc((0, 0, side * 0.12), 0.981, 0.018, flesh, 0.006, citrus, 144)
        mapping = cap.data.uv_layers.new()
        for loop in cap.data.loops:
            x, y, _ = cap.data.vertices[loop.vertex_index].co
            mapping.data[loop.index].uv = (0.5 + x / 2, 0.5 + y / 2)
    return citrus


def sprig():
    verts, faces, stroke = [], [], []
    for i in range(31):
        u = i / 30
        for j in range(11):
            v = (j - 5) / 5
            z = 0.28 * sin(u * pi) + 0.17 * v * v * sin(u * pi) + 0.18 * u * v
            pos = (u * 1.72, 0.419 * v * sin(u * pi) ** 0.86, z)
            verts.append(pos)
            if j == 5:
                stroke.append(pos)
            if i and j:
                k = len(verts) - 1
                faces.append((k - 12, k - 1, k, k - 11))
    obj = mesh("Leaf", verts, faces, leaf, rounded=True)
    line(stroke, midrib, 0.011, obj)
    return obj


a, b = slice_of_orange(), slice_of_orange()
l1, l2 = sprig(), sprig()
spray = []
for i in range(72):
    bubble = place(bead.data, (0, 0, 0))
    radius = 0.019 + 0.105 * rand.random() ** 3
    bubble.scale = (radius, radius, radius * rand.uniform(1, 1.4))
    spray.append(
        (
            bubble,
            rand.choice([-1, 1]) * rand.uniform(1.09, 3.2),
            rand.uniform(-1.28, 1.92),
            rand.uniform(-2.61, 2.5),
            rand.random(),
        )
    )

# A graduated paper sweep and warm reflected panels isolate the product.
back = surface("Clementine cyclorama", "ff9311", 0.74)
box((0, 6, 0), (44, 0.1, 80), back)
sky("fff7ec", 0.32)
softbox((-4.4, -4.7, 5.2), (0, 0, 0.25), "fff7eb", 690, 2.22, 6.8)
strip = softbox((4.3, 0, 3.5), (0, 0, 0), "fff9ef", 1081, 1.46, 6)
softbox((-1, 2, -2.72), (0, 5, -0.8), "ffefaf", 680, 3.9)
softbox((0.4, -5, 0.15), (0, 0, 0.4), "fff9e6", 138, 3.7)
softbox((-3.2, 1.82, -1.8), (0, 0, -0.2), "ffddb2", 664, 2, 3.8)


def shot(f):
    time = f / 240
    for bubble, x, y, z, speed in spray:
        cut = 150 if f >= 150 else 98 if f >= 98 else 45 if f >= 45 else 0
        t = (f - cut) / 90
        bubble.location = (
            x * (0.88 + t * 0.16),
            y,
            z + (1.3 + speed) * t - 1.63 * t**2,
        )
    strip.location.y = 1.21 - 2.64 * sin(f * 0.038)
    point(strip, (0, 0, 0))
    a.location, b.location = (-1.84, 0.25, -1.75), (1.69, 0.96, 0.83)
    a.rotation_euler = (1.23, 0.224 * time, -0.24)
    b.rotation_euler = (0.81, 0.12, -0.46)
    l1.location, l2.location = (-1.2, 0, -0.99), (1, 0.2, 0.515)
    l1.rotation_euler, l2.rotation_euler = (1.28, -0.17, 3.27), (1.1, -0.62, -0.08)
    tab.rotation_euler.x = 0.64 * smooth((f - 15) / 7) - 0.42 * smooth((f - 25) / 12)
    aperture = smooth((f - 19) / 5)
    opening.location.z = 2.014 if aperture else 1.8
    opening.scale = (
        0.307 * max(0.001, aperture) ** 0.55,
        0.211 * max(0.001, aperture),
        1,
    )
    opening.location.y = -0.119 - aperture * 0.211
    for drop, dx, dy, height, lag in spume:
        s = (f - 20 - 7 * lag) / 24
        if not 0 < s < 1:
            drop.location = (40, 35, -30)
            continue
        drop.location = (dx * s, -0.364 + dy * s, 2.061 + height * s * 2 - 1.78 * s * s)
        drop.scale = (1 - lag * 0.76,) * 3
    if f < 45:
        t = f / 45
        hero.rotation_euler = (0.112, 0.31 - 0.33 * t, -0.64 + 0.78 * t)
        frame(
            (0.3 - t, -3.1, 4.12),
            (0.354 - 0.53 * t, -0.1, 1.98),
            58 + 14 * t,
            -0.105,
            -0.17 - t * 0.1,
            1.54,
        )
    elif f < 98:
        t = (f - 45) / 53
        hero.rotation_euler = (0.016, -0.19, -0.22 + t * 0.5)
        b.location = (0.38 + 1.26 * t, -1.77, -0.29 + 1.49 * t - 0.87 * t**2)
        b.rotation_euler = (1.34 - t * 0.66, -1.24 * t, -0.51 + t * 0.46)
        l2.location = (1.19, -0.83, 0.91 + 0.45 * t)
        frame(
            (1.34 + 1.91 * t, -5.63, 1.3 - t),
            (0.54 + t, -1.25, 0.02),
            61 - 9 * t,
            -0.107,
            0.31 - 0.32 * t,
            1.38,
            -0.41 + 0.38 * t,
        )
    elif f < 150:
        t = (f - 98) / 52
        hero.rotation_euler = (0.04, -0.32 + 0.28 * t, -0.98 + 1.72 * smooth(t))
        frame(
            (-0.82 + t * 1.19, -5.4, 0.54),
            (-0.03, -1, 0.71),
            61 - 13 * t,
            -0.105,
            -0.15,
            2.07,
        )
    else:
        t = (f - 150) / 89
        release = 1 - (1 - t) ** 4
        hero.rotation_euler = (
            0.024 - t * 0.1,
            0.34 - 0.65 * release + 0.11 * t,
            -0.85 + 1.28 * release - 0.46 * t,
        )
        a.location = (-1.45 - 0.21 * t, -1.47, -1.34 + 1.28 * t - 1.4 * t**2)
        b.location = (1.33 + 0.48 * t, 1.24, 1.1 + 1.15 * t - 1.41 * t**2)
        a.rotation_euler = (0.45 + 0.62 * t, 0.52 - t * 1.33, 0.45)
        b.rotation_euler = (1.46 - 0.38 * t, t * 1.47, -0.57)
        l2.location = (1.13, -0.15, -0.4 + 0.45 * t)
        l1.location = (-1.07, 0.66, 0.84 - 0.51 * t)
        l1.rotation_euler = (1.1, -0.57 - 0.38 * t, 3.41)
        frame(
            (0.85 - 1.34 * t, -9.83, 0.5 - 0.7 * t),
            (0, 0, 0.04),
            50.8 - 13.95 * release + 1.69 * t,
            -0.115,
            0.052 * sin(t * pi),
        )


def insert(f):
    """Face-on hero slice, spinning around the exact axis of the next record."""
    t = f / 29
    shot(152 + f)
    scene.view_settings.exposure = -1.32
    hero.location = (18, 12, 0)
    a.location = (-12, 12, 0)
    b.location = (0, 0, 0)
    b.rotation_euler = (pi / 2 - 0.045 * sin(pi * t), 0.61 + 3.8 * t, 0)
    for i, (drop, dx, dy, height, lag) in enumerate(spume):
        angle = i * 2.4 - 0.54 * t
        u = t + 0.79 - 0.77 * lag
        r = 1.059 + (0.34 + 0.71 * abs(dy)) * u * u
        drop.location = (r * sin(angle), dy + 0.1, r * cos(angle) - 0.29 * t * t)
        drop.scale = (1.3 - lag,) * 3
    l1.location = (-0.78 - 0.28 * t, 0.45, -0.71)
    l1.rotation_euler = (1.43, -0.7 + 0.25 * t, 3.3)
    l2.location = (0.44 + 0.21 * t, 0.46, 0.67)
    l2.rotation_euler = (1.37, -0.68 - 0.18 * t, 0.1)
    strip.location.y = 1.72 - 2.45 * t
    point(strip, (0, 0, 0))
    frame((0, -7.43, 0), (0, 0, 0), 53.1, 0, 0, 1.76, -0.12)
