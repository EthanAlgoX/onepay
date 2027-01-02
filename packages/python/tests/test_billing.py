"""No sockets or credentials required for task metering tests."""

import secrets
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from threading import Event
from unittest.mock import Mock

from onepay import OnePay, OnePayError, TaskRejected, bill_task


def stamp(delay):
    instant = datetime.fromtimestamp(time.time() + delay, tz=timezone.utc)
    return instant.isoformat(timespec="milliseconds").replace("+00:00", "Z")


class BillingTests(unittest.TestCase):
    def setUp(self):
        self.client = Mock(spec=OnePay)
        self.hold = {
            "customerId": "alice",
            "taskId": "task-42",
            "id": "rsv_" + secrets.token_hex(16),
            "status": "reserved",
            "expiresAt": stamp(300),
        }
        self.client.reserve.return_value = self.hold
        self.client.commit.return_value = {**self.hold, "status": "committed"}
        self.client.release.return_value = {**self.hold, "status": "released"}
        self.work = Mock(return_value={"result": "private content"})

    def execute(self, **kwargs):
        return bill_task(
            self.client, customer_id="alice", task_id="task-42", run=self.work, **kwargs
        )

    def fails(self, status, code, **kwargs):
        with self.assertRaises(OnePayError) as context:
            self.execute(**kwargs)
        self.assertEqual((context.exception.status, context.exception.code), (status, code))
        self.assertNotIn("private", str(context.exception))

    def test_matching_receipt_and_delayed_reserved_replay(self):
        seen = []
        result = self.execute(claim=lambda hold: seen.append(hold) is None)
        self.assertEqual(seen, [self.hold])
        self.assertEqual(result, self.work.return_value)
        self.assertIsNot(result, self.work.return_value)
        self.fails(409, "task_claimed")
        self.work.assert_called_once_with()
        self.client.commit.assert_called_once_with(self.hold["id"])
        self.client.release.assert_not_called()

    def test_parallel_requests_only_one_executes_the_callback(self):
        started, done = Event(), Event()

        def wait_for_second():
            started.set()
            done.wait(4)
            return {"result": "ok"}

        self.work.side_effect = wait_for_second
        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(self.execute)
            try:
                self.assertTrue(started.wait(2))
                self.fails(409, "task_claimed")
            finally:
                done.set()
            self.assertEqual(first.result(), {"result": "ok"})
        self.work.assert_called_once_with()
        self.client.commit.assert_called_once()
        self.client.release.assert_not_called()

    def test_lost_claim_never_settles_another_worker_hold(self):
        self.fails(409, "task_claimed", claim=lambda hold: False)
        self.work.assert_not_called()
        self.client.commit.assert_not_called()
        self.client.release.assert_not_called()

    def test_uncertain_shared_claim(self):
        self.fails(503, "claim_unknown", claim=Mock(side_effect=TimeoutError("private")))
        self.work.assert_not_called()
        self.client.release.assert_not_called()

    def test_paywall_and_reservation_errors_stop_before_work(self):
        for status, code, expected in [
            (402, "insufficient_credits", (402, "insufficient_credits")),
            (402, "unrelated", (503, "reservation_failed")),
            (409, "conflict", (409, "task_conflict")),
            (0, "timeout", (503, "reservation_failed")),
        ]:
            self.client.reserve.side_effect = OnePayError(status, code, "private")
            self.fails(*expected)
        self.work.assert_not_called()

    def test_invalid_stale_and_closed_replies_never_run(self):
        for override in [
            {"id": "/wrong"},
            {"customerId": "other"},
            {"taskId": "another"},
            {"status": "open"},
            {"expiresAt": stamp(7200)},
            {"expiresAt": None},
            {"expiresAt": "2026-01-01T01:02:03"},
        ]:
            self.client.reserve.return_value = {**self.hold, **override}
            self.fails(503, "invalid_reservation")
        self.client.reserve.return_value = {**self.hold, "expiresAt": stamp(-1)}
        self.fails(409, "reservation_closed")
        for status in ("released", "expired", "committed"):
            self.client.reserve.return_value = {**self.hold, "status": status}
            self.fails(409, "already_committed" if status == "committed" else "reservation_closed")
        self.work.assert_not_called()

    def test_rejected_work_releases_once(self):
        self.work.side_effect = TaskRejected("private")
        self.fails(500, "task_rejected")
        self.fails(409, "task_claimed")
        self.client.release.assert_called_once_with(self.hold["id"])
        self.client.commit.assert_not_called()

    def test_unknown_external_task_is_not_released_or_committed(self):
        self.work.side_effect = TimeoutError("private")
        self.fails(503, "task_unknown")
        self.client.release.assert_not_called()
        self.client.commit.assert_not_called()

    def test_output_limits(self):
        for value in [{"x": "a" * 1048576}, {"x": float("nan")}, iter([1]), {"x": object()}]:
            self.hold["id"] = "rsv_" + secrets.token_hex(16)
            self.client.release.return_value = {**self.hold, "status": "released"}
            self.work.return_value = value
            self.fails(500, "invalid_result")
        self.assertEqual(self.client.release.call_count, 4)
        self.client.commit.assert_not_called()

    def test_invalid_release_receipt(self):
        self.work.side_effect = TaskRejected()
        self.client.release.return_value["customerId"] = "other"
        self.fails(503, "release_unknown")

    def test_unknown_commit_withholds_result_and_does_not_retry_or_release(self):
        self.client.commit.side_effect = OnePayError(0, "timeout", "private")
        self.fails(503, "commit_unknown")
        self.fails(409, "task_claimed")
        self.client.commit.assert_called_once()
        self.client.release.assert_not_called()
        self.work.assert_called_once()

    def test_wrong_receipt_withholds_result(self):
        for invalid in [{"taskId": "other"}, {"id": "different"}, {"status": "reserved"}]:
            self.hold["id"] = "rsv_" + secrets.token_hex(16)
            self.client.commit.return_value = {**self.hold, "status": "committed", **invalid}
            self.fails(503, "commit_unknown")
        self.client.release.assert_not_called()

    def test_relay_credentials_cannot_be_used_as_a_task(self):
        for prefix in ["op_hook_", "whsec_"]:
            with self.assertRaises(ValueError):
                bill_task(
                    self.client,
                    customer_id="test",
                    task_id=prefix + secrets.token_hex(32),
                    run=self.work,
                )
        self.client.reserve.assert_not_called()
