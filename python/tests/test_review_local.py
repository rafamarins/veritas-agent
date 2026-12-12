"""Exercise the local scheduled event request without running a live review."""

import json
from datetime import UTC, datetime

import httpx2
import pytest

from veritas_tools.review_local import dispatch, scheduled_time


def test_utc_date_runs_at_the_scheduled_time_in_local_wrangler():
    requested = scheduled_time("2024-02-29")
    expected = datetime(2024, 2, 29, 4, 17, tzinfo=UTC)
    assert requested == expected

    def handle(request):
        assert request.method == "POST"
        assert str(request.url) == (
            "http://127.0.0.1:8794/cdn-cgi/local/explorer/api/local/scheduled?worker=veritas-agent"
        )
        assert json.loads(request.content) == {
            "cron": "17 4 * * *",
            "scheduled_time": int(expected.timestamp() * 1000),
        }
        return httpx2.Response(200, json={"success": True, "result": {"outcome": "ok"}})

    with httpx2.Client(transport=httpx2.MockTransport(handle)) as client:
        dispatch(client, requested)


@pytest.mark.parametrize("day", ["2026-02-29", "20250210", "2025-W01-1", "today"])
def test_invalid_dates_are_rejected(day):
    with pytest.raises(ValueError, match="YYYY-MM-DD"):
        scheduled_time(day)


def test_implicit_day_uses_current_utc_instant():
    before = datetime.now(UTC)
    assert before <= scheduled_time(None) <= datetime.now(UTC)


def test_rejects_redirects_and_handler_failures():
    def redirect(request):
        assert request.url.host == "127.0.0.1"
        return httpx2.Response(307, headers={"location": "https://fixture.invalid/"})

    with (
        httpx2.Client(transport=httpx2.MockTransport(redirect), follow_redirects=True) as client,
        pytest.raises(httpx2.HTTPStatusError),
    ):
        dispatch(client, scheduled_time(None))
    failure = {"success": True, "result": {"outcome": "exception"}}
    transport = httpx2.MockTransport(lambda _: httpx2.Response(200, json=failure))
    with (
        httpx2.Client(transport=transport) as client,
        pytest.raises(ValueError, match="handler failed"),
    ):
        dispatch(client, scheduled_time(None))
