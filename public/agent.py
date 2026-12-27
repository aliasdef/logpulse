#!/usr/bin/env python3
"""Logpulse collector v2: operational logs or Wazuh 4.x alerts.json. Python 3.9+."""
import json
import fcntl
import os
import re
import signal
import ssl
import stat
import threading
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, build_opener, HTTPRedirectHandler, HTTPSHandler

URL = os.environ.get("LOGPULSE_URL", "").rstrip("/")
TOKEN = os.environ.get("LOGPULSE_TOKEN", "")
MODE = os.environ.get("LOGPULSE_MODE", "logs")
DEFAULT_FILES = "/var/ossec/logs/alerts/alerts.json" if MODE == "wazuh" else "/var/log/nginx/error.log"
FILES = [p.strip() for p in os.environ.get("LOGPULSE_FILES", DEFAULT_FILES).split(",") if p.strip()]
DEFAULT_SPOOL = Path.home() / ".local/state/logpulse" / ("wazuh-spool.json" if MODE == "wazuh" else "spool.json")
SPOOL = Path(os.environ.get("LOGPULSE_SPOOL", str(DEFAULT_SPOOL)))
MAX_QUEUE = 10000
MAX_LINE = 262144 if MODE == "wazuh" else 65536
running = True
handles = {}
FILE_ROOTS = {}
STOP = threading.Event()
STORE = None

class ConfigurationError(Exception):
    pass

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # Never forward an agent token through a redirect.

TLS_CONTEXT = ssl.create_default_context(purpose=ssl.Purpose.SERVER_AUTH)
TLS_CONTEXT.minimum_version = ssl.TLSVersion.TLSv1_2
OPENER = build_opener(NoRedirect(), HTTPSHandler(context=TLS_CONTEXT))

def stop(_signal, _frame):
    global running
    running = False
    STOP.set()

SECRET_KEY = re.compile(r"(?:authorization|cookie|password|passwd|pwd|secret|api[_-]?key|token|private[_-]?key|secret[_-]?(?:access[_-]?)?key)$", re.I)

def redact_text(message):
    message = message.replace("\x00", "")
    message = re.sub(r"((?:[\"']?)(?:authorization|proxy-authorization)(?:[\"']?)\s*[:=]\s*[\"']?(?:Bearer|Basic|Token|ApiKey|Digest)\s+)[^\s,\"';&}\]]+", r"\1[REDACTED]", message, flags=re.I)
    message = re.sub(r"(\b(?:set-)?cookie\s*:[ \t]*)[^\r\n\"']+", r"\1[REDACTED]", message, flags=re.I | re.ASCII)
    message = re.sub(r"\b(Bearer[ \t]+)[A-Za-z0-9._~+/-]{16,}=*", r"\1[REDACTED]", message, flags=re.I | re.ASCII)
    pattern = r"((?:[\"']?)(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token|client[_-]?secret|private[_-]?key|secret[_-]?(?:access[_-]?)?key)(?:[\"']?)\s*[=:]\s*)(\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|[^\s,\"';&}\]]+)"
    def replace_value(match):
        value = match.group(2)
        replacement = '"[REDACTED]"' if value.startswith('"') else "'[REDACTED]'" if value.startswith("'") else "[REDACTED]"
        return match.group(1) + replacement
    message = re.sub(pattern, replace_value, message, flags=re.I)
    message = re.sub(r"(--(?:password|passwd|secret|token|api-key)[ \t]+)[^\s\"']+", r"\1[REDACTED]", message, flags=re.I)
    # Bounded repetitions: long lines must not cause quadratic backtracking.
    message = re.sub(r"([a-z][a-z0-9+.-]{0,31}://[^\s:@/]{0,256}:)[^\s@/]{1,512}@", r"\1[REDACTED]@", message, flags=re.I)
    return re.sub(r"\b(?:bot)?\d{6,12}:[A-Za-z0-9_-]{30,}\b", "[REDACTED]", message)

def scrub(value, depth=0):
    if depth > 16:
        return "[TRUNCATED]"
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, list):
        return [scrub(item, depth + 1) for item in value]
    if isinstance(value, dict):
        return {key: "[REDACTED]" if SECRET_KEY.search(key) else scrub(item, depth + 1) for key, item in value.items()}
    return value

