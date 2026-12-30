"""Estimate a single crop for a shot, based on where masking obscures the requested subject."""

from pathlib import Path

import numpy as np
from PIL import Image

from .domain import Reframe
from .encoder import model
from .ffmpeg import read_frame

POSITIONS = np.rint(np.linspace(0, 100, 9))


def _regions(image: Image.Image, horizontal: bool) -> list[np.ndarray]:
    frame = np.asarray(image.resize((224, 224), Image.Resampling.BICUBIC))
    masked = []
    for position in POSITIONS:
        center = round(224 * position / 100)
        band = slice(max(0, center - 28), center + 28)
        test = frame.copy()
        if horizontal:
            test[:, band] = (123, 117, 104)
        else:
            test[band, :] = (123, 117, 104)
        masked.append(test)
    return [*masked, frame]


def suggest(folder: Path, request: Reframe) -> int:
    clip = request.clip
    target_w, target_h = map(int, request.ratio.split(":"))
    target = target_w / target_h
    points = [clip.start + int((clip.end - clip.start) * fraction) for fraction in (0.16, 0.50, 0.84)]
    frames = [read_frame(folder / clip.media / "preview.mp4", t) for t in points]
    aspect = frames[0].width / frames[0].height
    horizontal = aspect > target
    fraction = min(aspect / target, target / aspect)
    if fraction >= 0.999:
        return 50

    variants = [view for frame in frames for view in _regions(frame, horizontal)]
    vectors = np.concatenate([model().images(variants[i : i + 6]) for i in range(0, len(variants), 6)])
    scores = (model().text([request.subject]) @ vectors.T).reshape(len(points), -1)
    # Each row ends in the score of the unmasked frame. Prefer bands whose
    # removal consistently hurts relevance. Small fluctuations have less weight.
    loss = np.maximum(0, scores[:, -1:] - scores[:, :-1]).mean(axis=0)
    if not loss.any():
        return 50
    focal = np.average(POSITIONS, weights=loss**1.5)
    # A window cannot move beyond the source edges. CSS and FFmpeg both use
    # percentages of the leftover distance, not of the full source dimension.
    return round(float(np.clip((focal - fraction * 50) / (1 - fraction), 0, 100)))
