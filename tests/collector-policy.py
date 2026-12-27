import sys
sys.dont_write_bytecode = True
import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path

spec = importlib.util.spec_from_file_location("logpulse_collector", Path(__file__).resolve().parents[1] / "public/agent.py")
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)
raw = "" if sys.stdin.isatty() else sys.stdin.read()
standalone = not raw.strip()
if standalone:
    timestamp = datetime.now(timezone.utc).isoformat()
    policy = {"version": 1, "enabled": True, "levels": ["WARN", "ERROR"], "sources": [], "excludedSources": ["sshd"], "includeText": [], "excludeText": [], "wazuh": {"minLevel": 7, "groups": ["syscheck"], "excludedGroups": ["noise"], "ruleIds": [], "excludedRuleIds": [], "agentIds": []}}
    def alert(level, groups):
        return {"id": "policy.fixture", "timestamp": timestamp, "rule": {"id": "100200", "level": level, "description": "Fixture", "groups": groups}, "manager": {"name": "fixture-manager"}, "agent": {"id": "001", "name": "fixture-agent"}}
    cases = [
        {"kind": "logs", "policy": policy, "sample": {"timestamp": timestamp, "source": "app", "level": "ERROR", "message": "timeout"}},
        {"kind": "logs", "policy": policy, "sample": {"timestamp": timestamp, "source": "app", "level": "INFO", "message": "completed"}},
        {"kind": "logs", "policy": policy, "sample": {"timestamp": timestamp, "source": "sshd", "level": "ERROR", "message": "failed"}},
        {"kind": "wazuh", "policy": policy, "sample": alert(12, ["syscheck"])},
        {"kind": "wazuh", "policy": policy, "sample": alert(3, ["syscheck"])},
        {"kind": "wazuh", "policy": policy, "sample": alert(12, ["syscheck", "noise"])},
    ]
else:
    cases = json.loads(raw)
if not isinstance(cases, list):
    raise ValueError("Expected a JSON array of test cases")
results = []
for case in cases:
    if case["kind"] == "wazuh":
        event = agent.prepare_wazuh(json.dumps(case["sample"]))
    else:
        event = dict(case["sample"])
        event["message"] = agent.redact(event["message"])
    results.append(agent.should_collect(event, case["policy"], case["kind"], 30))
if standalone:
    assert results == [True, False, False, True, False, False]
    print("PASS: collector-policy standalone fixtures (logs, levels, source exclusions, Wazuh groups)")
else:
    print(json.dumps(results))
