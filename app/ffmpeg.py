"""Local-file-only FFmpeg operations for normalized previews and exports."""

import io
import json
import logging
import math
import subprocess
import tempfile
from collections.abc import Callable
from pathlib import Path

from PIL import Image

from .domain import FPS, MAX_SECONDS, MIN_FRAMES, EditError

Progress = Callable[[float, str], None]
FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg,flv"
VIDEO_INPUT = ["-protocol_whitelist", "file", "-format_whitelist", FORMATS]

logger = logging.getLogger(__name__)


def read_frame(path: Path, frame: int, *, scale: str | None = None) -> Image.Image:
    args = [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-threads",
        "2",
        "-ss",
        str(frame / FPS),
        "-i",
        path,
        "-an",
        "-frames:v",
        "1",
    ]
    if scale:
        args += ["-vf", scale]
    args += ["-pix_fmt", "rgb24", "-c:v", "ppm", "-f", "image2pipe", "-"]
    try:
        data = subprocess.check_output(args, timeout=20)
        with Image.open(io.BytesIO(data)) as image:
            return image.convert("RGB")
    except (OSError, subprocess.SubprocessError) as exc:
        raise EditError("无法读取所选镜头的画面，请检查视频并重新选择。") from exc


def probe(path: Path) -> dict:
    command = [
        "ffprobe",
        "-v",
        "error",
        *VIDEO_INPUT,
        "-of",
        "json",
        "-show_entries",
        "format=duration:stream=codec_type,width,height,duration,nb_frames:stream_disposition=attached_pic:stream_side_data=rotation",
        str(path),
    ]
    try:
        result = subprocess.run(command, capture_output=True, timeout=30, check=True)
        info = json.loads(result.stdout)
        video = next(
            s
            for s in info["streams"]
            if s["codec_type"] == "video" and not s.get("disposition", {}).get("attached_pic")
        )
        duration = float(video.get("duration") or info["format"]["duration"])
        w, h = video["width"], video["height"]
        if any(abs(d.get("rotation", 0)) % 180 == 90 for d in video.get("side_data_list", [])):
            w, h = h, w
        if not w or not h or not math.isfinite(duration):
            raise ValueError
    except (subprocess.SubprocessError, StopIteration, KeyError, ValueError, TypeError) as e:
        raise EditError("无法读取视频，请选择完整的 MP4、MOV、WebM、MKV 或 AVI 文件。") from e
    if duration < MIN_FRAMES / FPS or duration > MAX_SECONDS:
        raise EditError("单条视频时长需在 0.2 秒到 60 分钟之间。")
    return {
        "frames": int(video.get("nb_frames") or round(duration * FPS)),
        "duration": duration,
        "width": w,
        "height": h,
        "audio": any(s["codec_type"] == "audio" for s in info["streams"]),
    }


def encode(args: list, duration: float, progress: Callable[[float], None]):
    command = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-progress", "pipe:1", "-nostats", *args]
    with (
        tempfile.TemporaryFile() as errors,
        subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors, text=True) as proc,
    ):
        try:
            for line in proc.stdout:
                if line.startswith("out_time_us="):
                    us = line.strip().split("=")[1]
                    if us.isdigit():
                        progress(min(1.0, int(us) / 1_000_000 / duration))
            if proc.wait() != 0:
                errors.seek(0)
                logger.error("FFmpeg: %s", errors.read(1000).decode(errors="replace"))
                raise EditError("视频处理失败，请确认文件可播放并检查本机可用空间。")
        finally:
            if proc.poll() is None:
                proc.kill()


def preview(source: Path, folder: Path, progress: Progress) -> dict:
    meta = probe(source)
    width, height = (1280, 720) if meta["width"] >= meta["height"] else (720, 1280)
    # Convert to square pixels and constant frame rate for accurate browser seeks.
    scale = (
        f"scale='min({width},iw*sar)':'min({height},ih)':"
        "force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1"
    )
    target = folder / "preview.mp4"
    encode(
        [
            "-threads",
            "3",
            *VIDEO_INPUT,
            "-i",
            source,
            "-t",
            str(meta["duration"]),
            "-map",
            "0:V:0",
            "-map",
            "0:a:0?",
            "-vf",
            f"fps={FPS}:start_time=0,{scale}",
            "-map_metadata",
            "-1",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "21",
            "-g",
            "30",
            "-threads",
            "4",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            target,
        ],
        meta["duration"],
        lambda f: progress(f * 0.46, "准备预览"),
    )
    meta["frames"] = probe(target)["frames"]
    return meta