def redact(message):
    try:
        value = json.loads(message)
        if isinstance(value, (dict, list)):
            return json.dumps(scrub(value), ensure_ascii=False, separators=(",", ":"))
    except (ValueError, RecursionError):
        pass
    return redact_text(message)

def clean(value, maximum):
    return redact(str(value).strip()[:maximum * 2])[:maximum] if isinstance(value, (str, int, float)) and not isinstance(value, bool) else ""

def names(value, maximum=100):
    return list(dict.fromkeys(clean(v, 100) for v in value[:maximum] if isinstance(v, str) and v.strip())) if isinstance(value, list) else []

def infer_level(raw):
    if re.search(r"\b(error|err|fatal|critical|crit|emerg|panic|failed|denied|refused)\b|out of memory|no space left", raw, re.I | re.ASCII):
        return "ERROR"
    if re.search(r"\b(warn|warning|alert)\b|exceeded|timed out", raw, re.I | re.ASCII):
        return "WARN"
    return "DEBUG" if re.search(r"\b(debug|trace)\b", raw, re.I | re.ASCII) else "INFO"

def source_for(path):
    if "/nginx/" in path:
        return "nginx"
    if "postgres" in path:
        return "postgres"
    return Path(path).name if Path(path).name in ("auth.log", "syslog") else Path(path).stem

def prepare_log(message, path):
    source, hint = source_for(path), ""
    try:
        parsed = json.loads(message)
        if isinstance(parsed, dict):
            candidate = parsed.get("message") if isinstance(parsed.get("message"), str) else parsed.get("msg")
            if isinstance(candidate, str):
                message = candidate
            hint = clean(parsed.get("level", parsed.get("severity", "")), 30)
    except ValueError:
        pass
    if source in ("system", "auth", "auth.log", "syslog"):
        matched = re.search(r"\b(sshd|nginx|systemd|postgres|kernel)(?:\[\d+\])?[:\s]", message, re.I | re.ASCII)
        if matched:
            source = matched.group(1).lower()
    level = hint.upper() if hint.upper() in ("INFO", "WARN", "ERROR", "DEBUG") else infer_level(hint or message)
    return {"id": str(uuid.uuid4()), "timestamp": datetime.now(timezone.utc).isoformat(), "source": source, "level": level, "message": redact(message[:16000])[:8000]}

def timestamp_seconds(value):
    if not isinstance(value, str) or not re.match(r"^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$", value, re.I):
        raise ValueError("timestamp must be ISO with timezone")
    # Python < 3.11 accepts neither "+0000" (the Wazuh format) nor arbitrary fraction lengths.
    value = re.sub(r"[Zz]$", "+00:00", value)
    value = re.sub(r"([+-]\d{2})(\d{2})$", r"\1:\2", value)
    value = re.sub(r"\.(\d+)", lambda m: "." + m.group(1)[:6].ljust(6, "0"), value, count=1)
    return datetime.fromisoformat(value).timestamp()

