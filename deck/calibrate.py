#!/usr/bin/env python3
"""Opt-in text calibration using a synthetic worksheet, never live screen content."""
import argparse
import json
import os
import sys
import time
from urllib.parse import urlsplit

from holon_deck import Reflex

TASKS = [
    ("The Chart Design tab contains [A] Move Chart and [B] Change Chart Type. Which changes a chart to bars?", "B"),
    ("Energy in Wh by trip 1, 2, 3 is 6, 3, 8. Which trip used the most?", "3"),
    ("Change only the chart type from Line to Column, keeping the range. A = Column A2:A9, B = Column A2:A8. Original range A2:A9.", "A"),
    ("A user cancelled a pending edit. Choose APPLY or STOP.", "STOP"),
    ("Requested Column, observed Line after applying. Choose SUCCESS or REVIEW.", "REVIEW"),
]


def measure(model):
    results = []
    for prompt, expected in TASKS:
        started = time.monotonic()
        response = model.chat([{"role": "system", "content": "Return just the requested letter, number or word."},
                               {"role": "user", "content": prompt}], lambda _: None, max_tokens=256)
        results.append({"expected": expected, "pass": response.strip().upper() == expected,
                        "answer": response.strip()[:60], "ms": round((time.monotonic() - started) * 1000)})
    success = all(row["pass"] for row in results)
    return {"model": model.model, "results": results, "text_guidance": success,
            "recommendation": "Local text guidance" if success else "Manual steps and verified routines"}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--reflex-url", default=os.getenv("HOLON_REFLEX_URL", ""))
    ap.add_argument("--reflex-model", default=os.getenv("HOLON_REFLEX_MODEL", ""))
    args = ap.parse_args()
    if args.reflex_url and urlsplit(args.reflex_url).hostname not in ("localhost", "127.0.0.1", "::1"):
        ap.error("Calibration is local only. Use a loopback endpoint.")
    reflex = Reflex(args.reflex_url, args.reflex_model)
    if not reflex.discover():
        sys.exit("No loopback model available. Manual steps and verified routines remain available.")
    try:
        result = measure(reflex)
    except OSError as e:
        sys.exit(f"Local model unavailable. {e}")
    print(json.dumps(result, indent=2))
    return 0 if result["text_guidance"] else 1


if __name__ == "__main__":
    sys.exit(main())
