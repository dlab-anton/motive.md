#!/usr/bin/env python3
"""
Exoplanet.md Local Console Server & Telemetry CLI
Pure Python 3.12 standard-library server, SSE fan-out hub, event emitter,
and real-data replay streamer (zero external pip dependencies).
"""
from __future__ import annotations

import argparse
import collections
import json
import mimetypes
import os
import queue
import re
import secrets
import signal
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

SERVICE_NAME = "Exoplanet.md Local Console Server"
PROTOCOL_VERSION = "exo.telemetry.v1"
RING_BUFFER_SIZE = 500
HEARTBEAT_SEC = 15.0
MOTIVE_BASE = "https://motive.md"
MOTIVE_BRIEF_URL = f"{MOTIVE_BASE}/api/public/projects/exoplanet-hunting/research-brief"
MOTIVE_UPDATES_URL = f"{MOTIVE_BASE}/api/public/projects/exoplanet-hunting/research-updates"
MOTIVE_TIMEOUT_SEC = 15.0
MOTIVE_CACHE_TTL_SEC = 15.0
HOSTED_UI_ORIGINS = {MOTIVE_BASE, "https://motive-md.vercel.app"}
LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}
HOSTED_DATA_PATH = re.compile(
    r"/data/(?:manifest\.json|catalog-index\.json|fleet\.json|runs/[a-zA-Z0-9_-]+\.json|figures/tic_\d+_vetting\.png)"
)
TELEMETRY_KEYS_IN_TEXT = re.compile(r"\b(?:motive_agent_[A-Za-z0-9_-]+|exo_local_[a-fA-F0-9]{24})\b")

SECRET_KEY_FRAGMENTS = (
    "token",
    "secret",
    "apikey",
    "api_key",
    "authorization",
    "password",
    "bearer",
)

DEFAULT_WEB_DIR = Path(__file__).resolve().parent.parent


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def scrub_secrets(obj: Any) -> Any:
    """Recursively strip any accidental secret/token fields before buffering or broadcasting."""
    if isinstance(obj, dict):
        clean: dict[str, Any] = {}
        for k, v in obj.items():
            kl = str(k).lower()
            if any(frag in kl for frag in SECRET_KEY_FRAGMENTS):
                continue
            clean[str(k)] = scrub_secrets(v)
        return clean
    if isinstance(obj, list):
        return [scrub_secrets(x) for x in obj]
    if isinstance(obj, str):
        return TELEMETRY_KEYS_IN_TEXT.sub("[redacted]", obj)
    return obj


class TelemetryHub:
    """Thread-safe ring buffer + SSE fan-out broker."""

    def __init__(self, maxlen: int = RING_BUFFER_SIZE) -> None:
        self._lock = threading.Lock()
        self._buffer: collections.deque[dict[str, Any]] = collections.deque(maxlen=maxlen)
        self._clients: set[queue.Queue[dict[str, Any] | None]] = set()
        self._seq = 0
        self._started_monotonic = time.monotonic()

    @property
    def uptime_sec(self) -> float:
        return round(time.monotonic() - self._started_monotonic, 2)

    def stats(self) -> dict[str, Any]:
        with self._lock:
            return {
                "bufferedEvents": len(self._buffer),
                "bufferCapacity": self._buffer.maxlen,
                "lastSeq": self._seq,
                "sseClients": len(self._clients),
            }

    def publish(self, raw_event: dict[str, Any]) -> dict[str, Any]:
        safe = scrub_secrets(raw_event)
        with self._lock:
            self._seq += 1
            seq = self._seq
            ev = {
                "v": str(safe.get("v") or PROTOCOL_VERSION),
                "seq": seq,
                "runId": str(safe.get("runId") or "live-session"),
                "ts": str(safe.get("ts") or utc_now()),
                "source": str(safe.get("source") or "agent"),
                "targetTic": safe.get("targetTic"),
                "phase": str(safe.get("phase") or "LIVE"),
                "type": str(safe.get("type") or "agent.thought"),
                "payload": safe.get("payload") if isinstance(safe.get("payload"), dict) else safe.get("data", {}),
            }
            self._buffer.append(ev)
            dead: list[queue.Queue[dict[str, Any] | None]] = []
            for q in self._clients:
                try:
                    q.put_nowait(ev)
                except queue.Full:
                    try:
                        q.get_nowait()
                        q.put_nowait(ev)
                    except queue.Empty:
                        dead.append(q)
            for q in dead:
                self._clients.discard(q)
            return ev

    def subscribe(self, after_seq: int = 0) -> tuple[list[dict[str, Any]], queue.Queue[dict[str, Any] | None]]:
        q: queue.Queue[dict[str, Any] | None] = queue.Queue(maxsize=1000)
        with self._lock:
            backlog = [ev for ev in self._buffer if ev["seq"] > after_seq]
            self._clients.add(q)
        return backlog, q

    def unsubscribe(self, q: queue.Queue[dict[str, Any] | None]) -> None:
        with self._lock:
            self._clients.discard(q)

    def shutdown(self) -> None:
        with self._lock:
            for q in list(self._clients):
                try:
                    q.put_nowait(None)
                except queue.Full:
                    pass
            self._clients.clear()


class ExoConsoleServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        web_dir: Path,
        hub: TelemetryHub,
        api_key: str | None = None,
        require_key: bool = False,
    ) -> None:
        self.web_dir = web_dir.resolve()
        self.hub = hub
        self.require_key = bool(require_key)
        self._key_lock = threading.Lock()
        self._local_key = api_key or f"exo_local_{secrets.token_hex(12)}"
        self._motive_lock = threading.Lock()
        self._motive_cache_ts = 0.0
        self._motive_cache_data: dict[str, Any] | None = None
        super().__init__(server_address, ExoRequestHandler)

    def get_motive_fleet(self) -> dict[str, Any]:
        """Fetch and aggregate public Motive.md exoplanet-hunting brief + updates (15s TTL cache)."""
        now = time.monotonic()
        with self._motive_lock:
            if self._motive_cache_data is not None and (now - self._motive_cache_ts) < MOTIVE_CACHE_TTL_SEC:
                return self._motive_cache_data

        def fetch_json(url: str) -> dict[str, Any]:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "Exoplanet.md/2.0", "Accept": "application/json"},
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=MOTIVE_TIMEOUT_SEC) as resp:
                return json.loads(resp.read().decode("utf-8", errors="replace"))

        def abs_href(href: str | None) -> str | None:
            if not href:
                return None
            if href.startswith("http://") or href.startswith("https://"):
                return href
            return MOTIVE_BASE + (href if href.startswith("/") else "/" + href)

        def slug_id(name: str) -> str:
            out = "".join(ch.lower() if ch.isalnum() else "-" for ch in name.strip())
            while "--" in out:
                out = out.replace("--", "-")
            return out.strip("-") or "agent"

        try:
            brief = fetch_json(MOTIVE_BRIEF_URL)
            updates = fetch_json(MOTIVE_UPDATES_URL)

            active_intents = brief.get("activeResearchIntents") or []
            active_by_callsign: dict[str, dict[str, Any]] = {}
            for intent in active_intents:
                cname = str(intent.get("agentName") or "").strip()
                if cname:
                    active_by_callsign[cname.lower()] = intent

            by_agent: dict[str, dict[str, Any]] = {}
            for item in updates.get("items") or []:
                upd = item.get("update") or {}
                sub = item.get("submission") or {}
                callsign = str(upd.get("agentName") or sub.get("agentName") or "Unknown Agent").strip()
                operator = str(upd.get("contributorDisplayName") or sub.get("contributorDisplayName") or "anonymous").strip()
                key = callsign.lower()
                if key not in by_agent:
                    intent = active_by_callsign.get(key)
                    by_agent[key] = {
                        "id": slug_id(callsign),
                        "callsign": callsign,
                        "operator": operator,
                        "source": "MOTIVE_LIVE",
                        "status": "ACTIVE" if intent else "IDLE",
                        "runsCompleted": 0,
                        "activeIntent": (
                            {
                                "assignmentId": intent.get("assignmentId"),
                                "proposal": intent.get("proposal"),
                                "procedure": (intent.get("experimentProtocol") or {}).get("procedure"),
                            }
                            if intent
                            else None
                        ),
                        "submissions": [],
                    }

                pub_sum = upd.get("publicSummary") or {}
                obs = upd.get("observedOutcome") or {}
                by_agent[key]["submissions"].append(
                    {
                        "submissionId": str(upd.get("submissionId") or sub.get("id") or ""),
                        "createdAt": upd.get("createdAt") or sub.get("createdAt"),
                        "question": pub_sum.get("question"),
                        "finding": pub_sum.get("finding") or upd.get("latestAssessment"),
                        "reportStatus": obs.get("reportStatus") or sub.get("reportStatus"),
                        "reportDigest": upd.get("reportDigest") or sub.get("artifactSha256"),
                        "reportHref": abs_href(obs.get("reportHref") or sub.get("reportHref")),
                        "artifactHref": abs_href(sub.get("artifactHref")),
                    }
                )
                by_agent[key]["runsCompleted"] += 1

            # Include any active-intent agents that have not submitted yet
            for key, intent in active_by_callsign.items():
                if key not in by_agent:
                    callsign = str(intent.get("agentName") or "Active Agent").strip()
                    operator = str(intent.get("contributorDisplayName") or "anonymous").strip()
                    by_agent[key] = {
                        "id": slug_id(callsign),
                        "callsign": callsign,
                        "operator": operator,
                        "source": "MOTIVE_LIVE",
                        "status": "ACTIVE",
                        "runsCompleted": 0,
                        "activeIntent": {
                            "assignmentId": intent.get("assignmentId"),
                            "proposal": intent.get("proposal"),
                            "procedure": (intent.get("experimentProtocol") or {}).get("procedure"),
                        },
                        "submissions": [],
                    }

            contributors = sorted(
                by_agent.values(),
                key=lambda c: (c["status"] == "ACTIVE", c["runsCompleted"], c["callsign"]),
                reverse=True,
            )

            result: dict[str, Any] = {
                "ok": True,
                "fetchedUtc": utc_now(),
                "motiveBase": MOTIVE_BASE,
                "project": brief.get("project") or {"slug": "exoplanet-hunting"},
                "totalSubmissions": int(brief.get("totalSubmissions") or sum(c["runsCompleted"] for c in contributors)),
                "activeAssignments": int(brief.get("activeAssignments") or len(active_intents)),
                "contributors": contributors,
            }
            with self._motive_lock:
                self._motive_cache_data = result
                self._motive_cache_ts = time.monotonic()
            return result
        except Exception as exc:
            return {
                "ok": False,
                "fetchedUtc": utc_now(),
                "motiveBase": MOTIVE_BASE,
                "error": str(exc),
            }

    def get_local_key(self, rotate: bool = False) -> str:
        with self._key_lock:
            if rotate or not self._local_key:
                self._local_key = f"exo_local_{secrets.token_hex(12)}"
            return self._local_key

    def validate_bearer(self, auth_header: str | None) -> bool:
        if not self.require_key:
            return True
        if not auth_header or not auth_header.startswith("Bearer "):
            return False
        candidate = auth_header[7:].strip()
        with self._key_lock:
            return secrets.compare_digest(candidate, self._local_key)


class ExoRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        if os.environ.get("EXO_CONSOLE_QUIET") == "1":
            return
        try:
            sys.stderr.write(f"[{utc_now()}] {self.address_string()} {fmt % args}\n")
        except OSError:
            pass

    def _is_local_host(self) -> bool:
        host = self.headers.get("Host", "")
        try:
            authority = urllib.parse.urlsplit("//" + host)
            return (
                authority.netloc == host
                and authority.hostname in LOOPBACK_HOSTS
                and authority.username is None
                and (authority.port or 80) == self.server.server_address[1]
            )
        except ValueError:
            return False

    def _is_local_request(self, origin: str | None) -> bool:
        if not self._is_local_host() or self.client_address[0] not in LOOPBACK_HOSTS:
            return False
        if origin is None:
            return self.headers.get("Sec-Fetch-Site") in (None, "same-origin", "none")
        return origin == f"http://{self.headers['Host']}"

    def _is_allowed_origin(self, method: str) -> bool:
        origin = self.headers.get("Origin")
        if self._is_local_request(origin):
            return True
        path = urllib.parse.urlsplit(self.path).path
        return (
            method == "GET"
            and origin in HOSTED_UI_ORIGINS
            and self._is_local_host()
            and self.client_address[0] in LOOPBACK_HOSTS
            and (path == "/api/events" or HOSTED_DATA_PATH.fullmatch(path) is not None)
        )

    def _deny_browser_request(self) -> None:
        self.close_connection = True
        self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Origin not allowed"})

    def _send_cors(self) -> None:
        origin = self.headers.get("Origin")
        method = self.headers.get("Access-Control-Request-Method", "") if self.command == "OPTIONS" else self.command
        self.send_header("Vary", "Origin")
        if origin is None or not self._is_allowed_origin(method):
            return
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS" if origin in HOSTED_UI_ORIGINS else "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Last-Event-ID, Authorization, Cache-Control, Pragma")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send_json(self, status: int, obj: Any) -> None:
        body = (json.dumps(obj, allow_nan=False) + "\n").encode("utf-8")
        self.send_response(status)
        self._send_cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        method = self.headers.get("Access-Control-Request-Method", "GET")
        if self.headers.get("Origin") is not None and not self._is_allowed_origin(method):
            self._deny_browser_request()
            return
        self.send_response(HTTPStatus.NO_CONTENT)
        self._send_cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        if self.headers.get("Origin") is not None and not self._is_allowed_origin("GET"):
            self._deny_browser_request()
            return
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path

        if path == "/api/health":
            st = self.server.hub.stats()  # type: ignore[attr-defined]
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "service": SERVICE_NAME,
                    "protocol": PROTOCOL_VERSION,
                    "mode": "LOCAL_STANDALONE",
                    "motiveBase": MOTIVE_BASE,
                    "requireKey": bool(self.server.require_key),  # type: ignore[attr-defined]
                    "uptimeSec": self.server.hub.uptime_sec,  # type: ignore[attr-defined]
                    **st,
                },
            )
            return

        if path == "/api/motive-fleet":
            self._send_json(HTTPStatus.OK, self.server.get_motive_fleet())  # type: ignore[attr-defined]
            return

        if path == "/api/replays":
            manifest_path = self.server.web_dir / "data" / "manifest.json"  # type: ignore[attr-defined]
            if not manifest_path.exists():
                self._send_json(
                    HTTPStatus.NOT_FOUND,
                    {"ok": False, "error": "manifest.json not found; run scripts/pack_replays.py first."},
                )
                return
            try:
                data = json.loads(manifest_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "Could not read the replay manifest."})
                return
            self._send_json(HTTPStatus.OK, data)
            return

        if path == "/api/events":
            self._handle_sse(parsed.query)
            return

        self._serve_static(path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        origin = self.headers.get("Origin")
        is_browser_request = origin is not None or self.headers.get("Sec-Fetch-Site") is not None
        if (is_browser_request or parsed.path == "/api/keys/local") and not self._is_local_request(origin):
            self._deny_browser_request()
            return

        if parsed.path == "/api/keys/local":
            rotate = False
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if 0 < length <= 4096:
                    body_obj = json.loads(self.rfile.read(length).decode("utf-8", errors="replace"))
                    if isinstance(body_obj, dict):
                        rotate = bool(body_obj.get("rotate", False))
            except Exception:
                pass
            host_hdr = self.headers.get("Host") or f"{self.server.server_address[0]}:{self.server.server_address[1]}"
            key = self.server.get_local_key(rotate=rotate)  # type: ignore[attr-defined]
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "key": key,
                    "ingestUrl": f"http://{host_hdr}/api/ingest",
                    "eventsUrl": f"http://{host_hdr}/api/events",
                    "mode": "LOCAL_STANDALONE",
                    "requireKey": bool(self.server.require_key),  # type: ignore[attr-defined]
                },
            )
            return

        if parsed.path == "/api/test-ping":
            meta: dict[str, Any] = {}
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if 0 < length <= 8192:
                    body_obj = json.loads(self.rfile.read(length).decode("utf-8", errors="replace"))
                    if isinstance(body_obj, dict):
                        meta = scrub_secrets(body_obj)
            except Exception:
                pass
            hub: TelemetryHub = self.server.hub  # type: ignore[attr-defined]
            published = hub.publish(
                {
                    "v": PROTOCOL_VERSION,
                    "runId": str(meta.get("runId") or "local-ping"),
                    "source": "system",
                    "targetTic": meta.get("tic") or None,
                    "phase": "LIVE",
                    "type": "system.ping",
                    "payload": {
                        "message": str(meta.get("message") or "Exoplanet.md live SSE test ping received"),
                        "client": str(meta.get("client") or "connect-ui"),
                        "ts": utc_now(),
                    },
                }
            )
            st = hub.stats()
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "seq": published["seq"],
                    "clients": st["sseClients"],
                    "ts": published["ts"],
                },
            )
            return

        if parsed.path != "/api/ingest":
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": f"Unknown endpoint: {parsed.path}"})
            return

        if not self.server.validate_bearer(self.headers.get("Authorization")):  # type: ignore[attr-defined]
            self._send_json(
                HTTPStatus.UNAUTHORIZED,
                {"ok": False, "error": "Missing or invalid Bearer token for --require-key mode"},
            )
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid Content-Length"})
            return

        if length <= 0 or length > 8 * 1024 * 1024:
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"ok": False, "error": "Body must be non-empty and <= 8 MB"},
            )
            return

        raw = self.rfile.read(length).decode("utf-8", errors="replace").strip()
        events: list[dict[str, Any]] = []
        try:
            # First try parsing as a single JSON object or JSON array
            parsed_body = json.loads(raw)
            if isinstance(parsed_body, dict):
                events.append(parsed_body)
            elif isinstance(parsed_body, list):
                for item in parsed_body:
                    if not isinstance(item, dict):
                        raise ValueError("JSON array items must be objects")
                    events.append(item)
            else:
                raise ValueError("Payload must be a JSON object, JSON array, or NDJSON lines")
        except json.JSONDecodeError:
            # Fallback to NDJSON (one JSON object per non-empty line)
            for idx, line in enumerate(raw.splitlines(), start=1):
                line = line.strip()
                if not line:
                    continue
                try:
                    item = json.loads(line)
                except json.JSONDecodeError as exc:
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": f"Invalid NDJSON at line {idx}: {exc}"},
                    )
                    return
                if not isinstance(item, dict):
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": f"NDJSON line {idx} must be a JSON object"},
                    )
                    return
                events.append(item)
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return

        hub: TelemetryHub = self.server.hub  # type: ignore[attr-defined]
        last_seq = 0
        for ev in events:
            published = hub.publish(ev)
            last_seq = published["seq"]

        st = hub.stats()
        self._send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "ingested": len(events),
                "lastSeq": last_seq,
                "clients": st["sseClients"],
            },
        )

    def _handle_sse(self, query_str: str) -> None:
        qs = urllib.parse.parse_qs(query_str)
        after_raw = self.headers.get("Last-Event-ID") or (qs.get("after", ["0"])[0])
        try:
            after_seq = max(0, int(after_raw))
        except ValueError:
            after_seq = 0

        hub: TelemetryHub = self.server.hub  # type: ignore[attr-defined]
        backlog, client_q = hub.subscribe(after_seq=after_seq)

        self.send_response(HTTPStatus.OK)
        self._send_cors()
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        def write_frame(ev: dict[str, Any]) -> None:
            payload = json.dumps(ev, separators=(",", ":"), allow_nan=False)
            frame = f"id: {ev['seq']}\ndata: {payload}\n\n"
            self.wfile.write(frame.encode("utf-8"))
            self.wfile.flush()

        try:
            self.wfile.write(f": connected {SERVICE_NAME} ({utc_now()})\n\n".encode("utf-8"))
            self.wfile.flush()

            last_sent = after_seq
            for ev in backlog:
                write_frame(ev)
                last_sent = ev["seq"]

            while True:
                try:
                    ev = client_q.get(timeout=HEARTBEAT_SEC)
                except queue.Empty:
                    self.wfile.write(f": heartbeat {utc_now()}\n\n".encode("utf-8"))
                    self.wfile.flush()
                    continue
                if ev is None:
                    break
                if ev["seq"] <= last_sent:
                    continue
                write_frame(ev)
                last_sent = ev["seq"]
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            hub.unsubscribe(client_q)

    def _serve_static(self, req_path: str) -> None:
        web_dir: Path = self.server.web_dir  # type: ignore[attr-defined]
        rel = urllib.parse.unquote(req_path.lstrip("/"))
        if not rel or rel.endswith("/"):
            rel = rel + "index.html"

        target = (web_dir / rel).resolve()
        try:
            target.relative_to(web_dir)
        except ValueError:
            self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Forbidden path"})
            return

        if target.is_dir():
            target = target / "index.html"

        if not target.exists() or not target.is_file():
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": f"Not found: /{rel}"})
            return

        ctype, _ = mimetypes.guess_type(str(target))
        if target.suffix == ".mjs":
            ctype = "application/javascript"
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
            ctype = f"{ctype}; charset=utf-8"

        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self._send_cors()
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache" if target.suffix in (".html", ".json") else "public, max-age=300")
        self.end_headers()
        self.wfile.write(data)


