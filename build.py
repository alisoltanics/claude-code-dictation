"""Pack the VS Code extension: ./fetch.sh && python3 build.py  ->  voice-type-fa.vsix"""
import json
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VENDOR = ROOT / "vendor"
ASSETS = ("web/tinyasr.wasm", "web/tinyasr-relaxed.wasm", "models/fa.tzf.gz", "models/silero_vad.onnx.gz")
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


def worker_source():
    """The recognizer worker is inlined in TinyASR's web page; the extension needs it as a file."""
    page = (VENDOR / "web/index.html").read_text(encoding="utf-8")
    return "".join(
        re.search(rf'<script id="{name}" type="text/plain">(.*?)</script>', page, re.S)[1]
        for name in ("threads-src", "worker-src")
    )


def main():
    missing = [name for name in ("web/index.html", *ASSETS) if not (VENDOR / name).is_file()]
    if missing:
        raise SystemExit(f"missing in vendor/: {', '.join(missing)}. Run ./fetch.sh first.")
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
