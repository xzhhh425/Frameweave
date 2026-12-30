"""An opt-in second listener. Only paired clients can access one project's API."""

import asyncio
import os
import re
import secrets
import socket
import time
from contextlib import nullcontext
from ipaddress import IPv4Address, IPv4Network

import ifaddr
import segno
import uvicorn
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from pydantic import Field

from .domain import EditError, Id, Record
from .jobs import Jobs
from .store import Store

NETWORKS = tuple(IPv4Network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
CODE_SECONDS = 300
SESSION_SECONDS = 8 * 3600
COOKIE = "frameweave_session"


def addresses() -> dict[str, str]:
    return {
        addr.ip: adapter.nice_name
        for adapter in ifaddr.get_adapters()
        for addr in adapter.ips
        if addr.is_IPv4 and any(IPv4Address(addr.ip) in net for net in NETWORKS)
    }


class Share(Record):
    project: Id
    address: str
    allow_http: bool = False


class Pair(Record):
    code: str = Field(pattern=r"^[0-9]{6}$")


class CompanionServer(uvicorn.Server):
    def capture_signals(self):
        # The primary server already owns SIGINT/SIGTERM and the app lifespan.
        return nullcontext()

    async def startup(self, sockets=None):
        if not self.config.ssl or not sockets:
            return await super().startup(sockets)

        # Uvicorn doesn't expose asyncio's TLS shutdown timeout. An idle client
        # can otherwise hold the shared listener open after all responses finish.
        await self.lifespan.startup()

        def protocol():
            return self.config.http_protocol_class(
                config=self.config, server_state=self.server_state, app_state=self.lifespan.state
            )

        (sock,) = sockets
        listener = await asyncio.get_running_loop().create_server(
            protocol,
            sock=sock,
            ssl=self.config.ssl,
            ssl_shutdown_timeout=0.5,
            backlog=self.config.backlog,
        )
        self.servers = [listener]
        self.started = True


class Devices:
    def __init__(self, api: FastAPI, store: Store, jobs: Jobs, port: int = 8737):
        self.api = api
        self.store = store
        self.jobs = jobs
        self.port = port
        self.cert = os.getenv("FRAMEWEAVE_TLS_CERT")
        self.key = os.getenv("FRAMEWEAVE_TLS_KEY")
        self.hostname = os.getenv("FRAMEWEAVE_TLS_HOST", "").lower()
        self.lock = asyncio.Lock()
        self.task: asyncio.Task | None = None
        self.server: CompanionServer | None = None
        self.project = ""
        self.address = ""
        self.authority = ""
        self.url = ""
        self.code = ""
        self.deadline = 0.0
        self.attempts = 0
        self.sessions: dict[str, float] = {}
        self.timer: asyncio.TimerHandle | None = None

    def _expire(self):
        now = time.monotonic()
        self.sessions = {k: end for k, end in self.sessions.items() if end > now}
        if self.deadline <= now:
            self.code = ""

    def describe(self):
        self._expire()
        return {
            "addresses": addresses(),
            "secure": bool(self.cert and self.key),
            "project": self.project,
            "address": self.address,
            "url": self.url,
            "qr": segno.make_qr(self.url).png_data_uri(scale=6) if self.url else "",
            "code": self.code,
            "seconds": max(0, round(self.deadline - time.monotonic())) if self.code else 0,
            "count": len(self.sessions),
        }

    async def enable(self, share: Share):
        async with self.lock:
            self.store.read(share.project)
            if self.server and (self.project != share.project or self.address != share.address):
                raise EditError("请先结束当前共享，再切换工程或网络。", 409)
            if not self.server:
                await self._listen(share)
            self.code = f"{secrets.randbelow(1_000_000):06d}"
            self.deadline = time.monotonic() + CODE_SECONDS
            self.attempts = 5
            self._schedule_stop()
            return self.describe()

    async def _listen(self, share: Share):
        if share.address not in addresses():
            raise EditError("请选择这台电脑的局域网地址。")
        if bool(self.cert) != bool(self.key) or (self.hostname and not self.cert):
            raise EditError("请同时设置 HTTPS 证书和私钥路径。")
        if self.hostname and not re.fullmatch(r"[a-z0-9][a-z0-9.-]*", self.hostname):
            raise EditError("请使用不含协议、端口或路径的证书域名。")
        if not self.cert and not share.allow_http:
            raise EditError("请先确认使用可信局域网，或配置 HTTPS。")
        config = uvicorn.Config(
            self._remote,
            interface="asgi3",
            lifespan="off",
            access_log=False,
            log_config=None,
            proxy_headers=False,
            ws="none",
            ssl_certfile=self.cert,
            ssl_keyfile=self.key,
            timeout_graceful_shutdown=2,
        )
        sock = socket.socket()
        try:
            config.load()
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind((share.address, self.port))
        except (OSError, ValueError) as exc:
            sock.close()
            raise EditError("无法开启共享，请检查端口、网络或证书。") from exc
        self.address = share.address
        self.project = share.project
        self.authority = f"{self.hostname or self.address}:{sock.getsockname()[1]}"
        self.url = f"{'https' if self.cert else 'http'}://{self.authority}/"
        self.server = CompanionServer(config)
        self.task = asyncio.create_task(self.server.serve(sockets=[sock]))
        while not self.server.started:
            if self.task.done():
                sock.close()
                await self._close()
                raise EditError("无法启动设备连接服务。")
            await asyncio.sleep(0.01)

    def _schedule_stop(self):
        if self.timer:
            self.timer.cancel()
        last = max([self.deadline if self.code else 0, *self.sessions.values()])
        # Leave the pairing page available briefly after the last failed attempt or logout.
        self.timer = asyncio.get_running_loop().call_later(
            max(60, last - time.monotonic()), lambda: asyncio.create_task(self.stop(idle_only=True))
        )

    async def stop(self, idle_only=False):
        async with self.lock:
            self._expire()
            if idle_only and (self.sessions or self.code):
                self._schedule_stop()
                return
            await self._close()

    async def _close(self):
        if self.timer:
            self.timer.cancel()
        self.sessions.clear()
        self.code = self.project = self.address = self.authority = self.url = ""
        if self.server and self.task:
            self.server.should_exit = True
            task = self.task
            self.server = self.task = None
            await task

    def pair(self, code: str, response: Response):
        self._expire()
        if not self.code:
            raise EditError("配对码已失效，请在电脑上生成新码。", 401)
        if not secrets.compare_digest(code, self.code):
            self.attempts -= 1
            if not self.attempts:
                self.code = ""
                raise EditError("错误次数过多，请在电脑上生成新码。", 429)
            raise EditError("配对码不正确，请核对电脑上的六位数字。", 401)
        self.code = ""
        token = secrets.token_urlsafe(32)
        self.sessions[token] = time.monotonic() + SESSION_SECONDS
        self._schedule_stop()
        response.set_cookie(
            COOKIE,
            token,
            max_age=SESSION_SECONDS,
            path="/api",
            httponly=True,
            secure=bool(self.cert),
            samesite="strict",
        )

    def _allowed(self, path: str, method: str) -> bool:
        if path.startswith("/api/jobs/") and method in {"GET", "DELETE"}:
            try:
                return self.jobs.get(path.rsplit("/", 1)[-1]).pid == self.project
            except EditError:
                return False
        if path in {"/api/projects", "/api/peaks", "/api/track.mp3"}:
            return method == "GET"
        base = "/api/projects/" + self.project
        if path == base:
            return method in {"GET", "PUT"}
        return path.startswith(base + "/") and method in {"GET", "POST"}

    async def _remote(self, scope, receive, send):
        # This ASGI entry point is bound only to the companion socket. Headers from
        # a client (including Host and X-Forwarded-For) never confer desktop rights.
        request = Request(scope)
        path = scope["path"]
        if not self.project or request.headers.get("host", "").lower() != self.authority:
            return await JSONResponse({"error": "无效的连接地址。"}, 400)(scope, receive, send)
        self._expire()
        paired = request.cookies.get(COOKIE) in self.sessions
        if path.startswith("/api/") and path not in {"/api/status", "/api/pair"}:
            if not paired:
                return await JSONResponse({"error": "请重新配对。"}, 401)(scope, receive, send)
            if not self._allowed(path, request.method):
                return await JSONResponse({"error": "该操作仅限主机。"}, 403)(scope, receive, send)
        request.state.device = "paired" if paired else "locked"
        request.state.project = self.project
        # The inner app accepts only loopback Host values. The actual authority
        # has been checked above and the paired project travels in ASGI state.
        scope["headers"] = [(k, v) for k, v in scope["headers"] if k != b"host"] + [
            (b"host", b"localhost")
        ]
        await self.api(scope, receive, send)


def register(api: FastAPI, link: Devices):
    @api.get("/api/devices")
    async def devices():
        return link.describe()

    @api.post("/api/devices")
    async def share(body: Share):
        return await link.enable(body)

    @api.delete("/api/devices")
    async def stop():
        await link.stop()
        return link.describe()

    @api.post("/api/pair")
    async def pair(request: Request, body: Pair, response: Response):
        if getattr(request.state, "device", "") != "locked":
            raise EditError("请从待配对的设备打开。", 403)
        link.pair(body.code, response)
        return {"connected": True}

    @api.delete("/api/pair")
    async def leave(request: Request, response: Response):
        if getattr(request.state, "device", "") != "paired":
            raise EditError("当前设备未配对。", 403)
        link.sessions.pop(request.cookies[COOKIE], None)
        link._schedule_stop()
        response.delete_cookie(COOKIE, path="/api")
        return {"connected": False}
