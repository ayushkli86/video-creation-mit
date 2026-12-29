"""Casa Sal. A coastal courtyard built around light and the sound of water."""

from math import cos, pi, sin
from random import Random

import bpy
from stage import (
    bevel,
    box,
    disc,
    frame,
    lathe,
    line,
    mesh,
    place,
    point,
    rgb,
    scene,
    sky,
    smooth,
    surface,
    tau,
)

rand = Random(21)
scene.view_settings.exposure = -0.27
white = surface("Limewash", "f1d8b8", 0.86, grain=0.68, scale=69)
sunbleach = surface("Chalk", "fff0cc", 0.85, grain=0.67, scale=95)
peach = surface("Pozzolana", "d68a5c", 0.86, grain=0.65, scale=82)
terracotta = surface("Red clay", "b6562f", 0.79, grain=0.46, scale=104)
tile = surface("Limestone", "dfb992", 0.72, grain=0.77, scale=59)
oak = surface("Oiled oak", "864b22", 0.45, coat=0.1, grain=0.46, scale=128)
linen = surface("Linen", "fff3dc", 0.88, grain=0.66, scale=158)
stripe = surface("Woven trim", "763821", 0.8)
bronze = surface("Aged brass", "c08a4d", 0.39, 0.87)
shade = surface("Interior", "432820", 0.88)


def arcade(at, width, height, radius, spring, depth, mat, angle=0):
    """Use a real barrel opening so jambs, reveals and shadows line up in motion."""
    arch = place(None, at)
    arch.rotation_euler.z = angle
    pts = [(-width / 2, 0), (-radius, 0)]
    pts += [
        (-radius * cos(pi * k / 56), spring + radius * sin(pi * k / 56))
        for k in range(57)
    ]
    pts += [(radius, 0), (width / 2, 0), (width / 2, height), (-width / 2, height)]
    n = len(pts)
    verts = [(x, y, z) for y in (-depth / 2, depth / 2) for x, z in pts]
    faces = [list(range(n)), list(reversed(range(n, 2 * n)))]
    faces += [(k, k + n, (k + 1) % n + n, (k + 1) % n) for k in range(n)]
    bevel(mesh("Vault", verts, faces, mat, parent=arch), 0.032)
    return arch


# View to the sea through the main loggia and a lower, shaded veranda.
for i, c in enumerate([-3.8, 0, 3.8]):
    arcade((c, 4.25, 0), 3.8, 5.38, 1.52, 2.45, 0.79, white)
box((0, 4.25, 5.43), (11.52, 0.9, 0.145), sunbleach, 0.036)
box((-5.46, 1.05, 2.98), (0.57, 14, 6), peach, 0.027)
box((5.64, 0.1, 1.15), (0.48, 9.5, 2.34), sunbleach, 0.031)
box((4.58, 2.72, 4.95), (2.47, 3.8, 1.53), white, 0.07)
arcade((3.62, 1.41, 0), 5.63, 4.37, 1.23, 2.1, 0.51, peach, pi / 2)
for k in range(5):
    box((-3.9, -0.42 + 1.13 * k, 3.79), (2.82, 0.155, 0.218), oak, 0.018)
box((-3.9, 1.65, 3.98), (2.86, 5.02, 0.188), sunbleach, 0.031)
for k in [-0.42, 3.74]:
    box((-2.64, k, 1.835), (0.265, 0.265, 3.69), oak, 0.014)

for x in [-3.7, 3.7]:
    box((x, 0.15, -0.31), (4.38, 15, 0.586), tile, 0.013)
    for k in range(15):
        box((x, -6.86 + k, -0.041), (4.377, 0.996, 0.084), tile, 0.008)
box((0, 5.1, -0.21), (3.15, 5.46, 0.42), tile, 0.016)
box((0, 2.419, 0.018), (3.09, 0.208, 0.066), sunbleach, 0.012)
for x in (-1.516, 1.516):
    box((x, -1.99, 0.01), (0.135, 8.86, 0.081), sunbleach, 0.011)
