"""Use real loopback sockets, isolated projects and a temporary TLS certificate."""

import ssl
import subprocess
from contextlib import contextmanager

import httpx
import pytest
from fastapi.testclient import TestClient

from app import devices, server

HEADERS = {"X-Frameweave": "1"}
LOCAL = "127.0.0.1"


@pytest.fixture(autouse=True)
def isolated_network(monkeypatch):
    for suffix in ("CERT", "KEY", "HOST"):
        monkeypatch.delenv("FRAMEWEAVE_TLS_" + suffix, raising=False)
    monkeypatch.setattr(devices, "addresses", lambda: {LOCAL: "Test loopback"})


@contextmanager
def desktop(tmp_path):
    with TestClient(server.create_app(tmp_path, device_port=0), headers=HEADERS) as host:
        pid = host.get("/api/projects").json()[0]["id"]
        yield host, {"project": pid, "address": LOCAL, "allow_http": True}


def client(link, **kwargs):
    return httpx.Client(base_url=link["url"], headers=HEADERS, trust_env=False, timeout=5, **kwargs)


def test_locked_phone_cannot_read_project_or_manage_host(tmp_path):
    with desktop(tmp_path) as (host, share):
        assert host.get("/api/devices").json()["url"] == ""
        for address in ("0.0.0.0", "8.8.8.8", "127.0.0.2"):
            r = host.post("/api/devices", json=share | {"address": address})
            assert r.status_code == 400
        assert host.post("/api/devices", json=share | {"allow_http": False}).status_code == 400
        assert host.get("/api/status").json()["sharing"] == ""
        other = host.post("/api/projects", json={"name": "独立工程"}).json()["id"]
        link = host.post("/api/devices", json=share).json()
        assert link["qr"].startswith("data:image/png;base64,")
        assert len(link["code"]) == 6 and link["seconds"] > 0
        base = "/api/projects/" + share["project"]
        assert host.delete(base + "?revision=0").status_code == 409
        assert host.post("/api/devices", json=share | {"project": other}).status_code == 409
        with client(link) as phone:
            assert phone.get("/api/status").json()["device"] == "locked"
            assert phone.get("/api/status", headers={"Host": "localhost"}).status_code == 400
            for path in ("/api/devices", "/api/projects", base, "/api/track.mp3"):
                assert phone.get(path, headers={"X-Forwarded-For": LOCAL}).status_code == 401
            code = {"code": link["code"]}
            assert phone.post("/api/pair", headers={"X-Frameweave": ""}, json=code).status_code == 403
            paired = phone.post("/api/pair", json=code)
            assert paired.status_code == 200
            assert "HttpOnly" in paired.headers["set-cookie"]
            assert "SameSite=strict" in paired.headers["set-cookie"]
            assert phone.get("/api/status").json()["device"] == "paired"
            assert [item["id"] for item in phone.get("/api/projects").json()] == [share["project"]]
            assert phone.get("/api/projects/" + other).status_code == 403
            assert phone.post("/api/projects", json={"name": "another"}).status_code == 403
            assert phone.get("/api/devices").status_code == 403
            assert phone.delete("/api/devices").status_code == 403
            assert phone.delete(base + "?revision=0").status_code == 403
            project = phone.get(base).json()
            poll = base + "/sync?revision=0&media_count=6"
            assert phone.get(poll).json() == {"sharing": True, "project": None}
            assert (
                phone.get(poll.replace("count=6", "count=5")).json()["project"]["id"] == share["project"]
            )
            media = base + "/media/" + project["media"][0]["id"]
            assert phone.delete(media + "?revision=0").status_code == 403
            r = phone.get(media + "/preview.mp4", headers={"Range": "bytes=0-15"})
            assert r.status_code == 206 and len(r.content) == 16
            assert r.headers["cache-control"] == "no-store"
            doc = project["doc"] | {"name": "手机修改"}
            assert phone.put(base, json={"doc": doc, "revision": 0}).status_code == 200
            assert host.get(base).json()["doc"]["name"] == "手机修改"
            assert host.get(poll).json()["project"]["revision"] == 1
            assert host.put(base, json={"doc": project["doc"], "revision": 0}).status_code == 409
            job = host.post("/api/projects/" + other + "/imports?name=test", content=b"x").json()
            assert phone.get("/api/jobs/" + job["id"]).status_code == 403
            assert phone.delete("/api/jobs/" + job["id"]).status_code == 403
            state = host.get("/api/devices").json()
            assert not state["code"] and state["count"] == 1
            with client(link) as stranger:
                assert stranger.post("/api/pair", json=code).status_code == 401
            old_cookie = phone.cookies.get(devices.COOKIE)
            assert phone.delete("/api/pair").status_code == 200
            assert (
                phone.get(base, headers={"cookie": devices.COOKIE + "=" + old_cookie}).status_code == 401
            )
            assert host.get("/api/devices").json()["count"] == 0


