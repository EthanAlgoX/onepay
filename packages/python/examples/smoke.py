"""Loopback only. Run both example servers against a disposable OnePay SQLite ledger."""

import http.client
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlencode

HERE = Path(__file__).resolve().parent
HOST = "127.0.0.1"


def check(condition, stage):
    if not condition:
        raise RuntimeError("Check failed: " + stage)


def origin(port):
    return f"http://{HOST}:{port}"


def request(port, path, status, body=None, headers=None):
    # Never use a proxy or follow a redirect, even for a checkout.
    conn = http.client.HTTPConnection(HOST, port, timeout=5)
    try:
        conn.request("GET" if body is None else "POST", path, body=body, headers=headers or {})
        with conn.getresponse() as res:
            check(res.status == status, f"expected {status}, received {res.status}")
            check("no-store" in res.getheader("Cache-Control", ""), "non-cacheable response")
            return res.read()
    finally:
        conn.close()


@contextmanager
def server(directory, name, command, port_variable, **env):
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
    # No project secrets, real gateway credentials, or .data files are inherited.
    with subprocess.Popen(
        command,
        cwd=directory,
        env={"PATH": os.environ["PATH"], port_variable: str(port), **env},
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    ) as process:
        try:
            for _ in range(150):
                if process.poll() is not None:
                    raise RuntimeError(f"Cannot start {name}. Check installed dependencies.")
                try:
                    with socket.create_connection((HOST, port), timeout=0.2):
                        break
                except OSError:
                    time.sleep(0.1)
            else:
                raise RuntimeError(name + " did not start")
            yield port
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()


def exercise(app, token, cloud, channel):
    def post(path, data, status=200, auth=True):
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = "Bearer " + token
        raw = request(app, path, status, json.dumps(data).encode(), headers)
        check(b"op_test_" not in raw and token.encode() not in raw, "redaction")
        return json.loads(raw)

    trial = {"taskId": "trial", "text": "  OnePay   demo "}
    paid = {**trial, "taskId": "paid"}
    post("/rewrite", trial, 401, auth=False)
    post("/rewrite", {**trial, "customerId": "other"}, 400)
    check(post("/rewrite", trial) == {"text": "OnePay demo"}, "trial")
    post("/rewrite", trial, 409)
    check(post("/rewrite", paid, 402)["error"]["code"] == "insufficient_credits", "paywall")
    post("/rewrite", {**paid, "text": "changed"}, 409)
    buy = {"channel": channel, "purchaseId": "pack-1"}
    post("/checkout", {**buy, "amount": 1}, 400)
    order = post("/checkout", buy)
    check(post("/checkout", buy) == order, "checkout retry")
    checkout = order["checkoutUrl"]
    check(checkout.startswith(origin(cloud) + "/checkout/"), "checkout origin")
    path = checkout.removeprefix(origin(cloud))
    page = request(cloud, path, 200)
    nonce = re.search(rb'name="nonce" value="([a-f0-9]+)"', page)
    check(nonce and "确认模拟支付".encode() in page, "simulated checkout")
    request(
        cloud,
        path,
        303,
        urlencode({"action": "pay", "nonce": nonce[1].decode()}),
        {"Origin": origin(cloud), "Content-Type": "application/x-www-form-urlencoded"},
    )
    check(post("/rewrite", paid) == {"text": "OnePay demo"}, "paid retry")
    post("/rewrite", paid, 409)
    check(post("/balance", {}) == {"available": 19}, "remaining credits")


def main():
    key = "op_test_" + secrets.token_hex(32)
    start = HERE.parents[2] / "cloud" / "start.mjs"
    with (
        tempfile.TemporaryDirectory() as directory,
        server(
            directory,
            "OnePay",
            ["node", str(start)],
            "PORT",
            ONEPAY_API_KEY=key,
            ONEPAY_PLAN_MODE="mock",
            ONEPAY_REGISTRATION="0",
        ) as cloud,
    ):
        health = json.loads(request(cloud, "/healthz", 200))
        check(health["mode"] == "test" and health["planMode"] == "mock", "test mode")
        for name, channel in [("flask", "alipay"), ("fastapi", "creem")]:
            token = secrets.token_hex(16)
            with server(
                directory,
                name,
                [sys.executable, "-B", str(HERE / (name + "_app.py"))],
                "ONEPAY_DEMO_PORT",
                ONEPAY_CLOUD_KEY=key,
                ONEPAY_CLOUD_URL=origin(cloud),
                ONEPAY_DEMO_TOKEN=token,
            ) as app:
                exercise(app, token, cloud, channel)
                print(f"PASS {name} + {channel}: trial, 402, mock checkout, retry, 19 credits")


if __name__ == "__main__":
    main()
