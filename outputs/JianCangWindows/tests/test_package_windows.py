"""Exercise Package-Windows.py against isolated resources and a non-executable fixture."""

import contextlib
import importlib.util
import io
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile


class PackageResourcesTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        source = Path(__file__).resolve().parents[1]
        tauri = self.root / "tauri"
        (tauri / "src-tauri").mkdir(parents=True)
        (tauri / "src-tauri/tauri.conf.json").write_text(
            '{"identifier":"com.jiancang.desktop.tauri","version":"0.0.1"}', encoding="utf-8")
        self.backend = tauri / "generated/backend"
        self.backend.mkdir(parents=True)
        for dest in (self.root, self.backend):
            shutil.copytree(source / "browser-extension", dest / "browser-extension",
                            ignore=shutil.ignore_patterns(".DS_Store", ".git"))
            shutil.copyfile(source / "update-trust.json", dest / "update-trust.json")
        self.extension = self.backend / "browser-extension"
        self.output = self.root / "output"
        self.fixture = self.root / "fixture.txt"
        self.fixture.write_bytes(b"test fixture")
        script = shutil.copyfile(source / "tauri/Package-Windows.py", tauri / "Package-Windows.py")
        spec = importlib.util.spec_from_file_location("package_windows", script)
        self.package = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.package)

    def run_candidate(self):
        args = ["Package-Windows.py", "--exe", str(self.fixture), "--output", str(self.output)]
        with patch.object(sys, "argv", args), patch.object(self.package, "pe_info", return_value=(0x8664, 0x20B, 2)):
            with contextlib.redirect_stdout(io.StringIO()):
                self.package.main()

    def assert_rejected(self, reason):
        with self.assertRaisesRegex(ValueError, reason):
            self.run_candidate()
        self.assertEqual(list(self.output.iterdir()), [])

    def test_matching_extension_and_trust_are_packaged_verbatim(self):
        self.run_candidate()
        archive, = self.output.glob("*.zip")
        with ZipFile(archive) as package:
            for resource in [self.root / "update-trust.json", *(self.root / "browser-extension").iterdir()]:
                self.assertEqual(package.read("backend/" + resource.relative_to(self.root).as_posix()),
                                 resource.read_bytes())

    def test_stale_script_with_same_manifest(self):
        (self.extension / "collector.js").write_bytes(b"old script")
        self.assert_rejected("collector.js")

    def test_old_manifest(self):
        path = self.extension / "manifest.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        path.write_text(json.dumps({**data, "version": "0.0.0"}), encoding="utf-8")
        self.assert_rejected("manifest.json")

    def test_both_manifests_invalid(self):
        for folder in (self.extension, self.root / "browser-extension"):
            (folder / "manifest.json").write_bytes(b'{"manifest_version":3,"version":"1.2.99999","key":"test"}')
        self.assert_rejected("Invalid browser-extension/manifest.json")

    def test_missing_file(self):
        (self.extension / "capture-success.wav").unlink()
        self.assert_rejected("capture-success.wav")

    def test_extra_file(self):
        (self.extension / "stale.js").write_bytes(b"unexpected script")
        self.assert_rejected("stale.js")

    def test_changed_trust_file(self):
        (self.backend / "update-trust.json").write_bytes(b"{}")
        self.assert_rejected("update-trust.json")


if __name__ == "__main__":
    unittest.main()
