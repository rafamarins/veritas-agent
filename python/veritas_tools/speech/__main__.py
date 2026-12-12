"""Prepare local speech assets and publish a readiness marker after verification."""

import argparse
import json
import sys
from pathlib import Path

import httpx2

from .. import ROOT
from .assets import install, publish
from .manifest import (
    KOKORO,
    KOKORO_PARTS,
    KOKORO_ROOT,
    RUNTIME,
    WHISPER,
    WHISPER_PARTS,
    WHISPER_ROOT,
)


def kokoro_sources() -> str:
    lines = [
        "Kokoro 82M v1.0 ONNX weights and bf_emma voice: Apache-2.0. See MODEL-CARD.txt and LICENSE-kokoro.txt.",
        KOKORO_ROOT,
        "Kokoro.js browser distribution: https://github.com/hexgrad/kokoro/tree/main/kokoro.js",
        "English phonemization: https://github.com/xenova/phonemizer.js/tree/6835144b7ee9043129222549c1ed2f6a27216278",
        "eSpeak NG: https://github.com/espeak-ng/espeak-ng (see LICENSE-espeak-ng.txt).",
        "Transformers.js: https://github.com/huggingface/transformers.js/tree/3.5.1",
        "ONNX Runtime Web: https://github.com/microsoft/onnxruntime/tree/v1.21.0",
        *(f"{item.name}  {item.sha256}  {item.url}" for item in RUNTIME + KOKORO),
    ]
    return "\n".join(lines) + "\n"


def whisper_sources() -> str:
    lines = [
        WHISPER_ROOT,
        *(f"{item.name}  {item.url}  {item.sha256}" for item in WHISPER),
        "See /voice-assets/ for Transformers and ONNX Runtime licenses and notices.",
    ]
    return "\n".join(lines) + "\n"


def prepare(public: Path, client: httpx2.Client, model: str) -> None:
    voice, whisper = public / "voice-assets", public / "whisper-assets"
    bundles = {
        "kokoro": (voice, KOKORO, KOKORO_PARTS, kokoro_sources),
        "whisper": (whisper, WHISPER, WHISPER_PARTS, whisper_sources),
    }
    selected = list(bundles) if model == "all" else [model]
    try:
        for item in RUNTIME:
            install(client, voice, item)
    except (OSError, ValueError, httpx2.HTTPError):
        # Both workers depend on the same WebAssembly runtime.
        for root in (voice, whisper):
            (root / "ready.json").unlink(missing_ok=True)
        raise
    for key in selected:
        root, assets, parts, sources = bundles[key]
        (root / "ready.json").unlink(missing_ok=True)
        for item in assets:
            install(client, root, item)
        publish(root, "SOURCES.txt", sources())
        publish(root, "ready.json", json.dumps({"parts": parts}, separators=(",", ":")))
        print(f"{key.title()} ready in pages/public/{root.name}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=("all", "kokoro", "whisper"), nargs="?", default="all")
    args = parser.parse_args()
    try:
        with httpx2.Client(follow_redirects=True, timeout=300) as client:
            prepare(ROOT / "pages/public", client, args.model)
    except (OSError, ValueError, httpx2.HTTPError) as error:
        sys.exit(str(error))
