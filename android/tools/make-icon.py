#!/usr/bin/env python3
"""Draws the Android app's icon from the deck's own mark.

The picture is the one app/make-icons.js draws for macOS, Windows and Linux —
three arcs turning round a core, phosphor on near-black — laid out on the same
100-unit tile and written here as Android vector drawables, which is what an
adaptive icon is made of. Nothing is rasterised and nothing is fetched.

    python3 android/tools/make-icon.py        (writes into android/app/src/main/res)

Run it again after changing the mark; the files it writes are kept in the repo.
"""
import math, os

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.environ.get("HOLON_ICON_RES") or os.path.join(HERE, "..", "app", "src", "main", "res")   # elsewhere, for the test
C = {"bg": "#05060C", "line": "#1C2647", "cy": "#36E6FF", "mg": "#FF3D8B", "ink": "#D9E4FF"}
OUTER = [(14, 104), (134, 224), (254, 344)]
INNER = [(74, 164), (194, 284), (314, 404)]


def n(v):
    return ("%.3f" % v).rstrip("0").rstrip(".")


def at(r, deg):
    t = math.radians(deg - 90)
    return r * math.cos(t), r * math.sin(t)


def arc(r, a, b):
    """An arc centred on (0,0) from a to b degrees, clockwise from the top."""
    (x1, y1), (x2, y2) = at(r, a), at(r, b)
    return f"M{n(x1)},{n(y1)} A{n(r)},{n(r)} 0 {1 if b - a > 180 else 0} 1 {n(x2)},{n(y2)}"


def circle(r):
    return f"M{n(-r)},0 a{n(r)},{n(r)} 0 1,0 {n(2 * r)},0 a{n(r)},{n(r)} 0 1,0 {n(-2 * r)},0 Z"


def ticks(long):
    out = []
    for i in range(60):
        if (i % 5 == 0) != long:
            continue
        (x1, y1), (x2, y2) = at(36.4 if long else 37.6, i * 6), at(39.2, i * 6)
        out.append(f"M{n(x1)},{n(y1)} L{n(x2)},{n(y2)}")
    return " ".join(out)


def stroke(d, colour, width, alpha=1.0):
    a = "" if alpha == 1 else f' android:strokeAlpha="{alpha}"'
    return f'        <path android:pathData="{d}" android:strokeColor="{colour}" android:strokeWidth="{n(width)}"{a} />'


def fill(d, colour, alpha=1.0):
    a = "" if alpha == 1 else f' android:fillAlpha="{alpha}"'
    return f'        <path android:pathData="{d}" android:fillColor="{colour}"{a} />'


def vector(size, viewport, scale, body, note):
    mid = viewport / 2
    return f"""<?xml version="1.0" encoding="utf-8"?>
<!-- {note} Written by android/tools/make-icon.py: change the mark there. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="{size}dp" android:height="{size}dp"
    android:viewportWidth="{viewport}" android:viewportHeight="{viewport}">
    <group android:translateX="{n(mid)}" android:translateY="{n(mid)}" android:scaleX="{n(scale)}" android:scaleY="{n(scale)}">
{body}
    </group>
</vector>
"""


def mark():
    """The mark in colour: dial, ticks, a glow under the arcs, the arcs, the core."""
    rows = [stroke(circle(40.5), C["line"], 0.9), stroke(ticks(False), C["line"], 0.5), stroke(ticks(True), C["cy"], 0.7, 0.55)]
    for a, b in OUTER:      # a vector cannot blur: the glow is two wider, fainter strokes
        rows.append(stroke(arc(31, a - 1.5, b + 1.5), C["cy"], 12.5, 0.1))
        rows.append(stroke(arc(31, a - 0.6, b + 0.6), C["cy"], 9, 0.2))
    rows += [stroke(arc(31, a, b), C["cy"], 6.4) for a, b in OUTER]
    rows += [stroke(arc(20.5, a, b), C["ink"], 2.2, 0.82) for a, b in INNER]
    rows += [fill(circle(12.4), C["mg"], 0.16), fill(circle(8.6), C["mg"]), fill(circle(3.1), "#FFE3EE")]
    return "\n".join(rows)


def plain(colour):
    """The mark in one colour: for a themed icon and for a notification, which keep only its shape."""
    rows = [stroke(arc(31, a, b), colour, 7.4) for a, b in OUTER]
    rows += [stroke(arc(20.5, a, b), colour, 2.6) for a, b in INNER]
    rows.append(fill(circle(8.6), colour))
    return "\n".join(rows)


def write(folder, name, text):
    path = os.path.join(RES, folder)
    os.makedirs(path, exist_ok=True)
    with open(os.path.join(path, name), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


# An adaptive icon is 108dp with everything that matters inside the middle 66dp: the dial
# (40.5 units of the tile's 50) is drawn to just inside that circle.
SCALE = 32.0 / 41.0
write("drawable", "ic_mark.xml", vector(108, 108, SCALE, mark(), "The deck's mark: the front of the app's icon, and its opening screen."))
write("drawable", "ic_mark_mono.xml", vector(108, 108, SCALE, plain("#FFFFFF"), "The mark in one colour, for an icon the system tints."))
write("drawable", "ic_stat.xml", vector(24, 24, 11.0 / 36.0, plain("#FFFFFF"), "The mark as a notification shows it: shape only."))
write("drawable", "ic_tile.xml", f"""<?xml version="1.0" encoding="utf-8"?>
<!-- The tile behind the mark: near-black, lit faintly from two corners as the deck's page is.
     Written by android/tools/make-icon.py. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android" xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient android:type="linear" android:startX="0" android:startY="0" android:endX="108" android:endY="108">
                <item android:offset="0" android:color="#FF0D1124" />
                <item android:offset="0.6" android:color="#FF05060C" />
                <item android:offset="1" android:color="#FF030409" />
            </gradient>
        </aapt:attr>
    </path>
    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient android:type="radial" android:centerX="30" android:centerY="38" android:gradientRadius="70">
                <item android:offset="0" android:color="#2936E6FF" />
                <item android:offset="0.7" android:color="#0036E6FF" />
            </gradient>
        </aapt:attr>
    </path>
    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient android:type="radial" android:centerX="86" android:centerY="96" android:gradientRadius="62">
                <item android:offset="0" android:color="#2BFF3D8B" />
                <item android:offset="0.7" android:color="#00FF3D8B" />
            </gradient>
        </aapt:attr>
    </path>
</vector>
""")
write("mipmap-anydpi-v26", "ic_launcher.xml", """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_tile" />
    <foreground android:drawable="@drawable/ic_mark" />
    <monochrome android:drawable="@drawable/ic_mark_mono" />
</adaptive-icon>
""")
print("wrote the icon into", os.path.normpath(RES))