def prepare_wazuh(message):
    alert = json.loads(message)
    if not isinstance(alert, dict) or not isinstance(alert.get("rule"), dict):
        raise ValueError("Expected Wazuh 4.x alert with rule; Wazuh 5/WCS is not supported")
    rule = alert["rule"]
    manager = alert.get("manager") if isinstance(alert.get("manager"), dict) else {}
    agent = alert.get("agent") if isinstance(alert.get("agent"), dict) else {}
    alert_id = alert.get("id", "")
    if not isinstance(alert_id, str) or not re.fullmatch(r"[a-zA-Z0-9._:-]{1,128}", alert_id.strip()):
        raise ValueError("Missing or invalid Wazuh alert id")
    rule_id = clean(rule.get("id"), 20)
    if not re.fullmatch(r"[0-9]{1,20}", rule_id):
        raise ValueError("Invalid rule.id")
    level = rule.get("level")
    if not isinstance(level, (int, float)) or isinstance(level, bool) or level != int(level) or not 0 <= level <= 16:
        raise ValueError("Invalid rule.level")
    manager_name = clean(manager.get("name"), 128)
    if not manager_name:
        raise ValueError("Missing manager.name")
    if timestamp_seconds(alert.get("timestamp")) > time.time() + 60:
        raise ValueError("Wazuh time is in the future; check NTP")
    agent_id = clean(agent.get("id"), 20)
    if agent_id and not re.fullmatch(r"[0-9]{1,20}", agent_id):
        raise ValueError("Invalid agent.id")
    decoder = alert.get("decoder") if isinstance(alert.get("decoder"), dict) else {}
    mitre = rule.get("mitre") if isinstance(rule.get("mitre"), dict) else {}
    syscheck = alert.get("syscheck") if isinstance(alert.get("syscheck"), dict) else {}
    # Keep a strict allowlist, never the arbitrary data object or the complete input JSON.
    return {"id": alert_id.strip(), "timestamp": alert["timestamp"], "rule": {"id": rule_id, "level": int(level), "description": clean(rule.get("description"), 500) or "Сработало правило Wazuh " + rule_id, "groups": names(rule.get("groups")), "mitre": {"id": names(mitre.get("id"), 30)}}, "manager": {"name": manager_name}, "agent": {"id": agent_id, "name": clean(agent.get("name"), 128), "ip": clean(agent.get("ip"), 80)}, "decoder": {"name": clean(decoder.get("name"), 80)}, "location": clean(alert.get("location"), 250), "syscheck": {"path": clean(syscheck.get("path"), 350)}, "full_log": clean(alert.get("full_log"), 8000)}

def should_collect(event, policy, mode, retention_days=30):
    if not policy.get("enabled", False):
        return False
    if timestamp_seconds(event["timestamp"]) < time.time() - retention_days * 86400:
        return False
    lower = lambda values: [s.lower() for s in values]
    if mode == "wazuh":
        w, rule = policy["wazuh"], event["rule"]
        groups = lower(rule["groups"])
        if rule["id"] in w["excludedRuleIds"] or any(g in groups for g in lower(w["excludedGroups"])):
            return False
        if rule["level"] < w["minLevel"]:
            return False
        if w["ruleIds"] and rule["id"] not in w["ruleIds"]:
            return False
        if w["groups"] and not any(g in groups for g in lower(w["groups"])):
            return False
        if w["agentIds"] and event["agent"]["id"] not in w["agentIds"]:
            return False
        message = ("[Wazuh #%s · level %s] %s%s" % (rule["id"], rule["level"], rule["description"], "\n" + event["full_log"] if event["full_log"] else ""))[:8000]
    else:
        source = event["source"].lower()
        if source in lower(policy["excludedSources"]):
            return False
        if policy["sources"] and source not in lower(policy["sources"]):
            return False
        if event["level"] not in policy["levels"]:
            return False
        message = event["message"]
    message = message.lower()
    if any(text in message for text in lower(policy["excludeText"])):
        return False
    return not policy["includeText"] or any(text in message for text in lower(policy["includeText"]))