for k in range(4):
    box((0, 2.27 - 0.31 * k, -0.161 - 0.163 * k), (3.1, 0.388, 0.17), tile, 0.018)
box(
    (0, 0.04, -0.849),
    (4.34, 15, 0.12),
    surface("Pool floor", "67cdbf", 0.68, grain=0.53),
    0.01,
)
for k in range(7):
    box(
        (4.58, -1.48 + k * 0.36, 0.116 * (k + 1)),
        (1.69, 0.36, 0.232 * (k + 1)),
        white,
        0.012,
    )


def stucco(mat, dark, light, density=1.1):
    tree = mat.node_tree
    tex = tree.nodes.new("ShaderNodeTexNoise")
    tex.inputs["Scale"].default_value = density
    tex.inputs["Detail"].default_value = 5
    scale = tree.nodes.new("ShaderNodeTexCoord")
    tree.links.new(scale.outputs["Object"], tex.inputs[0])
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color, ramp.color_ramp.elements[1].color = (
        rgb(dark),
        rgb(light),
    )
    tree.links.new(tex.outputs["Fac"], ramp.inputs["Fac"])
    tree.links.new(
        ramp.outputs[0], tree.nodes.get("Principled BSDF").inputs["Base Color"]
    )


stucco(white, "cda882", "fff0da", 2)
stucco(tile, "b08c67", "ffe3c3", 3)
stucco(peach, "b86645", "efa577", 2.7)
stucco(terracotta, "7a371c", "f98456", 2.1)

# Translucent water over steps. Two independent travelling ripple fields shape
# highlights and break up the reflection while the camera crosses the pool.
surface_water = surface("Pool", "288f92", 0.074, 0.1, coat=0.35)
shader = surface_water.node_tree.nodes["Principled BSDF"]
shader.inputs["IOR"].default_value = 1.335
shader.inputs["Transmission Weight"].default_value = 0.46
surface_water.node_tree.nodes.get("Principled BSDF").inputs[
    "Coat Roughness"
].default_value = 0.075
ripples = []
previous = None
for density, amount in [(1.57, 0.2), (5.4, 0.115)]:
    tree = surface_water.node_tree
    tex = tree.nodes.new("ShaderNodeTexNoise")
    tex.noise_dimensions = "4D"
    tex.inputs["Scale"].default_value = density
    tex.inputs["Detail"].default_value = 1.6
    scale = tree.nodes.new("ShaderNodeTexCoord")
    tree.links.new(scale.outputs["Object"], tex.inputs["Vector"])
    bump = tree.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = amount
    bump.inputs["Distance"].default_value = 0.109
    tree.links.new(tex.outputs["Fac"], bump.inputs["Height"])
    if previous is not None:
        tree.links.new(previous.outputs["Normal"], bump.inputs["Normal"])
    ripples.append(tex.inputs["W"])
    previous = bump
tree.links.new(previous.outputs["Normal"], shader.inputs["Normal"])
tree.links.new(previous.outputs["Normal"], shader.inputs["Coat Normal"])
box((0, -2.44, -0.116), (3.08, 9.91, 0.062), surface_water)
# Water beyond the wall and a distant island, bathed in atmospheric haze.
sea = surface("Open sea", "3f94af", 0.286, 0.1, glow=0.21, grain=0.72, scale=1.38)
box((0, 170, -2.15), (440, 340, 1), sea)
for j in range(3):
    verts, faces = [], []
    for k in range(241):
        x = (k - 120) * 0.79
        h = max(
            0,
            0.339 * sin(x * 0.109 + j * 2.82)
            + 0.309 * sin(x * 0.316)
            + 0.125 * sin(x * 0.7)
            + 0.162 * rand.random()
            + 0.33,
        ) * (2.36 + j * 1.17)
        y = 55 + j * 11
        verts.extend([(x, y, -2), (x, y, h - 1.29)])
        if k:
            i = k * 2
            faces.append((i - 2, i, i + 1, i - 1))
    haze = surface("Haze", ["526c7e", "738b9b", "8ca5b1"][j], 1, glow=0.34)
    ridge = mesh("Headland", verts, faces, haze)
    ridge.visible_shadow = False