def test_code_and_session_expiry_attempt_limit_stop_and_restart(tmp_path, monkeypatch):
    with desktop(tmp_path) as (host, share):
        link = host.post("/api/devices", json=share).json()
        with client(link) as phone:
            assert phone.post("/api/pair", json={"code": "12ab34"}).status_code == 422
            wrong = "000000" if link["code"] != "000000" else "111111"
            for expected in (401, 401, 401, 401, 429):
                assert phone.post("/api/pair", json={"code": wrong}).status_code == expected
            assert phone.post("/api/pair", json={"code": link["code"]}).status_code == 401
            with monkeypatch.context() as patch:
                patch.setattr(devices, "CODE_SECONDS", 0)
                assert not host.post("/api/devices", json=share).json()["code"]
            link = host.post("/api/devices", json=share).json()
            with monkeypatch.context() as patch:
                patch.setattr(devices, "SESSION_SECONDS", 0)
                assert phone.post("/api/pair", json={"code": link["code"]}).status_code == 200
                assert host.get("/api/devices").json()["count"] == 0
                assert phone.get("/api/projects").status_code == 401
            link = host.post("/api/devices", json=share).json()
            assert phone.post("/api/pair", json={"code": link["code"]}).status_code == 200
            assert phone.get("/api/projects").status_code == 200
            assert host.delete("/api/devices").json()["project"] == ""
            with pytest.raises(httpx.TransportError):
                phone.get("/api/projects")
            new_link = host.post("/api/devices", json=share).json()
            with client(new_link, cookies=phone.cookies) as new_phone:
                assert new_phone.get("/api/projects").status_code == 401


def test_https_and_no_downgrade_on_invalid_cert(tmp_path, monkeypatch, caplog):
    key, cert, conf = (tmp_path / n for n in ("key.pem", "cert.pem", "test.cnf"))
    monkeypatch.setenv("FRAMEWEAVE_TLS_CERT", str(cert))
    monkeypatch.setenv("FRAMEWEAVE_TLS_KEY", str(key))
    with desktop(tmp_path) as (host, share):
        assert host.post("/api/devices", json=share).status_code == 400
        assert host.get("/api/devices").json()["url"] == ""
        conf.write_text(
            "[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=extensions\n"
            "[dn]\nCN=localhost\n[extensions]\nsubjectAltName=IP:127.0.0.1\n"
            "basicConstraints=critical,CA:TRUE\nsubjectKeyIdentifier=hash\n"
            "keyUsage=critical,keyCertSign,digitalSignature,keyEncipherment\n"
        )
        subprocess.run(
            [
                "openssl",
                "req",
                "-x509",
                "-nodes",
                "-newkey",
                "rsa:2048",
                "-days",
                "1",
                "-config",
                conf,
                "-keyout",
                key,
                "-out",
                cert,
            ],
            capture_output=True,
            check=True,
        )
        link = host.post("/api/devices", json=share | {"allow_http": False}).json()
        assert link["secure"] and link["url"].startswith("https://")
        with client(link, verify=ssl.create_default_context(cafile=str(cert))) as phone:
            paired = phone.post("/api/pair", json={"code": link["code"]})
            assert paired.status_code == 200 and "Secure" in paired.headers["set-cookie"]
            assert phone.get("/api/projects").status_code == 200
            # The idle HTTPS client won't answer TLS shutdown until its next read.
            assert host.delete("/api/devices").json()["count"] == 0
            assert "timeout graceful shutdown exceeded" not in caplog.text
            with pytest.raises(httpx.TransportError):
                phone.get("/api/projects")