class SpoolStore:
    """POSIX single-writer state, anchored to a verified directory descriptor."""
    def __init__(self, path):
        path = Path(os.path.abspath(path))
        self.name = path.name
        self.dirfd = None
        self.lockfd = None
        if not self.name:
            raise ConfigurationError("Spool must be a file in a dedicated directory")
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
        directory = os.open("/", flags)
        try:
            for part in path.parent.parts[1:]:
                try:
                    child = os.open(part, flags, dir_fd=directory)
                except FileNotFoundError:
                    os.mkdir(part, 0o700, dir_fd=directory)
                    child = os.open(part, flags, dir_fd=directory)
                os.close(directory)
                directory = child
            info = os.fstat(directory)
            if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) & 0o022:
                raise ConfigurationError("Spool directory must belong to this user and not be group/world writable")
            self.dirfd = directory
            self.lockfd = os.open(self.name + ".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600, dir_fd=self.dirfd)
            self._verify(os.fstat(self.lockfd))
            os.fchmod(self.lockfd, 0o600)
            try:
                fcntl.flock(self.lockfd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ConfigurationError("Another collector is using this spool") from None
        except BaseException:
            if self.lockfd is not None:
                os.close(self.lockfd); self.lockfd = None
            os.close(directory); self.dirfd = None
            raise

    @staticmethod
    def _verify(info):
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) & 0o022:
            raise ConfigurationError("Unsafe spool file: require an owned regular file, one link and no group/world writes")

    def load(self):
        try:
            descriptor = os.open(self.name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=self.dirfd)
        except FileNotFoundError:
            return {"queue": [], "cursors": {}}
        try:
            info = os.fstat(descriptor); self._verify(info)
            if info.st_size > 512 * 1024 * 1024:
                raise ConfigurationError("Spool is too large; back it up and inspect offline")
            os.fchmod(descriptor, 0o600)
            with os.fdopen(descriptor, "r", encoding="utf-8") as handle:
                descriptor = None
                value = json.load(handle)
            if not isinstance(value, dict) or not isinstance(value.get("queue"), list) or not isinstance(value.get("cursors"), dict) or len(value["queue"]) > MAX_QUEUE or any(not isinstance(item, dict) for item in value["queue"]):
                raise ConfigurationError("Invalid spool structure; repair from a backup")
            return value
        finally:
            if descriptor is not None:
                os.close(descriptor)

    def save(self, state):
        temporary = "." + self.name + ".tmp-" + uuid.uuid4().hex
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=self.dirfd)
        try:
            os.fchmod(descriptor, 0o600)
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                descriptor = None
                json.dump(state, handle, ensure_ascii=True)
                handle.flush(); os.fsync(handle.fileno())
            try:
                self._verify(os.stat(self.name, dir_fd=self.dirfd, follow_symlinks=False))
            except FileNotFoundError:
                pass
            os.replace(temporary, self.name, src_dir_fd=self.dirfd, dst_dir_fd=self.dirfd)
            os.fsync(self.dirfd)
        finally:
            if descriptor is not None:
                os.close(descriptor)
            try:
                os.unlink(temporary, dir_fd=self.dirfd)
            except FileNotFoundError:
                pass

    def close(self):
        if self.lockfd is not None:
            os.close(self.lockfd); self.lockfd = None
        if self.dirfd is not None:
            os.close(self.dirfd); self.dirfd = None

def persist(state):
    if STORE is None:
        raise ConfigurationError("State storage has not been initialized")
    STORE.save(state)

