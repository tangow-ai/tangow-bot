"""Offline protocol/error regressions for the live browser helper."""
import importlib.machinery
import importlib.util
import json
from pathlib import Path
import struct
import os
import socket
import subprocess
import sys
import time
import unittest
from unittest.mock import Mock, patch

loader = importlib.machinery.SourceFileLoader("page_browser", str(Path(__file__).with_name("tangow-page-browser")))
spec = importlib.util.spec_from_loader(loader.name, loader)
helper = importlib.util.module_from_spec(spec)
loader.exec_module(helper)


class PageBrowserTest(unittest.TestCase):
    def test_closed_stdin_cancels_helper_without_a_browser(self):
        with subprocess.Popen([sys.executable, str(Path(__file__).with_name("tangow-page-browser")), "snapshot", "{}"],
                              env={**os.environ, "TANGOW_BROWSER_WATCH_STDIN": "1", "TANGOW_CDP_PORT": "0"},
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as process:
            process.stdin.close()
            self.assertEqual(process.wait(timeout=3), 130)

    def test_closed_extended_frame_does_not_spin(self):
        for partial in (b"\x81\x7e", b"\x81\x7f", b"\x81\x80"):
            with self.subTest(partial=partial):
                client = helper.CdpClient("ws://127.0.0.1:9222/test")
                client._sock = Mock()
                client._sock.recv.return_value = b""
                client._buf.extend(partial)
                with self.assertRaisesRegex(RuntimeError, "closed"):
                    client._read_frame()

    def test_bounds_frame_before_reading_payload(self):
        client = helper.CdpClient("ws://127.0.0.1:9222/test")
        client._sock = Mock()
        client._buf.extend(b"\x81\x7f" + struct.pack("!Q", 10_000_000))
        with self.assertRaisesRegex(RuntimeError, "too large"):
            client._read_frame()
        client._sock.recv.assert_not_called()

    def test_rejects_url_credentials_before_navigation(self):
        client = Mock()
        for url in ("http://example:fake-password@example.test", "https://example:fake-password@example.test"):
            with self.assertRaisesRegex(RuntimeError, "credentials"):
                helper.navigate(client, "session", url)
        client.call.assert_not_called()

    def test_rejects_navigation_error(self):
        client = Mock()
        client.call.return_value = {"errorText": "net::ERR_NAME_NOT_RESOLVED"}
        with self.assertRaisesRegex(RuntimeError, "ERR_NAME_NOT_RESOLVED"):
            helper.navigate(client, "session", "https://example.test")

    def test_preserves_completed_actions_when_next_response_is_lost(self):
        frame = helper.Frame("main", "session", None, "")
        with patch.object(helper, "main_frame", return_value=frame), \
                patch.object(helper, "ensure_helpers", return_value=42), \
                patch.object(helper, "find_ref", return_value=(frame, 42)), \
                patch.object(helper, "eval_json", side_effect=[True, {}, True, TimeoutError("lost response")]):
            result = helper.act(Mock(), "session", [
                {"kind": "click", "ref": "first"}, {"kind": "click", "ref": "second"},
            ])
        self.assertEqual(result["completed"], 1)
        self.assertTrue(result["uncertain"])
        self.assertFalse(result["ok"])

    def test_rejects_missing_text_before_any_action(self):
        with patch.object(helper, "ensure_helpers") as ensure:
            with self.assertRaisesRegex(RuntimeError, "Text"):
                helper.act(Mock(), "session", [{"kind": "fill", "ref": "first"}])
            ensure.assert_not_called()

    def test_discovery_cannot_leave_loopback_endpoint(self):
        with patch.object(helper, "http_get_json", return_value={"webSocketDebuggerUrl": "ws://example.test:9222/session"}):
            with self.assertRaisesRegex(RuntimeError, "Unexpected CDP"):
                helper.discover_ws_url(9222)

    def test_ensure_world_reuses_named_isolated_context(self):
        client = helper.CdpClient("ws://127.0.0.1:9222/test")
        calls = []

        def fake_call(method, params=None, *, session_id=None, timeout_s=30.0):
            calls.append(method)
            if method == "Page.getFrameTree":
                return {"frameTree": {"frame": {"id": "frame-1"}}}
            if method == "Runtime.enable":
                client._handle_event({
                    "method": "Runtime.executionContextCreated",
                    "sessionId": session_id,
                    "params": {
                        "context": {
                            "id": 42,
                            "name": helper.WORLD_NAME,
                            "auxData": {"frameId": "frame-1", "isDefault": False},
                        }
                    },
                })
                return {}
            raise AssertionError(f"unexpected CDP call: {method}")

        client.call = fake_call  # type: ignore[method-assign]
        context = helper.ensure_world(client, helper.Frame("frame-1", "session-a", None, ""))
        self.assertEqual(context, 42)
        self.assertNotIn("Page.createIsolatedWorld", calls)

    def test_context_lookup_rejects_default_foreign_and_unbound_contexts(self):
        client = helper.CdpClient("ws://127.0.0.1:9222/test")
        for aux, session in (({"frameId": "frame-1", "isDefault": True}, "session-a"),
                             ({"frameId": "other-frame", "isDefault": False}, "session-a"),
                             ({"frameId": "frame-1", "isDefault": False}, "session-b"),
                             ({}, "session-a")):
            client._handle_event({"method": "Runtime.executionContextCreated", "sessionId": session,
                                  "params": {"context": {"id": 42, "name": helper.WORLD_NAME, "auxData": aux}}})
            self.assertIsNone(client.find_world_context(helper.WORLD_NAME, "frame-1", "session-a"))

    def test_equal_context_ids_in_two_sessions_survive_independent_destruction(self):
        client = helper.CdpClient("ws://127.0.0.1:9222/test")
        for session in ("main", "child"):
            client._handle_event({"method": "Runtime.executionContextCreated", "sessionId": session,
                                  "params": {"context": {
                                      "id": 42, "name": helper.WORLD_NAME,
                                      "auxData": {"frameId": session, "isDefault": False},
                                  }}})
        for session in ("main", "child"):
            self.assertEqual(client.find_world_context(helper.WORLD_NAME, session, session), 42)
        client._handle_event({"method": "Runtime.executionContextDestroyed", "sessionId": "child",
                              "params": {"executionContextId": 42}})
        self.assertIsNone(client.find_world_context(helper.WORLD_NAME, "child", "child"))
        self.assertEqual(client.find_world_context(helper.WORLD_NAME, "main", "main"), 42)

    def test_attach_skips_restored_tabs_that_never_answer(self):
        client = helper.CdpClient("ws://127.0.0.1:9222/test")
        client._sock = Mock()
        replies = []

        def fake_chrome(payload):
            request = json.loads(payload)
            session, method = request.get("sessionId"), request["method"]
            if session and session.startswith("dormant"):
                return  # an unloaded background tab has no renderer to answer
            results = {
                "Target.getTargets": {"targetInfos": [{"type": "page", "targetId": "dormant-1"},
                                                      {"type": "page", "targetId": "dormant-2"},
                                                      {"type": "page", "targetId": "live"}]},
                "Target.attachToTarget": {"sessionId": request["params"].get("targetId")},
                "Page.getFrameTree": {"frameTree": {"frame": {"id": "frame-1"}}},
                "Page.createIsolatedWorld": {"executionContextId": 7},
                "Runtime.evaluate": {"result": {"value": True}},
            }
            replies.append(json.dumps({"id": request["id"], "result": results.get(method, {})}).encode())

        def read_frame():
            if not replies:
                raise socket.timeout()
            return replies.pop(0)

        client._send_frame = fake_chrome  # type: ignore[method-assign]
        client._read_frame = read_frame  # type: ignore[method-assign]
        started = time.monotonic()
        with patch.object(helper, "TAB_PROBE_TIMEOUT_S", 0.2):
            self.assertEqual(helper.attach_page(client), "live")
        # The supervisor kills the helper after 25 s, so silent tabs share one probe wait.
        self.assertLess(time.monotonic() - started, 0.35)

    def silent_frames(self, count, silent_method="Target.setAutoAttach", lose_click=False):
        client = helper.CdpClient("ws://127.0.0.1:9222/test")
        client._sock = Mock()
        replies, requests = [], []
        now = 0.0

        def send(payload):
            request = json.loads(payload)
            session, method = request.get("sessionId"), request["method"]
            params = request["params"]
            requests.append((session, method, params.get("expression", "")))
            if session.startswith("silent") and method == silent_method:
                return
            if method == "Target.setAutoAttach" and session == "main":
                # Place the working frame after two silent siblings, with more silent
                # siblings after it to exercise the shared deadline.
                children = [f"silent-{i}" for i in range(count)]
                children.insert(2, "healthy")
                for child in children:
                    replies.append({"method": "Target.attachedToTarget", "sessionId": "main",
                                    "params": {"sessionId": child, "targetInfo": {"type": "iframe"}}})
            result = {}
            if method == "Page.getFrameTree":
                result = {"frameTree": {"frame": {"id": session, "securityOrigin": f"https://{session}.test",
                                                  **({"parentId": "main"} if session != "main" else {})}}}
            elif method == "Page.createIsolatedWorld":
                result = {"executionContextId": 1}
            elif method == "DOM.getFrameOwner":
                result = {"backendNodeId": 1}
            elif method == "DOM.resolveNode":
                result = {"object": {"objectId": "owner"}}
            elif method == "Runtime.callFunctionOn":
                result = {"result": {"value": True}}
            elif method == "Runtime.evaluate":
                value = True
                if ".snapshot(" in params["expression"]:
                    value = {"key": "snapshot", "url": "https://main.test", "title": "Main", "text": "",
                             "fallbackFrames": count + 1 if session == "main" else 0,
                             "elements": [{"role": "button", "name": session, "ref": f"snapshot.{session}"}]}
                elif params["expression"].startswith("window.__tangowPageBrowser.click("):
                    if lose_click:
                        return
                    value = {}
                elif ".hasRef(" in params["expression"]:
                    value = f'"snapshot.{session}"' in params["expression"]
                result = {"result": {"value": value}}
            replies.append({"id": request["id"], "result": result})

        def receive():
            nonlocal now
            if replies:
                return json.dumps(replies.pop(0)).encode()
            now += client._sock.settimeout.call_args.args[0]
            raise socket.timeout()

        client._send_frame = send
        client._read_frame = receive
        # The clock advances only while the wire is silent, with no sleeping in the test.
        return client, requests, lambda: now

    def test_snapshot_keeps_healthy_frames_with_silent_siblings(self):
        for method in ("Target.setAutoAttach", "Runtime.evaluate"):
            for count in (1, 24):
                with self.subTest(method=method, count=count):
                    client, _, elapsed = self.silent_frames(count, method)
                    with patch.object(helper.time, "time", elapsed), patch.object(helper.time, "monotonic", elapsed):
                        snapshot = helper.snapshot(client, "main")
                    self.assertEqual([el["name"] for el in snapshot["elements"]], ["main", "healthy"])
                    note = "1 embedded frame is" if count == 1 else f"{count} embedded frames are"
                    self.assertIn(f"{note} not listed", snapshot["tree"])
                    self.assertLessEqual(elapsed(), 10)

    def test_unresponsive_frame_has_a_bounded_probe_and_distinct_refusal(self):
        client, _, elapsed = self.silent_frames(24)
        with patch.object(helper.time, "time", elapsed), patch.object(helper.time, "monotonic", elapsed):
            result = helper.act(client, "main", [{"kind": "click", "ref": "snapshot.silent-1"}])
        self.assertEqual(result["completed"], 0)
        self.assertFalse(result["uncertain"])
        self.assertIn("embedded frame did not respond", result["error"])
        self.assertLessEqual(elapsed(), 10)

    def test_main_action_dispatches_before_probing_silent_frames(self):
        client, requests, elapsed = self.silent_frames(1)
        with patch.object(helper.time, "time", elapsed), patch.object(helper.time, "monotonic", elapsed):
            result = helper.act(client, "main", [{"kind": "click", "ref": "snapshot.main"}])
        self.assertTrue(result["ok"])
        self.assertEqual(result["completed"], 1)
        self.assertIn("1 embedded frame is not listed", result["tree"])
        click_index = next(i for i, (_, _, expression) in enumerate(requests) if expression.startswith("window.__tangowPageBrowser.click("))
        self.assertFalse(any(method == "Target.setAutoAttach" for _, method, _ in requests[:click_index]))

    def test_lost_frame_action_response_is_uncertain_without_retry(self):
        client, requests, elapsed = self.silent_frames(0, lose_click=True)
        with patch.object(helper.time, "time", elapsed), patch.object(helper.time, "monotonic", elapsed):
            result = helper.act(client, "main", [{"kind": "click", "ref": "snapshot.healthy"}])
        self.assertFalse(result["ok"])
        self.assertTrue(result["uncertain"])
        self.assertEqual(result["completed"], 0)
        self.assertEqual([session for session, _, expression in requests if expression.startswith("window.__tangowPageBrowser.click(")],
                         ["healthy"])
        self.assertGreaterEqual(elapsed(), 25)

    def test_ensure_world_creates_when_missing(self):
        client = helper.CdpClient("ws://127.0.0.1:9222/test")

        def fake_call(method, params=None, *, session_id=None, timeout_s=30.0):
            if method == "Page.getFrameTree":
                return {"frameTree": {"frame": {"id": "frame-1"}}}
            if method == "Runtime.enable":
                return {}
            if method == "Page.createIsolatedWorld":
                self.assertEqual(params["worldName"], helper.WORLD_NAME)
                return {"executionContextId": 7}
            raise AssertionError(f"unexpected CDP call: {method}")

        client.call = fake_call  # type: ignore[method-assign]
        context = helper.ensure_world(client, helper.Frame("frame-1", "session-a", None, ""))
        self.assertEqual(context, 7)


if __name__ == "__main__":
    unittest.main()
