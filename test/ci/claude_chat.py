"""Fetch the chat script of the Claude Code extension built for one system, from Open VSX.
python test/ci/claude_chat.py <target, e.g. win32-x64> <empty folder>  ->  <folder>/webview/index.js"""
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "claude-code-dictation-ci"}), timeout=300) as response:
        return response.read()


target, folder = sys.argv[1], Path(sys.argv[2])
info = json.loads(get(f"https://open-vsx.org/api/Anthropic/claude-code/{target}/latest"))
with zipfile.ZipFile(io.BytesIO(get(info["files"]["download"]))) as vsix:
    script = vsix.read("extension/webview/index.js")
(folder / "webview").mkdir(parents=True, exist_ok=True)
(folder / "webview/index.js").write_bytes(script)
print(f"Claude Code {info['version']} for {target}: {len(script)} bytes")
