"""Exercise the actual HTTP/1 request serialization with an in-memory socket."""

import http.client
import io
import json
import secrets
import socket
import unittest
from unittest.mock import Mock, patch

from onepay import OnePay, OnePayError


API_KEY = "op_test_" + secrets.token_hex(32)
BASE = "http://127.0.0.1:8787"
SITE = "https://billing.demo.chatgpt.site"
TOKEN = "synthetic_token_" + secrets.token_hex(12)
ORDER = {"id": "ord_1", "checkoutUrl": BASE + "/checkout/ord_1.abc-123"}


class ClientTests(unittest.TestCase):
    def setUp(self):
        # No DNS, sockets, keys from the environment or network access.
        mock = patch("socket.create_connection")
        self.connect = mock.start()
        self.addCleanup(mock.stop)
        self.client = OnePay(base_url=BASE + "/", api_key=API_KEY, timeout=1.25)

    def reply(self, payload, status=200, headers=""):
        raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        response = (
            f"HTTP/1.1 {status} Test\r\n{headers}Content-Type: application/json\r\n"
            f"Content-Length: {len(raw)}\r\n\r\n"
        ).encode("ascii") + raw
        self.wire = Mock()
        self.wire.makefile.return_value = io.BytesIO(response)
        self.connect.return_value = self.wire

    def assert_request(self, path, body=None, key=None, private=False):
        request = b"".join(c.args[0] for c in self.wire.sendall.call_args_list)
        head, data = request.split(b"\r\n\r\n", 1)
        first, *lines = head.decode().split("\r\n")
        method = "POST" if body is not None else "GET"
        self.assertEqual(first, f"{method} /v1{path} HTTP/1.1")
        headers = dict(line.split(": ", 1) for line in lines)
        self.assertEqual(headers["Authorization"], "Bearer " + API_KEY)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(headers.get("Idempotency-Key"), key)
        self.assertEqual(
            headers.get("OAI-Sites-Authorization"), "Bearer " + TOKEN if private else None
        )
        if body is not None:
            self.assertEqual(headers["Content-Type"], "application/json")
            self.assertEqual(json.loads(data), body)
        else:
            self.assertEqual(data, b"")
        self.assertNotIn(API_KEY, first + data.decode())
        self.assertNotIn(TOKEN, first + data.decode())
        self.assertTrue(self.wire.close.called)

    def test_project_balance_usage_and_subscription(self):
        project = {"mode": "test", "channels": ["alipay", "wechat", "creem"], "billing": "monthly"}
        self.reply({"data": project})
        self.assertEqual(self.client.project(), project)
        self.assert_request("/project")
        self.assertEqual(self.connect.call_args.args[:2], (("127.0.0.1", 8787), 1.25))
        self.reply({"data": {"wechat": 19, "available": 19}})
        self.assertEqual(self.client.balance("acct:1.2")["available"], 19)
        self.assert_request("/customers/acct:1.2/balance")
        self.reply({"data": {"totals": {"7": {"committed": 3}}}})
        self.assertEqual(self.client.usage()["totals"]["7"]["committed"], 3)
        self.assert_request("/usage")
        self.reply({"data": {"status": "active"}})
        self.assertEqual(self.client.subscription("buyer")["status"], "active")
        self.assert_request("/customers/buyer/subscription")
        self.reply({"data": {"status": "cancelled", "remaining": 19}})
        self.assertEqual(self.client.cancel_subscription("buyer", "ord_1")["remaining"], 19)
        self.assert_request("/customers/buyer/subscription/cancel", {"orderId": "ord_1"})

    def test_api_meter_is_a_read_only_request(self):
        self.reply({"data": {"mode": "test", "remaining": None, "current": {"estimate": 2}}})
        meter = self.client.api_meter()
        self.assertEqual(meter["current"]["estimate"], 2)
        self.assertIsNone(meter["remaining"])
        self.assert_request("/meter")

    def test_checkouts_and_reconciliation(self):
        for channel in ("alipay", "wechat", "creem", "stripe"):
            self.reply({"data": {**ORDER, "channel": channel}}, 201)
            order = self.client.create_checkout(
                customer_id="buyer", channel=channel, idempotency_key="cart-1"
            )
            self.assertEqual(order["channel"], channel)
            self.assert_request("/checkouts", {"customerId": "buyer", "channel": channel}, "cart-1")
        self.reply({"data": ORDER})
        self.assertEqual(self.client.get_order("ord_1"), ORDER)
        self.assert_request("/orders/ord_1")
        self.reply({"data": {**ORDER, "status": "refunded"}})
        self.assertEqual(self.client.refund("ord_1")["status"], "refunded")
        self.assert_request("/orders/ord_1/refund", {})
        self.reply({"data": {"batches": []}})
        self.assertEqual(self.client.settlements()["batches"], [])
        self.assert_request("/settlements")

    def test_list_orders_pagination_and_query_encoding(self):
        self.reply({"data": {"items": [], "nextCursor": None}})
        self.assertIsNone(self.client.list_orders()["nextCursor"])
        self.assert_request("/orders")
        self.reply({"data": {"items": [ORDER], "nextCursor": "ord_1"}})
        page = self.client.list_orders(customer_id="acct:12.34", limit=2, cursor="a+/=&")
        self.assertEqual(page["items"], [ORDER])
        self.assert_request("/orders?customerId=acct%3A12.34&limit=2&cursor=a%2B%2F%3D%26")

    def test_reservations(self):
        self.reply({"data": {"id": "res_1", "status": "reserved"}})
        hold = self.client.reserve(customer_id="buyer", task_id="task-1")
        self.assertEqual(hold["id"], "res_1")
        self.assert_request("/reservations", {"customerId": "buyer", "taskId": "task-1"})
        self.reply({"data": hold})
        self.assertEqual(self.client.get_reservation("res_1"), hold)
        self.assert_request("/reservations/res_1")
        self.reply({"data": {"status": "committed"}})
        self.assertEqual(self.client.commit("res_1")["status"], "committed")
        self.assert_request("/reservations/res_1/commit", {})
        self.reply({"data": {"status": "released"}})
        self.assertEqual(self.client.release("res_2")["status"], "released")
        self.assert_request("/reservations/res_2/release", {})

    def test_insecure_or_ambiguous_origins_and_wrong_credentials(self):
        for origin in (
            "http://localhost", BASE, "http://[::1]:8787", "https://example.org:443/",
            "HTTPS://billing.Example.org/", "https://[2001:db8::2]",
        ):
            OnePay(base_url=origin, api_key=API_KEY)
        for origin in (
            None, "", "/v1", "https://", "ftp://localhost", "http://example.org",
            "http://localhost.evil", "http://127.0.0.1@elsewhere", "https://user:pass@host",
            "https://host/v1", "https://host?q", "https://host#fragment", "https://host%",
            "https://host:0", "https://host:65536", "https://host:", "https://host\\evil",
            "https://host\n", "https://[bad]", "https://[::1]example.org",
        ):
            with self.assertRaises(ValueError):
                OnePay(base_url=origin, api_key=API_KEY)
        for value in (None, "", API_KEY + "\n", API_KEY.upper(), API_KEY.replace("test", "direct")):
            with self.assertRaises(ValueError):
                OnePay(base_url=BASE, api_key=value)
        for timeout in (False, 0, -1, float("inf"), float("nan"), "10"):
            with self.assertRaises(ValueError):
                OnePay(base_url=BASE, api_key=API_KEY, timeout=timeout)
        self.connect.assert_not_called()

    def test_rejects_invalid_inputs_and_embedded_keys_without_sending(self):
        for bad in (
            None, 0, ".", "..", "/purchase", "id?", "x%2Fy", "a\r\nb", "a" * 129,
            API_KEY, "task:" + API_KEY, "cart-" + API_KEY.replace("test", "ops"),
        ):
            with self.assertRaises(ValueError):
                self.client.balance(bad)
            with self.assertRaises(ValueError):
                self.client.reserve(customer_id="buyer", task_id=bad)
            with self.assertRaises(ValueError):
                self.client.create_checkout(customer_id="buyer", channel="creem", idempotency_key=bad)
        for limit in (0, 101, True, 3.5, "10"):
            with self.assertRaises(ValueError):
                self.client.list_orders(limit=limit)
        for cursor in ("", API_KEY, 1):
            with self.assertRaises(ValueError):
                self.client.list_orders(cursor=cursor)
        with self.assertRaises(ValueError):
            self.client.create_checkout(customer_id="buyer", channel="live", idempotency_key="cart")
        self.connect.assert_not_called()

    def test_error_402_and_request_id(self):
        data = {"error": {"code": "insufficient_credits", "message": "额度不足"}}
        self.reply({**data, "requestId": "req_123"}, 402)
        with self.assertRaises(OnePayError) as caught:
            self.client.reserve(customer_id="buyer", task_id="task-1")
        error = caught.exception
        self.assertEqual((error.status, error.code), (402, "insufficient_credits"))
        self.assertEqual((str(error), error.request_id), ("额度不足", "req_123"))
        self.reply(data, 402, "X-Request-Id: header_id\r\n")
        with self.assertRaises(OnePayError) as caught:
            self.client.balance("buyer")
        self.assertEqual(caught.exception.request_id, "header_id")

    def test_rejects_redirects_and_never_replays_writes(self):
        self.reply({"data": {}}, 307, "Location: https://example.org/other\r\n")
        with self.assertRaises(OnePayError) as caught:
            self.client.commit("res_1")
        self.assertEqual(caught.exception.code, "invalid_response")
        self.assertEqual(self.connect.call_count, 1)
        self.assert_request("/reservations/res_1/commit", {})

    def test_timeout_and_network_failure_are_sanitized(self):
        for cause, expected in ((socket.timeout(API_KEY), "timeout"), (OSError(API_KEY), "network_error")):
            self.connect.reset_mock()
            self.connect.side_effect = cause
            with self.assertRaises(OnePayError) as caught:
                self.client.commit("res_1")
            self.assertEqual((caught.exception.status, caught.exception.code), (0, expected))
            self.assertNotIn(API_KEY, repr(caught.exception))
            self.assertEqual(self.connect.call_count, 1)

    def test_malformed_oversized_and_reflected_responses(self):
        self.assertNotIn(API_KEY, repr(self.client))
        for response in (
            b"", b"\xff", b"{}" + b" " * (2 * 1024 * 1024), API_KEY.encode(),
            {}, [], {"data": {}}, {"data": []}, {"data": {"mode": "live"}}, {"data": {"nested": [API_KEY]}},
        ):
            self.reply(response)
            with self.assertRaises(OnePayError) as caught:
                self.client.project()
            self.assertEqual(caught.exception.code, "invalid_response")
            self.assertNotIn(API_KEY, str(caught.exception))

    def test_sanitizes_error_fields(self):
        other = API_KEY.replace("test", "service")
        self.reply({"error": {"code": API_KEY, "message": "echo\r\n" + other}}, 403,
                   "X-Request-Id: req-" + API_KEY + "\r\n")
        with self.assertRaises(OnePayError) as caught:
            self.client.project()
        error = caught.exception
        self.assertEqual((error.code, error.message), ("[REDACTED]", "echo  [REDACTED]"))
        self.assertEqual(error.request_id, "req-[REDACTED]")

    def test_foreign_checkout_links_are_never_forwarded(self):
        for link in ("https://other/checkout/ord_1", BASE + "/checkout/../other",
                     BASE + "/checkout/x?query", BASE + "/checkout/%2F", None):
            self.reply({"data": {"checkoutUrl": link}}, 201)
            with self.assertRaises(OnePayError) as caught:
                self.client.create_checkout(customer_id="buyer", channel="alipay", idempotency_key="cart")
            self.assertEqual(caught.exception.status, 201)
            self.reply({"data": {"items": [ORDER, {"checkoutUrl": link}]}})
            with self.assertRaises(OnePayError):
                self.client.list_orders()

    def test_private_site_requires_exact_host_and_raw_token(self):
        for origin in (
            BASE, SITE + ":443", SITE + ".", SITE + ".example.org", "https://chatgpt.site",
            "https://nested.billing.demo.chatgpt.site", "https://one.chatgpt.site",
            "https://%62illing.demo.chatgpt.site", "https://bad_.demo.chatgpt.site",
        ):
            with self.assertRaises(ValueError):
                OnePay(base_url=origin, api_key=API_KEY, sites_token=TOKEN)
        for token in ("", API_KEY, "Bearer " + TOKEN, TOKEN + "\n", "x" * 8193, 42):
            with self.assertRaises(ValueError):
                OnePay(base_url=SITE, api_key=API_KEY, sites_token=token)
        self.connect.assert_not_called()

    def test_private_site_credentials_never_appear_in_output(self):
        client = OnePay(base_url=SITE, api_key=API_KEY, sites_token=TOKEN)
        self.assertNotIn(TOKEN, repr(client))
        with self.assertRaises(ValueError):
            client.balance("prefix-" + TOKEN)
        self.connect.assert_not_called()
        # Inspect the HTTPS headers before encryption using the same fake socket.
        with patch("http.client.HTTPSConnection", http.client.HTTPConnection):
            self.reply({"data": {"mode": "test"}})
            self.assertEqual(client.project()["mode"], "test")
            self.assert_request("/project", private=True)
            for payload, status, headers in (
                ({"data": {"nested": [TOKEN]}}, 200, ""),
                ({"error": {"message": TOKEN}}, 403, ""),
                ({"error": {}}, 403, "X-Request-Id: " + TOKEN + "\r\n"),
            ):
                self.reply(payload, status, headers)
                with self.assertRaises(OnePayError) as caught:
                    client.project()
                self.assertEqual(caught.exception.code, "invalid_response")
                self.assertNotIn(TOKEN, str(caught.exception))


if __name__ == "__main__":
    unittest.main()
