"""Download what is needed and pack the VS Code extension:  python3 build.py  ->  claude-code-dictation.vsix
python3 build.py --unpatch  takes voice sending out of the Claude Code chat again."""
import hashlib
import json
import re
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VENDOR = ROOT / "vendor"
# the speech engine of TinyASR and the voice activity detector, pinned to one commit and checked by SHA-256;
# the speech models of the same commit are downloaded by the extension (extension/models.js)
TINYASR = "https://raw.githubusercontent.com/dkaraush/tinyasr/39021c5372df3d311c9968583c60331e03ab097b/"
FILES = {
    "web/index.html": "ed6e450e398b54a6d4623009594462b55dc7c5877a68630feaeb83892aff1929",
    "web/tinyasr.wasm": "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
    "web/tinyasr-relaxed.wasm": "02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d",
    "models/silero_vad.onnx.gz": "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
}
ASSETS = [name for name in FILES if name != "web/index.html"]  # the page only provides the worker code
# runs TinyASR's browser worker under Node's worker_threads
SHIM = """const { parentPort } = require("worker_threads");
globalThis.self = globalThis;
globalThis.postMessage = message => parentPort.postMessage(message);
parentPort.on("message", data => globalThis.onmessage({ data }));
"""
TYPES = '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' + "".join(
    f'<Default Extension="{ext}" ContentType="{kind}"/>' for ext, kind in (
        ("json", "application/json"), ("vsixmanifest", "text/xml"), ("js", "application/javascript"),
        ("wasm", "application/wasm"), ("gz", "application/gzip"))) + "</Types>"


def download(name):
    for attempt in (1, 2, 3):
        try:
            with urllib.request.urlopen(TINYASR + name, timeout=60) as response:
                return response.read()
        except OSError as error:
            if attempt == 3:
                raise SystemExit(f"could not download {name}: {error}")
            time.sleep(2)


def fetch():
    """Get the files that are not in vendor/ yet."""
    for name, digest in FILES.items():
        target = VENDOR / name
        if target.is_file():
            continue
        print(f"downloading {name}", flush=True)
        data = download(name)
        if hashlib.sha256(data).hexdigest() != digest:
            raise SystemExit(f"{name}: the download does not match its checksum")
        target.parent.mkdir(parents=True, exist_ok=True)
        part = target.with_name(target.name + ".part")
        part.write_bytes(data)
        part.replace(target)


def unpatch(home=None):
    """Cut the voice-send block out of every installed Claude Code chat script, and drop its secret."""
    home = home or Path.home()
    for script in (home / ".vscode/extensions").glob("anthropic.claude-code-*/webview/index.js"):
        data = script.read_bytes()
        at = data.find(b"\n/* voice-send */")
        if at >= 0:
            script.write_bytes(data[:at])
            print(f"voice sending removed from {script}")
    for name in ("claude-code-dictation", "voice-type-fa"):  # the second is the name before 0.9
        (home / ".config" / name / "token").unlink(missing_ok=True)


def worker_source():
    """The recognizer worker is inlined in TinyASR's web page; the extension needs it as a file."""
    page = (VENDOR / "web/index.html").read_text(encoding="utf-8")
    return "".join(
        re.search(rf'<script id="{name}" type="text/plain">(.*?)</script>', page, re.S)[1]
        for name in ("threads-src", "worker-src")
    )


def main():
    if "--unpatch" in sys.argv[1:]:
        return unpatch()
    fetch()
    package = json.loads((ROOT / "extension/package.json").read_text(encoding="utf-8"))
    manifest = f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="{package['name']}" Version="{package['version']}" Publisher="{package['publisher']}"/>
    <DisplayName>{package['displayName']}</DisplayName>
    <Description xml:space="preserve">{package['description']}</Description>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets>
</PackageManifest>
"""
    target = ROOT / f"{package['name']}.vsix"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as vsix:
        vsix.writestr("[Content_Types].xml", TYPES)
        vsix.writestr("extension.vsixmanifest", manifest)
        for path in sorted((ROOT / "extension").iterdir()):
            vsix.write(path, f"extension/{path.name}")
        vsix.write(ROOT / "LICENSE", "extension/LICENSE")
        vsix.writestr("extension/worker.js", SHIM + worker_source())
        for name in ASSETS:
            vsix.write(VENDOR / name, f"extension/{Path(name).name}")
    print(target)


if __name__ == "__main__":
    main()
