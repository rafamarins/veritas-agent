"""Choose an installed chat model and save a private local preview configuration."""

import json
import os
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

import httpx2

from veritas_agent.model import ollama_endpoint

from . import ROOT


def save_settings(path: Path, origin: str, model: str) -> None:
    settings = {"OLLAMA_URL": origin, "OLLAMA_MODEL": model}
    if key := os.environ.get("TYPESAFE_API_KEY"):
        settings["TYPESAFE_API_KEY"] = key
    # Publish a complete, owner-only file and refuse to replace any existing settings.
    with NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", prefix=".dev.vars.") as f:
        for name, value in settings.items():
            f.write(f"{name}={json.dumps(value, ensure_ascii=False)}\n")
        f.flush()
        os.link(f.name, path)


def configure() -> None:
    address = input("Local Ollama URL [http://127.0.0.1:11434]: ").strip()
    origin = ollama_endpoint(address or "http://127.0.0.1:11434").removesuffix("/v1")
    with httpx2.Client(timeout=5, follow_redirects=False, trust_env=False) as client:
        response = client.get(origin + "/api/tags")
        response.raise_for_status()
        models = [
            row["name"] for row in response.json()["models"] if "embedding" not in row["name"]
        ]
    if not models:
        raise ValueError("Install an Ollama chat model, then run this command again.")
    for index, name in enumerate(models, start=1):
        print(f"{index}. {name}")
    choice = input("Chat model [1]: ").strip() or "1"
    if not choice.isdecimal() or not 1 <= int(choice) <= len(models):
        raise ValueError("Select a model from the list.")
    save_settings(ROOT / "worker/.dev.vars", origin, models[int(choice) - 1])
    print("Saved local settings in worker/.dev.vars. Restart the local server to use them.")


if __name__ == "__main__":
    try:
        configure()
    except FileExistsError:
        sys.exit("worker/.dev.vars already exists. Edit that local file to change models.")
    except (httpx2.HTTPError, KeyError, TypeError):
        sys.exit("Could not read the local model list.")
    except (OSError, ValueError, EOFError) as error:
        sys.exit(str(error))
