"""Verify OnePay simulated relay deliveries against their original body bytes."""

import hmac
import json
import re
import time
from datetime import datetime
from typing import Any, Optional


def _invalid_number(_value: str) -> None:
    raise ValueError


def verify_webhook(
    *,
    body: bytes,
    timestamp: Optional[str],
    signature: Optional[str],
    secret: str,
    project_id: str,
) -> Optional[dict[str, Any]]:
    """Return a verified event or None. The application must deduplicate event IDs."""
    if (
        not isinstance(body, bytes)
        or len(body) > 16384
        or not isinstance(timestamp, str)
        or not re.fullmatch(r"[0-9]{10}", timestamp)
        or abs(int(time.time()) - int(timestamp)) > 300
        or not isinstance(signature, str)
        or not re.fullmatch(r"v1=[0-9a-f]{64}", signature)
        or not isinstance(secret, str)
        or not re.fullmatch(r"whsec_[0-9a-f]{64}", secret)
        or not isinstance(project_id, str)
        or not re.fullmatch(r"prj_[0-9a-f]{32}", project_id)
    ):
        return None
    expected = hmac.digest(secret.encode(), timestamp.encode() + b"." + body, "sha256")
    if not hmac.compare_digest(expected, bytes.fromhex(signature[3:])):
        return None
    try:
        event = json.loads(body.decode("utf-8"), parse_constant=_invalid_number)
        if (
            not isinstance(event, dict)
            or event.get("mode") != "test"
            or event.get("projectId") != project_id
            or not isinstance(event.get("data"), dict)
            or not re.fullmatch(r"evt_[0-9a-f]{32}", event["id"])
            or not re.fullmatch(r"[a-z]+\.[a-z]+", event["type"])
            or not isinstance(event["createdAt"], str)
            or not event["createdAt"].endswith("Z")
        ):
            return None
        created = datetime.fromisoformat(event["createdAt"][:-1] + "+00:00")
        if created.tzinfo is None:
            return None
        return event
    except (KeyError, TypeError, ValueError, RecursionError):
        return None
