"""Server-side billing for one short, buffered, synchronous JSON task."""

import heapq
import json
import time
from datetime import datetime
from threading import Lock
from typing import Any, Callable, Optional

from .client import OnePay, OnePayError, _id
from .types import Reservation


class TaskRejected(Exception):
    """Signal a definite failure. No work was delivered and it is safe to release."""


# Multiple requests can receive the same 'reserved' reply, including after
# another request settled the hold. Retain claims until their original expiry.
_lock = Lock()
_claims: set[str] = set()
_expiries: list[tuple[float, str]] = []


def _fail(status: int, code: str) -> OnePayError:
    return OnePayError(status, code, "OnePay task failed: " + code)


def _claim_once(key: str, expiry: float) -> None:
    with _lock:
        now = time.time()
        while _expiries and _expiries[0][0] <= now:
            _claims.remove(heapq.heappop(_expiries)[1])
        if expiry <= now:
            raise _fail(409, "reservation_closed")
        if key in _claims:
            raise _fail(409, "task_claimed")
        if len(_claims) >= 65536:
            raise _fail(503, "claim_capacity")
        heapq.heappush(_expiries, (expiry, key))
        _claims.add(key)


def _expiry(hold: Reservation) -> float:
    try:
        stamp = hold["expiresAt"]
        # datetime.fromisoformat did not accept the trailing Z on Python 3.9.
        if not isinstance(stamp, str):
            raise TypeError
        date = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        if date.tzinfo is None:
            raise ValueError
        expiry = date.timestamp()
        if expiry > time.time() + 3660:
            raise ValueError
        return expiry
    except (KeyError, TypeError, ValueError, OverflowError, OSError):
        raise _fail(503, "invalid_reservation") from None


def bill_task(
    client: OnePay,
    *,
    customer_id: str,
    task_id: str,
    run: Callable[[], dict[str, Any]],
    claim: Optional[Callable[[Reservation], bool]] = None,
) -> dict[str, Any]:
    """Run once per hold, returning a JSON object only after a matching commit.

    Pass a durable, atomic claim callback for multiple processes. Raise
    TaskRejected only when release is known to be safe. Unexpected errors
    and lost commit replies leave settlement to reconciliation.
    """
    _id(customer_id)
    _id(task_id)
    if not callable(run) or (claim is not None and not callable(claim)):
        raise ValueError("run and claim must be callable.")
    try:
        hold = client.reserve(customer_id=customer_id, task_id=task_id)
    except OnePayError as exc:
        if (exc.status, exc.code) == (402, "insufficient_credits"):
            raise _fail(402, "insufficient_credits") from None
        if exc.status == 409:
            raise _fail(409, "task_conflict") from None
        raise _fail(503, "reservation_failed") from None

    def matches(receipt: Reservation) -> bool:
        return (
            isinstance(receipt, dict)
            and receipt.get("customerId") == customer_id
            and receipt.get("taskId") == task_id
        )

    if not matches(hold):
        raise _fail(503, "invalid_reservation")
    try:
        key = _id(hold["id"])
    except (KeyError, ValueError):
        raise _fail(503, "invalid_reservation") from None
    if hold.get("status") == "committed":
        raise _fail(409, "already_committed")
    if hold.get("status") in ("released", "expired"):
        raise _fail(409, "reservation_closed")
    if hold.get("status") != "reserved":
        raise _fail(503, "invalid_reservation")
    expiry = _expiry(hold)
    _claim_once(key, expiry)
    if claim is not None:
        try:
            won = claim(hold.copy())
        except Exception:  # noqa: BLE001 - callbacks may use any database driver
            raise _fail(503, "claim_unknown") from None
        if won is not True:
            raise _fail(409, "task_claimed")
    if expiry <= time.time():
        raise _fail(409, "reservation_closed")

    def settle(commit: bool) -> None:
        try:
            receipt = client.commit(key) if commit else client.release(key)
            if (
                matches(receipt)
                and receipt.get("id") == key
                and receipt.get("status") == ("committed" if commit else "released")
            ):
                return
        except (OnePayError, OSError):
            pass
        raise _fail(503, "commit_unknown" if commit else "release_unknown")

    try:
        result = run()
    except TaskRejected:
        settle(False)
        raise _fail(500, "task_rejected") from None
    except Exception:  # noqa: BLE001 - keep arbitrary service errors private
        # A provider timeout may follow successful work. Never release blindly.
        raise _fail(503, "task_unknown") from None
    try:
        if not isinstance(result, dict):
            raise TypeError
        raw = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        if len(raw.encode("utf-8")) > 1048576:
            raise ValueError
        buffered: dict[str, Any] = json.loads(raw)
    except (TypeError, ValueError, RecursionError, OverflowError):
        settle(False)
        raise _fail(500, "invalid_result") from None
    if expiry <= time.time():
        raise _fail(409, "reservation_closed")
    settle(True)
    return buffered
