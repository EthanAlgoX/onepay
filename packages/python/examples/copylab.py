"""Shared local demo logic. Each application instance has one synthetic buyer."""

import hashlib
import json
import os
import re
import secrets
from threading import Lock

from onepay import OnePay, OnePayError, bill_task

HEADERS = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
MAX_BODY = 16384


def failure(status, code):
    return {"error": {"code": code}}, status


def valid_id(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,47}", value)


class CopyLab:
    def __init__(self, client, token):
        if not re.fullmatch(r"[a-f0-9]{32}", token):
            raise ValueError("Set ONEPAY_DEMO_TOKEN to 16 random bytes in lowercase hex.")
        self.client = client
        self._auth = "Bearer " + token
        self.customer = "py-" + secrets.token_hex(16)
        self._tasks = {}
        self._lock = Lock()

    @classmethod
    def from_env(cls):
        client = OnePay(
            base_url=os.environ.get("ONEPAY_CLOUD_URL", "http://127.0.0.1:8787"),
            api_key=os.environ["ONEPAY_CLOUD_KEY"],
        )
        return cls(client, os.environ["ONEPAY_DEMO_TOKEN"])

    def handle(self, path, headers, raw):
        # Replace this one-user demo token with your own verified server session.
        token = headers.get("Authorization", "")
        if not token.isascii() or not secrets.compare_digest(token, self._auth):
            return failure(401, "unauthorized")
        if len(raw) > MAX_BODY:
            return failure(413, "body_too_large")
        if headers.get("Content-Type", "").split(";")[0].strip().lower() != "application/json":
            return failure(415, "json_required")
        try:
            data = json.loads(raw.decode("utf-8"))
            if not isinstance(data, dict):
                return failure(400, "invalid_request")
            if path == "/rewrite" and set(data) == {"taskId", "text"}:
                return self.rewrite(data["taskId"], data["text"])
            if path == "/checkout" and set(data) == {"purchaseId", "channel"}:
                return self.checkout(data["purchaseId"], data["channel"])
            if path == "/balance" and not data:
                return {"available": self.client.balance(self.customer)["available"]}, 200
            return failure(400, "invalid_request")
        except (ValueError, RecursionError):
            return failure(400, "invalid_request")
        except OnePayError as exc:
            if path == "/rewrite":
                # bill_task returns fixed codes and never echoes the task output.
                return failure(exc.status, exc.code)
            if exc.status == 409:
                return failure(409, "checkout_conflict")
            return failure(503, "billing_unavailable")

    def rewrite(self, task, text):
        if not valid_id(task) or not isinstance(text, str) or not text.strip() or len(text) > 1000:
            return failure(400, "invalid_task")
        # Keep 402 retries bound to the same text. A real multi-worker app
        # should store this binding, its claim and the saved output in its DB.
        digest = hashlib.sha256(text.encode()).digest()
        with self._lock:
            if task not in self._tasks and len(self._tasks) >= 256:
                return failure(409, "demo_full")
            if self._tasks.setdefault(task, digest) != digest:
                return failure(409, "task_conflict")
        result = bill_task(
            self.client,
            customer_id=self.customer,
            task_id="rewrite:" + task,
            run=lambda: {"text": " ".join(text.split())},
        )
        return result, 200

    def checkout(self, purchase, channel):
        if not valid_id(purchase) or channel not in ("alipay", "creem"):
            return failure(400, "invalid_purchase")
        order = self.client.create_checkout(
            customer_id=self.customer,
            channel=channel,
            idempotency_key=self.customer + ":" + purchase,
        )
        if (
            order.get("customerId") != self.customer
            or order.get("channel") != channel
            or order.get("status") != "pending"
        ):
            return failure(409, "checkout_unavailable")
        return {"orderId": order["id"], "checkoutUrl": order["checkoutUrl"]}, 200
