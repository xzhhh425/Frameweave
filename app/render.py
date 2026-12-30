"""Render one source at a time with bounded decoder count. Preserve frame timing."""

import tempfile
from pathlib import Path

from .domain import FPS, EditError, Export, Media
from .ffmpeg import VIDEO_INPUT, Progress, encode, probe
from .store import SAMPLES

TRACK = SAMPLES / "coastline.mp3"


def _segment(
    source: Path,
    dest: Path,
    start: int,
    frames: int,
    size: tuple[int, int],
    sound: bool,
    report,
    *,
    crop_x: int = 50,
    crop_y: int = 50,
):
    duration = frames / FPS
    width, height = size
    # Seeking directly to an in-point between source frames drops the earlier
    # frame used by the preview. Decode a short lead-in on the same 30 fps grid.
    seek = max(0, (start - 6) // FPS)
    lead = start - seek * FPS
    args = [
        "-threads",
        "3",
        *VIDEO_INPUT,
        "-ss",
        str(seek),
        "-t",
        str((lead + frames) / FPS + 0.2),
        "-i",
        source,
    ]
    if not sound:
        args += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
    vf = (
        f"fps={FPS}:start_time=0,tpad=stop_mode=clone:stop_duration=1,"
        f"trim=start_frame={lead}:end_frame={lead + frames},setpts=PTS-STARTPTS,"
        f"scale={width}:{height}:force_original_aspect_ratio=increase:"
        f"force_divisible_by=2:reset_sar=1,"
        f"crop={width}:{height}:(iw-ow)*{crop_x}/100:(ih-oh)*{crop_y}/100,format=yuv420p"
    )
    samples = 48000 // FPS
    af = (
        f"aresample=48000:async=1:first_pts=0,apad,"
        f"atrim=start_sample={lead * samples}:end_sample={(lead + frames) * samples},"
        "asetpts=N/SR/TB"
    )
    args += [
        "-map",
        "0:V:0",
        "-map",
        "0:a:0" if sound else "1:a:0",
        "-vf",
        vf,
        "-af",
        af,
        "-c:v",
        "libx264",
        "-crf",
        "18",
        "-threads",
        "4",
        "-preset",
        "veryfast",
        "-video_track_timescale",
        "30000",
        "-c:a",
        "pcm_s16le",
        "-ac",
        "2",
        "-map_metadata",
        "-1",
        dest,
    ]
    encode(args, duration, report)


def render(
    folder: Path, media: list[Media], request: Export, output: Path, tmp: Path, progress: Progress
):
    doc = request.doc
    doc.check(media)
    if not doc.clips:
        raise EditError("请先添加镜头。")
    small, large = request.resolution, round(request.resolution * 16 / 9)
    size = {"16:9": (large, small), "1:1": (small, small), "9:16": (small, large)}[doc.ratio]
    with tempfile.TemporaryDirectory(dir=tmp, prefix="task-") as d:
        work = Path(d)
        parts = []
        completed = 0
        audio_ids = {m.id for m in media if m.audio and doc.original}
        for i, clip in enumerate(doc.clips):
            label = f"导出镜头 {i + 1} / {len(doc.clips)}"
            frames = clip.end - clip.start

            def report(fraction: float, base=completed, count=frames, title=label):
                progress(0.94 * (base + fraction * count) / doc.frames, title)

            report(0)
            original = folder / clip.media / "original"
            path = original if original.exists() else original.with_name("preview.mp4")
            part = work / f"{i:03}.mov"
            _segment(
                path,
                part,
                clip.start,
                frames,
                size,
                clip.media in audio_ids,
                report,
                crop_x=clip.crop_x,
                crop_y=clip.crop_y,
            )
            parts.append(f"file '{part.name}'\n")
            completed += frames
        manifest = work / "clips.txt"
        manifest.write_text("".join(parts))
        total = doc.frames / FPS
        args = ["-f", "concat", "-safe", "1", "-i", manifest]
        if doc.music:
            args += ["-stream_loop", "-1", "-i", TRACK]
            fade = min(0.8, total / 4)
            mix = (
                f"[0:a]volume={doc.original / 100}[src];"
                f"[1:a]volume={doc.music / 100},afade=t=out:st={total - fade}:d={fade}[bg];"
                "[src][bg]amix=inputs=2:duration=first:normalize=0,"
                "alimiter=limit=0.97:level=0:latency=1[out]"
            )
            args += ["-filter_complex", mix, "-map", "0:v:0", "-map", "[out]"]
        else:
            args += ["-map", "0:v:0"]
            if any(c.media in audio_ids for c in doc.clips):
                args += ["-map", "0:a:0", "-af", f"volume={doc.original / 100}"]
        final = work / "output.mp4"
        args += [
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-movflags",
            "+faststart",
            "-map_metadata",
            "-1",
            final,
        ]
        encode(args, total, lambda f: progress(0.94 + f * 0.05, "合成音视频"))
        progress(0.99, "核对导出文件")
        info = probe(final)
        if info["frames"] != doc.frames or (info["width"], info["height"]) != size:
            raise EditError("导出画面或帧数与时间线不一致，请检查所选的源视频。")
        final.replace(output)
