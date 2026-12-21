"""Package the offline HTML, sample rigs and engine adapters after npm run build."""
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"


def package():
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    archive = DIST / f"LocalMoCap-{version}.zip"
    files = [
        "LocalMoCap.html", "Idle.glb", "Ghost.glb", "FourArms.glb",
        "FourArms.rig.json", "Ghost.rig.json",
    ]
    docs = [
        "README.md", "THIRD_PARTY.md", "docs/interface.png", "docs/face.png",
        "licenses/Apache-2.0.txt", "licenses/three.txt", "tools/UNREAL.md", "tools/to_fbx.py",
        "tools/godot2d/README.md", "tools/godot2d/demo.gd", "tools/godot2d/demo.tscn",
        "tools/godot2d/motion_2d.gd", "tools/godot2d/project.godot",
        "tools/godot2d/test.gd", "tools/godot2d/wave.json",
    ]
    paths = [(DIST / name, name) for name in files] + [(ROOT / name, name) for name in docs]
    for path, _ in paths:
        if not path.is_file():
            raise SystemExit(f"Missing {path.name}. Run npm run build first.")
    with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=7) as z:
        for path, name in paths:
            z.write(path, "LocalMoCap/" + name)
    with ZipFile(archive) as z:
        if z.testzip() is not None:
            raise SystemExit("Archive check failed")
    print(archive)
    print("SHA-256", hashlib.sha256(archive.read_bytes()).hexdigest())


if __name__ == "__main__":
    package()
