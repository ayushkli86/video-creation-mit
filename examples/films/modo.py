"""MODO 16. An imaginary performance sampler in glass, rubber and aluminium."""

from math import cos, exp, pi, sin

from stage import (
    box,
    disc,
    frame,
    lathe,
    line,
    mesh,
    place,
    point,
    sky,
    smooth,
    softbox,
    surface,
    text,
    typeface,
)

font = typeface("@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2")
mono = typeface("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2")
al = surface("Bead blasted silver", "c4c6c6", 0.39, 0.66, grain=0.28, scale=210)
edge = surface("Chrome", "bbbec0", 0.23, 0.95)
rubber = surface("Black elastomer", "262627", 0.6, grain=0.17, scale=120)
black = surface("Shadow", "070809", 0.66)
grey = surface("PBT", "333337", 0.42, grain=0.21, scale=170)
grey2 = surface("Slate", "54545a", 0.51, grain=0.17)
white = surface("Bone", "eeebe4", 0.36, grain=0.17)
ink = surface("Paint", "1a1b1c", 0.41)
tangerine = surface("Vermilion", "ff4807", 0.4, 0.06, grain=0.24)
on = surface("Backlight", (1, 0.081, 0.001, 1), glow=4)
display = surface("Polarised display", "101113", 0.2, 0.17, coat=0.23)
light = surface("LCD", "ffb37d", glow=3.6)
plinth = surface("Warm charcoal", "353538", 0.72, grain=0.22)
body = place(None, (0, 0, 0))

# Chamfered top plate over a dark seam, with rubber underside and recessed ports.
box((0, 0, -0.54), (100, 100, 0.15), plinth)
box((0, 0, -0.4), (3.45, 4.2, 0.13), rubber, 0.3, body, 0.05)
box((0, 0, -0.265), (3.78, 4.53, 0.24), al, 0.26, body, 0.065)
box((0, 0, -0.135), (3.737, 4.486, 0.06), black, 0.24, body, 0.019)
box((0, 0, -0.065), (3.78, 4.53, 0.13), al, 0.26, body, 0.035)
for x in [-1.63, 1.63]:
    for y in [-2.016, 2.016]:
        disc((x, y, 0.002), 0.05, 0.005, black, 0.001, body)
        disc((x, y, 0.006), 0.043, 0.013, edge, 0.005, body)
        disc((x, y, 0.013), 0.022, 0.004, ink, 0.001, body, 6)
for i in range(-9, 10):
    p = disc((i * 0.104, -2.265, -0.26), 0.029, 0.005, ink, 0, body, 24)
    p.rotation_euler.x = pi / 2


def label(value, x, y, size, color=ink, face=mono):
    return text(value, (x, y, 0.003), size, color, body, font=face)


# Three slanted gates are the device's mark, repeated on the screen and play key.
for i in range(3):
    key = box(
        (-1.4 + i * 0.092, 2, 0.002),
        (0.061, 0.167, 0.003),
        tangerine if i == 2 else ink,
        0,
        body,
    )
    key.rotation_euler.z = -0.3
label("MODO", -0.85, 2, 0.212, ink, font)
label("RHYTHM   /   16", 0.89, 2, 0.107)
label("PATTERN", -1.32, 0.922, 0.1)
label("A  /  04", -0.45, 0.922, 0.095)
label("TONE", 0.515, 0.922, 0.1)
label("LEVEL", 1.30, 0.922, 0.1)
box((-0.865, 1.46, 0.007), (1.546, 0.788, 0.025), black, 0.085, body, 0.01)
box((-0.865, 1.46, 0.024), (1.506, 0.748, 0.022), display, 0.073, body, 0.01)
text("120", (-1.25, 1.55, 0.038), 0.43, light, body, font=font)
text("BPM", (-0.765, 1.48, 0.038), 0.096, light, body, font=mono)
for k in range(16):
    box(
        (-1.514 + k * 0.0865, 1.22, 0.038),
        (0.056, 0.038, 0.003),
        light if k in [0, 4, 6, 10, 13] else grey2,
        0,
        body,
    )
meter = []
for k in range(12):
    bar = box((-0.642 + k * 0.04, 1.5, 0.038), (0.022, 0.34, 0.003), light, 0, body)
    meter.append(bar)


def dial(x, y, color):
    dial_body = place(None, (x, y, 0), body)
    disc((x, y, 0.008), 0.297, 0.02, black, 0.006, body)
    # Serrations are modelled in the silhouette, including the bevel.
    lathe(
        (0, 0, 0),
        [
            (0.24, 0.011),
            (0.26, 0.03),
            (0.26, 0.05),
            (0.273, 0.062),
            (0.273, 0.29),
            (0.266, 0.31),
            (0.254, 0.322),
            (0.226, 0.323),
        ],
        rubber,
        dial_body,
        288,
        lambda i, j, r: r - (0.014 if j in [3, 4, 5] and i % 4 < 2 else 0),
    )
    disc((0, 0, 0.324), 0.232, 0.012, grey, 0.006, dial_body)
    disc((0, 0, 0.33), 0.218, 0.006, ink, 0.002, dial_body)
    box((0, 0.167, 0.335), (0.026, 0.126, 0.006), color, 0.006, dial_body, 0.002)
    for i in range(35):
        a = (i / 34 - 0.5) * 1.48 * pi
        obj = box(
            (x + sin(a) * 0.341, y + cos(a) * 0.341, 0.002),
            (0.012, 0.069 if i % 4 == 1 else 0.034, 0.003),
            ink,
            0,
            body,
        )
        obj.rotation_euler.z = -a
    return dial_body