# A small yacht supplies a point of scale beyond the infinity edge.
boat = place(None, (0, 27, -1.65))
mesh(
    "Hull",
    [(-0.861, 0, 0.195), (-0.46, 0, 0), (0.624, 0, 0), (0.867, 0, 0.195)],
    [(0, 1, 2, 3)],
    oak,
    parent=boat,
)
mesh(
    "Canvas",
    [
        (-0.688, 0, 0.296),
        (0, 0, 0.316),
        (0, 0, 1.857),
        (0.063, 0, 0.338),
        (0.714, 0, 0.339),
        (0.063, 0, 1.522),
    ],
    [(0, 1, 2), (3, 4, 5)],
    linen,
    parent=boat,
)
line([(0, 0, 0.186), (0, 0, 1.912)], oak, 0.018, boat)

# Low platform with a linen seat, a cushion and a rolled striped towel.
for x, y in [(-2.01, -0.31), (-2.06, 2.52)]:
    for side in (-1, 1):
        for end in (-1, 1):
            box(
                (x + side * 0.359, y + end * 0.86, 0.119),
                (0.067, 0.071, 0.238),
                oak,
                0.01,
            )
    box((x, y, 0.238), (0.923, 1.982, 0.101), oak, 0.034)
    box((x, y, 0.35), (0.916, 1.976, 0.163), linen, 0.073)
    pillow = box((x, y + 0.661, 0.513), (0.772, 0.558, 0.196), linen, 0.095)
    pillow.rotation_euler.x = 0.18
    pillow.rotation_euler.z = -0.081
    towel = disc((x, y - 0.628, 0.532), 0.102, 0.677, stripe, 0.022)
    towel.rotation_euler.y = pi / 2
    for gap in (-0.272, -0.214, -0.16, 0.16, 0.214, 0.272):
        band = disc((x + gap, y - 0.628, 0.532), 0.103, 0.023, linen)
        band.rotation_euler.y = pi / 2


def vase(x, y, r, h, clay, handles):
    lathe(
        (x, y, 0),
        [
            (r * a, h * b)
            for a, b in [
                (0.57, 0),
                (0.65, 0.025),
                (0.85, 0.114),
                (0.97, 0.243),
                (1, 0.41),
                (0.96, 0.55),
                (0.83, 0.67),
                (0.485, 0.824),
                (0.38, 0.867),
                (0.374, 0.953),
                (0.454, 0.958),
                (0.463, 0.99),
                (0.428, 1),
                (0.319, 1),
                (0.304, 0.954),
                (0.29, 0.878),
                (0.45, 0.815),
                (0.66, 0.72),
                (0.81, 0.59),
                (0.88, 0.407),
                (0.781, 0.259),
                (0.39, 0.097),
            ]
        ],
        clay,
        n=112,
    )
    if handles:
        if clay == terracotta:
            for a, b in (
                (0.999, 0.406),
                (0.994, 0.448),
                (0.985, 0.488),
                (0.975, 0.526),
            ):
                line(
                    [
                        (
                            x + (a + 0.003) * r * cos(k * tau / 160),
                            y + (a + 0.003) * r * sin(k * tau / 160),
                            (b + 0.0013 * sin(k * 0.33)) * h,
                        )
                        for k in range(160)
                    ],
                    linen,
                    0.0052,
                    cyclic=True,
                )
        for side in [-1, 1]:
            pts = []
            for k in range(43):
                u = k / 42
                pts.append(
                    (
                        x + side * r * (0.387 + 0.443 * u + 0.531 * sin(u * pi)),
                        y,
                        h * (0.925 - 0.27 * u + 0.025 * sin(u * tau)),
                    )
                )
            line(pts, clay, r * 0.084)
    disc((x, y, h * 0.56), r * 0.78, 0.01, shade)


