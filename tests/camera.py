"""Offline webcam test. Run after building: python tests/camera.py pose_squats.mp4"""
import argparse
from contextlib import contextmanager
import json
from pathlib import Path
import struct
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright


@contextmanager
def camera_page(video, chromium, html):
    # A short, looping Y4M input feeds Chromium's fake capture device. No
    # webcam, microphone, web server, or external test site is needed.
    with TemporaryDirectory() as folder, sync_playwright() as pw:
        source = Path(folder, "camera.y4m").resolve()
        subprocess.run([
            "ffmpeg", "-nostdin", "-loglevel", "error", "-i", str(video),
            "-an", "-t", "5", "-vf",
            "fps=15,scale=960:960:force_original_aspect_ratio=decrease:"
            "force_divisible_by=2,setsar=1,format=yuv420p",
            "-f", "yuv4mpegpipe", str(source),
        ], check=True)
        browser = pw.chromium.launch(executable_path=chromium, args=[
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            f"--use-file-for-fake-video-capture={source}",
        ])
        try:
            page = browser.new_page(offline=True, service_workers="block")
            url = "http://localhost/LocalMoCap.html"
            errors = []

            def check_request(request):
                if request.url.startswith(("http:", "https:")) and request.url != url:
                    errors.append("Unexpected request: " + request.url)

            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.on("request", check_request)
            page.on("websocket", lambda socket: errors.append("WebSocket: " + socket.url))
            page.route(url, lambda route: route.fulfill(
                body=html, content_type="text/html; charset=utf-8"))
            page.goto(url, timeout=90000)
            assert page.evaluate("window.isSecureContext && !!navigator.mediaDevices")
            yield page
            assert not errors, errors
        finally:
            browser.close()


def wait_for_camera(page):
    page.wait_for_function("""() => {
        const feed = document.querySelector('#cameraFeed');
        return feed.srcObject && feed.videoWidth > 0 && feed.currentTime > 0
            && !document.querySelector('#record').disabled;
    }""", timeout=90000)
    # Keep a reference to the original stream. Clearing srcObject alone does
    # not release a webcam and should not count as a successful disconnect.
    stream = page.locator("#cameraFeed").evaluate_handle("v => v.srcObject")
    assert stream.evaluate("s => s.getAudioTracks().length === 0")
    assert stream.evaluate("s => s.getVideoTracks().length === 1 && s.active")
    return stream


def connect(page):
    page.click("#connectCamera")
    return wait_for_camera(page)


def check_stopped(page, stream):
    page.wait_for_function(
        "s => !s.active && s.getTracks().every(t => t.readyState === 'ended')",
        arg=stream, timeout=15000)
    stream.dispose()


def check_playback(page):
    page.wait_for_function("""() => {
        const v = document.querySelector('#video');
        return v.readyState >= 2 && Number.isFinite(v.duration) && v.duration > 0
            && !document.querySelector('#play').disabled;
    }""", timeout=90000)
    video = page.locator("#video")
    duration = video.evaluate("v => { v.pause(); return v.duration; }")
    assert duration > 1, duration
    target = duration * .4
    page.locator("#time").evaluate("""(timeline, target) => {
        timeline.value = target;
        timeline.dispatchEvent(new Event('input', {bubbles:true}));
    }""", target)
    page.wait_for_function("""target => {
        const v = document.querySelector('#video');
        return !v.seeking && Math.abs(v.currentTime-target) < .1;
    }""", arg=target)
    page.click("#play")
    page.wait_for_function("t => document.querySelector('#video').currentTime > t+.15",
                           arg=target)
    video.evaluate("v => v.pause()")
    return duration


def download(page, selector):
    with page.expect_download(timeout=60000) as item:
        page.click(selector, timeout=60000)
    return Path(item.value.path()).read_bytes()


