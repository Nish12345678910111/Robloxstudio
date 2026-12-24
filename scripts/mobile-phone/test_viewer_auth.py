#!/usr/bin/env python3
import hashlib
import http.client
import importlib.util
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MODULE_PATH = Path(__file__).with_name("viewer.py")
SPEC = importlib.util.spec_from_file_location("nish_mobile_phone_viewer", MODULE_PATH)
VIEWER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(VIEWER)


class FakeClock:
    def __init__(self):
        self.now = 100.0

    def __call__(self):
        return self.now

    def advance(self, seconds):
        self.now += seconds


class LoginAttemptLimiterTests(unittest.TestCase):
    def test_five_failures_start_a_short_cooldown(self):
        clock = FakeClock()
        limiter = VIEWER.LoginAttemptLimiter(clock=clock)
        for _ in range(VIEWER.LOGIN_MAX_FAILURES):
            self.assertFalse(limiter.accept(False))
        self.assertFalse(limiter.accept(True), "a correct password is rejected during the cooldown")
        clock.advance(VIEWER.LOGIN_COOLDOWN_SECONDS)
        self.assertTrue(limiter.accept(True), "a correct password works after the cooldown")

    def test_success_clears_prior_failures_and_expired_failures_do_not_lock_out(self):
        clock = FakeClock()
        limiter = VIEWER.LoginAttemptLimiter(clock=clock)
        for _ in range(VIEWER.LOGIN_MAX_FAILURES - 1):
            self.assertFalse(limiter.accept(False))
        self.assertTrue(limiter.accept(True))
        for _ in range(VIEWER.LOGIN_MAX_FAILURES - 1):
            self.assertFalse(limiter.accept(False))
        clock.advance(VIEWER.LOGIN_WINDOW_SECONDS)
        self.assertTrue(limiter.accept(True))

    def test_viewer_auth_fails_closed_without_a_configured_password(self):
        original_password, original_token = VIEWER.PASSWORD, VIEWER.TOKEN
        try:
            VIEWER.PASSWORD = ""
            VIEWER.TOKEN = ""
            class UnauthenticatedRequest:
                path = "/"
                headers = {}
            self.assertFalse(VIEWER.authed(UnauthenticatedRequest()))
        finally:
            VIEWER.PASSWORD, VIEWER.TOKEN = original_password, original_token


class ViewerCookieTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_password = VIEWER.PASSWORD
        cls.original_token = VIEWER.TOKEN
        cls.original_limiter = VIEWER.LOGIN_LIMITER
        VIEWER.PASSWORD = "p" * 32
        VIEWER.TOKEN = hashlib.sha256(VIEWER.PASSWORD.encode()).hexdigest()
        VIEWER.LOGIN_LIMITER = VIEWER.LoginAttemptLimiter()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), VIEWER.Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.port = cls.server.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)
        VIEWER.PASSWORD = cls.original_password
        VIEWER.TOKEN = cls.original_token
        VIEWER.LOGIN_LIMITER = cls.original_limiter

    def request(self, method, path, body=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        payload = json.dumps(body).encode() if body is not None else None
        headers = {"Content-Type": "application/json"} if payload is not None else {}
        connection.request(method, path, body=payload, headers=headers)
        response = connection.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        connection.close()
        return result

    def test_public_login_page_does_not_issue_the_secret_session_cookie(self):
        status, headers, _ = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertNotIn("Set-Cookie", headers)
        self.assertEqual(headers.get("Referrer-Policy"), "no-referrer")
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")

    def test_tokenized_screen_redirect_does_not_send_a_referer_or_cache_the_tokenized_url(self):
        original_vnc_up = VIEWER.vnc_up
        VIEWER.vnc_up = lambda: True
        try:
            status, headers, _ = self.request("GET", "/?t=" + VIEWER.TOKEN)
        finally:
            VIEWER.vnc_up = original_vnc_up
        self.assertEqual(status, 302)
        self.assertEqual(headers.get("Referrer-Policy"), "no-referrer")
        self.assertEqual(headers.get("Cache-Control"), "no-store")
        self.assertIn("Set-Cookie", headers)
        self.assertNotIn(VIEWER.PASSWORD, headers.get("Location", ""))

    def test_proxied_no_vnc_page_sets_no_referrer_and_nosniff_headers(self):
        class FakeVNCHandler(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.end_headers()
                self.wfile.write(b"<html><body>noVNC</body></html>")

        backend = ThreadingHTTPServer(("127.0.0.1", 0), FakeVNCHandler)
        backend_thread = threading.Thread(target=backend.serve_forever, daemon=True)
        backend_thread.start()
        original_backend = VIEWER.VNC_BACKEND
        VIEWER.VNC_BACKEND = ("127.0.0.1", backend.server_address[1])
        try:
            status, headers, body = self.request("GET", f"/s/{VIEWER.TOKEN}/vnc.html")
        finally:
            VIEWER.VNC_BACKEND = original_backend
            backend.shutdown()
            backend.server_close()
            backend_thread.join(timeout=2)
        self.assertEqual(status, 200)
        self.assertIn(b"noVNC", body)
        self.assertEqual(headers.get("Referrer-Policy"), "no-referrer")
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(headers.get("Cache-Control"), "no-store")

    def test_wrong_password_does_not_issue_the_secret_session_cookie(self):
        status, headers, _ = self.request("POST", "/login", {"password": "wrong"})
        self.assertEqual(status, 401)
        self.assertNotIn("Set-Cookie", headers)

    def test_valid_login_issues_the_session_cookie_and_token(self):
        status, headers, body = self.request("POST", "/login", {"password": VIEWER.PASSWORD})
        self.assertEqual(status, 200)
        self.assertIn(f"ncp_view={VIEWER.TOKEN}", headers.get("Set-Cookie", ""))
        self.assertEqual(json.loads(body)["t"], VIEWER.TOKEN)

    def test_no_vnc_login_handoff_never_places_the_vnc_password_in_a_url(self):
        location = VIEWER.no_vnc_url()
        self.assertNotIn(VIEWER.PASSWORD, location)
        self.assertNotIn("password=", location.lower())
        self.assertNotIn("searchParams.set('password',password)", VIEWER.LOGIN_PAGE)

    def test_phone_token_header_authenticates_api_calls_and_is_allowed_by_cors_preflight(self):
        class HeaderRequest:
            path = "/crash-log"
            headers = {"X-Phone-Token": VIEWER.TOKEN}
        self.assertTrue(VIEWER.authed(HeaderRequest()))
        status, headers, _ = self.request("OPTIONS", "/install-apk")
        self.assertEqual(status, 204)
        self.assertIn("x-phone-token", headers.get("Access-Control-Allow-Headers", "").lower())
        self.assertEqual(headers.get("Referrer-Policy"), "no-referrer")
        self.assertEqual(headers.get("Cache-Control"), "no-store")


if __name__ == "__main__":
    unittest.main()
