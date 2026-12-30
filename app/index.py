"""Scene boundaries, time-addressed preview sheets, and reusable visual evidence."""

import itertools
import re
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

from .domain import FPS, EditError, Media
from .encoder import model
from .ffmpeg import Progress, preview, probe

# One sheet covers 50 s. The player fetches only the sheets it can display.
TILE = (192, 108)
STEP = FPS // 2
CUT = re.compile(rb"lavfi\.scd\.score: ([\d.]+), lavfi\.scd\.time: ([\d.]+)")


def _cuts(log: bytes, frames: int) -> list[int]:
    """Keep the stronger cut when a flash produces several adjacent detections."""
    candidates = [(round(float(t) * FPS), float(score)) for score, t in CUT.findall(log)]
    boundaries = [0]
    strength = 0.0
    for point, score in candidates:
        if min(point, frames - point) < STEP:
            continue
        if point - boundaries[-1] >= STEP:
            boundaries.append(point)
            strength = score
        elif score > strength:
            boundaries[-1] = point
            strength = score
    return [*boundaries, frames]


def _read(path: Path, vf: str, size: tuple[int, int], log):
    command = [
        "ffmpeg",
        "-hide_banner",
        "-nostdin",
        "-nostats",
        "-threads",
        "3",
        "-i",
        path,
        "-an",
        "-vf",
        vf,
        "-fps_mode",
        "passthrough",
        "-c:v",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-threads",
        "1",
        "-f",
        "rawvideo",
        "-",
    ]
    length = size[0] * size[1] * 3
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=log) as proc:
        try:
            while data := proc.stdout.read(length):
                if len(data) != length:
                    raise EditError("视频帧不完整，请更换文件。")
                yield data
            if proc.wait():
                raise EditError("无法提取视频画面，请检查原文件。")
        finally:
            if proc.poll() is None:
                proc.kill()


def _sheets(folder: Path, frames: int, progress: Progress) -> tuple[list[int], int]:
    w, h = TILE
    vf = (
        f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},"
        f"scdet=threshold=7,select='not(mod(n,{STEP}))'"
    )
    count = 0
    with tempfile.TemporaryFile() as log:
        for data in _read(folder / "preview.mp4", vf, TILE, log):
            idx = count % 100
            if idx == 0:
                sheet = Image.new("RGB", (w * 10, h * 10))
            tile = Image.frombytes("RGB", TILE, data)
            sheet.paste(tile, (idx % 10 * w, idx // 10 * h))
            count += 1
            if count % 100 == 0:
                sheet.save(folder / f"sheet-{count // 100 - 1}.jpg", quality=82)
            if idx % 10 == 0:
                progress(0.46 + 0.13 * count * STEP / frames, "识别切点")
        if count == 0:
            raise EditError("视频中没有可用画面。")
        if count % 100:
            sheet.save(folder / f"sheet-{count // 100}.jpg", quality=82)
        log.seek(0)
        return _cuts(log.read(), frames), count


def _sample_times(cuts: list[int]) -> list[int]:
    # Take the middle of each roughly one-second bin, on the 1/3 s decode grid.
    points = []
    for start, end in itertools.pairwise(cuts):
        bins = max(1, round((end - start) / FPS))
        first, last = (start + 9) // 10 * 10, (end - 1) // 10 * 10
        for j in range(bins):
            target = start + (j + 0.5) * (end - start) / bins
            points.append(min(last, max(first, round(target / 10) * 10)))
    return points


def _index(folder: Path, cuts: list[int], progress: Progress):
    times = _sample_times(cuts)
    wanted = set(times)
    features, batch = [], []
    vf = "select='not(mod(n,10))',scale=224:224:flags=bicubic"
    for i, data in enumerate(_read(folder / "preview.mp4", vf, (224, 224), subprocess.DEVNULL)):
        if i * 10 not in wanted:
            continue
        batch.append(np.frombuffer(data, np.uint8).reshape((224, 224, 3)))
        if len(batch) == 4 or i * 10 == times[-1]:
            features.append(model().images(batch))
            batch.clear()
            progress(0.59 + 0.40 * (i * 10 + 1) / cuts[-1], "分析画面语义")
    if not features or sum(len(v) for v in features) != len(times):
        raise EditError("可解码的视频帧数与时长不符，请检查视频是否损坏。")
    np.savez(folder / "index.npz", vectors=np.concatenate(features), times=times, cuts=cuts)


def ingest(folder: Path, media_id: str, name: str, digest: str, progress: Progress) -> Media:
    source = folder / "original"
    if source.exists():
        meta = preview(source, folder, progress)
    else:  # Bundled example reels already use the preview format.
        meta = probe(folder / "preview.mp4")
    cuts, count = _sheets(folder, meta["frames"], progress)
    _index(folder, cuts, progress)
    return Media(
        id=media_id,
        name=name,
        frames=meta["frames"],
        width=meta["width"],
        height=meta["height"],
        audio=meta["audio"],
        tiles=count,
        scenes=len(cuts) - 1,
        digest=digest,
    )
