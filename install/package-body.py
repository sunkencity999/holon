"""Rebuild the two pinned runtime assets from a sibling PRE Buddy checkout."""

from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import argparse, hashlib, json, sys


def package(buddy, build, out):
    sys.path.insert(0, str(buddy / "server"))
    from pre_buddy.provision import verified, PARTS

    out.mkdir(parents=True, exist_ok=True)
    names = "buddy voice_adapters voice_profile holon discovery wireless provision".split()
    bridge = out / "bridge.pyz"

    def add(archive, name, contents):
        archive.writestr(ZipInfo(name), contents, compress_type=ZIP_DEFLATED)

    with ZipFile(bridge, "w") as z:
        add(z, "__main__.py", "from pre_buddy.holon import main\nmain()\n")
        add(z, "pre_buddy/__init__.py", "")
        for f in names:
            path = "pre_buddy/" + f + ".py"
            add(z, path, (buddy / "server" / path).read_bytes())
    image = out / "firmware.zip"
    if build:
        if "libdriver.a(i2c.c.obj)" in (build / "pre_buddy_device.map").read_text():
            raise ValueError("Conflicting camera and display drivers")
        with ZipFile(image, "w") as z:
            for name in PARTS.values():
                add(z, name, (build / name).read_bytes())
    hashes = {
        f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in (image, bridge)
    }
    verified(image, hashes[image.name])
    (out / "manifest.json").write_text(
        json.dumps(
            dict(version="1.20.0", board="CoreS3", protocol=2, sha256=hashes), indent=2
        )
        + "\n"
    )


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    p = argparse.ArgumentParser()
    p.add_argument("--buddy", type=Path, default=here.parents[1] / "pre-buddy")
    p.add_argument("--build", type=Path)
    a = p.parse_args()
    package(a.buddy, a.build, here / "stackchan-kit")