def check_permissions(page):
    # Merely opening the tab must not request the camera.
    page.evaluate("""() => {
        const api = navigator.mediaDevices;
        window.openCamera = api.getUserMedia.bind(api);
        window.requests = [];
        api.getUserMedia = async constraints => {
            window.requests.push(constraints);
            throw new DOMException('Denied', 'NotAllowedError');
        };
    }""")
    page.click("#cameraMode")
    assert page.evaluate("window.requests.length") == 0
    page.click("#connectCamera")
    page.locator("#camNote.error").filter(has_text="запрещён").wait_for()
    assert page.evaluate("window.requests[0].audio === false")

    # A permission prompt can complete after the user has cancelled.
    page.evaluate("""() => {
        navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
            window.accept = resolve;
        });
    }""")
    page.click("#connectCamera")
    page.click("#disconnect")
    late = page.evaluate_handle("""async () => {
        navigator.mediaDevices.getUserMedia = window.openCamera;
        const stream = await window.openCamera({video: true, audio: false});
        window.accept(stream);
        return stream;
    }""")
    check_stopped(page, late)
    assert page.locator("#cameraFeed").evaluate("v => !v.srcObject")


def check_interruption(page):
    # The animation and its playback clock also work without a WebM encoder.
    page.evaluate("() => { window.MediaRecorder = undefined; }")
    page.click("#cameraMode")
    stream = connect(page)
    page.check("#mirror")
    assert page.locator("#drop").evaluate("el => el.classList.contains('mirrored')")
    page.check("#delay")
    page.keyboard.press("r")
    page.wait_for_selector("#countdown")
    page.keyboard.press("r")
    page.wait_for_selector("#record:enabled")
    page.keyboard.press("r")
    page.wait_for_selector("#camBadge.recording")
    page.wait_for_function("() => parseFloat(document.querySelector('#camClock').value.slice(3)) >= 1.5")
    stream.evaluate("""s => {
        const track = s.getVideoTracks()[0];
        track.stop();
        track.dispatchEvent(new Event('ended'));
    }""")
    check_stopped(page, stream)
    page.wait_for_selector("#motionOnly")
    assert page.locator("#saveVideo").is_hidden()
    assert page.locator("#export").is_enabled()
    assert "Камера отключена" in page.locator("#status").inner_text()
    page.click("#play")
    page.wait_for_function("() => +document.querySelector('#time').value > 0.1")
    page.click("#play")
    assert json.loads(download(page, "#json"))["duration"] >= 1.5


def smoke(video, chromium):
    html = Path("dist/LocalMoCap.html").read_bytes()
    with camera_page(video, chromium, html) as page:
        page.click("#rates button:first-child")
        check_permissions(page)
        stream = connect(page)
        page.click("#record")
        start = page.locator("#cameraFeed").evaluate("v => v.currentTime")
        page.wait_for_function(
            "t => document.querySelector('#cameraFeed').currentTime >= t+3", arg=start)
        page.click("#stopRecord")
        check_stopped(page, stream)
        duration = check_playback(page)
        print(page.locator("#status").inner_text())
        assert download(page, "#saveVideo").startswith(bytes.fromhex("1a45dfa3"))

        blob = download(page, "#export")
        assert blob[:4] == b"glTF"
        doc = json.loads(blob[20 : 20 + struct.unpack_from("<I", blob, 12)[0]])
        assert len(doc["skins"][0]["joints"]) == 65
        channels = doc["animations"][0]["channels"]
        targets = {doc["nodes"][c["target"]["node"]]["name"] for c in channels}
        assert {"Hips", "LeftArm", "RightArm"} <= targets, targets

        flat = json.loads(download(page, "#json"))
        frames = flat["frames"]
        assert len(frames) >= 3
        assert all(a["time"] < b["time"] for a, b in zip(frames, frames[1:]))
        assert abs(flat["duration"] - duration) < .5, (flat["duration"], duration)
        assert any("LeftArm" in f["angles"] for f in frames)
        print(f"Playback {duration:.2f} s, {len(frames)} frames, {len(channels)} GLB channels")

        page.click("#cameraMode")
        stream = connect(page)
        # Switch back to the default device while previewing. Even if there
        # is just one physical device, the previous stream must be released.
        page.wait_for_function("() => !!document.querySelector('#camSelect').value")
        page.select_option("#camSelect", "")
        check_stopped(page, stream)
        stream = wait_for_camera(page)
        page.click("#disconnect")
        check_stopped(page, stream)
        page.click("#fileMode")
        assert page.locator("#export").is_enabled()
        check_interruption(page)
        print("Permissions, cancellation, timer, interruption and motion-only playback OK")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("--chromium")
    args = parser.parse_args()
    smoke(args.video, args.chromium)
