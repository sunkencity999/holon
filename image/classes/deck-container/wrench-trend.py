# Wrench 3.2.0 · 940a4ec3a9f480273ae82d40576ff203fc483296
# Pure trend functions from wrench/forecast.py lines 23–179. No Store or agent.
# MIT License
#
# Copyright (c) 2026 sunkencity999
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.
from __future__ import annotations

import time
from dataclasses import dataclass

# ---- thresholds & ladders -------------------------------------------------

# Danger thresholds per metric family (percent).
DEFAULT_THRESHOLDS = {
    "disk": 95.0,
    "inode": 95.0,
    "memory": 95.0,
    "swap": 95.0,
}

# Lead-time notification ladder (days until the projected incident).
LEAD_CRITICAL_D = 3
LEAD_WARNING_D = 7
LEAD_INFO_D = 14

# Trend-quality gates.
MIN_SAMPLES = 8          # fewer points than this → "insufficient history"
MIN_SPAN_S = 3600 * 6    # and the points must span at least this long
# Growth below this (percent/day, or bytes/day for logs) counts as flat.
FLAT_EPS_PCT = 0.01
FLAT_EPS_BYTES = 1024.0

FORECAST_KIND = "forecast_feed"  # snapshot kind for the last computed feed

_SEV_RANK = {"none": 0, "info": 1, "warning": 2, "critical": 3}


def severity_for_eta(eta_days: float | None) -> str:
    """Map days-until-incident onto the lead-time ladder."""
    if eta_days is None:
        return "none"
    if eta_days <= LEAD_CRITICAL_D:
        return "critical"
    if eta_days <= LEAD_WARNING_D:
        return "warning"
    if eta_days <= LEAD_INFO_D:
        return "info"
    return "none"


# ---- trend math -----------------------------------------------------------


@dataclass
class Trend:
    """A least-squares fit of value-vs-time, slope expressed per day."""
    slope_per_day: float
    intercept: float            # value at the first sample's time
    r2: float
    n: int
    span_days: float
    current: float
    first_ts: float
    last_ts: float

    def value_at_days(self, days_from_first: float) -> float:
        return self.intercept + self.slope_per_day * days_from_first


def linear_fit(points: list[tuple[float, float]]) -> tuple[float, float, float] | None:
    """Ordinary least squares on (x, y). Returns (slope, intercept, r2).

    ``x`` is taken as-is (caller supplies days). Returns None when there are
    fewer than two distinct x values (slope undefined).
    """
    n = len(points)
    if n < 2:
        return None
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    mx = sum(xs) / n
    my = sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx <= 1e-12:
        return None  # all samples at effectively one instant
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    slope = sxy / sxx
    intercept = my - slope * mx
    syy = sum((y - my) ** 2 for y in ys)
    if syy <= 1e-12:
        r2 = 1.0  # a perfectly flat series is perfectly "explained"
    else:
        ss_res = sum((y - (intercept + slope * x)) ** 2 for x, y in zip(xs, ys))
        r2 = max(0.0, 1.0 - ss_res / syy)
    return slope, intercept, r2


def fit_trend(series: list[tuple[float, float]], *, min_samples: int = MIN_SAMPLES,
              min_span_s: float = MIN_SPAN_S) -> Trend | None:
    """Fit a Trend to a (ts_seconds, value) series, or None if too thin.

    The x-axis is converted to *days since the first sample* so slope is a
    human-meaningful per-day growth rate and the fit is numerically stable.
    """
    pts = sorted((t, v) for t, v in series if t is not None and v is not None)
    if len(pts) < min_samples:
        return None
    t0 = pts[0][0]
    span_s = pts[-1][0] - t0
    if span_s < min_span_s:
        return None
    day_points = [((t - t0) / 86400.0, v) for t, v in pts]
    fit = linear_fit(day_points)
    if fit is None:
        return None
    slope, intercept, r2 = fit
    return Trend(
        slope_per_day=slope,
        intercept=intercept,
        r2=r2,
        n=len(pts),
        span_days=round(span_s / 86400.0, 3),
        current=pts[-1][1],
        first_ts=t0,
        last_ts=pts[-1][0],
    )


def confidence(trend: Trend) -> tuple[str, float]:
    """Confidence label + 0..1 score from sample count, span, and R².

    A projection earns trust by being backed by many points over a long window
    with a tight linear fit. Any one of those being weak drags the score down.
    """
    n_factor = min(1.0, trend.n / 48.0)        # ~48 samples saturates
    span_factor = min(1.0, trend.span_days / 3.0)  # ~3 days saturates
    fit_factor = max(0.0, min(1.0, trend.r2))
    score = round(n_factor * 0.3 + span_factor * 0.3 + fit_factor * 0.4, 3)
    if score >= 0.7 and trend.r2 >= 0.6:
        label = "high"
    elif score >= 0.4:
        label = "medium"
    else:
        label = "low"
    return label, score


def project_eta_days(trend: Trend, threshold: float, *,
                     flat_eps: float = FLAT_EPS_PCT) -> float | None:
    """Days from *now* until the trend reaches ``threshold``.

    Returns None when the series is flat/shrinking (slope ≤ eps) or already at
    or above the threshold with no growth. Negative headroom with positive
    growth (already over threshold) returns 0.0.
    """
    if trend.slope_per_day <= flat_eps:
        return None
    headroom = threshold - trend.current
    if headroom <= 0:
        return 0.0
    eta = headroom / trend.slope_per_day
    return round(eta, 2) if eta >= 0 else 0.0

# Adapter for the deck. Read only a bounded series of numeric measurements.
if __name__ == "__main__":
    import json
    import sys
    samples = json.loads(sys.stdin.buffer.read(32768))
    fit = fit_trend(samples)
    result = None
    if fit:
        label, score = confidence(fit)
        result = dict(confidence=label, days=round(fit.span_days, 2),
                      growth=round(fit.slope_per_day, 2), samples=fit.n)
        if label == "high":
            result["eta"] = project_eta_days(fit, DEFAULT_THRESHOLDS["disk"])
    print(json.dumps(result, allow_nan=False))
