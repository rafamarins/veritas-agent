"""Pinned public browser assets and their full SHA-256 digests."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Asset:
    name: str
    url: str
    sha256: str
    parts: tuple[str, ...] = ()


KOKORO_ROOT = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/"
WHISPER_ROOT = (
    "https://huggingface.co/Xenova/whisper-tiny/resolve/5332fcc35e32a33b86612b9a57a89be7906102b1/"
)
TRANSFORMERS = "https://unpkg.com/@huggingface/transformers@3.5.1/"
KOKORO_PARTS = tuple(f"model-{i}.bin" for i in range(5))
WHISPER_PARTS = ("decoder-0.bin", "decoder-1.bin")

RUNTIME = (
    Asset(
        "ort-wasm-simd-threaded.jsep.mjs",
        TRANSFORMERS + "dist/ort-wasm-simd-threaded.jsep.mjs",
        "08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9",
    ),
    Asset(
        "ort-wasm-simd-threaded.jsep.wasm",
        TRANSFORMERS + "dist/ort-wasm-simd-threaded.jsep.wasm",
        "c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39",
    ),
    Asset(
        "LICENSE-transformers.txt",
        TRANSFORMERS + "LICENSE",
        "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
    ),
    Asset(
        "LICENSE-onnxruntime.txt",
        "https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.21.0/LICENSE",
        "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c",
    ),
    Asset(
        "NOTICES-onnxruntime.txt",
        "https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.21.0/ThirdPartyNotices.txt",
        "8c06e8cff286a4a117b3b246a4c7da68428a144af757823db50e3d6520941ec6",
    ),
)

KOKORO = (
    Asset(
        "kokoro.web.js",
        "https://unpkg.com/kokoro-js@1.2.1/dist/kokoro.web.js",
        "6067712fe4c43cdb36c762f860a5ab8d96ea1d9c8882466438eb9f3d0d20be8f",
    ),
    Asset(
        "bf_emma.bin",
        KOKORO_ROOT + "voices/bf_emma.bin",
        "669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73",
    ),
    Asset(
        "config.json",
        KOKORO_ROOT + "config.json",
        "df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f",
    ),
    Asset(
        "tokenizer.json",
        KOKORO_ROOT + "tokenizer.json",
        "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34",
    ),
    Asset(
        "tokenizer_config.json",
        KOKORO_ROOT + "tokenizer_config.json",
        "be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20",
    ),
    Asset(
        "model",
        KOKORO_ROOT + "onnx/model_quantized.onnx",
        "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478",
        KOKORO_PARTS,
    ),
    Asset(
        "MODEL-CARD.txt",
        KOKORO_ROOT + "README.md",
        "b8fd888b4782f4d4ae85e2f1587cafd727037f4f138f72429ef1bd5908c0e9d8",
    ),
    Asset(
        "LICENSE-kokoro.txt",
        "https://unpkg.com/kokoro-js@1.2.1/LICENSE",
        "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4",
    ),
    Asset(
        "LICENSE-phonemizer.txt",
        "https://unpkg.com/phonemizer@1.2.1/LICENSE",
        "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4",
    ),
    Asset(
        "LICENSE-espeak-ng.txt",
        "https://raw.githubusercontent.com/espeak-ng/espeak-ng/1.52.0/COPYING",
        "8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903",
    ),
)

WHISPER = (
    Asset(
        "models/whisper-tiny/config.json",
        WHISPER_ROOT + "config.json",
        "2b2e4e519084e0ea028b19b153f95202735a971870d6844aa26e559edd292e94",
    ),
    Asset(
        "models/whisper-tiny/generation_config.json",
        WHISPER_ROOT + "generation_config.json",
        "68ac791fcb4999461a313472125042934656240ba1cba7d1c2627fcbb19ac24c",
    ),
    Asset(
        "models/whisper-tiny/preprocessor_config.json",
        WHISPER_ROOT + "preprocessor_config.json",
        "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
    ),
    Asset(
        "models/whisper-tiny/tokenizer.json",
        WHISPER_ROOT + "tokenizer.json",
        "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
    ),
    Asset(
        "models/whisper-tiny/tokenizer_config.json",
        WHISPER_ROOT + "tokenizer_config.json",
        "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce",
    ),
    Asset(
        "models/whisper-tiny/onnx/encoder_model_quantized.onnx",
        WHISPER_ROOT + "onnx/encoder_model_quantized.onnx",
        "fd9d995b9dcb0520f0dbf6cf68651af639fc385f594d9d876e69ca2802dc438e",
    ),
    Asset(
        "models/whisper-tiny/onnx/decoder_model_merged_quantized.onnx",
        WHISPER_ROOT + "onnx/decoder_model_merged_quantized.onnx",
        "6c0c125986b007d2e3734bec84c18bda0152071b90b87fadac6d7764499927a0",
        WHISPER_PARTS,
    ),
    Asset(
        "transformers.min.js",
        TRANSFORMERS + "dist/transformers.min.js",
        "79fad8c1c2fd165bf1e77ace20ce023fab4dc13b6621f0e586c9b8c59c4d09d8",
    ),
    Asset(
        "MODEL-CARD.txt",
        WHISPER_ROOT + "README.md",
        "cdd395427d195f122aee69c00e34183f2fadd8bc217aef35ca7c43395b96d29d",
    ),
    Asset(
        "LICENSE-whisper.txt",
        "https://cdn.jsdelivr.net/gh/openai/whisper@v20250625/LICENSE",
        "b5d65a59060e68c4ff940e1eddfa6f94b2d68fdf58ed7f4dd57721c997e35e9d",
    ),
)
