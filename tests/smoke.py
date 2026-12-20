"""Optional end-to-end test. Usage: python tests/smoke.py pose_squats.mp4"""
from pathlib import Path
import argparse
import json
import struct
from playwright.sync_api import sync_playwright


def smoke(video, chromium):
    page_html = Path("dist/LocalMoCap.html").read_text(encoding="utf-8")
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=chromium)
        page = browser.new_page(offline=True)
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on("request", lambda r: errors.append(r.url) if r.url.startswith("http") else None)
        page.set_content(page_html, timeout=90000)
        page.wait_for_selector("#stage canvas")
        page.click("#rates button:first-child")
        page.set_input_files("#file", video)
        page.click("#run")
        page.click("#run")
        page.locator("#status").filter(has_text="отменён").wait_for()
        page.click("#run")
        page.wait_for_function('document.querySelector("#progress").hidden', timeout=180000)
        print(page.locator("#status").inner_text())
        page.click("#travel")
        page.click("#smooth")
        page.click("#play")
        page.click("#display")
        with page.expect_download() as download:
            page.click("#export")
        blob = Path(download.value.path()).read_bytes()
        assert blob[:4] == b"glTF"
        doc = json.loads(blob[20 : 20 + struct.unpack_from("<I", blob, 12)[0]])
        assert len(doc["skins"][0]["joints"]) == 65
        channels = doc["animations"][0]["channels"]
        targets = {doc["nodes"][c["target"]["node"]]["name"] for c in channels}
        assert {"Hips", "LeftLeg", "RightLeg", "LeftHandIndex2", "RightHandIndex2"} <= targets
        assert any(c["target"]["path"] == "weights" for c in channels)
        page.click("#mode2")
        with page.expect_download() as download:
            page.click("#json")
        flat = json.loads(Path(download.value.path()).read_text())
        assert len(flat["frames"][0]["face"]) == 51
        assert any(f["face"]["eyeBlinkLeft"] > .05 for f in flat["frames"])
        page.set_input_files("#character", "dist/Idle.glb")
        page.wait_for_selector("#editMap")
        page.click("#editMap")
        page.click("#applyMap")
        page.select_option("#mask", "face")
        page.click("#weight")
        with page.expect_download() as download:
            page.click("#export")
        blob = Path(download.value.path()).read_bytes()
        doc = json.loads(blob[20 : 20 + struct.unpack_from("<I", blob, 12)[0]])
        assert [c["name"] for c in doc["animations"]] == ["Idle", "LocalMoCap"]
        targets = [c["target"]["path"] for c in doc["animations"][1]["channels"]]
        assert "rotation" in targets and "weights" in targets
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("--chromium")
    args = parser.parse_args()
    smoke(args.video, args.chromium)
