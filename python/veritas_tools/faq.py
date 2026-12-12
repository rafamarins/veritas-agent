"""Print a read-only Data Studio query for recurring, unpublished guide topics."""

import argparse
import json
import re
from pathlib import Path

from . import ROOT
from .guide import load_guide

RECEIPT = re.compile(r"[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}")


def excluded_receipts(root: Path, files: list[Path]) -> list[str]:
    paths = [*sorted((root / "test-results").glob("*-live-verification.json")), *files]
    receipts = {}
    for path in dict.fromkeys(paths):
        rows = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(rows, list):
            raise TypeError(f"Expected an array of test receipts in {path}")
        for row in rows:
            receipt = row.get("receipt") if isinstance(row, dict) else row
            if not isinstance(receipt, str) or not RECEIPT.fullmatch(receipt):
                raise ValueError(f"Expected a UUID for each test receipt in {path}")
            receipts[receipt.lower()] = None
    return list(receipts)


def literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def report_sql(root: Path, files: list[Path]) -> str:
    guide, published = load_guide(root)
    rows = [
        f"    ({literal(key)}, {literal(row['question'])}, {literal(row['url'])})"
        for key, row in guide.items()
        if key not in published
    ]
    catalogue = "  VALUES\n" + ",\n".join(rows) if rows else "  SELECT NULL, NULL, NULL WHERE 0"
    receipts = excluded_receipts(root, files)
    exclude = ""
    if receipts:
        exclude = "\n    AND id NOT IN (" + ", ".join(map(literal, receipts)) + ")"
    return f"""-- FAQ candidates over 30 UTC dates; {len(receipts)} known test receipts excluded.
WITH demand AS (
  SELECT topic, COUNT(*) AS requests, COUNT(DISTINCT day) AS active_days,
         SUM(mode = 'cached') AS cache_hits, SUM(vote = -1) AS downvotes
  FROM replies
  WHERE day BETWEEN date('now', '-29 days') AND date('now')
    AND topic IS NOT NULL{exclude}
  GROUP BY topic
  HAVING COUNT(DISTINCT day) >= 3
), guide(topic, question, source_url) AS (
{catalogue}
)
SELECT demand.topic, guide.question, guide.source_url, requests, active_days, cache_hits, downvotes
FROM demand JOIN guide ON guide.topic = demand.topic
ORDER BY active_days DESC, requests DESC, demand.topic ASC;"""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="*", type=Path, help="Additional test receipt files")
    args = parser.parse_args()
    try:
        print(report_sql(ROOT, args.files))
    except (OSError, ValueError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
