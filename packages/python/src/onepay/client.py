"""Project-key API only. Never follow redirects or retry writes automatically."""

import http.client
import ipaddress
import json
import re
import socket
from typing import Any, Optional, cast
from urllib.parse import urlencode, urlsplit

from .types import (
    ApiMeter,
    Balance,
    Channel,
    Order,
    OrderPage,
    Project,
    Reservation,
    SettlementReport,
    Subscription,
    UsageReport,
)

_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOST = rf"(?:{_LABEL}(?:\.{_LABEL})*|\[[0-9a-f:.]+\])"
_ORIGIN = re.compile(rf"https?://{_HOST}(?::[0-9]{{1,5}})?/?", re.ASCII | re.I)
_SITE = re.compile(rf"https://{_LABEL}\.{_LABEL}\.chatgpt\.site/?", re.ASCII | re.I)
_CREDENTIAL = re.compile(
    r"(?:op_(?:test|live|admin|direct|service|ops|recovery|invite|hook)|whsec)_[a-z0-9_-]{10,}"
    r"|creem_(?:test|live|claim)_[a-z0-9_-]{10,}|oplocal_[a-z0-9_-]{10,}",
    re.ASCII | re.I,
)
_IDENTIFIER = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}")
_MAX_RESPONSE = 2 * 1024 * 1024