tone = dial(0.51, 1.46, tangerine)
level = dial(1.297, 1.46, white)
line([(-1.65, 0.785, 0.002), (1.65, 0.785, 0.002)], ink, 0.004, body)
pads, lamps = [], []
for k in range(16):
    row, col = divmod(k, 4)
    x, y = (col - 1.5) * 0.823, 0.45 - 0.56 * row
    box((x, y, 0.006), (0.798, 0.536, 0.022), black, 0.101, body, 0.008)
    pad = place(None, (x, y, 0.011), body)
    pads.append(pad)
    cap = (
        tangerine
        if k in (3, 11)
        else (white if k in (0, 4, 8, 12) else grey if row % 2 == 0 else grey2)
    )
    box((0, 0, 0.061), (0.753, 0.5, 0.135), cap, 0.085, pad, 0.046)
    text(
        f"{k + 1:02d}",
        (-0.198, -0.066, 0.13),
        0.141,
        white if cap in [grey, grey2] else ink,
        pad,
        font=font,
    )
    box((0.204, 0.106, 0.1295), (0.127, 0.043, 0.004), ink, 0.02, pad, 0)
    lamps.append(box((0.204, 0.106, 0.132), (0.101, 0.025, 0.004), on, 0.011, pad, 0))
for i, word in enumerate(["REC", "STOP", "LOOP", "PLAY"]):
    x = (i - 1.5) * 0.823
    box((x, -1.844, 0.006), (0.793, 0.372, 0.02), black, 0.16, body, 0.004)
    key = tangerine if i == 3 else ink
    box((x, -1.844, 0.062), (0.735, 0.333, 0.128), key, 0.15, body, 0.045)
    text(word, (x + 0.057, -1.844, 0.128), 0.10, white, body, font=font)
    p = (x - 0.191, -1.844, 0.128)
    if i == 3:
        mesh(
            "Play",
            [(-0.045, -0.06, 0), (0.061, 0, 0), (-0.045, 0.06, 0)],
            [(0, 1, 2)],
            white,
            p,
            body,
        )
    elif i == 1:
        box(p, (0.09, 0.09, 0.002), white, 0, body)
    else:
        disc(p, 0.048, 0.002, tangerine if not i else white, 0, body)
        if i:
            disc((p[0], p[1], 0.13), 0.033, 0.002, key, 0, body)

sky("c6d1ed", 0.21)
softbox((-4.3, -2.3, 6), (0, 0, 0), "fff3df", 735, 3.6, 5)
rim = softbox((2, 5.3, 3.9), (0, 0, 0), "d1ddff", 670, 2.2, 0.75)
softbox((5.5, -0.8, 1.8), (0, 0, 0), "ffd9b5", 155, 0.8, 3.6)


def shot(f):
    tone.rotation_euler.z = 1.77 - 3.25 * smooth((f - 3) / 42)
    level.rotation_euler.z = -0.6 + 0.42 * cos(f / 35)
    for i, bar in enumerate(meter):
        bar.scale.y = 0.17 + 0.81 * (
            0.5 + 0.5 * sin(i * 0.49 + f * 0.164) * cos(i + 0.087 * f)
        )
    for k, pad in enumerate(pads):
        hit = (f - 7.5 * k) % 120
        pad.location.z = 0.011 - 0.067 * exp(-(((hit - 1) / 1.7) ** 2))
        lamps[k].hide_render = hit > 13 and k not in (0, 5, 6, 11, 12, 14)
    rim.location.x = -0.3 + 3.4 * cos(f * 0.033)
    point(rim, (0, 0, 0))
    if f < 53:
        t = f / 53
        frame(
            (0.05 + 0.81 * t, -0.12 + 0.25 * t, 1.92),
            (0.50, 1.46, 0.25),
            64 + 14 * t,
            -0.106,
            -0.37 + t * 0.24,
            1.4,
            -0.015,
        )
    elif f < 105:
        t = (f - 53) / 52
        x = -0.45 + 1.26 * t
        frame(
            (x + 1.8, -2.3, 2.23),
            (x, -0.22 - t * 0.41, 0.115),
            57 + 8 * sin(t * pi),
            -0.081,
            0.37 - t * 0.19,
            1.0,
        )
    elif f < 150:
        t = (f - 105) / 45
        frame(
            (-1.8 + t * 1.1, 0.04, 2.95),
            (-1.04, 1.47, 0),
            43 + 4 * t,
            -0.132,
            -0.23,
            1.35,
        )
    else:
        t = (f - 150) / 89
        release = 1 - (1 - t) ** 4
        frame(
            (3.72 - 4.38 * release - 0.28 * t, -5.14 + 2.02 * t, 9.85),
            (0, 0, -0.08),
            41.75 - 4.65 * release - 2.02 * t,
            -0.129,
            0.064 - 0.05 * t,
        )


def insert(f):
    """Overhead insert for the match cut at 18 s. Frame the outer rim at 384 px."""
    t = f / 29
    shot(8 + f)
    tone.rotation_euler.z = 1.76 - 3.48 * t
    # The tiny offset from the z axis fixes the camera's up vector.
    frame(
        (0.51, 1.456, 2.935 + 0.022 * cos(t * pi)),
        (0.51, 1.46, 0.32),
        71,
        0,
        -0.12 + 0.12 * t,
        3.5,
    )
