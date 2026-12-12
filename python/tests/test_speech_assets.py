"""Check browser asset installation without downloading any model weights."""

import hashlib
import json

import httpx2
import pytest

from veritas_tools.speech import __main__ as speech
from veritas_tools.speech import assets
from veritas_tools.speech.manifest import Asset


def asset(name, content, parts=()):
    return Asset(
        name, f"https://fixture.invalid/{name}", hashlib.sha256(content).hexdigest(), parts
    )


def test_whisper_installs_runtime_and_model_and_reuses_verified_parts(tmp_path, monkeypatch):
    monkeypatch.setattr(assets, "PART_BYTES", 4)
    runtime = asset("shared.wasm", b"runtime")
    decoder = asset("decoder.onnx", b"abcdef", speech.WHISPER_PARTS)
    monkeypatch.setattr(speech, "RUNTIME", (runtime,))
    monkeypatch.setattr(speech, "WHISPER", (decoder,))
    requested = []

    def serve(request):
        requested.append(str(request.url))
        return httpx2.Response(
            200, content={runtime.url: b"runtime", decoder.url: b"abcdef"}[str(request.url)]
        )

    with httpx2.Client(transport=httpx2.MockTransport(serve)) as client:
        speech.prepare(tmp_path, client, "whisper")
        speech.prepare(tmp_path, client, "whisper")
        assert requested == [runtime.url, decoder.url]
        voice = tmp_path / "voice-assets"
        assert (voice / "shared.wasm").read_bytes() == b"runtime"
        assert not (voice / "ready.json").exists()
        whisper = tmp_path / "whisper-assets"
        assert json.loads((whisper / "ready.json").read_text()) == {
            "parts": ["decoder-0.bin", "decoder-1.bin"]
        }
        assert (whisper / "decoder-0.bin").read_bytes() == b"abcd"
        assert (whisper / "decoder-1.bin").read_bytes() == b"ef"
        assert decoder.sha256 in (whisper / "SOURCES.txt").read_text()
        (whisper / "decoder-0.bin").unlink()
        speech.prepare(tmp_path, client, "whisper")
        assert requested == [runtime.url, decoder.url, decoder.url]
        assert (whisper / "decoder-0.bin").read_bytes() == b"abcd"


def test_checksum_failure_clears_marker_and_preserves_previous_files(tmp_path, monkeypatch):
    root = tmp_path / "voice-assets"
    root.mkdir()
    (root / "ready.json").write_text("{}")
    target = root / "model.bin"
    target.write_bytes(b"old")
    monkeypatch.setattr(speech, "RUNTIME", ())
    monkeypatch.setattr(speech, "KOKORO", (asset("model.bin", b"expected"),))
    transport = httpx2.MockTransport(lambda _: httpx2.Response(200, content=b"unexpected"))
    with httpx2.Client(transport=transport) as client, pytest.raises(ValueError, match="Checksum"):
        speech.prepare(tmp_path, client, "kokoro")
    assert target.read_bytes() == b"old"
    assert list(root.iterdir()) == [target]


@pytest.mark.parametrize("parts", [(), ("a", "b", "c")])
def test_wrong_size_or_part_count_never_publishes(tmp_path, monkeypatch, parts):
    monkeypatch.setattr(assets, "FILE_LIMIT", 4)
    monkeypatch.setattr(assets, "PART_BYTES", 3)
    payload = b"abcdef"
    transport = httpx2.MockTransport(lambda _: httpx2.Response(200, content=payload))
    with (
        httpx2.Client(transport=transport) as client,
        pytest.raises(ValueError, match="size|part count"),
    ):
        assets.install(client, tmp_path, asset("model", payload, parts))
    assert not list(tmp_path.iterdir())
