import subprocess
from pathlib import Path

import numpy as np
import pytest

from app.domain import Clip, Document, EditError, Export, uid
from app.ffmpeg import preview, probe
from app.index import ingest
from app.render import render


def run(*args) -> bytes:
    return subprocess.check_output(["ffmpeg", "-v", "error", "-nostdin", "-y", *args])


def silent(*_):
    pass


def tone_and_scene(dest: Path, late=False):
    run(
        "-f",
        "lavfi",
        "-i",
        "color=red:s=324x244:r=25:d=1",
        "-f",
        "lavfi",
        "-i",
        "color=blue:s=324x244:r=25:d=1",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=2",
        "-filter_complex",
        "[0:v][1:v]concat=n=2:v=1:a=0,setpts=PTS+" + ("40000" if late else "0") + "[v]",
        "-map",
        "[v]",
        "-map",
        "2:a",
        "-fps_mode",
        "passthrough",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-f",
        "mp4",
        dest,
    )


def test_late_video_has_zero_based_preview_with_no_missing_frame(tmp_path):
    source = tmp_path / "original"
    tone_and_scene(source, late=True)
    meta = preview(source, tmp_path, silent)
    assert meta["frames"] == 60
    first_pts = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=start_time",
            "-of",
            "csv=p=0",
            tmp_path / "preview.mp4",
        ]
    )
    assert float(first_pts) == 0


