"""Offline WeChat acceptance protocol tests. Every network transport is replaced."""

import hashlib
import secrets
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree as XML

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
import wechat_sandbox as wx


class Acceptance(unittest.TestCase):
    def setUp(self):
        self.mch, self.app = "1234567890", "wx" + secrets.token_hex(8)
        self.secret, self.key = secrets.token_hex(16), secrets.token_hex(16)
        self.env = {
            "ONEPAY_WECHAT_MCH_ID": self.mch,
            "ONEPAY_WECHAT_APP_ID": self.app,
            "ONEPAY_WECHAT_API_V2_KEY": self.secret,
            "ONEPAY_WECHAT_CLIENT_IP": "127.0.0.1",
        }
        self.requests = []
        self.report = []
        self.change = {}
        self.signed = True
        self.timeout = False
        self.transport = patch("http.client.HTTPSConnection")
        self.connection = self.transport.start()
        self.addCleanup(self.transport.stop)
        self.connection.return_value.request.side_effect = self.submit
        self.response = self.connection.return_value.getresponse.return_value
        self.response.status = 200

    def submit(self, method, path, body, headers):
        self.assertEqual(method, "POST")
        self.assertIn(path, (wx.KEY, wx.PAY, wx.QUERY))
        self.assertEqual(self.connection.call_args.args[0], "api.mch.weixin.qq.com")
        fields = {field.tag: field.text for field in XML.fromstring(body)}
        self.requests.append((path, fields, headers))
        signature = fields.pop("sign")
        key = self.secret if path == wx.KEY else self.key
        parts = sorted(f"{k}={v}" for k, v in fields.items())
        digest = hashlib.md5(("&".join(parts) + "&key=" + key).encode()).hexdigest()
        self.assertEqual(signature, digest.upper())
        self.assertNotIn(key.encode(), body)
        reply = dict(return_code="SUCCESS", mch_id=self.mch)
        negative = headers.get("Wechatpay-Negative-Test") == "MICROPAY_USERPAYING"
        if path == wx.KEY:
            self.assertFalse(negative)
            self.response.read.return_value = (
                f"<xml><return_code>SUCCESS</return_code><mch_id>{self.mch}</mch_id>"
                f"<sandbox_signkey><![CDATA[{self.key}]]></sandbox_signkey></xml>"
            ).encode()
            return
        if path == wx.PAY and self.timeout:
            raise TimeoutError()
        reply.update(appid=self.app, result_code="SUCCESS", nonce_str="nonce")
        if path == wx.PAY and negative:
            reply.update(result_code="FAIL", err_code="USERPAYING")
        else:
            reply.update(total_fee="1", fee_type="CNY", transaction_id="example",
                         out_trade_no=fields["out_trade_no"], trade_type="MICROPAY")
        if path == wx.QUERY:
            reply.update(trade_state="USERPAYING" if negative else "SUCCESS")
            reply.update(self.change)
        self.response.read.return_value = wx.serialize(reply, self.key if self.signed else "incorrect")

    def call(self, mode="sandbox", **options):
        return wx.run(self.env, mode, report=self.report.append, **options)

    def test_default_offline_and_missing_configuration(self):
        self.assertIn("未联网", self.call("check"))
        for name in list(self.env):
            incomplete = self.env.copy()
            del incomplete[name]
            with self.assertRaises(wx.SandboxError):
                wx.run(incomplete, "sandbox")
        with self.assertRaises(wx.SandboxError):
            self.call("live")
        self.connection.assert_not_called()

    def test_no_gateway_overrides_redirects_or_production_paths(self):
        for path in ("/pay/micropay", "/pay/unifiedorder", "https://example.org", wx.PAY + "?a=1"):
            with self.assertRaises(wx.SandboxError):
                wx.post(path, b"")
        self.connection.assert_not_called()
        self.response.status = 307
        with self.assertRaises(wx.SandboxError):
            self.call()
        self.assertEqual(len(self.requests), 1)

    def test_probe_stops_at_key_exchange(self):
        message = self.call("probe")
        self.assertNotIn(self.key, message)
        self.assertEqual([p for p, _, _ in self.requests], ["/xdc/apiv2getsignkey/sign/getsignkey"])

    def test_signed_micropay_and_independent_query(self):
        message = self.call()
        self.assertIn("仿真查单成功", message)
        self.assertEqual([p for p, _, _ in self.requests[1:]],
                         ["/xdc/apiv2sandbox/pay/micropay", "/xdc/apiv2sandbox/pay/orderquery"])
        pay, query = [fields for _, fields, _ in self.requests[1:]]
        self.assertEqual(pay["total_fee"], "1")
        self.assertEqual(pay["auth_code"], wx.EXAMPLE_CODE)
        self.assertEqual(pay["out_trade_no"], query["out_trade_no"])
        self.assertNotIn("auth_code", query)
        for value in (self.mch, self.app, self.secret, self.key, wx.EXAMPLE_CODE):
            self.assertNotIn(value, str(self.report) + message)

    def test_negative_case_sent_on_both_sandbox_calls(self):
        self.assertIn("USERPAYING", self.call(negative=True))
        for _, _, h in self.requests[1:]:
            self.assertEqual(h["Wechatpay-Negative-Test"], "MICROPAY_USERPAYING")

    def test_timeout_only_queries_same_order(self):
        self.timeout = True
        self.assertIn("仿真查单成功", self.call())
        self.assertEqual([p for p, _, _ in self.requests], [wx.KEY, wx.PAY, wx.QUERY])
        self.assertEqual(self.requests[1][1]["out_trade_no"], self.requests[2][1]["out_trade_no"])

    def test_query_mode_cannot_submit_payment(self):
        for bad in ("", "a" * 30, "OPTEST/../orderquery"):
            with self.assertRaises(wx.SandboxError):
                self.call(previous=bad)
        self.connection.assert_not_called()
        self.call(previous="OPTEST" + "A" * 24)
        self.assertEqual([p for p, _, _ in self.requests], [wx.KEY, wx.QUERY])

    def test_signature_and_order_identity_are_required(self):
        self.signed = False
        with self.assertRaises(wx.SandboxError):
            self.call()
        self.signed = True
        for key in ("mch_id", "appid", "out_trade_no", "transaction_id", "trade_state",
                    "total_fee", "fee_type", "trade_type", "result_code"):
            self.change = {key: "other"}
            with self.subTest(key=key), self.assertRaises(wx.SandboxError):
                self.call()

    def test_flat_xml_only(self):
        for bad in (b"x" * (wx.LIMIT + 1), b"<!DOCTYPE xml><xml/>", b"<xml><x/><x/></xml>",
                    b"<xml><a><b/></a></xml>", b"<xml>\0</xml>", b"<xml>", b"<xml a='1'/>"):
            with self.assertRaises(wx.SandboxError):
                wx.parse(bad)


if __name__ == "__main__":
    unittest.main()
