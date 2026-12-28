import asyncio
import importlib.util
import os
import sys

import av
import numpy as np
import pytest
from aiohttp import web
from aiohttp.test_utils import make_mocked_request
from PIL import Image


class MockRoutes:
    def __init__(self):
        self.routes = {}
        self.get_calls = 0

    def get(self, path):
        self.get_calls += 1
        def decorator(func):
            self.routes[path] = func
            return func
        return decorator


class MockPromptServer:
    class instance:
        routes = MockRoutes()


class MockServerMod:
    PromptServer = MockPromptServer
    web = web


@pytest.fixture
def local_routes(tmp_path, monkeypatch):
    folder_paths = type("MockFolderPaths", (), {"get_temp_directory": staticmethod(lambda: str(tmp_path))})
    monkeypatch.setitem(sys.modules, "server", MockServerMod)
    monkeypatch.setitem(sys.modules, "folder_paths", folder_paths)

    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
    spec = importlib.util.spec_from_file_location("local_routes", os.path.join(base_dir, "routes.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _write_animated(path, fmt, frames=6):
    images = [Image.fromarray((np.random.rand(90, 120, 3) * 255).astype("uint8")) for _ in range(frames)]
    images[0].save(path, save_all=True, append_images=images[1:], duration=80, loop=0, format=fmt)


def test_route_registration(local_routes):
    local_routes.register_imageops_routes()
    assert {"/imageops/viewmedia", "/imageops/mediainfo"} <= set(MockPromptServer.instance.routes.routes)


def test_route_registration_is_idempotent(local_routes):
    before = MockPromptServer.instance.routes.get_calls
    local_routes.register_imageops_routes()
    local_routes.register_imageops_routes()
    local_routes.register_imageops_routes()
    # A hot-reload calling register_imageops_routes() again must not re-register
    # the route with aiohttp, which would raise on a duplicate route.
    assert MockPromptServer.instance.routes.get_calls == before + 2


def test_target_size(local_routes):
    target = local_routes._target_size

    assert target("1920x1080", 640, 360) == (640, 360)
    assert target("?x100", 640, 360) == (178, 100)
    assert target("200x?", 640, 360) == (200, 112)
    assert target("200x100", 640, 360) == (200, 100)
    assert target("?x?", 640, 360) == (640, 360)

    assert target("disabled", 641, 361) == (640, 360)
    assert target("", 640, 360) == (640, 360)
    assert target("invalid", 640, 360) == (640, 360)
    assert target("invalidxinvalid", 640, 360) == (640, 360)
    assert target("1920xinvalid", 640, 360) == (640, 360)


@pytest.mark.parametrize(("name", "fmt"), [("clip.gif", "GIF"), ("clip.webp", "WEBP")])
def test_transcode_animated_image(local_routes, tmp_path, name, fmt):
    source = tmp_path / name
    out = tmp_path / "out.webm"
    _write_animated(source, fmt)

    local_routes._transcode(str(source), str(out), "64x?", "realtime")

    with av.open(str(out)) as container:
        stream = container.streams.video[0]
        frames = list(container.decode(stream))
    assert stream.codec_context.name == "vp9"
    assert (stream.width, stream.height) == (64, 48)
    assert len(frames) == 6
    assert float(frames[-1].time) == pytest.approx(0.4, abs=0.02)
    assert not (tmp_path / "out.webm.tmp").exists()


def _view(module, name):
    return asyncio.run(module.imageops_viewmedia(make_mocked_request("GET", f"/imageops/viewmedia?filename={name}")))


@pytest.mark.parametrize("name", ["page.html", "page.svg", "page.xml", "page.js", "page.png", "page.gif", "page.mp4"])
def test_viewmedia_never_sends_the_source_file(local_routes, tmp_path, name):
    (tmp_path / name).write_text("<script>alert(1)</script>")
    with pytest.raises(web.HTTPUnsupportedMediaType) as refused:
        _view(local_routes, name)
    assert refused.value.content_type == "text/plain"
    assert "<" not in refused.value.text


def test_viewmedia_sends_webm(local_routes, tmp_path):
    _write_animated(tmp_path / "clip.gif", "GIF")
    response = _view(local_routes, "clip.gif")
    assert response.headers["Content-Type"] == "video/webm"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response._path.suffix == ".webm"


@pytest.mark.parametrize(("name", "codec"), [("clip.flv", "flv"), ("clip.wmv", "wmv2"), ("clip.mpg", "mpeg2video")])
def test_viewmedia_converts_other_containers(local_routes, tmp_path, name, codec):
    with av.open(str(tmp_path / name), "w") as container:
        stream = container.add_stream(codec, rate=25)
        stream.width, stream.height, stream.pix_fmt = 64, 48, "yuv420p"
        for _ in range(5):
            container.mux(stream.encode(av.VideoFrame.from_ndarray(np.zeros((48, 64, 3), dtype=np.uint8), format="rgb24")))
        container.mux(stream.encode())
    assert _view(local_routes, name).headers["Content-Type"] == "video/webm"


def test_media_info_reads_the_file(local_routes, tmp_path):
    path = str(tmp_path / "clip.mp4")
    with av.open(path, "w") as container:
        stream = container.add_stream("libx264", rate=30)
        stream.width, stream.height, stream.pix_fmt = 64, 48, "yuv420p"
        for _ in range(12):
            container.mux(stream.encode(av.VideoFrame.from_ndarray(np.zeros((48, 64, 3), dtype=np.uint8), format="rgb24")))
        container.mux(stream.encode())
    assert local_routes._media_info(path) == {"frames": 12, "fps": 30.0}
