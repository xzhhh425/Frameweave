"""Local project manifests. Editing never mutates the user's original video."""

import os
import shutil
import tempfile
import time
from pathlib import Path
from threading import RLock

from .domain import Document, EditError, Match, Media, NewProject, Project, Save, uid
from .encoder import ROOT
from .matcher import match

SAMPLES = ROOT / "samples"
REELS = {
    "coast": "山海航拍.mp4",
    "road": "沿海公路.mp4",
    "shore": "走向海滩.mp4",
    "flight": "碧海逐浪.mp4",
    "surf": "浪尖滑行.mp4",
    "dusk": "落日余晖.mp4",
}
STORY = [
    "阳光洒在山海相接的海岸线上",
    "蓝色面包车行驶在沿海公路上",
    "冲浪者抱着冲浪板走向大海",
    "俯瞰碧绿海水中的冲浪人群",
    "冲浪者在浪尖上滑行",
    "夕阳下拿着冲浪板的背影",
]


def _link(src: Path, dest: Path):
    try:
        os.link(src, dest)
    except OSError:  # Different volumes, for example an external SSD.
        shutil.copyfile(src, dest)


def _demo(folder: Path, project: Project):
    for key, name in REELS.items():
        cache = SAMPLES / "index" / key
        item = Media.model_validate_json((cache / "meta.json").read_text())
        item.id, item.name, item.sample = uid(), name, True
        target = folder / item.id
        target.mkdir()
        for f in [cache / "index.npz", *cache.glob("sheet-*.jpg")]:
            _link(f, target / f.name)
        _link(SAMPLES / f"{key}.mp4", target / "preview.mp4")
        project.media.append(item)
    project.doc.music = 80
    project.doc.script = "\n".join(STORY)
    request = Match(queries=STORY, frames=120)
    project.doc.clips = match(folder, project.media, request)["clips"]


def _write(folder: Path, project: Project):
    tmp = folder / "project.json.tmp"
    tmp.write_text(project.model_dump_json(), encoding="utf-8")
    tmp.replace(folder / "project.json")


class Store:
    def __init__(self, root: Path):
        self.root = root
        self.lock = RLock()
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.staging = root / ".staging"
        self.staging.mkdir(exist_ok=True)
        self.exports = root / ".exports"
        self.exports.mkdir(exist_ok=True)

    def start(self):
        for item in self.staging.glob("task-*"):
            if item.is_dir():
                shutil.rmtree(item)
        for item in self.exports.glob("*.mp4"):
            if item.stat().st_mtime < time.time() - 86400:
                item.unlink()
        if not self.list():
            self.create(NewProject(name="逐浪海岸", demo=True))

    def list(self):
        with self.lock:
            items = []
            for path in self.root.glob("[0-9a-f]*/project.json"):
                project = Project.model_validate_json(path.read_text())
                items.append(
                    {
                        "id": project.id,
                        "name": project.doc.name,
                        "demo": project.demo,
                        "updated": path.stat().st_mtime,
                        "count": len(project.media),
                    }
                )
            return sorted(items, key=lambda p: -p["updated"])

    def read(self, pid: str) -> Project:
        with self.lock:
            file = self.root / pid / "project.json"
            if not file.is_file():
                raise EditError("找不到工程，可能已在其他窗口删除。", 404)
            return Project.model_validate_json(file.read_text())

    def create(self, request: NewProject) -> Project:
        project = Project(doc=Document(name=request.name), demo=request.demo)
        with tempfile.TemporaryDirectory(prefix="task-", dir=self.staging) as temp:
            folder = Path(temp) / project.id
            folder.mkdir()
            if request.demo:
                _demo(folder, project)
            _write(folder, project)
            folder.rename(self.root / project.id)
        return project

    def save(self, pid: str, request: Save) -> Project:
        with self.lock:
            project = self.read(pid)
            if request.revision != project.revision:
                raise EditError("工程已在其他窗口更新，请刷新后再编辑。", 409)
            request.doc.check(project.media)
            project.doc = request.doc
            project.revision += 1
            _write(self.root / pid, project)
            return project

    def add(self, pid: str, item: Media, staged: Path) -> Media:
        with self.lock:
            project = self.read(pid)
            for existing in project.media:
                if existing.digest == item.digest:
                    return existing
            target = self.root / pid / item.id
            staged.rename(target)
            try:
                project.media.append(item)
                _write(self.root / pid, project)
            except OSError:
                target.rename(staged)
                raise
            return item

    def remove_media(self, pid: str, mid: str, revision: int) -> Project:
        with self.lock:
            project = self.read(pid)
            if project.revision != revision:
                raise EditError("工程已更新，请刷新后再删除。", 409)
            if not any(m.id == mid for m in project.media):
                raise EditError("找不到这条素材。", 404)
            project.media = [m for m in project.media if m.id != mid]
            project.doc.clips = [c for c in project.doc.clips if c.media != mid]
            project.revision += 1
            _write(self.root / pid, project)
            shutil.rmtree(self.root / pid / mid)
            return project

    def delete(self, pid: str, revision: int):
        with self.lock:
            if self.read(pid).revision != revision:
                raise EditError("工程已更新，请刷新后再删除。", 409)
            if len(self.list()) <= 1:
                raise EditError("请先新建一个工程，再删除当前工程。")
            shutil.rmtree(self.root / pid)
            for output in self.exports.glob(f"{pid}-*.mp4"):
                output.unlink()
