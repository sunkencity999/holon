"""Exercise the exact packaged listener and kit, with synthetic device storage."""

import argparse
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "installer", ROOT / "install/stackchan.py"
)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class StackChan(unittest.TestCase):
    def test_registry_upgrade_preserves_unknown_fields_and_ports(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "link.json"
            fields = dict(
                harness=9876,
                unknown={"future": True},
                robot="123456abcdef",
                voice=True,
                speech={"engine":"natural","profile":"sentinel","rate":95,"future":True},
                ambient=False,
                remote=True,
                id=5,
            )
            file.write_text(json.dumps(fields))
            installer.configure(
                file,
                installer.KIT,
                Path(tmp) / "token",
                argparse.Namespace(
                    voice=False, controller=None, harness=None, dashboard=None
                ),
            )
            new = json.loads(file.read_text())
            for key, value in fields.items():
                self.assertEqual(new[key], value)
            self.assertNotIn("password", new)

    def test_kit_migration_and_app_only(self):
        kit = installer.KIT
        index = installer.verified(kit)
        with patch.object(sys, "path", [str(kit / "bridge.pyz"), *sys.path]):
            from pre_buddy import provision as p
        parts = p.verified(kit / "firmware.zip", index["sha256"]["firmware.zip"])
        with self.assertRaises(ValueError):
            p.verified(kit / "firmware.zip", "0" * 64)
        table = parts[0x8000]
        self.assertTrue({b"ota_0", b"ota_1", b"otadata"} <= p.table(table).keys())
        flash = bytearray(b"\xff" * p.SIZE)
        for offset, data in parts.items():
            flash[offset : offset + len(data)] = data
        with self.assertRaises(ValueError):
            p.plan(flash, parts, "application")
        flash[0x8080:0x9000] = b"\xff" * (0x9000 - 0x8080)
        self.assertEqual([a for a, _ in p.plan(flash, parts, "application")], [0x10000])
        self.assertEqual(
            [a for a, _ in p.plan(flash, parts, "migrate")],
            [0x10000, 0x810000, 0, 0x8000],
        )
        flash[-1] = 1
        with self.assertRaises(ValueError):
            p.plan(flash, parts, "migrate")
        with self.assertRaises(ValueError):
            p.plan(flash, parts, "factory")
        flash[0x10050:0x10061] = b"unknown".ljust(17, b"\0")
        with self.assertRaises(ValueError):
            p.plan(flash, parts, "factory")
        with self.assertRaises(ValueError):
            p.plan(flash, parts, "application")
