"""Exercise OnePay relay signatures with synthetic, time-bounded events."""

import hmac
import json
import secrets
import time
import unittest

from onepay import verify_webhook


class WebhookTests(unittest.TestCase):
    def setUp(self):
        self.key = "whsec_" + secrets.token_hex(32)
        self.project = "prj_" + secrets.token_hex(16)
        self.event = {
            "id": "evt_" + secrets.token_hex(16),
            "projectId": self.project,
            "mode": "test",
            "type": "order.paid",
            "createdAt": "2026-12-22T01:23:45.000Z",
            "data": {"amount": 1592, "orderId": "ord_123"},
        }

    def sign(self, changes=None, timestamp=None, raw=None):
        timestamp = timestamp or str(int(time.time()))
        body = raw or json.dumps({**self.event, **(changes or {})}).encode()
        digest = hmac.digest(self.key.encode(), timestamp.encode() + b"." + body, "sha256")
        return {
            "body": body,
            "timestamp": timestamp,
            "signature": "v1=" + digest.hex(),
            "project_id": self.project,
            "secret": self.key,
        }

    def test_valid_signature(self):
        self.assertEqual(verify_webhook(**self.sign()), self.event)

    def test_verify_original_bytes_and_headers(self):
        signed = self.sign()
        for changes in [
            {"body": signed["body"] + b" "},
            {"signature": None},
            {"timestamp": None},
            {"secret": "whsec_" + secrets.token_hex(32)},
            {"project_id": "prj_" + secrets.token_hex(16)},
            {"signature": signed["signature"] + "\n"},
            {"body": {}},
        ]:
            self.assertIsNone(verify_webhook(**{**signed, **changes}))

    def test_stale_or_future_timestamps(self):
        for delay in (-600, 600):
            self.assertIsNone(verify_webhook(**self.sign(timestamp=str(int(time.time()) + delay))))

    def test_signed_but_untrusted_event(self):
        for changes in [
            {"mode": "live"},
            {"data": []},
            {"id": "other"},
            {"createdAt": "invalid"},
            {"type": "fake type"},
            {"projectId": "prj_" + secrets.token_hex(16)},
        ]:
            self.assertIsNone(verify_webhook(**self.sign(changes)))
        for raw in [b"[", b"\xff", b"null", b" " * 16385, b'{"data":NaN}']:
            self.assertIsNone(verify_webhook(**self.sign(raw=raw)))
