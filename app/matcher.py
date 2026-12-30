"""Select a rough cut from source footage, without using filenames or hand tags."""

import itertools
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.optimize import linear_sum_assignment

from .domain import Clip, EditError, Match, Media
from .encoder import model

# Heuristics for this particular Chinese CLIP checkpoint, not probabilities.
WEAK = 0.39
REUSE_COST = 0.045


@dataclass
class Window:
    media: str
    starts: np.ndarray
    length: int
    scores: np.ndarray


def _best_window(
    media: str, left: int, right: int, length: int, times: np.ndarray, scores: np.ndarray
) -> Window:
    """Score the whole interval, giving extra weight to its strongest observation."""
    length = min(length, right - left)
    starts = np.unique(np.clip(times - length // 2, left, right - length))
    if not len(starts):
        starts = np.array([left])
    # Interpolate coverage by splitting time halfway between consecutive samples.
    bounds = np.r_[left, (times[:-1] + times[1:]) // 2, right]
    weights = np.clip(bounds[None, :] - starts[:, None], 0, length)
    weights = np.diff(weights, axis=1) / length
    mean = scores @ weights.T
    peak = np.stack([scores[:, mask > 0].max(axis=1) for mask in weights], axis=1)
    combined = mean * 0.7 + peak * 0.3
    best = combined.argmax(axis=1)
    return Window(media, starts[best], length, combined[np.arange(len(scores)), best])


def _windows(media: Media, index: Path, queries: np.ndarray, length: int) -> list[Window]:
    with np.load(index, allow_pickle=False) as data:
        scores = queries @ data["vectors"].T
        times, cuts = data["times"], data["cuts"]
    windows = []
    # Long takes can satisfy several prompts. Partition inside the shot so that
    # assigning two different windows cannot accidentally duplicate frames.
    for left, right in itertools.pairwise(cuts.tolist()):
        slots = max(1, (right - left) // length)
        edges = np.linspace(left, right, slots + 1, dtype=int).tolist()
        for a, b in itertools.pairwise(edges):
            lo, hi = np.searchsorted(times, [a, b])
            if lo == hi:
                # A sub-second slot may fall between two sampled frames.
                continue
            windows.append(_best_window(media.id, a, b, length, times[lo:hi], scores[:, lo:hi]))
    return windows


def assign(quality: np.ndarray) -> list[int]:
    """Maximize total relevance. Permit reuse when other shots are much worse."""
    best = quality.argmax(axis=1)
    n, m = quality.shape
    # A private fallback for each prompt avoids forcing an unrelated shot into
    # the cut just to satisfy uniqueness, including when there is only one take.
    reserve = np.full((n, n), -np.inf)
    reserve[np.diag_indices(n)] = quality.max(axis=1) - REUSE_COST
    rows, chosen = linear_sum_assignment(np.column_stack((quality, reserve)), maximize=True)
    return [int(j if j < m else best[i]) for i, j in zip(rows, chosen, strict=True)]


def match(folder: Path, media: list[Media], request: Match) -> dict:
    eligible = [m for m in media if m.id not in request.excluded]
    if not eligible:
        raise EditError("请先导入视频，至少选择一条可用素材。")
    features = model().text(request.queries)
    windows = [
        w
        for item in eligible
        for w in _windows(item, folder / item.id / "index.npz", features, request.frames)
    ]
    if not windows:
        raise EditError("没有可用的画面，试试其他视频。")
    scores = np.stack([w.scores for w in windows], axis=1)
    quality = scores - 0.035 * (1 - np.array([w.length for w in windows]) / request.frames)
    selected = assign(quality)
    clips, alternatives = [], []

    def candidate(i: int, j: int, reused: bool = False) -> Clip:
        w = windows[j]
        start = int(w.starts[i])
        score = float(scores[i, j])
        warning = None
        if score < WEAK:
            warning = "weak"
        elif reused:
            warning = "reuse"
        elif w.length < request.frames:
            warning = "short"
        return Clip(
            media=w.media,
            start=start,
            end=start + w.length,
            query=request.queries[i],
            score=round(score, 4),
            warning=warning,
        )

    for i, chosen in enumerate(selected):
        clips.append(candidate(i, chosen, chosen in selected[:i]))
        order = np.argsort(-quality[i], kind="stable")
        alternatives.append([candidate(i, int(j)) for j in order[:12]])
    return {"clips": clips, "alternatives": alternatives}
