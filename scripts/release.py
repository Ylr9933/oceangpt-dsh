"""Build the release ZIP from the exact npm allowlist. Run from a trusted checkout."""
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tarfile
import zipfile

root = Path(__file__).resolve().parents[1]
out = root / "artifacts" / "release"
out.mkdir(parents=True, exist_ok=True)
npm = shutil.which("npm")
if not npm:
    raise SystemExit("npm is required")
subprocess.run([npm, "run", "build"], cwd=root, check=True)
info, = json.loads(subprocess.check_output(
    [npm, "pack", "--json", "--pack-destination", str(out)], cwd=root, encoding="utf-8"))
package = out / info["filename"]
if info["name"] != "oceangpt-dsh":
    raise SystemExit("Unexpected package name")
asset = out / "oceangpt-dsh.zip"
with tarfile.open(package) as source, zipfile.ZipFile(asset, "w", compression=zipfile.ZIP_DEFLATED) as target:
    for member in source.getmembers():
        path = PurePosixPath(member.name).relative_to("package")
        if not member.isfile() or any(x.startswith(".") or x == "node_modules" for x in path.parts):
            raise SystemExit(f"Unexpected package entry {path}")
        if path.suffix in {".pem", ".key", ".sqlite3", ".gguf", ".nc", ".onnx"}:
            raise SystemExit(f"Unexpected asset {path}")
        body = source.extractfile(member).read()
        if path.name == "install.cmd":
            body = body.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        target.writestr("oceangpt-dsh/" + path.as_posix(), body)
with zipfile.ZipFile(asset) as archive:
    for file in ("install.cmd", "install.sh", "client/dist/panel.js", "scripts/install.mjs", "scripts/setup.mjs"):
        archive.getinfo("oceangpt-dsh/" + file)
    if archive.testzip():
        raise SystemExit("ZIP integrity check failed")
checksums = "".join(f"{sha256(f.read_bytes()).hexdigest()}  {f.name}\n" for f in (asset, package))
(out / "SHA256SUMS.txt").write_text(checksums, encoding="ascii", newline="\n")
print(checksums)