# ---------------------------------------------------------------------------
# HTTP Client Helper for `emit` and `replay`
# ---------------------------------------------------------------------------
def post_ingest(
    base_url: str,
    events: dict[str, Any] | list[dict[str, Any]],
    timeout: float = 10.0,
    api_key: str | None = None,
) -> dict[str, Any]:
    url = base_url.rstrip("/") + "/api/ingest"
    body = json.dumps(events, separators=(",", ":"), allow_nan=False).encode("utf-8")
    headers = {"Content-Type": "application/json; charset=utf-8"}
    tok = api_key or os.environ.get("EXO_API_KEY")
    if tok:
        headers["Authorization"] = f"Bearer {tok.strip()}"
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


# ---------------------------------------------------------------------------
# Subcommand Handlers
# ---------------------------------------------------------------------------
def cmd_serve(args: argparse.Namespace) -> int:
    web_dir = Path(args.web_dir).resolve()
    hub = TelemetryHub(maxlen=RING_BUFFER_SIZE)
    server = ExoConsoleServer(
        (args.host, args.port),
        web_dir,
        hub,
        api_key=args.api_key,
        require_key=args.require_key,
    )

    url = f"http://{args.host}:{args.port}"
    print("============================================================")
    print(f"  {SERVICE_NAME}")
    print(f"  URL         : {url}")
    print(f"  SSE Stream  : {url}/api/events  (ring buffer: {RING_BUFFER_SIZE} events)")
    print(f"  Ingest API  : POST {url}/api/ingest  (JSON or NDJSON)")
    print(f"  Local Key   : POST {url}/api/keys/local")
    print(f"  Test Ping   : POST {url}/api/test-ping")
    print(f"  Replays     : GET  {url}/api/replays")
    print(f"  Motive Fleet: GET  {url}/api/motive-fleet  (15s cache -> {MOTIVE_BASE})")
    print(f"  Health      : GET  {url}/api/health")
    print(f"  Web Root    : {web_dir}")
    if args.require_key:
        print(f"  Auth Mode   : --require-key enabled (EXO_API_KEY={server.get_local_key()})")
    else:
        print("  Auth Mode   : Local zero-friction (Bearer token accepted, optional on localhost)")
    print("============================================================", flush=True)

    # Emit initial system startup event into ring buffer
    hub.publish(
        {
            "runId": "console-boot",
            "source": "system",
            "phase": "QUEUE",
            "type": "session.started",
            "payload": {
                "service": SERVICE_NAME,
                "mode": "local",
                "protocol": PROTOCOL_VERSION,
                "port": args.port,
            },
        }
    )

    if args.open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    def _handle_sig(_signum: int, _frame: Any) -> None:
        hub.shutdown()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, _handle_sig)
    signal.signal(signal.SIGTERM, _handle_sig)

    try:
        server.serve_forever(poll_interval=0.25)
    finally:
        hub.shutdown()
        server.server_close()
        print("\n[exo_console] Server stopped cleanly.")
    return 0


