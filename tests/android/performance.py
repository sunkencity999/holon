"""Time the Android engine on localhost with a disposable chat archive.

Run after :engine:installDist. No phone, live provider, or personal data needed.
"""
import argparse
import json
from pathlib import Path
from statistics import median
import subprocess
import tempfile
import time
import urllib.request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("engine", type=Path, help="Path to the installed holon-engine launcher")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="holon-android-timing-") as tmp:
        sessions = Path(tmp) / "sessions"
        sessions.mkdir()
        for index in range(60):
            with (sessions / f"web--chat{index}.jsonl").open("w", encoding="utf-8") as f:
                for i in range(400):
                    record = dict(role="user" if i % 2 == 0 else "assistant",
                                  content="Tide pool sample sentence. " * 10, ts=i)
                    print(json.dumps(record), file=f)
        with subprocess.Popen([args.engine.resolve(), "--data", tmp], stdout=subprocess.PIPE) as engine:
            try:
                port = json.loads(engine.stdout.readline())["port"]
                for route in ("/?theme=hadal", "/api/state?view=work", "/api/state", "/connections"):
                    times = []
                    for _ in range(10):
                        start = time.monotonic()
                        with urllib.request.urlopen(f"http://127.0.0.1:{port}{route}", timeout=10) as response:
                            data = response.read()
                        times.append((time.monotonic() - start) * 1000)
                    print(f"{route}  {len(data)} bytes  first {times[0]:.2f} ms  "
                          f"warm median {median(times[1:]):.2f} ms")
            finally:
                engine.terminate()


if __name__ == "__main__":
    main()
