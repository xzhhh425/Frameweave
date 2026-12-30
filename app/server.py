"""One local HTTP process for both the editor and its private media store."""

import fcntl
import hashlib
import os
import shutil
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import devices
from .director import available, plan
from .domain import Brief, EditError, Export, Id, Match, NewProject, Reframe, Save, uid
from .encoder import ROOT, model
from .framing import suggest
from .index import ingest
from .jobs import Job, Jobs
from .matcher import match
from .render import TRACK, render
from .store import SAMPLES, Store

MAX_BYTES = 2 * 1024**3


def _file(path: Path, **kwargs):
    if not path.is_file():
        raise EditError("找不到文件，可能已被删除。", 404)
    return FileResponse(path, **kwargs)


def create_app(root: Path | None = None, device_port: int = 8737) -> FastAPI:
    store = Store(root or Path(os.getenv("FRAMEWEAVE_DATA", ROOT / ".data")))
    jobs = Jobs()

    @asynccontextmanager
    async def lifespan(_app):
        # A second launcher must not clear the first process's active staging files.
        with (store.root / ".lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise RuntimeError("工程目录已由另一个帧序服务打开。") from exc
            try:
                model()
                store.start()
                yield
            finally:
                await link.stop()
                jobs.worker.shutdown(wait=True)

    api = FastAPI(title="帧序", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    link = devices.Devices(api, store, jobs, device_port)
    devices.register(api, link)
    api.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])

    @api.middleware("http")
    async def local_only(request: Request, call_next):
        # No CORS. Other sites cannot send a modifying browser request without
        # a preflight, and cross-origin embedding of source files is blocked.
        if request.method not in {"GET", "HEAD"} and request.headers.get("x-frameweave") != "1":
            return JSONResponse({"error": "请从本机帧序编辑器发起操作。"}, status_code=403)
        response = await call_next(request)
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; "
            "media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        )
        if getattr(request.state, "device", "") or response.headers.get("content-type", "").startswith(
            ("application/json", "text/html")
        ):
            response.headers["Cache-Control"] = "no-store"
        return response

    @api.exception_handler(EditError)
    async def edit_error(_req, exc):
        return JSONResponse({"error": str(exc)}, status_code=exc.status)

    @api.exception_handler(RequestValidationError)
    async def invalid(_req, _exc):
        return JSONResponse(
            {"error": "请检查工程名、分镜数量、描述长度和镜头起止时间。"}, status_code=422
        )

    @api.get("/api/status")
    def capabilities(request: Request):
        device = getattr(request.state, "device", "host")
        return {
            "app": "frameweave",
            "director": available(),
            "device": device,
            "sharing": link.project if device == "host" else "",
        }

    @api.get("/api/projects")
    def projects(request: Request):
        shared = getattr(request.state, "project", None)
        return [item for item in store.list() if not shared or item["id"] == shared]

    @api.post("/api/projects")
    def create(request: NewProject):
        return store.create(request)

    @api.get("/api/projects/{pid}")
    def project(pid: Id):
        return store.read(pid)

    @api.get("/api/projects/{pid}/sync")
    def sync(pid: Id, revision: int, media_count: int):
        project = store.read(pid)
        # Imports extend the library without changing the timeline revision.
        changed = project.revision != revision or len(project.media) != media_count
        return {"sharing": link.project == pid, "project": project if changed else None}

    @api.put("/api/projects/{pid}")
    def save(pid: Id, request: Save):
        return {"revision": store.save(pid, request).revision}

    @api.delete("/api/projects/{pid}")
    def delete(pid: Id, revision: int):
        with store.lock:
            if pid == link.project:
                raise EditError("请先结束设备共享，再删除工程。", 409)
            jobs.check_idle(pid)
            store.delete(pid, revision)
        return store.list()

    @api.get("/api/projects/{pid}/media/{mid}/preview.mp4")
    def preview(pid: Id, mid: Id):
        return _file(store.root / pid / mid / "preview.mp4", media_type="video/mp4")

    @api.get("/api/projects/{pid}/media/{mid}/sheet-{page}.jpg")
    def sheet(pid: Id, mid: Id, page: int):
        return _file(store.root / pid / mid / f"sheet-{page}.jpg", media_type="image/jpeg")

    @api.delete("/api/projects/{pid}/media/{mid}")
    def remove(pid: Id, mid: Id, revision: int):
        with store.lock:
            jobs.check_idle(pid)
            return store.remove_media(pid, mid, revision)

    @api.post("/api/projects/{pid}/imports")
    async def upload(pid: Id, request: Request, name: str):
        name = Path(name).name.strip()[:180]
        if not name:
            raise EditError("文件名不能为空。")
        store.read(pid)
        digest = hashlib.sha256()
        staged = Path(tempfile.mkdtemp(dir=store.staging, prefix="task-"))
        try:
            size = 0
            with (staged / "original").open("wb") as stream:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise EditError("单个文件不能超过 2 GiB。", 413)
                    digest.update(chunk)
                    stream.write(chunk)
            if not size:
                raise EditError("不能导入空文件。")
            checksum = digest.hexdigest()

            def do_import(job: Job):
                try:
                    job.update(0, "检查视频")
                    for existing in store.read(pid).media:
                        if existing.digest == checksum:
                            return {"media": existing.model_dump(), "duplicate": True}
                    item = ingest(staged, uid(), name, checksum, job.update)
                    job.update(0.99, "保存索引")
                    return {"media": store.add(pid, item, staged).model_dump()}
                finally:
                    if staged.exists():
                        shutil.rmtree(staged)

            with store.lock:
                store.read(pid)
                return jobs.submit(pid, name, "import", do_import)
        except BaseException:
            shutil.rmtree(staged, ignore_errors=True)
            raise

    @api.post("/api/projects/{pid}/match")
    def assemble(pid: Id, request: Match):
        with store.lock:
            project = store.read(pid)
            return match(store.root / pid, project.media, request)

    @api.post("/api/projects/{pid}/framing")
    def framing(pid: Id, request: Reframe):
        with store.lock:
            project = store.read(pid)
            project.doc.model_copy(update={"clips": [request.clip]}).check(project.media)
            return {"position": suggest(store.root / pid, request)}

    @api.post("/api/projects/{pid}/plan")
    def storyboard(pid: Id, request: Brief):
        if not available():
            raise EditError("未安装本地编导模型，请改用逐行脚本。", 503)
        with store.lock:
            project = store.read(pid)
            if not any(m.id not in request.excluded for m in project.media):
                raise EditError("请至少选择一条素材。")
            return jobs.submit(
                pid,
                "一句话剪辑",
                "director",
                lambda job: {"plan": plan(store.root / pid, request, job.update)},
            )

    @api.post("/api/projects/{pid}/exports")
    def export(pid: Id, request: Export):
        with store.lock:
            project = store.read(pid)
            request.doc.check(project.media)
            if not request.doc.frames:
                raise EditError("请先添加镜头。")

            def do_export(job: Job):
                output = store.exports / f"{pid}-{job.id}.mp4"
                render(store.root / pid, project.media, request, output, store.staging, job.update)
                return {
                    "url": f"/api/projects/{pid}/exports/{job.id}.mp4",
                    "size": output.stat().st_size,
                }

            return jobs.submit(pid, request.doc.name, "export", do_export)

    @api.get("/api/projects/{pid}/exports/{key}.mp4")
    def movie(pid: Id, key: Id):
        return _file(store.exports / f"{pid}-{key}.mp4", media_type="video/mp4")

    @api.get("/api/projects/{pid}/jobs")
    def running(pid: Id):
        return jobs.running(pid)

    @api.get("/api/jobs/{key}")
    def status(key: Id):
        return jobs.get(key).public()

    @api.delete("/api/jobs/{key}")
    def cancel(key: Id):
        job = jobs.get(key)
        job.cancel.set()
        return job.public()

    @api.get("/api/track.mp3")
    def track():
        return _file(TRACK, media_type="audio/mpeg")

    @api.get("/api/peaks")
    def peaks():
        return _file(SAMPLES / "peaks.json", media_type="application/json")

    dist = ROOT / "ui" / "dist"
    if dist.is_dir():
        api.mount("/", StaticFiles(directory=dist, html=True))
    return api
