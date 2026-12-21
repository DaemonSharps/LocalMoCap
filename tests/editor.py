"""Integration test for the visual mapping editor and example profiles. Run after npm run build."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright


def smoke(chromium):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=chromium)
        page = browser.new_page(offline=True, viewport={"width": 1366, "height": 768})
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        url = "http://localhost/LocalMoCap.html"
        html = Path("dist/LocalMoCap.html").read_bytes()
        page.route(url, lambda route: route.fulfill(body=html, content_type="text/html; charset=utf-8"))
        page.goto(url, timeout=90000)

        def open_rig(name):
            page.set_input_files("#character", "dist/" + name + ".glb")
            page.locator("#actorTitle").filter(has_text=name).wait_for()
            page.click("#editMap")
            page.wait_for_selector("#mapping[open]")

        def read_draft():
            with page.expect_download() as info:
                page.click("#saveMap")
            return json.loads(Path(info.value.path()).read_bytes())

        def number(selector, value):
            page.fill(selector, str(value))
            page.press(selector, "Tab")
            assert float(page.input_value(selector)) == value

        open_rig("FourArms")
        # A click on a source segment should select the bone driving it.
        surface = page.locator("#srcView canvas[aria-label]")
        size = surface.bounding_box()
        surface.click(position={"x": size["width"] * .66, "y": size["height"] * .26})
        assert page.input_value("#mapSource") == "LeftArm"
        page.click("#addLink")
        page.select_option("#mapTarget", "ExtraLeftArm")
        number("#linkWeight", 71)
        number("#linkDelay", 171)
        page.check("#linkMirror")
        page.check("#invert0")
        number("#offset0", 25)
        number("#min1", -26)
        number("#max2", 73)
        data = read_draft()
        links = [l for l in data["links"] if l["source"] == "LeftArm"]
        assert len(links) == 2
        extra = links[1]
        assert extra["target"] == "ExtraLeftArm" and extra["weight"] == .71
        assert extra["delay"] == 171 and extra["mirror"] and extra["invert"][0]
        assert (extra["offset"][0], extra["min"][1], extra["max"][2]) == (25, -26, 73)
        page.click("#testMap")
        page.wait_for_selector('#testMap[aria-pressed="true"]')
        page.click("#testMap")
        page.click("#applyMap")
        page.click("#removeActor")
        page.reload(timeout=90000)
        open_rig("FourArms")
        assert "Загружен профиль" in page.locator("#profileInfo").text_content()
        assert read_draft() == data

        page.select_option("#mapSource", "LeftHand")
        page.click("#addLink")
        page.select_option("#mapTarget", "LeftArm")
        page.click("#replaceLink")
        page.select_option("#linkMode", "ik")
        page.click("#replaceLink")
        ik = next(l for l in read_draft()["links"] if l["mode"] == "ik")
        assert (ik["source"], ik["target"], ik["end"]) == ("LeftHand", "LeftArm", "LeftHand")
        page.click("#testMap")
        page.wait_for_selector('#testMap[aria-pressed="true"]')
        page.click("#undoMap")
        assert not any(l["mode"] == "ik" for l in read_draft()["links"])
        page.click("#closeMap")

        open_rig("Ghost")
        page.set_input_files("#mapFile", "dist/FourArms.rig.json")
        page.locator("#mapError").filter(has_text="другого скелета").wait_for()
        page.set_input_files("#mapFile", "dist/Ghost.rig.json")
        page.locator("#mapError").filter(has_text="загружен").wait_for()
        page.select_option("#mapSource", "LeftLeg")
        assert page.input_value("#linkMode") == "chain"
        assert page.input_value("#linkEnd") == "Tail3"
        number("#linkLift", 17)
        page.select_option("#mapSource", "RightLeg")
        assert page.locator("#skipSource").inner_text() == "Вернуть"
        page.click("#mapFace")
        assert page.locator("#pairs select").count() == 51
        page.select_option('#pairs select[name="jawOpen"]', "")
        page.click("#mapBody")
        restored = read_draft()
        assert not restored["faceMap"]["jawOpen"]
        assert next(l["lift"] for l in restored["links"] if l["mode"] == "chain") == 17
        page.click("#applyMap")
        assert not errors, errors
        browser.close()
        print("Picking, multi-target edits, profiles, IK, undo, ghost chain and face mapping OK")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium")
    smoke(parser.parse_args().chromium)