def test_real_index_and_reordered_export_with_trimmed_audio(tmp_path):
    mid = uid()
    folder = tmp_path / mid
    folder.mkdir()
    tone_and_scene(folder / "original")
    media = ingest(folder, mid, "unlabelled.mov", "digest", silent)
    assert media.frames == 60
    assert media.scenes == 2
    with np.load(folder / "index.npz") as f:
        assert f["cuts"].tolist() == [0, 30, 60]
        assert f["vectors"].shape == (2, 512)
        assert np.isfinite(f["vectors"]).all()
    doc = Document(
        name="片段",
        ratio="9:16",
        clips=[
            Clip(media=mid, start=35, end=55, query="蓝色"),
            Clip(media=mid, start=0, end=25, query="红色"),
        ],
    )
    dest = tmp_path / "result.mp4"
    render(tmp_path, [media], Export(doc=doc, resolution=720), dest, tmp_path, silent)
    info = probe(dest)
    assert (info["frames"], info["width"], info["height"], info["audio"]) == (45, 720, 1280, True)
    pixels = np.frombuffer(
        run("-i", dest, "-an", "-vf", "scale=2:2", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"), np.uint8
    ).reshape((-1, 4, 3))
    assert np.all(pixels[:20, :, 2] > 220)
    assert np.all(pixels[20:, :, 0] > 220)
    sound = np.frombuffer(run("-i", dest, "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "-"), "<f4")
    assert abs(len(sound) - 72000) <= 1024
    assert np.sqrt(np.mean(sound**2)) > 0.04
    assert not list(tmp_path.glob("task-*"))


def test_invalid_source_never_creates_preview(tmp_path):
    source = tmp_path / "original"
    source.write_text("not a video")
    with pytest.raises(EditError, match="无法读取视频"):
        preview(source, tmp_path, silent)
    assert not (tmp_path / "preview.mp4").exists()


@pytest.mark.parametrize(("rate", "start"), [("25", 3), ("24000/1001", 54)])
def test_first_frame_matches_preview_even_between_source_frames(tmp_path, rate, start):
    # Each source frame has a distinct brightness. Checking only duration misses
    # the case where FFmpeg skips the first selected frame and duplicates the next.
    from app.render import _segment

    source = tmp_path / "original"
    run(
        "-f",
        "lavfi",
        "-i",
        f"nullsrc=s=256x144:r={rate}:d=2,geq=lum='mod(N*23,208)+16':cb=128:cr=128",
        "-c:v",
        "libx264",
        "-qp",
        "0",
        "-f",
        "mp4",
        source,
    )
    preview(source, tmp_path, silent)
    selected = tmp_path / "selected.mov"
    _segment(source, selected, start, 6, (256, 144), False, silent)

    def brightness(path):
        data = run("-i", path, "-an", "-vf", "scale=1:1", "-pix_fmt", "gray", "-f", "rawvideo", "-")
        return np.frombuffer(data, np.uint8).astype(int)

    expected = brightness(tmp_path / "preview.mp4")[start : start + 6]
    np.testing.assert_allclose(brightness(selected), expected, rtol=0, atol=5)


def test_rotated_phone_video_and_audio_after_lead_in_have_matching_orientation_and_time(tmp_path):
    mid = uid()
    folder = tmp_path / mid
    folder.mkdir()
    source = folder / "landscape.mp4"
    run(
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=320x180:r=25:d=3",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=300:sample_rate=48000:duration=3",
        "-af",
        "volume=enable='lt(t,2)':volume=0",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        source,
    )
    run(
        "-display_rotation:v:0",
        "90",
        "-i",
        source,
        "-map",
        "0",
        "-c",
        "copy",
        "-f",
        "mov",
        folder / "original",
    )
    m = ingest(folder, mid, "phone.mov", "phone", silent)
    assert (m.width, m.height, m.frames) == (180, 320, 90)
    proxy = probe(folder / "preview.mp4")
    assert (proxy["width"], proxy["height"]) == (180, 320)
    doc = Document(
        name="竖屏",
        ratio="9:16",
        clips=[
            Clip(media=mid, start=48, end=78, query="跨过静音点"),
            Clip(media=mid, start=0, end=15, query="前半秒"),
        ],
    )
    target = tmp_path / "phone-out.mp4"
    render(tmp_path, [m], Export(doc=doc, resolution=720), target, tmp_path, silent)
    info = probe(target)
    assert (info["width"], info["height"], info["frames"]) == (720, 1280, 45)
    signal = np.frombuffer(
        run("-i", target, "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "-"), "<f4"
    )
    # Timeline has silence for 0.4 s, signal for 0.6 s, then silence for 0.5 s.
    assert np.max(np.abs(signal[:16000])) < 0.01
    assert np.sqrt(np.mean(signal[21600:46000] ** 2)) > 0.04
    assert np.max(np.abs(signal[51000:])) < 0.01


@pytest.mark.parametrize("axis", ["x", "y"])
def test_export_crops_each_clip_using_the_requested_side(tmp_path, axis):
    # Wide: red on the left, blue on the right. Tall: red above, blue below.
    stack = "hstack" if axis == "x" else "vstack"
    mid = uid()
    folder = tmp_path / mid
    folder.mkdir()
    run(
        "-f",
        "lavfi",
        "-i",
        "color=red:s=180x180:r=30:d=1",
        "-f",
        "lavfi",
        "-i",
        "color=blue:s=180x180:r=30:d=1",
        "-filter_complex",
        f"[0:v][1:v]{stack}",
        "-c:v",
        "libx264",
        "-f",
        "mp4",
        folder / "original",
    )
    m = ingest(folder, mid, "colors.mp4", "colors", silent)
    clips = [Clip(media=mid, query="颜色", start=0, end=9, **{"crop_" + axis: v}) for v in (100, 0)]
    output = tmp_path / "square.mp4"
    request = Export(doc=Document(name="方形", ratio="1:1", clips=clips), resolution=720)
    render(tmp_path, [m], request, output, tmp_path, silent)
    pixels = np.frombuffer(
        run("-i", output, "-an", "-vf", "scale=4:4", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"),
        np.uint8,
    ).reshape((-1, 16, 3))
    assert len(pixels) == 18
    assert np.all(pixels[:9, :, 2] > 225)
    assert np.all(pixels[9:, :, 0] > 225)
