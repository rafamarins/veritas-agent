"""Install only verified files, with large models split for Cloudflare Pages."""

import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx2

from .manifest import Asset

PART_BYTES = 20 * 1024 * 1024
FILE_LIMIT = 25 * 1024 * 1024


def installed(asset: Asset, paths: list[Path]) -> bool:
    digest = hashlib.sha256()
    for path in paths:
        if not path.is_file() or path.stat().st_size > FILE_LIMIT:
            return False
        with path.open("rb") as stream:
            while chunk := stream.read(1024 * 1024):
                digest.update(chunk)
    return digest.hexdigest() == asset.sha256


def install(client: httpx2.Client, root: Path, asset: Asset) -> None:
    targets = [root / name for name in asset.parts or (asset.name,)]
    if installed(asset, targets):
        return

    root.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=root) as directory:
        stage = Path(directory)
        limit = PART_BYTES if asset.parts else FILE_LIMIT
        digest = hashlib.sha256()
        files = []
        with client.stream("GET", asset.url) as response:
            response.raise_for_status()
            for chunk in response.iter_bytes(chunk_size=limit):
                if len(files) == len(targets):
                    raise ValueError(f"Asset exceeds expected size: {asset.name}")
                digest.update(chunk)
                path = stage / str(len(files))
                path.write_bytes(chunk)
                files.append(path)
        if digest.hexdigest() != asset.sha256:
            raise ValueError(f"Checksum mismatch for {asset.name}")
        if len(files) != len(targets):
            raise ValueError(f"Unexpected part count for {asset.name}")
        for path, target in zip(files, targets, strict=True):
            target.parent.mkdir(parents=True, exist_ok=True)
            path.replace(target)


def publish(root: Path, name: str, content: str) -> None:
    with TemporaryDirectory(dir=root) as directory:
        path = Path(directory) / name
        path.write_text(content, encoding="utf-8")
        path.replace(root / name)
