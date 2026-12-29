"""Rebuild one of the original CG plates locally using Blender 5 and FFmpeg.
blender -b --factory-startup --python-exit-code 1 -P examples/films/shoot.py -- modo /tmp/shots 0,28,149,239 640 6
Use 'all' for the 240-frame film or 30-frame insert. No external files or Blender add-ons required.
"""

import importlib
import os
import subprocess
import sys
import time
from pathlib import Path

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
film, directory, selection, edge, samples = sys.argv[sys.argv.index("--") + 1 :]
inserts = {"dial": "modo", "orange": "citrica"}
if film not in ("modo", "citrica", "patio", *inserts):
    raise ValueError("Choose modo, citrica, patio, dial or orange.")
out = Path(directory).resolve()
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
devices = ("OPTIX", "METAL", "HIP", "ONEAPI", "CUDA")
for device in () if os.environ.get("VC_CPU") else devices:
    try:
        prefs.compute_device_type = device
        prefs.get_devices()
        if not any(d.type == device for d in prefs.devices):
            continue
        for d in prefs.devices:
            d.use = d.type == device
        scene.cycles.device = "GPU"
        break
    except (TypeError, RuntimeError):
        continue
scene.render.resolution_x = scene.render.resolution_y = int(edge)
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.compression = 7
scene.render.fps = 30
scene.render.use_persistent_data = True
scene.cycles.samples = int(samples)
scene.cycles.max_bounces = 5
scene.cycles.diffuse_bounces = 2
scene.cycles.glossy_bounces = 3
scene.cycles.transmission_bounces = 4
scene.cycles.sample_clamp_indirect = 4
scene.cycles.use_denoising = True
scene.cycles.denoiser = "OPENIMAGEDENOISE"
scene.cycles.use_adaptive_sampling = int(samples) >= 12
scene.cycles.adaptive_min_samples = 5
scene.cycles.adaptive_threshold = 0.042
scene.cycles.seed = 13
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Stage")
scene.world.use_nodes = True
movie = importlib.import_module(inserts.get(film, film))
compose = movie.insert if film in inserts else movie.shot
encoding = selection == "all"
frames = (
    range(30 if film in inserts else 240)
    if encoding
    else [int(f) for f in selection.split(",")]
)
encoder = None
if encoding:
    encoder = subprocess.Popen(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "image2pipe",
            "-vcodec",
            "png",
            "-framerate",
            "30",
            "-i",
            "-",
            "-vf",
            "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
            "-colorspace",
            "bt709",
            "-color_trc",
            "bt709",
            "-color_primaries",
            "bt709",
            "-an",
            "-c:v",
            "libx264",
            "-threads",
            "4",
            "-preset",
            "medium",
            "-crf",
            "15",
            "-g",
            "30",
            "-movflags",
            "+faststart",
            "-y",
            str(out / (film + ".part.mp4")),
        ],
        stdin=subprocess.PIPE,
    )
begin = time.time()
try:
    for frame in frames:
        compose(frame)
        still = out / (film + ".png" if encoding else f"{frame:03d}.png")
        scene.render.filepath = str(still)
        bpy.ops.render.render(write_still=True)
        if encoder:
            encoder.stdin.write(still.read_bytes())
            still.unlink()
        print(
            f"Shot {film} {frame:03d}, {time.time() - begin:.1f}s elapsed", flush=True
        )
finally:
    if encoder:
        encoder.stdin.close()
        if encoder.wait() != 0:
            raise RuntimeError("FFmpeg did not finish")
if encoding:
    (out / (film + ".part.mp4")).replace(out / (film + ".mp4"))
