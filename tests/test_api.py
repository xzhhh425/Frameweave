import time
from threading import Event

import pytest
from fastapi.testclient import TestClient

from app import server
from app.domain import uid


@pytest.fixture
def api(tmp_path):
    with TestClient(server.create_app(tmp_path), headers={"X-Frameweave": "1"}) as client:
        yield client


def initial(api):
    projects = api.get("/api/projects").json()
    return "/api/projects/" + projects[0]["id"]


def finish(api, job):
    deadline = time.monotonic() + 15
    while job["status"] in {"queued", "running"}:
        assert time.monotonic() < deadline, job
        time.sleep(0.03)
        job = api.get("/api/jobs/" + job["id"]).json()
    return job


def test_local_editor_guard_and_byte_range(api):
    url = initial(api)
    project = api.get(url).json()
    source = url + "/media/" + project["media"][0]["id"]
    preview = api.get(source + "/preview.mp4", headers={"Range": "bytes=0-15"})
    assert preview.status_code == 206
    assert len(preview.content) == 16
    assert preview.headers["cross-origin-resource-policy"] == "same-origin"
    assert api.get(source + "/original").status_code == 404
    assert api.get(url, headers={"host": "example.org"}).status_code == 400
    assert (
        api.post("/api/projects", headers={"X-Frameweave": ""}, json={"name": "误操作"}).status_code
        == 403
    )
    assert api.post("/api/projects", json={"name": "   "}).status_code == 422
    assert len(api.get("/api/projects").json()) == 1
    assert api.delete(url + "?revision=0").status_code == 400


def test_second_server_cannot_clear_an_active_workspace(api, tmp_path):
    staged = tmp_path / ".staging" / "task-current"
    staged.mkdir()
    with pytest.raises(RuntimeError, match="另一个帧序服务"):
        with TestClient(server.create_app(tmp_path)):
            pytest.fail("应该在清理工作区之前拒绝第二个进程")
    assert staged.is_dir()
    assert api.get("/api/status").status_code == 200


def test_stale_save_cannot_overwrite_or_delete_another_windows_edit(api, tmp_path):
    url = initial(api)
    project = api.get(url).json()
    doc = project["doc"]
    doc["name"] = "更新后"
    save = {"doc": doc, "revision": 0}
    assert api.put(url, json=save).json() == {"revision": 1}
    doc["name"] = "旧窗口"
    stale = api.put(url, json=save)
    assert stale.status_code == 409
    assert "其他窗口" in stale.json()["error"]
    mid = doc["clips"][0]["media"]
    assert api.delete(url + "/media/" + mid + "?revision=0").status_code == 409
    assert api.get(url).json()["doc"]["name"] == "更新后"
    removed = api.delete(url + "/media/" + mid + "?revision=1").json()
    assert removed["revision"] == 2
    assert not any(c["media"] == mid for c in removed["doc"]["clips"])
    assert not (tmp_path / project["id"] / mid).exists()
    assert api.put(url, json={"doc": doc, "revision": 2}).status_code == 409
    assert api.post(url + "/exports", json={"doc": doc}).status_code == 409


def test_match_constraints_unavailable_model_and_empty_timeline(api, monkeypatch):
    url = initial(api)
    mids = [m["id"] for m in api.get(url).json()["media"]]
    query = {"queries": ["海"], "frames": 6, "excluded": mids}
    assert api.post(url + "/match", json=query).status_code == 400
    query["excluded"] = mids[1:]
    selected = api.post(url + "/match", json=query).json()["clips"][0]
    assert selected["end"] - selected["start"] == 6 and selected["media"] == mids[0]
    for bad in ({"frames": 5}, {"queries": [" "]}, {"queries": ["海"] * 33}, {"queries": ["风" * 121]}):
        assert api.post(url + "/match", json=query | bad).status_code == 422
    assert api.post(url + "/exports", json={"doc": {"name": "空白"}}).status_code == 400
    monkeypatch.setenv("FRAMEWEAVE_NO_DIRECTOR", "1")
    assert not api.get("/api/status").json()["director"]
    assert api.post(url + "/plan", json={"idea": "海边的一天"}).status_code == 503
    assert api.post(url + "/match", json=query).status_code == 200


def test_rejected_imports_leave_no_media_or_staging(api, tmp_path, monkeypatch):
    created = api.post("/api/projects", json={"name": "空白"}).json()
    url = "/api/projects/" + created["id"]
    target = url + "/imports?name=bad.mov"
    assert api.post(target, content=b"").status_code == 400
    monkeypatch.setattr(server, "MAX_BYTES", 10)
    assert api.post(target, content=b"x" * 11).status_code == 413
    failed = finish(api, api.post(target, content=b"corrupt").json())
    assert failed["status"] == "failed"
    assert "无法读取视频" in failed["stage"]
    assert not list((tmp_path / ".staging").iterdir())
    assert api.get(url).json()["media"] == []
    assert api.delete(url + "?revision=0").status_code == 200
    assert api.get(url).status_code == 404


def test_cancel_running_and_queued_jobs_and_guard_media_deletion(api, tmp_path, monkeypatch):
    url = initial(api)
    original = api.get(url).json()
    ready = Event()
    release = Event()

    def ingest(*args):
        ready.set()
        assert release.wait(timeout=5)
        args[-1](0.75, "识别切点")
        pytest.fail("已取消任务不应继续写入")

    monkeypatch.setattr(server, "ingest", ingest)
    try:
        jobs = [api.post(url + "/imports?name=wait.mp4", content=b"wait").json() for _ in range(2)]
        assert ready.wait(timeout=5)
        assert len(api.get(url + "/jobs").json()) == 2
        mid = original["media"][0]["id"]
        assert api.delete(url + "/media/" + mid + "?revision=0").status_code == 409
        for job in jobs:
            assert api.delete("/api/jobs/" + job["id"]).status_code == 200
    finally:
        release.set()
    for job in jobs:
        assert finish(api, job)["status"] == "cancelled"
    assert api.get(url + "/jobs").json() == []
    assert not list((tmp_path / ".staging").iterdir())
    assert api.get(url).json() == original
    assert api.get("/api/jobs/" + uid()).status_code == 404


def test_framing_validates_both_crop_axes_and_checks_source_ranges(api):
    url = initial(api)
    project = api.get(url).json()
    clip = project["doc"]["clips"][1]
    assert (clip["crop_x"], clip["crop_y"]) == (50, 50)
    payload = {"clip": clip, "ratio": "9:16", "subject": "蓝色面包车"}
    endpoint = url + "/framing"
    for bad in ({"crop_x": -1}, {"crop_y": 101}):
        assert api.post(endpoint, json=payload | {"clip": clip | bad}).status_code == 422
    assert api.post(endpoint, json=payload | {"subject": "   "}).status_code == 422
    assert api.post(endpoint, json=payload | {"clip": clip | {"media": uid()}}).status_code == 409
    assert api.get(url).json() == project