vase(2.07, 2.86, 0.385, 1.18, terracotta, True)
vase(2.53, 2.45, 0.256, 0.58, sunbleach, False)
vase(2.45, -0.46, 0.456, 0.84, terracotta, False)
vase(-2.59, 3.28, 0.425, 1.17, white, True)
vase(1.86, -1.087, 0.228, 0.42, white, True)
leaves = [
    surface("Olive", col, 0.57) for col in ["294428", "52662b", "7c813b", "444c25"]
]


def palm(pos, size, count=13):
    pivot = place(None, pos)
    for k in range(count):
        branch = place(None, (0, 0, 0), pivot)
        branch.rotation_euler.z = tau * k / count + rand.uniform(-0.144, 0.144)
        length, height = (
            size * rand.uniform(0.68, 1.064),
            size * rand.uniform(0.38, 1.17),
        )
        angle = rand.uniform(0.39, 1.08)
        verts, faces, shaft = [], [], []
        for i in range(35):
            t = i / 34
            x, z = (
                t * t * length * 0.82 + t * 0.18 * length,
                height * (1.87 * t - angle * t * t),
            )
            shaft.append((x, 0, z))
            if i < 6:
                continue
            for side in (-1, 1):
                reach = (0.224 + rand.random() * 0.113) * length * sin(t * pi) ** 0.68
                width = 0.015 * length
                tip = rand.uniform(0.25, 0.6)
                for j in range(10):
                    u = j / 9
                    for sign in (-1, 1):
                        verts.append(
                            (
                                x + (u * reach * tip) + sign * (1 - u**3) * width,
                                side * u * reach,
                                z
                                + reach * (0.32 * u - u * u * 0.82)
                                + u * width * sign,
                            )
                        )
                    if j:
                        n = len(verts)
                        faces.append((n - 4, n - 3, n - 1, n - 2))
        mesh("Frond", verts, faces, rand.choice(leaves), parent=branch, rounded=True)
        line(shaft, leaves[1], 0.005 * length, branch)
    return pivot


plant = palm((2.45, -0.46, 0.74), 1.08, 14)
palm((-2.59, 3.28, 1.07), 1.46, 11)
# Fronds above the courtyard cast dappled shadows on the terrace.
canopy = palm((5.38, -3.09, 3.75), 3.37, 17)
trunk = surface("Palm bark", "68441e", 0.8, grain=0.83, scale=12)
for x, y, h in [(-3.64, 5.79, 3.1), (4.11, 6.46, 2.98)]:
    lathe(
        (x, y, 0),
        [(0.19 - 0.052 * j / 94 + j % 2 * 0.013, h * j / 94) for j in range(95)],
        trunk,
        n=28,
    )
    palm((x, y, h), 2.52, 19)
for k in range(3):
    cable = 2.93 - k * 0.243
    x, y = -3.358 - k * 0.17, 0.706 + k * 0.49
    line([(x, y, 3.96), (x, y, cable)], shade, 0.008)
    lathe(
        (x, y, cable),
        [(0.28, -0.264), (0.268, -0.13), (0.23, -0.04), (0.15, 0.076), (0.061, 0.128)],
        bronze,
    )

