"""Record timestamped Docker CPU/memory samples without terminal escape sequences."""
import datetime
import json
import re
import signal
import subprocess

process = subprocess.Popen(
    ["docker", "stats", "--no-trunc", "--format", "{{json .}}"],
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
    text=True,
)

def stop(_signal, _frame):
    process.terminate()

signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)
assert process.stdout is not None
for line in process.stdout:
    clean = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", line).strip()
    if not clean.startswith("{"):
        continue
    row = json.loads(clean)
    row["collectedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    print(json.dumps(row), flush=True)
