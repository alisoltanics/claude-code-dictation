"""build.py on every system. Run: python3 -m unittest discover test"""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import build  # noqa: E402


class Unpatch(unittest.TestCase):
    def test_removes_voice_sending_and_nothing_else(self):
        with tempfile.TemporaryDirectory() as home:
            home = Path(home)
            script = home / ".vscode/extensions/anthropic.claude-code-1.0.0-x/webview/index.js"
            script.parent.mkdir(parents=True)
            original = b"const chat = 1;\r\nrender();"
            script.write_bytes(original + b"\n/* voice-send */\n;(function(){})();\n")
            token = home / ".config/claude-code-dictation/token"
            token.parent.mkdir(parents=True)
            token.write_text("secret")
            build.unpatch(home)
            self.assertEqual(script.read_bytes(), original)
            self.assertFalse(token.exists())
            build.unpatch(home)  # a second run changes nothing
            self.assertEqual(script.read_bytes(), original)


class Fetch(unittest.TestCase):
    def test_refuses_a_download_that_does_not_match_its_checksum(self):
        with tempfile.TemporaryDirectory() as vendor, mock.patch.object(build, "VENDOR", Path(vendor)), \
                mock.patch.object(build, "download", return_value=b"not the model"):
            with self.assertRaises(SystemExit):
                build.fetch()
            self.assertEqual([p for p in Path(vendor).rglob("*") if p.is_file()], [])

    def test_keeps_files_that_are_already_there(self):
        with tempfile.TemporaryDirectory() as vendor, mock.patch.object(build, "VENDOR", Path(vendor)), \
                mock.patch.object(build, "download") as download:
            for name in build.FILES:
                (Path(vendor) / name).parent.mkdir(parents=True, exist_ok=True)
                (Path(vendor) / name).write_bytes(b"x")
            build.fetch()
            download.assert_not_called()


if __name__ == "__main__":
    unittest.main()
