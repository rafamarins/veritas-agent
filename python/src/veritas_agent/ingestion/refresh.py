"""Refresh a source only when all reviewed quotations are present."""

import asyncio
import re
import sys

import httpx2

from .extract import extract
from .snapshot import seed

SKIP_HEADING = re.compile(
    r"newsletter|feedback on this page|related (articles|links)|share this page", re.IGNORECASE
)


def unique_passages(rows: list[dict]) -> list[dict]:
    seen = set()
    result = []
    for row in rows:
        if row["text"] in seen or SKIP_HEADING.search(row["heading"]):
            continue
        seen.add(row["text"])
        result.append(row)
    return result


async def capture(client: httpx2.AsyncClient, ref: dict, reviewed: dict, today: str) -> dict:
    try:
        async with asyncio.timeout(18):
            response = await client.get(ref["url"])
            response.raise_for_status()
    except (httpx2.HTTPError, TimeoutError) as error:
        return {"status": "fetch-failed", "reason": str(error) or "Timeout"}
    try:
        passages = await asyncio.to_thread(extract, response.content)
    except Exception as error:  # noqa: BLE001 -- isolate parser failures per publisher.
        return {"status": "extract-failed", "reason": str(error)}

    record = seed(ref, reviewed)
    missing = [
        row for row in record["passages"] if not any(row["text"] in p["text"] for p in passages)
    ]
    if missing:
        return {
            "status": "review-needed",
            "reason": "reviewed excerpt absent from article",
            "missingPassages": missing,
        }
    record["checkedOn"] = today
    if ref.get("scope") != "excerpt":
        record["coverage"] = "article"
        record["passages"] = unique_passages([record["passages"][0], *passages])
    return {"status": "refreshed", "record": record}


def content(record: dict) -> list[tuple[str, str]]:
    return [(p["heading"], p["text"]) for p in record.get("passages", [])]


async def refresh(
    references: list[dict], reviewed: dict, previous: dict, snapshot: dict, today: str
) -> list[dict]:
    prior = {row["id"]: row for row in previous.get("records", [])}
    refs = {r["id"]: r for r in references}
    limit = asyncio.Semaphore(3)
    async with httpx2.AsyncClient(
        headers={"User-Agent": "HomeVeritas/1.0 (NZ home buying guide reference check)"},
        follow_redirects=True,
        timeout=18,
    ) as client:

        async def visit(record: dict) -> dict:
            ref = refs[record["id"]]
            before = prior.get(ref["id"], {})
            async with limit:
                outcome = await capture(client, ref, reviewed, today)
            if fresh := outcome.pop("record", None):
                record.clear()
                record.update(fresh)
            else:
                print(
                    f"{ref['title']}: {outcome['reason']}; using {record['coverage']} checked {record['checkedOn']}",
                    file=sys.stderr,
                )
            return {
                "id": ref["id"],
                "title": ref["title"],
                "url": ref["url"],
                **outcome,
                "previousCheckedOn": before.get("checkedOn"),
                "checkedOn": record["checkedOn"],
                "coverage": record["coverage"],
                "passagesChanged": content(before) != content(record),
            }

        return await asyncio.gather(*(visit(record) for record in snapshot["records"]))
