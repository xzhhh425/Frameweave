"""Rebuild local demo indexes from the six bundled, multi-shot source reels."""

import hashlib
import shutil
import tempfile
from pathlib import Path

from app.domain import uid
from app.encoder import ROOT
from app.index import ingest

if __name__ == "__main__":
    for video in sorted((ROOT / "samples").glob("*.mp4")):
        folder = video.parent / "index" / video.stem
        with tempfile.TemporaryDirectory() as tmp:
            staging = Path(tmp)
            shutil.copyfile(video, staging / "preview.mp4")
            with video.open("rb") as src:
                digest = hashlib.file_digest(src, "sha256").hexdigest()
            item = ingest(staging, uid(), video.name, digest, lambda *_: None)
            (staging / "preview.mp4").unlink()
            (staging / "meta.json").write_text(item.model_dump_json() + "\n")
            shutil.copytree(staging, folder, dirs_exist_ok=True)
            print(f"{video.stem}: {item.frames} 帧，{item.scenes} 个场景")