# A cascade of bougainvillea softens one edge of the colonnade.
bracts = [surface("Petal", c, 0.76) for c in ("c61b47", "ed3e61", "f27083")]
groups = [([], []) for _ in range(7)]
for i in range(34):
    x = 1.65 + rand.uniform(-1.09, 1.66)
    y = 3.64 + rand.uniform(-0.14, 0.051)
    length = max(0.26, rand.uniform(0.49, 2.84) - abs(1.9 - x) * 0.81)
    stem = []
    for k in range(23):
        t = k / 22
        origin = (
            x + 0.128 * sin(11 * t + x * 3),
            y + 0.074 * cos(t * 11),
            5.76 - length * t,
        )
        stem.append(origin)
        flower = rand.random() < 0.4
        for j in range(7 if flower else 4):
            verts, faces = groups[rand.randrange(4, 7) if flower else rand.randrange(4)]
            angle = j * 2.4 + rand.random()
            r = rand.uniform(0.028, 0.092) * (1 if flower else 1.6)
            a, b, c = origin
            dx, dz = cos(angle) * r, sin(angle) * r
            dy = rand.uniform(-0.85, 0.27) * r
            n = len(verts)
            verts.extend(
                [
                    (a, b, c),
                    (
                        a + 0.49 * dx - 0.32 * dz,
                        b + dy * 0.64,
                        c + 0.49 * dz + 0.32 * dx,
                    ),
                    (a + dx, b + dy, c + dz),
                    (
                        a + 0.49 * dx + 0.29 * dz,
                        b + dy * 0.26,
                        c + 0.49 * dz - 0.29 * dx,
                    ),
                    (a + 0.42 * dx, b + 0.012, c + 0.41 * dz),
                ]
            )
            for q in range(4):
                faces.append((n + q, n + (q + 1) % 4, n + 4))
    line(stem, leaves[0], 0.005)
for (verts, faces), mat in zip(groups, leaves + bracts):
    mesh("Bougainvillea", verts, faces, mat)

# The horizon is warm and the zenith is cool. Geometry receives real sun.
sky("cee3fb", 0.94)
tree = scene.world.node_tree
coord = tree.nodes.new("ShaderNodeTexCoord")
split = tree.nodes.new("ShaderNodeSeparateXYZ")
ramp = tree.nodes.new("ShaderNodeValToRGB")
ramp.color_ramp.elements[0].color = rgb("fffcec")
ramp.color_ramp.elements[1].color = rgb("649ccb")
ramp.color_ramp.elements[1].position = 0.615
ramp.color_ramp.elements.new(0.166).color = rgb("98c7dd")
tree.links.new(coord.outputs["Generated"], split.inputs[0])
tree.links.new(split.outputs["Z"], ramp.inputs["Fac"])
tree.links.new(ramp.outputs[0], tree.nodes["Background"].inputs[0])
sun = place(bpy.data.lights.new("Morning", type="SUN"), (-4.15, -7.91, 8.43))
sun.data.energy = 4.86
sun.data.angle = 0.029
sun.data.color = rgb("ffe1bc")[:3]
point(sun, (0, 0, 0))


def shot(f):
    boat.location.x = -0.87 + 0.012 * f
    for i, w in enumerate(ripples):
        w.default_value = (0.27 + 0.047 * i) * f / 30
    plant.rotation_euler.y = 0.029 * sin(f * 0.045)
    canopy.rotation_euler.x = 0.069 * sin(f * 0.041)
    if f < 63:
        t = f / 63
        frame(
            (0.11 + 0.45 * t, -5.53 + t * 1.25, 1.09 + t * 0.26),
            (0, 4.22, 1.86),
            30.5,
            -0.029,
        )
    elif f < 117:
        t = (f - 63) / 54
        frame(
            (0.75 + 0.365 * t, -0.65 + t * 0.95, 0.367 + 0.113 * t),
            (1.895, 2.87, 0.52 + 0.101 * t),
            46,
            -0.074,
            0,
            1.16,
        )
    elif f < 168:
        t = (f - 117) / 51
        frame(
            (-1.07 + 0.532 * t, 1.53 + 0.41 * t, 0.43 + 0.11 * t),
            (-0.162, 4.46, 3.07 + t * 0.29),
            39.2,
        )
    else:
        t = (f - 168) / 71
        frame(
            (1.077 - 0.557 * t, -4.97 + 1.09 * t, 2.51 - 0.51 * t),
            (-0.125, 3.787, 1.77),
            25.9 + 0.55 * smooth(t),
        )
