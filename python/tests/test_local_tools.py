"""Check local preview setup and the generated guide shared with the browser."""

import json
from pathlib import Path

import httpx2
import pytest

from veritas_tools import ROOT, local_model
from veritas_tools.guide import write_quick_answers


def test_generate_approved_answers_from_current_guide(tmp_path):
    (tmp_path / "src").symlink_to(ROOT / "src", target_is_directory=True)
    (tmp_path / "pages/client").mkdir(parents=True)
    target = Path("pages/client/quick-answers.ts")
    write_quick_answers(tmp_path)
    assert (tmp_path / target).read_bytes() == (ROOT / target).read_bytes()


def test_model_selection_is_private_and_never_overwrites_settings(tmp_path, monkeypatch):
    monkeypatch.setattr(local_model, "ROOT", tmp_path)
    path = tmp_path / "worker/.dev.vars"
    path.parent.mkdir()
    monkeypatch.setenv("TYPESAFE_API_KEY", "local-fixture")
    inputs = iter(["", "1"])
    monkeypatch.setattr("builtins.input", lambda _: next(inputs))

    def tags(client, url):
        assert url == "http://127.0.0.1:11434/api/tags"
        return httpx2.Response(
            200,
            request=httpx2.Request("GET", url),
            json={"models": [{"name": "embedding:1"}, {"name": "test-model:7b"}]},
        )

    monkeypatch.setattr(httpx2.Client, "get", tags)
    local_model.configure()
    assert path.stat().st_mode & 0o777 == 0o600
    with pytest.raises(FileExistsError):
        local_model.save_settings(path, "http://localhost", "other")
    settings = dict(line.split("=", 1) for line in path.read_text().splitlines())
    assert {key: json.loads(value) for key, value in settings.items()} == {
        "OLLAMA_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "test-model:7b",
        "TYPESAFE_API_KEY": "local-fixture",
    }
    assert list(path.parent.iterdir()) == [path]
