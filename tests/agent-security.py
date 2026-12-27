import sys
sys.dont_write_bytecode = True
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import ssl
import stat
import subprocess
import tempfile
import threading
import unittest
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener, HTTPSHandler
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("audited_agent", Path(__file__).resolve().parents[1] / "public/agent.py")
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)

def policy():
    return {"enabled": True, "levels": ["INFO", "WARN", "ERROR", "DEBUG"], "sources": [], "excludedSources": [], "includeText": [], "excludeText": [], "wazuh": {"minLevel": 7, "groups": [], "excludedGroups": [], "ruleIds": [], "excludedRuleIds": [], "agentIds": []}}

class AgentSecurity(unittest.TestCase):
    def tearDown(self):
        for handle in agent.handles.values():
            handle.close()
        agent.handles.clear()
        agent.FILE_ROOTS.clear()

    def test_masking_json_and_text(self):
        samples = [
            "password=fixture-sensitive-value",
            '{"password":"fixture-sensitive-value","nested":{"access_token":"fixture-sensitive-value"}}',
            '{"Authorization":"Bearer fixture-sensitive-value","cookie":"fixture-sensitive-value"}',
            "authorization: Basic fixture-sensitive-value",
            "refresh_token='fixture-sensitive-value'",
            "url=https://person:fixture-sensitive-value@example.invalid/path",
        ]
        for sample in samples:
            result = agent.redact(sample)
            self.assertNotIn("fixture-sensitive-value", result)
            self.assertIn("[REDACTED]", result)
        parsed = json.loads(agent.redact('{"token":"fixture-sensitive-value","safe":7}'))
        self.assertEqual(parsed["safe"], 7)
        self.assertEqual(parsed["token"], "[REDACTED]")

    def test_private_atomic_state_and_single_writer(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "state" / "spool.json"
            store = agent.SpoolStore(path)
            try:
                state = {"queue": [{"message": "тест \ud800"}], "cursors": {}}
                store.save(state)
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
                os.chmod(path, 0o644)
                self.assertEqual(store.load(), state)
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
                with self.assertRaises(agent.ConfigurationError):
                    agent.SpoolStore(path)
                victim = Path(directory) / "untouched.txt"
                victim.write_text("unchanged")
                path.with_suffix(".tmp").symlink_to(victim)
                store.save(state)
                self.assertEqual(victim.read_text(), "unchanged")
                path.unlink(); path.symlink_to(victim)
                with self.assertRaises((OSError, agent.ConfigurationError)):
                    store.load()
                with self.assertRaises((OSError, agent.ConfigurationError)):
                    store.save(state)
                self.assertEqual(victim.read_text(), "unchanged")
            finally:
                store.close()
            unsafe = Path(directory) / "shared"
            unsafe.mkdir(mode=0o777); unsafe.chmod(0o777)
            with self.assertRaises(agent.ConfigurationError):
                agent.SpoolStore(unsafe / "spool.json")

    def test_rotation_gap_partial_line_and_copytruncate(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {"LOGPULSE_FROM_START": "1"}):
            path = Path(directory) / "application.log"
            path.write_text("first line\npartial", encoding="utf8")
            agent.MODE = "logs"; agent.FILES = [str(path)]
            state = {"queue": [], "cursors": {}, "counters": {"read": 0, "filtered": 0, "invalid": 0}, "rejections": []}
            config = {"policy": policy(), "retentionDays": 30}
            agent.collect(state, config)
            path.rename(path.with_suffix(".old"))
            agent.collect(state, config)
            path.write_text("new line\n", encoding="utf8")
            agent.collect(state, config); agent.collect(state, config)
            self.assertEqual([e["message"] for e in state["queue"]], ["first line", "partial", "new line"])
            path.write_text("x\n", encoding="utf8")
            agent.collect(state, config)
            self.assertEqual(state["queue"][-1]["message"], "x")

    def test_log_symlinks_and_no_sensitive_diagnostics(self):
        with tempfile.TemporaryDirectory() as directory, tempfile.TemporaryDirectory() as outside:
            root = Path(directory); target = root / "archive" / "today.json"
            target.parent.mkdir(); target.write_text("event\n")
            link = root / "alerts.json"; link.symlink_to(target)
            handle, _ = agent.open_log(str(link)); self.assertEqual(handle.read(), b"event\n"); handle.close()
            protected = Path(outside) / "not-a-log"; protected.write_text("do not read")
            link.unlink(); link.symlink_to(protected)
            with self.assertRaises(PermissionError):
                agent.open_log(str(link))
            fixture_token = "a" * 64
            agent.FILES = [str(root / fixture_token)]; agent.MODE = "logs"
            state = {"queue": [], "cursors": {}, "counters": {"read": 0, "filtered": 0, "invalid": 0}, "rejections": []}
            output = io.StringIO()
            with contextlib.redirect_stderr(output), patch.object(agent.time, "time", return_value=0):
                agent.collect(state, {"policy": policy(), "retentionDays": 30})
            self.assertNotIn(fixture_token, output.getvalue())
            self.assertIn("configured log #1", output.getvalue())

    def test_tls_chain_hostname_and_redirect_rejection(self):
        self.assertTrue(agent.TLS_CONTEXT.check_hostname)
        self.assertEqual(agent.TLS_CONTEXT.verify_mode, ssl.CERT_REQUIRED)
        requests = []
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append(self.headers.get("Authorization"))
                self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b'{"ok":true}')
            def log_message(self, *_args):
                pass
        with tempfile.TemporaryDirectory() as directory:
            key, cert = str(Path(directory) / "fixture.key"), str(Path(directory) / "fixture.crt")
            subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", key, "-out", cert], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            os.chmod(key, 0o600)
            server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); tls.load_cert_chain(cert, key)
            server.socket = tls.wrap_socket(server.socket, server_side=True)
            thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
            try:
                with self.assertRaises(URLError):
                    agent.OPENER.open(Request("https://localhost:%d/" % server.server_port, headers={"Authorization": "Bearer " + "a" * 64}), timeout=3)
                self.assertEqual(requests, [])
                trusted = ssl.create_default_context(cafile=cert)
                opener = build_opener(agent.NoRedirect(), HTTPSHandler(context=trusted))
                with opener.open("https://localhost:%d/" % server.server_port, timeout=3) as response:
                    self.assertEqual(response.status, 200)
                with self.assertRaises(URLError):
                    opener.open("https://127.0.0.1:%d/" % server.server_port, timeout=3)
            finally:
                server.shutdown(); server.server_close(); thread.join(timeout=3)
        redirects = []
        class Redirect(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/destination": redirects.append(True)
                self.send_response(302); self.send_header("Location", "/destination"); self.end_headers()
            def log_message(self, *_args): pass
        server = ThreadingHTTPServer(("127.0.0.1", 0), Redirect)
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        try:
            with self.assertRaises(HTTPError) as failure:
                agent.OPENER.open("http://127.0.0.1:%d/start" % server.server_port, timeout=3)
            self.assertEqual(failure.exception.code, 302)
            self.assertEqual(redirects, [])
        finally:
            server.shutdown(); server.server_close(); thread.join(timeout=3)

if __name__ == "__main__":
    unittest.main(verbosity=2)
