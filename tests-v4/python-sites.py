"""Local-only Sites smoke test. Leaves a synthetic account and paused project."""

import http.client
import json
import re
import secrets
import sys
from pathlib import Path
from urllib.parse import urlencode


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "packages/python/src"))
from onepay import OnePay, OnePayError


def check(ok):
    if not ok:
        raise AssertionError()


def main(base):
    global stage
    match = re.fullmatch(r"http://127\.0\.0\.1:([1-9][0-9]{3,4})", base)
    check(match and 1024 <= int(match[1]) <= 65535)
    port = int(match[1])
    cookie = project_id = None

    def request(path, payload=None, *, form=False, status=200):
        # Only a local connection is possible. Never follow a redirected checkout,
        # send merchant cookies to the checkout, or use system proxy settings.
        headers = {}
        body = None
        if cookie and not path.startswith("/checkout/"):
            headers["Cookie"] = cookie
        if payload is not None:
            headers["Origin"] = base
            if form:
                headers["Content-Type"] = "application/x-www-form-urlencoded"
                body = urlencode(payload).encode()
            else:
                headers["Content-Type"] = "application/json"
                body = json.dumps(payload).encode()
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
        try:
            conn.request("GET" if body is None else "POST", path, body, headers)
            with conn.getresponse() as response:
                check(response.status == status)
                return response.headers, response.read(1024 * 1024).decode()
        finally:
            conn.close()

    stage = "health check"
    health = json.loads(request("/healthz")[1])
    check(health["ok"] is True and health["storage"] == "d1")
    check(health["mode"] == "test" and health["planMode"] == "mock")
    try:
        stage = "synthetic signup"
        headers, _ = request("/account/signup", {
            "email": "python-" + secrets.token_hex(16) + "@example.test",
            "password": secrets.token_hex(24),
        })
        value = headers["Set-Cookie"].split(";")[0]
        check(re.fullmatch(r"onepay-merchant-dev=[a-f0-9]{64}", value))
        cookie = value

        stage = "monthly project"
        _, raw = request("/console/projects", {
            "name": "Python QA",
            "prompt": "每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。",
        })
        created = json.loads(raw)["data"]
        check(re.fullmatch(r"prj_[a-f0-9]{32}", created["project"]["id"]))
        project_id = created["project"]["id"]
        client = OnePay(base_url=base, api_key=created["apiKey"], timeout=20)
        project = client.project()
        check(project["id"] == project_id and project["mode"] == "test")
        check(project["billing"] == "monthly" and "wechat" in project["channels"])

        stage = "trial and 402"
        buyer = "python-demo"
        free = client.reserve(customer_id=buyer, task_id="trial")
        check(free["source"] == "free" and client.commit(free["id"])["status"] == "committed")
        check(client.balance(buyer)["available"] == 0)
        try:
            client.reserve(customer_id=buyer, task_id="paid")
        except OnePayError as error:
            check((error.status, error.code) == (402, "insufficient_credits"))
        else:
            raise AssertionError()

        stage = "same-origin simulated WeChat checkout"
        order = client.create_checkout(customer_id=buyer, channel="wechat", idempotency_key="buy-1")
        check(order["status"] == "pending" and order["billing"] == "monthly")
        check(order["currency"] == "CNY" and order["amount"] == 1990)
        path = order["checkoutUrl"].removeprefix(base)
        check(re.fullmatch(r"/checkout/" + project_id + r"\.[a-f0-9-]{36}", path))
        _, page = request(path)
        check("确认模拟支付" in page and "微信支付" in page)
        nonce = re.search(r'name="nonce" value="([a-f0-9]{64})"', page)
        check(nonce)
        headers, _ = request(path, {"action": "pay", "nonce": nonce[1]}, form=True, status=303)
        check(headers["Location"] == path)
        receipt = client.get_order(order["id"])
        check(receipt["status"] == "paid" and receipt["customerId"] == buyer)
        check(client.list_orders(customer_id=buyer)["items"] == [receipt])
        check(client.settlements()["pending"]["CNY"]["fee"] == 20)

        stage = "task retry, replay and release"
        paid = client.reserve(customer_id=buyer, task_id="paid")
        check(paid["source"] == "wechat" and client.commit(paid["id"])["status"] == "committed")
        check(client.get_reservation(paid["id"]) == client.reserve(customer_id=buyer, task_id="paid"))
        unused = client.reserve(customer_id=buyer, task_id="failed")
        check(client.release(unused["id"])["status"] == "released")
        check(client.balance(buyer)["wechat"] == 19)

        stage = "period cancellation and usage"
        active = client.subscription(buyer)
        check(active["status"] == "active" and active["remaining"] == 19)
        ended = client.cancel_subscription(buyer, order["id"])
        check(ended["status"] == "cancelled" and ended["periodEnd"] == active["periodEnd"])
        check(client.balance(buyer)["available"] == 19)
        totals = client.usage()["totals"]["7"]
        check(totals["committed"] == 2 and totals["customers"] == 1)
        check(totals["free"] == totals["wechat"] == totals["monthly"] == totals["released"] == 1)

        stage = "refund and retained usage"
        check(client.refund(order["id"])["status"] == "refunded")
        check(client.balance(buyer)["available"] == 0)
        check(client.subscription(buyer)["status"] == "none")
        check(client.usage()["totals"]["30"] == totals)
        stage = "pause and logout"
    finally:
        try:
            if project_id:
                _, raw = request("/console/projects/" + project_id + "/status", {"enabled": False})
                check(json.loads(raw)["data"]["project"]["enabled"] is False)
        finally:
            if cookie:
                request("/account/logout", {})
                request("/console/projects", status=401)


if __name__ == "__main__":
    stage = "expected http://127.0.0.1:PORT"
    try:
        check(len(sys.argv) == 2)
        main(sys.argv[1])
    except Exception:
        # Do not echo identities, keys, links, response bodies or exception text.
        print("Python Sites smoke test failed at", stage, file=sys.stderr)
        sys.exit(1)
    print("PASS Python SDK monthly WeChat, 402 retry, usage, cancellation, refund, pause and logout")