class OnePayError(Exception):
    """API or transport failure. A status of zero means no reliable HTTP status."""

    def __init__(
        self, status: int, code: str, message: str, request_id: Optional[str] = None
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.request_id = request_id


def _origin(value: str) -> str:
    if not isinstance(value, str) or not _ORIGIN.fullmatch(value):
        raise ValueError("base_url must be an HTTP(S) origin without a path or credentials.")
    try:
        url = urlsplit(value)
        port = url.port
        if url.netloc.startswith("["):
            ipaddress.IPv6Address(url.hostname or "")
    except ValueError:
        raise ValueError("Invalid OnePay origin.") from None
    if not url.hostname or port == 0 or len(url.hostname) > 253:
        raise ValueError("Invalid OnePay host or port.")
    if url.scheme == "http" and url.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise ValueError("Use HTTPS outside localhost.")
    host = f"[{url.hostname}]" if ":" in url.hostname else url.hostname
    default = 443 if url.scheme == "https" else 80
    return f"{url.scheme}://{host}" + (f":{port}" if port and port != default else "")


def _id(value: str) -> str:
    if not isinstance(value, str) or not _IDENTIFIER.fullmatch(value) or _CREDENTIAL.search(value):
        raise ValueError("Invalid OnePay identifier.")
    return value


def _safe_text(value: Any) -> Optional[str]:
    if not isinstance(value, str) or not value or len(value) > 512:
        return None
    clean = re.sub(r"[\x00-\x1f\x7f]", " ", value)
    return _CREDENTIAL.sub("[REDACTED]", clean)


def _invalid(status: int) -> OnePayError:
    return OnePayError(status, "invalid_response", "Invalid OnePay response.")


class OnePay:
    """A synchronous, single-origin client. Use only trusted server configuration."""

    __slots__ = ("_origin", "_api_key", "_sites_token", "_timeout")

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        sites_token: Optional[str] = None,
        timeout: float = 10,
    ) -> None:
        self._origin = _origin(base_url)
        if not isinstance(api_key, str) or not re.fullmatch(r"op_test_[a-f0-9]{64}", api_key):
            raise ValueError("A OnePay project test key is required.")
        if sites_token is not None:
            if not _SITE.fullmatch(base_url):
                raise ValueError("sites_token requires an HTTPS ChatGPT Site origin without a port.")
            if (
                not isinstance(sites_token, str)
                or len(sites_token) > 8192
                or not re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", sites_token)
                or _CREDENTIAL.search(sites_token)
            ):
                raise ValueError("A raw Sites access token is required.")
        if type(timeout) not in (float, int) or not 0 < timeout <= 2_147_483:
            raise ValueError("timeout must be a positive number of seconds up to 2147483.")
        self._api_key = api_key
        self._sites_token = sites_token
        self._timeout = timeout

    def _request(
        self,
        path: str,
        body: Optional[dict[str, str]] = None,
        key: Optional[str] = None,
    ) -> dict[str, Any]:
        url = urlsplit(self._origin)
        headers = {
            "Authorization": "Bearer " + self._api_key,
            "Accept": "application/json",
            "Cache-Control": "no-store",
        }
        raw = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            raw = json.dumps(body, separators=(",", ":")).encode("utf-8")
        if key is not None:
            headers["Idempotency-Key"] = key
        if self._sites_token:
            # A pasted site token must not turn into a customer ID, task or cursor.
            if any(self._sites_token in part for part in (path, key or "", *(body or {}).values())):
                raise ValueError("Do not use Sites credentials as identifiers.")
            headers["OAI-Sites-Authorization"] = "Bearer " + self._sites_token

        # http.client uses the configured origin directly, without environment
        # proxy settings, a cookie jar, follow-up requests or redirect handlers.
        transport = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
        try:
            conn = transport(url.netloc, timeout=self._timeout)
            try:
                method = "POST" if body is not None else "GET"
                conn.request(method, "/v1" + path, body=raw, headers=headers)
                with conn.getresponse() as response:
                    status = response.status
                    if 300 <= status < 400:
                        raise _invalid(status)
                    request_id = response.getheader("X-Request-Id")
                    content = response.read(_MAX_RESPONSE + 1)
            finally:
                conn.close()
        except (socket.timeout, TimeoutError):
            raise OnePayError(0, "timeout", "OnePay request timed out.") from None
        except (OSError, http.client.HTTPException, UnicodeError):
            raise OnePayError(0, "network_error", "OnePay connection failed.") from None
        if len(content) > _MAX_RESPONSE:
            raise _invalid(status)
        try:
            payload = json.loads(content.decode("utf-8"))
            # Check decoded strings as a JSON escape can hide part of a secret.
            encoded = json.dumps(payload)
        except (ValueError, RecursionError):
            raise _invalid(status) from None
        if not isinstance(payload, dict):
            raise _invalid(status)
        if self._sites_token and (
            self._sites_token in encoded or self._sites_token in (request_id or "")
        ):
            raise _invalid(status)
        if not 200 <= status < 300:
            error = payload.get("error")
            if not isinstance(error, dict):
                error = {}
            raise OnePayError(
                status,
                _safe_text(error.get("code")) or "api_error",
                _safe_text(error.get("message")) or "OnePay request failed.",
                _safe_text(payload.get("requestId") or request_id),
            )
        data = payload.get("data")
        if not isinstance(data, dict) or _CREDENTIAL.search(encoded):
            raise _invalid(status)
        if path == "/project" and data.get("mode") != "test":
            raise _invalid(status)
        if path == "/checkouts" or path.startswith("/orders/"):
            self._check_order(data, status)
        elif path.partition("?")[0] == "/orders":
            items = data.get("items")
            if not isinstance(items, list):
                raise _invalid(status)
            for order in items:
                self._check_order(order, status)
        return data

    def project(self) -> Project:
        return cast(Project, self._request("/project"))

    def balance(self, customer_id: str) -> Balance:
        return cast(Balance, self._request(f"/customers/{_id(customer_id)}/balance"))

    def api_meter(self) -> ApiMeter:
        """Sites only. Read this project's simulated developer API meter."""
        return cast(ApiMeter, self._request("/meter"))

    def usage(self) -> UsageReport:
        return cast(UsageReport, self._request("/usage"))

    def subscription(self, customer_id: str) -> Subscription:
        path = f"/customers/{_id(customer_id)}/subscription"
        return cast(Subscription, self._request(path))

    def cancel_subscription(self, customer_id: str, order_id: str) -> Subscription:
        """Schedule cancellation for the current period without refunding it."""
        path = f"/customers/{_id(customer_id)}/subscription/cancel"
        return cast(Subscription, self._request(path, {"orderId": _id(order_id)}))

    def _check_order(self, order: Any, status: int) -> None:
        # A checkout link is a capability. Do not point a buyer off-site.
        link = order.get("checkoutUrl") if isinstance(order, dict) else None
        prefix = self._origin + "/checkout/"
        if not isinstance(link, str) or not link.startswith(prefix) or not re.fullmatch(
            r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*", link[len(prefix):]
        ):
            raise _invalid(status)

    def create_checkout(
        self, *, customer_id: str, channel: Channel, idempotency_key: str
    ) -> Order:
        """Reuse the same idempotency key only for retries of the same purchase."""
        if channel not in ("alipay", "wechat", "creem", "stripe"):
            raise ValueError("Invalid OnePay channel.")
        body = {"customerId": _id(customer_id), "channel": channel}
        return cast(Order, self._request("/checkouts", body, _id(idempotency_key)))

    def get_order(self, order_id: str) -> Order:
        return cast(Order, self._request(f"/orders/{_id(order_id)}"))

    def list_orders(
        self,
        *,
        customer_id: Optional[str] = None,
        limit: Optional[int] = None,
        cursor: Optional[str] = None,
    ) -> OrderPage:
        query = {}
        if customer_id is not None:
            query["customerId"] = _id(customer_id)
        if limit is not None:
            if type(limit) is not int or not 1 <= limit <= 100:
                raise ValueError("limit must be an integer from 1 to 100.")
            query["limit"] = str(limit)
        if cursor is not None:
            if (
                not isinstance(cursor, str)
                or not cursor
                or len(cursor) > 1024
                or _CREDENTIAL.search(cursor)
                or (self._sites_token and self._sites_token in cursor)
            ):
                raise ValueError("Invalid OnePay cursor.")
            query["cursor"] = cursor
        page = self._request("/orders" + ("?" + urlencode(query) if query else ""))
        return cast(OrderPage, page)

    def settlements(self) -> SettlementReport:
        return cast(SettlementReport, self._request("/settlements"))

    def refund(self, order_id: str) -> Order:
        return cast(Order, self._request(f"/orders/{_id(order_id)}/refund", {}))

    def reserve(self, *, customer_id: str, task_id: str) -> Reservation:
        body = {"customerId": _id(customer_id), "taskId": _id(task_id)}
        return cast(Reservation, self._request("/reservations", body))

    def get_reservation(self, reservation_id: str) -> Reservation:
        return cast(Reservation, self._request(f"/reservations/{_id(reservation_id)}"))

    def commit(self, reservation_id: str) -> Reservation:
        return cast(Reservation, self._request(f"/reservations/{_id(reservation_id)}/commit", {}))

    def release(self, reservation_id: str) -> Reservation:
        return cast(Reservation, self._request(f"/reservations/{_id(reservation_id)}/release", {}))
