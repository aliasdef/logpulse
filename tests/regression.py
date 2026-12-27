"""Regressions: Wazuh time format on Python 3.9/3.10, masking gaps, slow regular expressions."""
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "public"))
import agent

assert agent.timestamp_seconds("2026-01-07T12:57:06.092+0000") == agent.timestamp_seconds("2026-01-07T12:57:06.092Z")
assert "\x00" not in agent.prepare_log("\x00\x00abc", "/var/log/x.log")["message"]
for text in ('{"db_password":"SENSITIVE-fixture","session_token":"SENSITIVE-fixture"}', "AWS_SECRET_ACCESS_KEY=SENSITIVE-fixture",
             "Cookie: sessionid=SENSITIVE-fixture", "Authorization: Token SENSITIVE-fixture", "redis://:SENSITIVE-fixture@10.0.0.1",
             "sent Bearer SENSITIVE-fixture-value", "--password SENSITIVE-fixture"):
    assert "SENSITIVE" not in agent.redact(text), text
started = time.time()
agent.redact("a" * 65536)
assert time.time() - started < 2, "masking is too slow on long lines"
print("PASS: agent regressions")