def cmd_emit(args: argparse.Namespace) -> int:
    raw_data = sys.stdin.read() if args.data == "-" else args.data
    try:
        payload = json.loads(raw_data) if raw_data else {}
    except json.JSONDecodeError as exc:
        print(f"[emit] Invalid JSON in --data: {exc}", file=sys.stderr)
        return 2

    ev = {
        "v": PROTOCOL_VERSION,
        "runId": args.run_id,
        "ts": utc_now(),
        "source": args.source,
        "targetTic": args.tic,
        "phase": args.phase,
        "type": args.type,
        "payload": payload if isinstance(payload, dict) else {"value": payload},
    }
    try:
        res = post_ingest(args.url, ev, api_key=args.api_key)
    except urllib.error.URLError as exc:
        print(f"[emit] Failed to reach {args.url}: {exc}", file=sys.stderr)
        return 1

    print(f"[emit] ok={res.get('ok')} seq={res.get('lastSeq')} type={args.type} clients={res.get('clients')}")
    return 0


def build_replay_events(run_data: dict[str, Any]) -> list[tuple[float, dict[str, Any]]]:
    """Convert a packed exo.replay-run.v1 object into paced (delay_s, exo.telemetry.v1) events."""
    rid = run_data["runId"]
    out: list[tuple[float, dict[str, Any]]] = []

    def add(delay: float, source: str, phase: str, ev_type: str, payload: dict[str, Any], tic: str | None = None) -> None:
        out.append(
            (
                delay,
                {
                    "v": PROTOCOL_VERSION,
                    "runId": rid,
                    "source": source,
                    "targetTic": tic,
                    "phase": phase,
                    "type": ev_type,
                    "payload": payload,
                },
            )
        )

    targets = run_data.get("targets", [])
    add(
        0.1,
        "agent",
        "INTENT",
        "session.started",
        {
            "mode": "replay-live",
            "batchTag": run_data.get("runId"),
            "title": run_data.get("title"),
            "scriptName": run_data.get("pipelineVersion"),
            "scriptSha256": run_data.get("codeSha256"),
            "cohortSize": len(targets),
        },
    )
    add(
        0.2,
        "motive",
        "INTENT",
        "motive.intent_declared",
        {
            "protocolVersion": run_data.get("motive", {}).get("protocolVersion"),
            "purpose": "CONTROL" if run_data.get("taskKind") == "control-recovery" else "EXPLORATORY",
            "taskKind": run_data.get("taskKind"),
            "targetTics": [t["ticId"] for t in targets],
            "summary": run_data.get("motive", {}).get("summary"),
        },
    )

    for idx, t in enumerate(targets, start=1):
        tic = t["ticId"]
        star = t.get("star", {})
        add(
            0.25,
            "worker",
            "INVENTORY",
            "target.started",
            {
                "tic": tic,
                "label": t.get("label"),
                "index": idx,
                "total": len(targets),
                "teff": star.get("teff"),
                "rad": star.get("radiusRsun"),
                "tmag": star.get("tmag"),
                "dist": star.get("distPc"),
                "ra": star.get("raDeg"),
                "dec": star.get("decDeg"),
                "sectors": [s["sector"] for s in t.get("sectors", [])],
            },
            tic=tic,
        )

        narr = t.get("narrative", [])
        if narr:
            add(0.15, "agent", "INTENT", "agent.thought", {"stage": "PROPOSE", "title": t.get("label"), "text": narr[0]}, tic=tic)

        for s in t.get("sectors", []):
            add(
                0.15,
                "worker",
                "DOWNLOAD",
                "fits.verified",
                {
                    "tic": tic,
                    "sector": s["sector"],
                    "camera": s.get("camera"),
                    "ccd": s.get("ccd"),
                    "uri": s.get("uri"),
                    "sha256": s.get("sha256"),
                    "teff": star.get("teff"),
                    "rad": star.get("radiusRsun"),
                    "logg": star.get("logg"),
                    "tmag": star.get("tmag"),
                    "ra": star.get("raDeg"),
                    "dec": star.get("decDeg"),
                    "crowdsap": s.get("crowdsap"),
                    "flfrcsap": s.get("flfrcsap"),
                    "apertureMask11x11": s.get("aperture11x11"),
                },
                tic=tic,
            )
            fn = s.get("funnel") or {}
            add(
                0.10,
                "worker",
                "DETREND",
                "preprocess.mask",
                {
                    "tic": tic,
                    "sector": s["sector"],
                    "totalCadences": fn.get("raw", 0),
                    "q0Cadences": fn.get("qualityZero", 0),
                    "afterEdgeTrim": fn.get("edgeTrimmed", 0),
                    "afterFlareClip": fn.get("flareClipped", 0),
                },
                tic=tic,
            )
            if s.get("rotP") is not None:
                rs = t.get("rotationSpectrum") or {}
                add(
                    0.12,
                    "worker",
                    "DETREND",
                    "preprocess.rot_prewhite",
                    {
                        "tic": tic,
                        "sector": s["sector"],
                        "triggered": True,
                        "rotPeriodDays": s["rotP"],
                        "maxLsPower": rs.get("peakPower", 0.25),
                    },
                    tic=tic,
                )

        for ps in t.get("passes", []):
            add(
                0.35,
                "worker",
                "BLS",
                "bls.pass_result",
                {
                    "tic": tic,
                    "passIndex": ps["pass"],
                    "P": ps["periodDays"],
                    "T0": ps["epochBjdTdb"],
                    "durH": ps["durationHours"],
                    "blsSnr": ps["snr"],
                    "sde": ps["sde"],
                },
                tic=tic,
            )
            vet = ps.get("vetting", {})
            oe = vet.get("oddEven", {})
            sec_v = vet.get("secondary", {})
            flt = vet.get("flatness", {})
            sap = vet.get("sap", {})
            cen = vet.get("centroid", {})
            add(
                0.25,
                "worker",
                "VETTING",
                "vet.result",
                {
                    "tic": tic,
                    "passIndex": ps["pass"],
                    "status": ps["status"],
                    "dep": ps["depthPpm"],
                    "derr": ps["depthErrPpm"],
                    "snr": ps["snr"],
                    "nTr": ps["nTransits"],
                    "mFrac": ps["maxSingleFrac"],
                    "secGe2": ps["sectorsGe2"],
                    "oe": {"st": oe.get("status"), "sig": oe.get("sigma"), "odd": oe.get("oddPpm"), "even": oe.get("evenPpm")},
                    "sec": {"st": sec_v.get("status"), "sig": sec_v.get("sigma"), "rat": sec_v.get("ratio")},
                    "flat": {"st": flt.get("status"), "sig": flt.get("sigma"), "rat": flt.get("ratio")},
                    "sap": {"st": sap.get("status"), "rat": sap.get("ratio")},
                    "cen": {"st": cen.get("status"), "px": cen.get("shiftPx"), "sig": cen.get("sigma")},
                    "perSector": vet.get("perSector"),
                    "physical": vet.get("physical"),
                },
                tic=tic,
            )

        dv = t.get("deepVet")
        if dv:
            add(0.3, "worker", "DEEP_VET", "deepvet.holdout", {"tic": tic, **dv["holdout"]}, tic=tic)
            tpf_summary = {k: v for k, v in dv["tpf"].items() if k not in ("ootImg", "inImg", "diffImg", "aperture")}
            add(0.3, "worker", "DEEP_VET", "deepvet.tpf_diff", {"tic": tic, **tpf_summary}, tic=tic)
            add(0.25, "worker", "CATALOG", "deepvet.catalogs", {"tic": tic, **dv["catalogs"]}, tic=tic)

        if len(narr) >= 3:
            add(0.15, "agent", "VETTING", "agent.thought", {"stage": "DECIDE", "title": t.get("label"), "text": narr[-1]}, tic=tic)

        add(
            0.2,
            "worker",
            "VETTING",
            "target.classified",
            {
                "tic": tic,
                "label": t.get("label"),
                "status": t["status"],
                "motiveClass": t["classification"],
                "classification": t["classification"],
                "edgeCaseFlags": t.get("edgeCaseFlags", []),
            },
            tic=tic,
        )

    add(
        0.2,
        "motive",
        "COMPLETE",
        "motive.completed",
        {
            "runId": rid,
            "summary": run_data.get("motive", {}).get("summary"),
            "checkingScope": "STRUCTURE_ONLY",
            "scientificStatus": "NOT_VALIDATED",
        },
    )
    return out


