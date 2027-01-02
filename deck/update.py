"""Refresh a Git-based desktop install without re-running hardware discovery."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
CLASS = Path("image/classes/deck-container")
DEFAULT_PRE = "https://github.com/sunkencity999/pre.git"


def run(*args, cwd=None, stdout=subprocess.PIPE, env=None):
    result = subprocess.run(args, cwd=cwd, stdout=stdout, env=env, check=True)
    return result.stdout.decode().strip() if result.stdout is not None else ""


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def clean(root):
    require(not run("git", "status", "--porcelain", cwd=root),
            "Holon has local changes. Keep them safe in a commit or separate checkout before updating.")


def stage(root, stage_dir, args, stamp):
    """Use immutable, fetched commits. Never check out or clean a user's PRE tree."""
    release, pre = stage_dir / "release", stage_dir / "pre"
    rev = run("git", "rev-parse", "HEAD", cwd=root)
    run("git", "fetch", "--no-tags", "origin", args.holon_ref, cwd=root)
    target = run("git", "rev-parse", "FETCH_HEAD^{commit}", cwd=root)
    run("git", "merge-base", "--is-ancestor", rev, target, cwd=root)
    run("git", "clone", "-q", "--no-local", "--no-checkout", str(root), release)
    # FETCH_HEAD need not be advertised by the local clone's origin.
    run("git", "fetch", "-q", "origin", target, cwd=release)
    run("git", "checkout", "-q", "--detach", target, cwd=release)
    source = stamp.get("pre_source", "")
    repo = args.pre_repo
    if not repo and source.startswith("local:"):
        local = Path(source[6:])
        require((local / ".git").exists(), "Provide --pre-repo for the installed local PRE source.")
        repo = run("git", "remote", "get-url", "origin", cwd=local)
        require(not run("git", "status", "--porcelain", "--", "web", cwd=local),
                "Local PRE web changes found. Supply --pre-repo to explicitly build upstream instead.")
    if not repo and source.startswith("git:"):
        repo = source[4:]
        require("@" not in repo, "Provide --pre-repo for this pinned or private PRE installation.")
    repo = repo or DEFAULT_PRE
    run("git", "init", "-q", pre)
    run("git", "fetch", "-q", "--depth=1", "--no-tags", "--", repo, args.pre_ref, cwd=pre)
    run("git", "checkout", "-q", "--detach", "FETCH_HEAD", cwd=pre)
    pre_rev = run("git", "rev-parse", "HEAD", cwd=pre)
    print("Holon", rev[:10], "→", target[:10], "   PRE", stamp.get("pre_rev"), "→", pre_rev[:10], flush=True)
    if args.dry_run:
        return target
    new = stage_dir / "candidate"
    new.mkdir()
    cls = release / CLASS
    for path in [cls / name for name in ("Dockerfile", ".dockerignore", "entrypoint.sh", "mind_probe.py")]:
        shutil.copy2(path, new)
    for path in cls.glob("compose*.yaml"):
        shutil.copy2(path, new)
    shutil.copy2(release / "deck/holon_deck.py", new)
    shutil.copytree(cls / "ambient", new / "ambient")
    shutil.copytree(pre / "web", new / "web", symlinks=True, ignore=shutil.ignore_patterns("node_modules", ".git"))
    require((new / "web/server.js").is_file(), "PRE has no web server.")
    require("preserve_config" in (new / "mind_probe.py").read_text(), "Target predates configuration-preserving upgrades.")
    if (cls / "integrate.py").is_file():
        run(sys.executable, cls / "integrate.py", new / "web", stdout=None)
    # Never write authenticated repository URLs to the build manifest.
    stamp.update(holon_rev=target, pre_rev=pre_rev, preserve_config=True,
                 built_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
    if args.pre_repo:
        stamp["pre_source"] = "git:" + (repo if "@" not in repo and "?" not in repo else "private@")
    (new / "holon-build.json").write_text(json.dumps(stamp) + "\n")
    return target


def compose(directory, *args, **kwargs):
    # The installed project's .env is authoritative, including its active profiles.
    keys = {line.split("=", 1)[0] for line in (directory / ".env").read_text().splitlines() if "=" in line}
    env = {k: v for k, v in os.environ.items() if k not in keys and not k.startswith("COMPOSE_")}
    return run("docker", "compose", *args, cwd=directory, env=env, **kwargs)


def mounts(config):
    return {(name, item["target"]): (item.get("type"), item.get("source"), item.get("read_only", False))
            for name, service in config["services"].items() for item in service.get("volumes", [])}


def state_paths(config):
    volumes = mounts(config)
    paths = {}
    for service, target, key in [("harness", "/root/.pre", "pre"), ("ambient", "/var/lib/holon", "holon")]:
        kind, src, readonly = volumes[(service, target)]
        require(kind == "bind" and src and not readonly and Path(src).is_dir(), f"Cannot verify {key} data mount.")
        paths[key] = Path(src).resolve()
    require(paths["pre"] != paths["holon"], "Overlapping state directories.")
    return paths


def snapshot(src, dest, image):
    # PRE often owns files as root on Linux. Read from a read-only mount.
    require("," not in str(src) and src not in dest.parents, "Unsupported backup path.")
    with dest.open("xb") as output:
        run("docker", "run", "--rm", "--network", "none", "--mount", f"type=bind,src={src},dst=/state,readonly",
            "--entrypoint", "tar", image, "-C", "/state", "-cf", "-", ".", stdout=output)
        output.flush()
        os.fsync(output.fileno())
    with tarfile.open(dest) as archive:
        require(archive.getmembers(), "Incomplete state backup.")


def helper(build, mode, *args):
    if mode not in ("on", "windows"):
        return
    windows = mode == "windows"
    node = "node.exe" if windows else os.environ.get("HOLON_HOST_NODE", "node")
    def path(file):
        return run("wslpath", "-w", file) if windows else str(file)
    run(node, path(build / "web/pre-host-bridge.js"),
        *(path(a) if isinstance(a, Path) else a for a in args))


def activate(root, build, folder, target):
    new = folder / "candidate"
    shutil.copy2(build / ".env", new)
    old_cfg, new_cfg = [json.loads(compose(d, "config", "--format", "json")) for d in (build, new)]
    require(old_cfg["name"] == new_cfg["name"] and mounts(old_cfg) == mounts(new_cfg),
            "The update would change mounts or project identity. No services changed.")
    paths = state_paths(old_cfg)
    services = old_cfg["services"]
    require(services.keys() == new_cfg["services"].keys(), "Active services changed. Review the release before upgrading.")
    for name, service in services.items():
        for field in ("image", "ports", "network_mode"):
            require(service.get(field) == new_cfg["services"][name].get(field), f"{name} changed {field}.")
    env = dict(line.split("=", 1) for line in (build / ".env").read_text().splitlines() if "=" in line)
    mode = env.get("HOLON_DESKTOP")
    if mode in ("on", "windows"):
        require(env.get("HOLON_BIND", "127.0.0.1") == "127.0.0.1" and not env.get("HOLON_BIND_ALSO"),
                "Published desktop access needs review. Use loopback or disable desktop sharing before upgrading.")

    def start_helper():
        helper(build, mode, "--install", "--url", "http://127.0.0.1:" + env.get("PRE_WEB_PORT", "7749"),
               "--token-file", paths["pre"] / "host-bridge-token")
    old = folder / "previous"
    old.mkdir()
    shutil.copy2(build / ".env", old)
    token = uuid.uuid4().hex[:12]
    tags = {}
    for service in services.values():
        if service.get("build"):
            image = service["image"]
            if image not in tags:
                tag = "holon-rollback-" + token + ":" + str(len(tags))
                run("docker", "image", "tag", image, tag)
                tags[image] = tag
    (folder / "images.json").write_text(json.dumps(tags))
    running = compose(build, "ps", "--status", "running", "--services").splitlines()
    # A single build can supply multiple running services (PRE and dashboard).
    active = [s for s in running if s in services and services[s].get("image") in tags]
    swapped, stopped, attempted, detached = [], False, False, False
    try:
        compose(new, "build", stdout=None)
        clean(root)
        require((old / ".env").read_bytes() == (build / ".env").read_bytes(), "Configuration changed during build.")
        if "harness" in active:
            helper(build, mode, "--stop")
            detached = True
        if active:
            stopped = True
            compose(build, "stop", *active)
        for name, src in paths.items():
            snapshot(src, folder / (name + ".tar"), tags[services["harness"]["image"]])
        # Replace generated files only. Leave .env, legacy data and extra files in place.
        for src in list(new.iterdir()):
            if src.name == ".env":
                continue
            dst = build / src.name
            if dst.exists() or dst.is_symlink():
                dst.rename(old / src.name)
            swapped.append(dst)
            src.rename(dst)
        if active:
            attempted = True
            compose(build, "up", "-d", "--no-deps", "--no-build", "--wait", "--wait-timeout", "150", *active)
        if detached:
            start_helper()
        clean(root)
        run("git", "merge", "--ff-only", "--no-overwrite-ignore", target, cwd=root)
    except BaseException:
        print("Update failed. Restoring previous code and image tags.", file=sys.stderr)
        if attempted:
            compose(build, "stop", *active)
        for dst in reversed(swapped):
            if dst.exists() or dst.is_symlink():
                dst.rename(new / dst.name)
            saved = old / dst.name
            if saved.exists() or saved.is_symlink():
                saved.rename(dst)
        for image, tag in tags.items():
            run("docker", "image", "tag", tag, image)
        if stopped:
            # Older entrypoints rewire PRE at startup. Suppress that on recovery.
            patch = folder / "recovery.yaml"
            patch.write_text('services:\n  harness:\n    environment:\n      MIND_URL: ""\n')
            files = [a for name in env["COMPOSE_FILE"].split(":") for a in ("-f", str(build / name))]
            compose(build, *files, "-f", str(patch), "up", "-d", "--no-build", "--no-deps", *active)
        if detached:
            start_helper()
        raise


def refresh_stackchan(root, build):
    """Refresh the per-user bridge with the same opt-out as first install."""
    script = root / "install/body.sh"
    env = dict(line.split("=", 1) for line in (build / ".env").read_text().splitlines() if "=" in line)
    if (env.get("HOLON_DESKTOP") not in ("on", "windows")
            or os.getenv("HOLON_STACKCHAN", env.get("HOLON_STACKCHAN")) == "off"
            or not script.is_file() or not (build / "web/holon-buddy.cjs").is_file()):
        return
    try:
        run("bash", str(script), "--auto", cwd=root)
    except (OSError, subprocess.CalledProcessError):
        print("Deck updated. StackChan bridge unavailable. Run ./holon body to reconnect.", file=sys.stderr)


def refresh_mac_app(root, folder):
    """Stage and verify this checkout's existing native window before replacing it."""
    if sys.platform != "darwin" or os.getenv("HOLON_APP_NATIVE") == "0":
        return
    import ctypes
    custom = os.getenv("HOLON_APPS_DIR")
    locations = [Path(custom)] if custom else [
        Path(os.getenv("HOLON_SYSTEM_APPS_DIR", "/Applications")), Path.home() / "Applications"]

    def matches(app):
        res = app / "Contents/Resources"
        return (not app.is_symlink() and (res / "holon-home").is_file()
                and (res / "holon-home").read_text().strip() == str(root)
                and (res / "window").is_file() and (res / "window").read_text().strip() == "native")

    for apps in locations:
        app = apps / "Holon.app"
        if not matches(app):
            continue
        # Stage on the destination volume. The old process can keep running
        # until the user saves any draft and relaunches it.
        with tempfile.TemporaryDirectory(dir=apps, prefix=".holon-") as tmp:
            staged = Path(tmp) / "Holon.app"
            env = dict(os.environ, HOLON_APPS_DIR=tmp, HOLON_APP_NO_REGISTER="1", HOLON_APP_OS="Darwin")
            run("/bin/bash", "-c", 'umask 022; exec "$@"', "refresh", root / "app/install-app.sh", "--quiet", env=env)
            require(matches(staged), "Native build unavailable. The existing Mac app was left in place.")
            run("/usr/bin/codesign", "--verify", "--deep", "--strict", staged)
            if all((app / f).read_bytes() == (staged / f).read_bytes() for f in
                   ("Contents/MacOS/holon", "Contents/Info.plist", "Contents/Resources/AppIcon.icns")):
                return
            backup = folder / "previous/Holon.app.zip"
            run("/usr/bin/ditto", "-c", "-k", "--keepParent", app, backup)
            require(matches(app), "The installed Mac app changed during upgrade.")
            # Darwin RENAME_SWAP exchanges two directories in one operation.
            swap = ctypes.CDLL(None, use_errno=True).renamex_np
            if swap(os.fsencode(staged), os.fsencode(app), 0x00000002):
                error = ctypes.get_errno()
                raise OSError(error, os.strerror(error))
            print("Updated Holon.app. Save drafts, quit Holon and reopen it to use the new window.")
        return


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", "--check", action="store_true", help="fetch and check revisions only")
    parser.add_argument("--holon-ref", default="HEAD")
    parser.add_argument("--pre-ref", default="HEAD")
    parser.add_argument("--pre-repo", default=os.getenv("PRE_REPO"))
    args = parser.parse_args()
    require(all(ref and not ref.startswith("-") for ref in (args.holon_ref, args.pre_ref)), "Invalid revision.")
    os.umask(0o077)
    build = ROOT / CLASS / ".build"
    require((build / ".env").is_file(), "No desktop install here. Run holon install first.")
    with (build / ".env").open() as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if not args.dry_run:
            clean(ROOT)
        stamp = json.loads((build / "holon-build.json").read_text())
        if any("dirty" in str(stamp.get(k, "")) for k in ("pre_rev", "holon_rev")):
            print("Previous build included local changes. The old staged files are retained with the backup.")
        if args.dry_run:
            with tempfile.TemporaryDirectory() as tmp:
                stage(ROOT, Path(tmp), args, stamp)
            return
        folder = ROOT / CLASS / "data" / "upgrades" / (time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6])
        folder.mkdir(parents=True, mode=0o700)
        print("Private backup directory", folder, flush=True)
        try:
            target = stage(ROOT, folder, args, stamp)
            activate(ROOT, build, folder, target)
        finally:
            for name in ("release", "pre", "candidate"):
                shutil.rmtree(folder / name, ignore_errors=True)
        refresh_stackchan(ROOT, build)
        print("Updated Holon and PRE. Existing settings and data mounts retained.")
        try:
            refresh_mac_app(ROOT, folder)
        except (OSError, RuntimeError, subprocess.CalledProcessError) as exc:
            sys.exit(f"Deck updated. Mac app refresh failed ({exc}). Check the build tools and run ./holon app.")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        sys.exit(f"Update stopped. {exc.cmd[0]} exited with status {exc.returncode}.")
    except (RuntimeError, OSError, ValueError, KeyError, tarfile.TarError) as exc:
        sys.exit(f"Update stopped. {exc}")
