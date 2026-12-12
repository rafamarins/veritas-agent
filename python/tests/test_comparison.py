"""Run the comparison command against a disposable local Ollama endpoint."""

import asyncio
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest

from evals.comparison import compare


def completion(name):
    content = '["S1"]\nCheck the council file.' if name == "valid" else "Invalid source header\n"
    chunk = {
        "object": "chat.completion.chunk",
        "id": "fixture",
        "created": 1,
        "model": name,
        "choices": [
            {
                "index": 0,
                "finish_reason": "stop",
                "delta": {"role": "assistant", "content": content},
            }
        ],
    }
    return f"data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n".encode()


def test_local_comparison_warms_each_model_and_times_only_valid_text(capsys, monkeypatch):
    monkeypatch.setenv("VERITAS_MODEL_PROVIDER", "workers-ai")
    warmups = []

    class Ollama(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            media = "application/json"
            if self.path == "/api/chat":
                warmups.append(body)
                data = b"{}"
            elif self.path == "/api/show":
                data = b'{"serving_context_length": 16384}'
            elif self.path == "/v1/chat/completions" and body["stream"]:
                media = "text/event-stream"
                data = completion(body["model"])
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", media)
            self.end_headers()
            self.wfile.write(data)

    names = ["valid", "malformed"]
    with ThreadingHTTPServer(("127.0.0.1", 0), Ollama) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            asyncio.run(compare(f"http://127.0.0.1:{server.server_port}", names))
        finally:
            server.shutdown()
            thread.join()

    rows = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert warmups == [{"model": name, "messages": [], "stream": False} for name in names]
    assert [row["model"] for row in rows] == ["valid"] * 7 + ["malformed"] * 7
    assert len({row["sample"] for row in rows}) == 7
    for row in rows[:7]:
        assert row["mode"] == "assistant" and row["answer"] == "Check the council file."
        assert row["citations"][0]["sourceId"] and row["citations"][0]["quote"]
        assert 0 <= row["firstTextMs"] <= row["totalMs"]
    for row in rows[7:]:
        assert row["mode"] == "sources" and row["firstTextMs"] is None


def test_comparison_rejects_remote_warmup():
    with pytest.raises(ValueError, match="loopback"):
        asyncio.run(compare("https://example.org", ["fixture"]))