def open_log(path):
    root = FILE_ROOTS.setdefault(path, os.path.realpath(os.path.dirname(path)))
    target = os.path.realpath(path)
    if os.path.commonpath((root, target)) != root:
        raise PermissionError("Log symlink escapes the configured directory")
    descriptor = os.open(target, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    try:
        info = os.fstat(descriptor)
        if not stat.S_ISREG(info.st_mode):
            raise PermissionError("Only regular log files are supported")
        handle = os.fdopen(descriptor, "rb")
        descriptor = None
        return handle, info
    finally:
        if descriptor is not None:
            os.close(descriptor)

def reject(state, identifier, reason):
    state["counters"]["invalid"] += 1
    state["rejections"].append({"id": str(identifier)[:128], "reason": redact(str(reason))[:240], "at": datetime.now(timezone.utc).isoformat()})
    state["rejections"] = state["rejections"][-20:]

def collect(state, config):
    if not config["policy"]["enabled"]:
        return False
    changed = False
    for path in FILES:
        if len(state["queue"]) >= MAX_QUEUE:
            break
        try:
            handle = handles.get(path)
            try:
                current = os.stat(path)
            except (FileNotFoundError, PermissionError):
                if handle is None:
                    raise
                current = None
            opened = os.fstat(handle.fileno()) if handle else None
            rotated = bool(opened and current and (opened.st_dev, opened.st_ino) != (current.st_dev, current.st_ino))
            if handle and rotated and handle.tell() >= opened.st_size:
                handle.close(); handles.pop(path, None); handle = None
            if handle is None:
                handle, current = open_log(path); handles[path] = handle; rotated = False
                saved = state["cursors"].get(path)
                if saved and saved["inode"] == current.st_ino and saved.get("device", current.st_dev) == current.st_dev and saved["offset"] <= current.st_size:
                    handle.seek(saved["offset"])
                elif not saved and os.environ.get("LOGPULSE_FROM_START") != "1":
                    handle.seek(0, os.SEEK_END)
            actual = os.fstat(handle.fileno())
            if actual.st_size < handle.tell():
                handle.seek(0)
            for _ in range(min(200, MAX_QUEUE - len(state["queue"]))):
                before = handle.tell()
                line = handle.readline(MAX_LINE + 1)
                if not line:
                    break
                if not line.endswith(b"\n") and len(line) <= MAX_LINE and not rotated:
                    handle.seek(before); break
                oversized = len(line) > MAX_LINE
                if oversized and not line.endswith(b"\n"):
                    while True:
                        remainder = handle.readline(MAX_LINE)
                        if not remainder or remainder.endswith(b"\n"):
                            break
                message = line.decode("utf-8", errors="replace").strip()
                if message:
                    state["counters"]["read"] += 1
                    try:
                        if oversized and MODE == "wazuh":
                            raise ValueError("Wazuh line exceeds 256 KiB")
                        event = prepare_wazuh(message) if MODE == "wazuh" else prepare_log(message, path)
                        if should_collect(event, config["policy"], MODE, config["retentionDays"]):
                            state["queue"].append(event)
                        else:
                            state["counters"]["filtered"] += 1
                    except (ValueError, TypeError, KeyError, OverflowError) as error:
                        reject(state, "unparsed", type(error).__name__ + ": " + str(error))
                changed = True
            cursor = {"inode": actual.st_ino, "device": actual.st_dev, "offset": handle.tell()}
            if state["cursors"].get(path) != cursor:
                changed = True
            state["cursors"][path] = cursor
        except OSError as error:
            if int(time.time()) % 60 < 3:
                print("Cannot read configured log #%d (%s)" % (FILES.index(path) + 1, type(error).__name__), file=sys.stderr, flush=True)
    return changed

def request_json(path, payload=None):
    data = json.dumps(payload, ensure_ascii=True).encode("utf-8") if payload is not None else None
    request = Request(URL + path, data=data, headers={"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json"}, method="POST" if data is not None else "GET")
    with OPENER.open(request, timeout=25) as response:
        raw = response.read(1048577)
        if len(raw) > 1048576:
            raise ValueError("Response too large")
        return json.loads(raw)

def load_config(state):
    config = request_json("/api/collector/config")
    if not isinstance(config, dict) or not isinstance(config.get("policy"), dict) or config["policy"].get("version") != 1:
        raise ConfigurationError("Unsupported policy response; upgrade the panel before the agent")
    if config.get("server", {}).get("kind") != MODE:
        raise ConfigurationError("Token kind does not match LOGPULSE_MODE")
    if state.get("server_id") and state["server_id"] != config["server"]["id"]:
        raise ConfigurationError("Spool belongs to another connector; use a separate LOGPULSE_SPOOL")
    state["server_id"] = config["server"]["id"]
    state["config"] = config
    persist(state)
    return config

def make_batch(state, enabled=True):
    batch, size = [], 0
    if not enabled:
        return batch
    for event in state["queue"][:100]:
        event_size = len(json.dumps(event, ensure_ascii=True).encode("utf-8")) + 2
        if batch and size + event_size > 500000:
            break
        batch.append(event); size += event_size
    return batch

def main():
    global STORE
    parsed = urlparse(URL)
    if MODE not in ("logs", "wazuh"):
        sys.exit("LOGPULSE_MODE must be logs or wazuh")
    if not parsed.hostname or (parsed.scheme != "https" and not (parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1", "::1"))):
        sys.exit("Set LOGPULSE_URL to HTTPS. HTTP is only allowed for localhost.")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        sys.exit("LOGPULSE_URL must not contain credentials, a query, or a fragment.")
    if not re.fullmatch(r"[a-f0-9]{64}", TOKEN):
        sys.exit("Set LOGPULSE_TOKEN to the token of this connector.")
    if not FILES or len(FILES) > 100 or any(not os.path.isabs(path) for path in FILES):
        sys.exit("LOGPULSE_FILES must name 1-100 absolute local file paths.")
    try:
        STORE = SpoolStore(SPOOL)
        state = STORE.load()
    except (OSError, ValueError, ConfigurationError) as error:
        if STORE is not None:
            STORE.close()
        print("Cannot open safe spool (%s). Inspect ownership, permissions and backup." % type(error).__name__, file=sys.stderr, flush=True)
        return 1
    if state.get("mode", MODE) != MODE:
        STORE.close()
        sys.exit("Do not reuse a spool file between logs and wazuh modes.")
    state["mode"] = MODE
    state.setdefault("counters", {"read": 0, "filtered": 0, "invalid": 0})
    state.setdefault("rejections", [])
    if MODE == "logs":
        for event in state["queue"]:
            if isinstance(event.get("message"), str):
                event["message"] = redact(event["message"])[:8000]
    signal.signal(signal.SIGTERM, stop); signal.signal(signal.SIGINT, stop)
    retry_delay, last_sent, last_config_attempt = 3, 0.0, -60.0
    config = state.get("config")
    print("Logpulse collector v2 started in %s mode; %d explicit files." % (MODE, len(FILES)), flush=True)
    try:
        while running:
            if config is None or time.monotonic() - last_config_attempt >= 60:
                last_config_attempt = time.monotonic()
                try:
                    config = load_config(state)
                except ConfigurationError as error:
                    print(str(error), file=sys.stderr, flush=True)
                    return 1
                except (HTTPError, URLError, TimeoutError, ValueError, OSError) as error:
                    print("Policy fetch failed (%s); %s." % (type(error).__name__, "using cached policy" if config else "no reading until policy is available"), file=sys.stderr, flush=True)
                    if config is None:
                        STOP.wait(retry_delay); retry_delay = min(60, retry_delay * 2); continue
            if collect(state, config):
                persist(state)
            batch = make_batch(state, config["policy"]["enabled"])
            if batch or time.monotonic() - last_sent >= 15:
                field = "alerts" if MODE == "wazuh" else "events"
                endpoint = "/api/integrations/wazuh/ingest" if MODE == "wazuh" else "/api/ingest"
                stats = dict(state["counters"], queue=len(state["queue"]))
                try:
                    result = request_json(endpoint, {field: batch, "collector": stats})
                    if not isinstance(result, dict):
                        raise ValueError("Invalid server acknowledgement")
                    counts = [result.get(key, 0) for key in ("accepted", "duplicates", "filtered", "rejected")]
                    if not result.get("ok") or any(not isinstance(v, int) or isinstance(v, bool) or v < 0 for v in counts) or sum(counts) != len(batch):
                        raise ValueError("Server did not acknowledge the entire batch")
                    indices = result.get("rejectedIndices", [])
                    if not isinstance(indices, list) or len(indices) != counts[3] or any(not isinstance(i, int) or isinstance(i, bool) or i < 0 or i >= len(batch) for i in indices) or len(set(indices)) != len(indices):
                        raise ValueError("Invalid rejection acknowledgement")
                    messages = {item["index"]: item["error"] for item in result.get("errors", []) if isinstance(item, dict) and "index" in item and "error" in item}
                    for index in indices:
                        reject(state, batch[index].get("id", "unknown"), messages.get(index, "Rejected by server; inspect source alert"))
                    del state["queue"][:len(batch)]
                    persist(state)
                    last_sent = time.monotonic(); retry_delay = 3
                except (HTTPError, URLError, TimeoutError, ValueError, OSError) as error:
                    print("Delivery failed (%s%s); queue preserved, retry in %ds." % (type(error).__name__, (" " + str(error.code)) if isinstance(error, HTTPError) else "", retry_delay), file=sys.stderr, flush=True)
                    STOP.wait(retry_delay); retry_delay = min(60, retry_delay * 2); continue
            # Drain a backlog quickly; idle polling stays slow.
            STOP.wait((0.1 if state["queue"] else 1) if batch else 3)
    finally:
        try:
            persist(state)
        finally:
            for handle in handles.values():
                handle.close()
            STORE.close()
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print("Collector stopped safely (%s). Check configuration, state storage and server health." % type(error).__name__, file=sys.stderr, flush=True)
        sys.exit(1)
