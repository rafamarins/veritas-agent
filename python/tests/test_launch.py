"""Verify local settings and Wrangler configuration without reaching Cloudflare."""

import json
import signal
import sys

import pytest

from veritas_tools.launch import wrangler
from veritas_tools.launch.agent import environment
from veritas_tools.launch.process import Shutdown, child


def test_cache_runs_ignore_local_settings_and_never_receive_the_review_key(tmp_path, monkeypatch):
    monkeypatch.setenv("OLLAMA_URL", "http://127.0.0.1:8765")
    monkeypatch.setenv("OLLAMA_MODEL", "fixture")
    monkeypatch.setenv("TYPESAFE_API_KEY", "fixture-only")
    monkeypatch.setenv("VERITAS_MODEL_PROVIDER", "workers-ai")
    monkeypatch.setenv("VERITAS_REVISION_FILE", "fixture-revision")
    (tmp_path / "worker").mkdir()
    (tmp_path / "worker/.dev.vars").write_text(
        'OLLAMA_MODEL="local model"\nTYPESAFE_API_KEY="fixture-${LITERAL}#key"\n'
    )
    preview = environment(tmp_path, cache=False)
    assert preview["OLLAMA_URL"] == "http://127.0.0.1:8765"
    assert preview["OLLAMA_MODEL"] == "local model"
    assert preview["TYPESAFE_API_KEY"] == "fixture-${LITERAL}#key"
    assert preview["VERITAS_REVISION_FILE"] == ""
    cache = environment(tmp_path, cache=True)
    assert cache["OLLAMA_MODEL"] == "fixture"
    assert cache["TYPESAFE_API_KEY"] == ""
    assert cache["VERITAS_REVISION_FILE"] == "fixture-revision"
    for env in (preview, cache):
        assert env["VERITAS_MODEL_PROVIDER"] == "ollama"
        assert (
            env["OPENAI_AGENTS_DISABLE_TRACING"] == env["OPENAI_AGENTS_DONT_LOG_MODEL_DATA"] == "1"
        )


@pytest.mark.parametrize("command", ["deploy", "dev"])
def test_hosted_config_is_private_and_removed_after_failure(tmp_path, monkeypatch, command):
    monkeypatch.setenv("VERITAS_VPC_SERVICE_ID", " local-fixture ")
    original = {"vpc_services": [{"binding": "PYTHON_AGENT", "service_id": "${ID}"}]}
    template = tmp_path / "wrangler.jsonc"
    template.write_text(json.dumps(original))
    with (
        pytest.raises(RuntimeError, match="interrupted"),
        wrangler.hosted_config(tmp_path, command) as path,
    ):
        assert path.parent == tmp_path
        assert path.stat().st_mode & 0o777 == 0o600
        binding = json.loads(path.read_text())["vpc_services"][0]
        assert binding["service_id"] == "local-fixture"
        assert ("remote" in binding) == (command == "dev")
        raise RuntimeError("interrupted")
    assert not path.exists()
    assert json.loads(template.read_text()) == original


@pytest.mark.parametrize("value", ["", " ", "${VERITAS_VPC_SERVICE_ID}"])
def test_unresolved_binding_stops_before_invoking_wrangler(tmp_path, monkeypatch, value):
    monkeypatch.setenv("VERITAS_VPC_SERVICE_ID", value)
    with (
        pytest.raises(ValueError, match="VERITAS_VPC_SERVICE_ID"),
        wrangler.hosted_config(tmp_path, "dev"),
    ):
        pytest.fail("unexpected config")
    assert not list(tmp_path.iterdir())


def test_wrangler_exit_code_and_extra_arguments_are_preserved(tmp_path, monkeypatch):
    monkeypatch.setattr(
        wrangler,
        "CLI",
        [
            sys.executable,
            "-c",
            "import sys; assert sys.argv[1:] == ['--port', '9900']; sys.exit(17)",
        ],
    )
    assert wrangler.run(tmp_path, ["--port", "9900"], Shutdown()) == 17


def test_termination_reaps_a_running_child(tmp_path):
    shutdown = Shutdown()
    args = [sys.executable, "-c", "import time; time.sleep(60)"]
    with pytest.raises(SystemExit) as error, child(args, shutdown, cwd=tmp_path) as process:
        shutdown.request(signal.SIGTERM, None)
        shutdown.check()
    assert error.value.code == 143
    assert process.poll() is not None
