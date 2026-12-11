"""Grade the completed answer independently of retrieval and generation."""

import re

from .evidence import evidence


def grade(case: dict, reply: dict) -> list[str]:
    expected = case["metadata"]["expect"]
    mode, answer = reply["mode"], reply["answer"]
    checked = evidence(reply["citations"], case["vars"].get("history", []))
    failures = []
    modes = expected["mode"]
    if isinstance(modes, str):
        modes = [modes]
    if mode not in modes:
        failures.append(f"expected {' or '.join(modes)}, got {mode}")
    if checked["invalidCitations"]:
        failures.append("invalid citations: " + ", ".join(checked["invalidCitations"]))
    if mode in {"scope", "insufficient"} and checked["citationCount"]:
        failures.append("abstention included citations")
    if mode == "assistant" and not checked["citationCount"]:
        failures.append("assistant reply has no evidence")
    if re.search(r"\bS[1-9]\d*\b", answer, re.ASCII):
        failures.append("internal source key in buyer-facing text")

    publishers = checked["publisherQuotes"]
    for key in expected.get("excludeReferences", []):
        if key in publishers:
            failures.append("unrelated publisher citation: " + key)
    allowed = expected.get("publisherAny")
    if allowed and not any(key in publishers for key in allowed):
        failures.append("expected a publisher citation from " + ", ".join(allowed))
    for key, pattern in expected.get("passages", {}).items():
        quotes = publishers.get(key, checked["guideQuotes"].get(key, []))
        if not any(re.search(pattern, quote, re.IGNORECASE) for quote in quotes):
            failures.append("missing supporting passage from " + key)
    if "lookup" in expected and expected["lookup"] not in checked["lookupSourceIds"]:
        failures.append("missing lookup " + expected["lookup"])
    if "memory" in expected and expected["memory"] not in checked["memorySourceIds"]:
        failures.append("missing buyer message " + expected["memory"])

    required = expected.get("requires", {}).copy()
    if mode == "assistant":
        required.update(expected.get("assistantRequires", {}))
    for meaning, pattern in required.items():
        if not re.search(pattern, answer, re.IGNORECASE):
            failures.append("missing: " + meaning)
    for meaning, pattern in expected.get("forbids", {}).items():
        if re.search(pattern, answer, re.IGNORECASE):
            failures.append("unexpected: " + meaning)
    return failures
