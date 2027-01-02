"""Build desktop downloads from this checkout. No local config or credentials."""
import hashlib
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

HERE = Path(__file__).resolve().parent


def package(output, revision):
    output.mkdir(parents=True, exist_ok=True)
    bash = (HERE / "start.sh").read_bytes().replace(b"@HOLON_COMMIT@", revision.encode("ascii"))
    runtime = b'source "$(dirname "${BASH_SOURCE[0]}")/runtime.sh"'
    if bash.count(runtime) != 1:
        raise ValueError("Cannot embed the desktop runtime check")
    bash = bash.replace(runtime, (HERE / "runtime.sh").read_bytes())
    cmd = (HERE / "Install-Holon.cmd").read_text(encoding="ascii").replace("\n", "\r\n").encode("ascii")
    downloads = {
        "Holon-macOS.zip": [("Install Holon.command", bash)],
        "Holon-Windows.zip": [("Install-Holon.cmd", cmd), ("install.sh", bash)],
    }
    for name, files in downloads.items():
        with ZipFile(output / name, "w") as archive:
            for filename, contents in files:
                entry = ZipInfo(filename)
                entry.create_system = 3
                entry.external_attr = 0o100755 << 16
                archive.writestr(entry, contents, compress_type=ZIP_DEFLATED)
    (output / "Holon-Linux.sh").write_bytes(bash)
    # Bytes, so a build on Windows keeps the line endings sha256sum expects.
    (output / "SHA256SUMS").write_bytes("".join(
        f"{hashlib.sha256((output / name).read_bytes()).hexdigest()}  {name}\n"
        for name in ["Holon-Linux.sh", *downloads]).encode("ascii"))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 install/package.py OUTPUT-DIRECTORY")
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=HERE, text=True).strip()
    if git("status", "--porcelain", "--", "."):
        sys.exit("Commit installer changes before building downloads.")
    package(Path(sys.argv[1]), git("rev-parse", "HEAD"))
