"""Trigger the daily review through Wrangler's local scheduled event API."""

import argparse
import sys
from datetime import UTC, date, datetime, time

import httpx2

ENDPOINT = "http://127.0.0.1:8794/cdn-cgi/local/explorer/api/local/scheduled?worker=veritas-agent"


def scheduled_time(day: str | None) -> datetime:
    if day is None:
        return datetime.now(UTC)
    try:
        parsed = date.fromisoformat(day)
        if parsed.isoformat() != day:
            raise ValueError
    except ValueError:
        raise ValueError("Use a UTC date in YYYY-MM-DD format.") from None
    return datetime.combine(parsed, time(4, 17), tzinfo=UTC)


def dispatch(client: httpx2.Client, requested: datetime) -> None:
    response = client.post(
        ENDPOINT,
        json={"cron": "17 4 * * *", "scheduled_time": int(requested.timestamp() * 1000)},
        follow_redirects=False,
        timeout=730,
    )
    response.raise_for_status()
    data = response.json()
    result = data.get("result") if isinstance(data, dict) and data.get("success") is True else None
    if not isinstance(result, dict) or result.get("outcome") != "ok":
        raise ValueError("The daily handler failed. Check the Worker output for the review status.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("day", nargs="?", help="UTC date in YYYY-MM-DD format")
    try:
        requested = scheduled_time(parser.parse_args().day)
        with httpx2.Client(trust_env=False) as client:
            dispatch(client, requested)
    except httpx2.HTTPError:
        sys.exit("Wrangler could not dispatch the review. Check the local server, then retry.")
    except ValueError as error:
        sys.exit(str(error))
    print(
        f"Wrangler finished the scheduled invocation for {requested.date()}. See the Worker output for the decision."
    )