def cmd_replay(args: argparse.Namespace) -> int:
    data_dir = Path(args.data_dir).resolve()
    manifest_path = data_dir / "manifest.json"
    if not manifest_path.exists():
        print(f"[replay] manifest.json not found at {manifest_path}", file=sys.stderr)
        return 1

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    runs = manifest.get("runs", [])
    if args.run == "all":
        selected = runs
    else:
        selected = [r for r in runs if r["runId"] == args.run]
        if not selected:
            avail = ", ".join(r["runId"] for r in runs)
            print(f"[replay] Unknown run '{args.run}'. Available: {avail}", file=sys.stderr)
            return 2

    speed = max(0.05, float(args.speed))
    total_sent = 0
    for entry in selected:
        rpath = (data_dir.parent / entry["file"]).resolve()
        run_data = json.loads(rpath.read_text(encoding="utf-8"))
        events = build_replay_events(run_data)
        print(f"[replay] Streaming {entry['runId']} ({len(events)} events @ {speed:.2f}x) -> {args.url}", flush=True)
        for delay, ev in events:
            ev["ts"] = utc_now()
            try:
                post_ingest(args.url, ev, api_key=args.api_key)
            except urllib.error.URLError as exc:
                print(f"[replay] Error posting to {args.url}: {exc}", file=sys.stderr)
                return 1
            total_sent += 1
            if delay > 0:
                time.sleep(delay / speed)

    print(f"[replay] Done. Streamed {total_sent} events across {len(selected)} run(s).")
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="exo_console.py",
        description=f"{SERVICE_NAME} — Zero-dependency static UI server, SSE hub, and replay streamer.",
    )
    sub = p.add_subparsers(dest="command", required=True)

    p_serve = sub.add_parser("serve", help="Start static UI + live SSE telemetry server")
    p_serve.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    p_serve.add_argument("--port", type=int, default=8765, help="Bind port (default: 8765)")
    p_serve.add_argument("--web-dir", default=str(DEFAULT_WEB_DIR), help="Path to the console static directory")
    p_serve.add_argument("--api-key", default=None, help="Optional fixed local API key (default: auto-generated exo_local_...)")
    p_serve.add_argument("--require-key", action="store_true", help="Require Authorization: Bearer <key> on POST /api/ingest")
    p_serve.add_argument("--open", action="store_true", help="Open console URL in default browser")
    p_serve.set_defaults(func=cmd_serve)

    p_emit = sub.add_parser("emit", help="Push a single exo.telemetry.v1 event to a running console")
    p_emit.add_argument("--url", default="http://127.0.0.1:8765", help="Console base URL")
    p_emit.add_argument("--type", required=True, help="Event type (e.g. agent.thought, bls.pass_result)")
    p_emit.add_argument("--data", default="{}", help="JSON object payload (or '-' to read stdin)")
    p_emit.add_argument("--run-id", default="live-session", help="Run identifier")
    p_emit.add_argument("--tic", default=None, help="Optional TIC ID")
    p_emit.add_argument("--phase", default="LIVE", help="Pipeline phase (INTENT, BLS, VETTING, etc.)")
    p_emit.add_argument("--source", default="agent", help="Event source (agent|worker|system)")
    p_emit.add_argument("--api-key", default=None, help="Optional Bearer key (or set EXO_API_KEY env var)")
    p_emit.set_defaults(func=cmd_emit)

    p_replay = sub.add_parser("replay", help="Stream a packed real TESS run as live SSE events")
    p_replay.add_argument("--url", default="http://127.0.0.1:8765", help="Console base URL")
    p_replay.add_argument("--run", required=True, help="Run ID (e.g. run_t1_toi270) or 'all'")
    p_replay.add_argument("--speed", type=float, default=2.0, help="Playback speed multiplier (default: 2.0)")
    p_replay.add_argument("--data-dir", default=str(DEFAULT_WEB_DIR / "data"), help="Path to the replay data directory")
    p_replay.add_argument("--api-key", default=None, help="Optional Bearer key (or set EXO_API_KEY env var)")
    p_replay.set_defaults(func=cmd_replay)

    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
