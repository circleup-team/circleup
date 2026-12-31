#!/usr/bin/env python3
"""Static and simulated-routing validation suite for CircleUp APISIX C-07 configuration."""

from __future__ import annotations

from pathlib import Path
import re
import sys
import yaml

ROOT = Path(__file__).resolve().parents[2]
APISIX_DIR = ROOT / "infra" / "apisix"
CONFIG_FILE = APISIX_DIR / "config.yaml"
APISIX_FILE = APISIX_DIR / "apisix.yaml"
CERTS_SCRIPT = ROOT / "infra" / "certs" / "generate-certs.sh"

EXPECTED_SERVICES = {
    "auth-service": 8081,
    "call-service": 8082,
    "media-service": 8083,
    "events-service": 8084,
    "location-service": 8085,
    "payment-service": 8089,
    "expense-service": 8086,
    "group-service": 8087,
    "chat-service": 8088,
}

EXPECTED_USER_HEADERS = ["X-User-Id", "X-User-Role", "X-User-Region", "X-User-Org"]


OBJECT_STORAGE_UPSTREAM = "media-storage-upstream"


def match_uri_pattern(pattern: str, uri: str) -> bool:
    if pattern.endswith("/*"):
        prefix = pattern[:-1]
        return uri.startswith(prefix)
    return uri == pattern


def resolve_route(routes: list[dict], uri: str, method: str) -> dict | None:
    def specificity_key(route: dict) -> tuple[int, int, int]:
        uris = route.get("uris") or ([route["uri"]] if "uri" in route else [])
        matched = [u for u in uris if match_uri_pattern(u, uri)]
        exact = any(not u.endswith("/*") for u in matched)
        longest = max((len(u) for u in matched), default=0)
        return (int(route.get("priority", 0)), 1 if exact else 0, longest)

    candidates = []
    for route in routes:
        methods = route.get("methods")
        if methods and method not in methods:
            continue
        uris = route.get("uris") or ([route["uri"]] if "uri" in route else [])
        if not any(match_uri_pattern(u, uri) for u in uris):
            continue
        vars_rules = route.get("vars", [])
        if vars_rules:
            ok = True
            for var_name, op, expr in vars_rules:
                assert var_name == "uri" and op == "~~", f"Unexpected vars rule: {var_name} {op}"
                if not re.match(expr, uri):
                    ok = False
                    break
            if not ok:
                continue
        candidates.append(route)
    if not candidates:
        return None
    return max(candidates, key=specificity_key)


def main() -> int:
    config = yaml.safe_load(CONFIG_FILE.read_text(encoding="utf-8"))
    assert config["apisix"]["node_listen"] == [9080], "HTTP listener must be 9080"
    assert config["apisix"]["enable_http2"] is True
    assert "enable_admin" not in config["apisix"], "enable_admin is invalid under deployment.role: data_plane in APISIX 3.9"
    assert config["apisix"]["ssl"]["enable"] is True
    assert config["apisix"]["ssl"]["listen"] == [{"port": 9443}]
    assert config["apisix"]["ssl"]["ssl_trusted_certificate"] == "/etc/circleup/certs/ca/ca.crt"
    assert set(config["apisix"]["ssl"]["ssl_protocols"].split()) == {"TLSv1.2", "TLSv1.3"}
    assert config["plugin_attr"]["redirect"]["https_port"] == 9443
    http_snippet = config["nginx_config"]["http_configuration_snippet"]
    assert config["nginx_config"]["http"]["proxy_ssl_server_name"] is True
    assert "proxy_ssl_certificate /etc/circleup/certs/apisix/apisix.crt;" in http_snippet
    assert "proxy_ssl_certificate_key /etc/circleup/certs/apisix/apisix.key;" in http_snippet
    assert "proxy_ssl_verify on;" in http_snippet
    assert "proxy_ssl_trusted_certificate /etc/circleup/certs/ca/ca.crt;" in http_snippet
    assert config["deployment"]["role"] == "data_plane"
    assert config["deployment"]["role_data_plane"]["config_provider"] == "yaml"

    raw_apisix = APISIX_FILE.read_text(encoding="utf-8")
    assert raw_apisix.rstrip().endswith("#END"), "apisix.yaml must end with #END"
    assert "BEGIN PRIVATE KEY" not in raw_apisix, "No private key literal allowed in apisix.yaml"
    apisix = yaml.safe_load(raw_apisix)

    # Check SSLs
    ssl_cfg = apisix["ssls"][0]
    assert "${{CIRCLEUP_GATEWAY_CERT_BODY}}" in ssl_cfg["cert"]
    assert "${{CIRCLEUP_PEM_CERT_LABEL}}" in ssl_cfg["cert"]
    assert "${{CIRCLEUP_GATEWAY_KEY_BODY}}" in ssl_cfg["key"]
    assert "${{CIRCLEUP_PEM_KEY_LABEL}}" in ssl_cfg["key"]
    assert "localhost" in ssl_cfg["snis"] and "apisix" in ssl_cfg["snis"]

    # Check C-01 cert script compatibility
    certs_text = CERTS_SCRIPT.read_text(encoding="utf-8")
    for svc in EXPECTED_SERVICES:
        assert svc in certs_text, f"{svc} missing from generate-certs.sh"

    # Check Global Rules
    globals_by_id = {g["id"]: g["plugins"] for g in apisix["global_rules"]}
    pre_fn = globals_by_id["strip-untrusted-identity-headers"]["serverless-pre-function"]
    assert pre_fn["phase"] == "rewrite"
    assert 'ngx.req.get_headers(0)' in pre_fn["functions"][0]
    assert 'string.sub(string.lower(name), 1, 7) == "x-user-"' in pre_fn["functions"][0]
    for h in EXPECTED_USER_HEADERS:
        assert h in pre_fn["functions"][0], f"Header {h} not stripped in global rule"

    cors = globals_by_id["gateway-cors"]["cors"]
    assert cors["allow_credential"] is True
    assert cors["allow_origins"] != "*"
    assert "Idempotency-Key" in cors["allow_headers"]
    assert "Authorization" in cors["allow_headers"]
    assert "OPTIONS" in cors["allow_methods"]
    assert globals_by_id["enforce-https-redirect"]["redirect"]["http_to_https"] is True

    # Check Upstreams
    upstreams_by_id = {u["id"]: u for u in apisix["upstreams"]}
    found_services = {}
    for u in apisix["upstreams"]:
        if u["id"] == OBJECT_STORAGE_UPSTREAM:
            # MinIO serves plain HTTP inside circleup-net (Media Service uses it the same way).
            # Browsers still reach it only over HTTPS through this gateway, and presigned URLs
            # are signed for Host minio:9000, so pass_host must stay "node".
            assert u["scheme"] == "http" and u.get("pass_host") == "node", u
            assert u["nodes"] == {"minio:9000": 1}, f"Object storage upstream must be MinIO only: {u['nodes']}"
            continue
        assert u["scheme"] == "https", f"Upstream {u['id']} must use HTTPS"
        assert u.get("pass_host") == "node", f"Upstream {u['id']} must preserve node SNI/host"
        assert "tls" not in u, f"Upstream {u['id']} must avoid APISIX 3.9.1 tls.client_cert nil bug"
        assert len(u["nodes"]) == 1
        node = next(iter(u["nodes"]))
        host, port_str = node.split(":")
        found_services[host] = int(port_str)
    assert found_services == EXPECTED_SERVICES, f"Mismatch in upstreams: {found_services}"

    # Check Route security rules
    routes = apisix["routes"]
    for route in routes:
        rid = route["id"]
        plugins = route.get("plugins", {})
        if rid == "auth-public-endpoints":
            assert "forward-auth" not in plugins
            assert set(route["uris"]) == {
                "/api/v1/auth/register",
                "/api/v1/auth/login",
                "/api/v1/auth/refresh",
                "/api/v1/auth/public-key",
            }
        elif rid == "auth-google-public":
            assert "forward-auth" not in plugins
            assert set(route["uris"]) == {
                "/api/v1/auth/google",
                "/api/v1/auth/google/complete",
            }
            assert set(route["methods"]) == {"POST", "OPTIONS"}
        elif rid == "auth-password-reset-public":
            assert "forward-auth" not in plugins
            assert set(route["uris"]) == {
                "/api/v1/auth/password/forgot",
                "/api/v1/auth/password/reset",
            }
            assert set(route["methods"]) == {"POST", "OPTIONS"}
        elif rid == "payment-webhook":
            assert "forward-auth" not in plugins
            assert route["methods"] == ["POST"]
            assert route["uri"] == "/api/v1/payments/webhook"
            assert route["upstream_id"] == "payment-service-upstream"
        elif rid == "media-storage-presigned":
            # The X-Amz-* signature is the permission; no bearer token reaches MinIO.
            assert "forward-auth" not in plugins
            assert route["uri"] == "/circleup-media/*"
            assert set(route["methods"]) <= {"GET", "HEAD", "PUT", "OPTIONS"}
            assert route["upstream_id"] == OBJECT_STORAGE_UPSTREAM
        elif rid == "auth-verify-internal-deny":
            assert "forward-auth" not in plugins
            assert "403" in plugins["serverless-pre-function"]["functions"][0]
        else:
            fa = plugins["forward-auth"]
            assert fa["uri"] == "https://auth-service:8081/api/v1/auth/verify"
            assert fa["ssl_verify"] is True
            assert fa["upstream_headers"] == EXPECTED_USER_HEADERS
            assert "Authorization" in fa["request_headers"]
            if rid.endswith("-admin"):
                post = plugins["serverless-post-function"]
                assert post["phase"] == "access"
                assert "X-User-Role" in post["functions"][0] and "ADMIN" in post["functions"][0]
            if rid.endswith("websocket"):
                assert route.get("enable_websocket") is True
                assert "Sec-WebSocket-Protocol" in fa["request_headers"]

    # Simulated Routing Assertions across all 7 services
    routing_cases = [
        ("POST", "/api/v1/auth/register", "auth-public-endpoints", None),
        ("POST", "/api/v1/auth/login", "auth-public-endpoints", None),
        ("POST", "/api/v1/auth/refresh", "auth-public-endpoints", None),
        ("GET", "/api/v1/auth/public-key", "auth-public-endpoints", None),
        ("POST", "/api/v1/auth/google", "auth-google-public", "auth-service-upstream"),
        ("POST", "/api/v1/auth/google/complete", "auth-google-public", "auth-service-upstream"),
        ("POST", "/api/v1/auth/password/forgot", "auth-password-reset-public", "auth-service-upstream"),
        ("POST", "/api/v1/auth/password/reset", "auth-password-reset-public", "auth-service-upstream"),
        ("GET", "/api/v1/auth/verify", "auth-verify-internal-deny", None),
        ("POST", "/api/v1/auth/logout", "auth-protected-user", "auth-service-upstream"),
        ("GET", "/api/v1/auth/rules/effective", "auth-protected-user", "auth-service-upstream"),
        ("GET", "/api/v1/users/me", "auth-protected-user", "auth-service-upstream"),
        ("GET", "/api/v1/users/me/sessions", "auth-protected-user", "auth-service-upstream"),
        ("DELETE", "/api/v1/users/me/sessions", "auth-protected-user", "auth-service-upstream"),
        ("DELETE", "/api/v1/users/me/sessions/123", "auth-protected-user", "auth-service-upstream"),
        ("PUT", "/api/v1/admin/auth/rules/GLOBAL/GLOBAL", "auth-admin", "auth-service-upstream"),
        ("POST", "/api/v1/groups", "group-protected-user", "group-service-upstream"),
        ("POST", "/api/v1/groups/abc/members", "group-protected-user", "group-service-upstream"),
        ("GET", "/api/groups/settings", "group-protected-user", "group-service-upstream"),
        ("PATCH", "/api/groups/abc/settings", "group-protected-user", "group-service-upstream"),
        ("GET", "/api/v1/invites/code123", "group-protected-user", "group-service-upstream"),
        ("GET", "/api/v1/notifications", "group-protected-user", "group-service-upstream"),
        ("GET", "/ws/notifications", "group-notifications-websocket", "group-service-upstream"),
        ("DELETE", "/api/v1/admin/groups/abc", "group-admin", "group-service-upstream"),
        ("POST", "/api/v1/groups/abc/albums", "media-group-scoped", "media-service-upstream"),
        ("POST", "/api/v1/groups/abc/photos/upload-url", "media-group-scoped", "media-service-upstream"),
        ("GET", "/api/v1/groups/abc/storage", "media-group-scoped", "media-service-upstream"),
        ("PUT", "/circleup-media/groups/abc/albums/def/p.jpg", "media-storage-presigned", "media-storage-upstream"),
        ("GET", "/circleup-media/groups/abc/albums/def/thumbs/p.jpg", "media-storage-presigned", "media-storage-upstream"),
        ("PUT", "/api/v1/avatars/me", "media-protected-user", "media-service-upstream"),
        ("DELETE", "/api/v1/avatars/me", "media-protected-user", "media-service-upstream"),
        ("GET", "/api/v1/avatars/u1/a1", "media-protected-user", "media-service-upstream"),
        ("PUT", "/api/v1/avatars/groups/g1", "media-protected-user", "media-service-upstream"),
        ("DELETE", "/api/v1/avatars/groups/g1", "media-protected-user", "media-service-upstream"),
        ("GET", "/api/v1/avatars/groups/g1/a1", "media-protected-user", "media-service-upstream"),
        ("PUT", "/api/groups/g1/avatar", "group-protected-user", "group-service-upstream"),
        ("DELETE", "/api/groups/g1/avatar", "group-protected-user", "group-service-upstream"),
        ("GET", "/api/v1/photos/p1/download", "media-protected-user", "media-service-upstream"),
        ("DELETE", "/api/v1/admin/photos/p1", "media-admin", "media-service-upstream"),
        ("POST", "/api/v1/payments/webhook", "payment-webhook", "payment-service-upstream"),
        ("POST", "/api/v1/payments/verify", "payment-protected-user", "payment-service-upstream"),
        ("GET", "/api/v1/payments", "payment-protected-user", "payment-service-upstream"),
        ("POST", "/api/v1/groups/abc/payments/request", "payment-group-scoped", "payment-service-upstream"),
        ("PUT", "/api/v1/admin/payment/rules/GLOBAL/GLOBAL", "payment-admin", "payment-service-upstream"),
        ("POST", "/api/v1/payments/orders", "payment-protected-user", "payment-service-upstream"),
        ("GET", "/api/v1/groups/abc/payments", "payment-group-scoped", "payment-service-upstream"),
        ("GET", "/api/v1/admin/payments", "payment-admin", "payment-service-upstream"),
        ("POST", "/api/v1/groups/abc/expenses", "expense-group-scoped", "expense-service-upstream"),
        ("GET", "/api/v1/groups/abc/balances/simplified", "expense-group-scoped", "expense-service-upstream"),
        ("POST", "/api/v1/groups/abc/settlements", "expense-group-scoped", "expense-service-upstream"),
        ("PUT", "/api/v1/expenses/e1", "expense-protected-user", "expense-service-upstream"),
        ("POST", "/api/v1/expenses/e1/remind", "expense-protected-user", "expense-service-upstream"),
        ("PUT", "/api/v1/admin/expense/rules/GLOBAL/GLOBAL", "expense-admin", "expense-service-upstream"),
        ("POST", "/api/v1/groups/abc/location/shares", "location-group-scoped", "location-service-upstream"),
        ("GET", "/api/v1/groups/abc/location", "location-group-scoped", "location-service-upstream"),
        ("PUT", "/api/v1/location/shares/s1/position", "location-protected-user", "location-service-upstream"),
        ("GET", "/ws/location", "location-websocket", "location-service-upstream"),
        ("GET", "/api/v1/admin/location/rules", "location-admin", "location-service-upstream"),
        ("POST", "/api/v1/groups/abc/calls", "call-group-scoped", "call-service-upstream"),
        ("POST", "/api/v1/calls/c1/join", "call-protected-user", "call-service-upstream"),
        ("GET", "/api/v1/admin/calls/active", "call-admin", "call-service-upstream"),
        ("POST", "/api/v1/groups/abc/events", "events-group-scoped", "events-service-upstream"),
        ("GET", "/api/v1/events/me/upcoming", "events-protected-user", "events-service-upstream"),
        ("PUT", "/api/v1/admin/events/rules/GLOBAL/GLOBAL", "events-admin", "events-service-upstream"),
        # D-11: every REST endpoint of call-service (CallController, CallLifecycleController,
        # CallRulesController) reaches call-service-upstream through the right route.
        ("GET", "/api/v1/groups/abc/calls/active", "call-group-scoped", "call-service-upstream"),
        ("OPTIONS", "/api/v1/groups/abc/calls", "call-group-scoped", "call-service-upstream"),
        ("GET", "/api/v1/calls/history", "call-protected-user", "call-service-upstream"),
        ("POST", "/api/v1/calls/direct", "call-protected-user", "call-service-upstream"),
        ("GET", "/api/v1/calls/direct/u1/active", "call-protected-user", "call-service-upstream"),
        ("GET", "/api/v1/calls/c1", "call-protected-user", "call-service-upstream"),
        ("POST", "/api/v1/calls/c1/decline", "call-protected-user", "call-service-upstream"),
        ("POST", "/api/v1/calls/c1/leave", "call-protected-user", "call-service-upstream"),
        ("POST", "/api/v1/calls/c1/end", "call-protected-user", "call-service-upstream"),
        ("PATCH", "/api/v1/calls/c1/media", "call-protected-user", "call-service-upstream"),
        ("GET", "/api/v1/call/rules/effective", "call-protected-user", "call-service-upstream"),
        ("GET", "/api/v1/admin/call/rules", "call-admin", "call-service-upstream"),
        ("PUT", "/api/v1/admin/call/rules/GROUP/abc", "call-admin", "call-service-upstream"),
        # D-18: every REST endpoint of chat-service (MessageController, ChatRulesController)
        # reaches chat-service-upstream through the right route, and group pages stay with Group.
        ("POST", "/api/v1/groups/abc/messages", "chat-group-scoped", "chat-service-upstream"),
        ("GET", "/api/v1/groups/abc/messages", "chat-group-scoped", "chat-service-upstream"),
        ("OPTIONS", "/api/v1/groups/abc/messages", "chat-group-scoped", "chat-service-upstream"),
        ("GET", "/api/v1/chat/rules/effective", "chat-protected-user", "chat-service-upstream"),
        ("POST", "/api/v1/chats/direct", "chat-direct", "chat-service-upstream"),
        ("GET", "/api/v1/chats/direct", "chat-direct", "chat-service-upstream"),
        ("GET", "/api/v1/chats/direct/c1", "chat-direct", "chat-service-upstream"),
        ("PUT", "/api/v1/chat/privacy", "chat-protected-user", "chat-service-upstream"),
        ("GET", "/api/v1/admin/chat/rules", "chat-admin", "chat-service-upstream"),
        ("PUT", "/api/v1/admin/chat/rules/REGION/IN-KL", "chat-admin", "chat-service-upstream"),
        # D-20: delete own message, unread count, read position and the live chat socket.
        ("DELETE", "/api/v1/groups/abc/messages/m-1", "chat-group-scoped", "chat-service-upstream"),
        ("GET", "/api/v1/groups/abc/messages/unread", "chat-group-scoped", "chat-service-upstream"),
        ("PUT", "/api/v1/groups/abc/messages/read", "chat-group-scoped", "chat-service-upstream"),
        ("GET", "/api/v1/groups/abc/messages/reads", "chat-group-scoped", "chat-service-upstream"),
        ("PUT", "/api/v1/groups/abc/messages/m-1/reaction", "chat-group-scoped", "chat-service-upstream"),
        ("DELETE", "/api/v1/groups/abc/messages/m-1/reaction", "chat-group-scoped", "chat-service-upstream"),
        ("GET", "/api/v1/groups/abc/messages/search", "chat-group-scoped", "chat-service-upstream"),
        ("GET", "/api/v1/groups/abc/presence", "chat-group-scoped", "chat-service-upstream"),
        ("GET", "/ws/chat", "chat-websocket", "chat-service-upstream"),
        ("GET", "/api/v1/groups/abc", "group-protected-user", "group-service-upstream"),
        ("GET", "/api/v1/groups/abc/members", "group-protected-user", "group-service-upstream"),
        ("GET", "/api/v1/blocks", "group-protected-user", "group-service-upstream"),
        ("GET", "/api/v1/blocks/u1/status", "group-protected-user", "group-service-upstream"),
        ("POST", "/api/v1/blocks/u1", "group-protected-user", "group-service-upstream"),
        ("DELETE", "/api/v1/blocks/u1", "group-protected-user", "group-service-upstream"),
        ("GET", "/api/v1/friends", "group-protected-user", "group-service-upstream"),
        ("POST", "/api/v1/friends/requests", "group-protected-user", "group-service-upstream"),
        ("DELETE", "/api/v1/friends/requests/r1", "group-protected-user", "group-service-upstream"),
        ("GET", "/api/v1/users/me/privacy", "group-user-privacy", "group-service-upstream"),
        ("PUT", "/api/v1/users/me/privacy", "group-user-privacy", "group-service-upstream"),
        ("GET", "/api/v1/users/me/sessions", "auth-protected-user", "auth-service-upstream"),
        # D-11: every REST endpoint of events-service (EventController, EventCallController,
        # EventRulesController) reaches events-service-upstream through the right route.
        ("GET", "/api/v1/groups/abc/events", "events-group-scoped", "events-service-upstream"),
        ("OPTIONS", "/api/v1/groups/abc/events", "events-group-scoped", "events-service-upstream"),
        ("GET", "/api/v1/events/e1", "events-protected-user", "events-service-upstream"),
        ("PUT", "/api/v1/events/e1", "events-protected-user", "events-service-upstream"),
        ("DELETE", "/api/v1/events/e1", "events-protected-user", "events-service-upstream"),
        ("POST", "/api/v1/events/e1/cancel", "events-protected-user", "events-service-upstream"),
        ("PUT", "/api/v1/events/e1/rsvp", "events-protected-user", "events-service-upstream"),
        ("DELETE", "/api/v1/events/e1/rsvp", "events-protected-user", "events-service-upstream"),
        ("GET", "/api/v1/events/e1/rsvps", "events-protected-user", "events-service-upstream"),
        ("GET", "/api/v1/events/e1/reminders", "events-protected-user", "events-service-upstream"),
        ("POST", "/api/v1/events/e1/reminders", "events-protected-user", "events-service-upstream"),
        ("DELETE", "/api/v1/events/e1/reminders/r1", "events-protected-user", "events-service-upstream"),
        ("POST", "/api/v1/events/e1/call", "events-protected-user", "events-service-upstream"),
        ("GET", "/api/v1/events/rules/effective", "events-protected-user", "events-service-upstream"),
        ("GET", "/api/v1/admin/events/rules", "events-admin", "events-service-upstream"),
        ("OPTIONS", "/api/v1/auth/login", "auth-public-endpoints", None),
        ("OPTIONS", "/api/v1/auth/logout", "auth-protected-user", "auth-service-upstream"),
        ("OPTIONS", "/api/v1/admin/auth/rules", "auth-admin", "auth-service-upstream"),
        ("OPTIONS", "/api/v1/groups/abc/location/shares", "location-group-scoped", "location-service-upstream"),
        ("OPTIONS", "/ws/location", "location-websocket", "location-service-upstream"),
        ("OPTIONS", "/api/v1/groups/abc/expenses", "expense-group-scoped", "expense-service-upstream"),
    ]
    for method, path, expected_route, expected_upstream in routing_cases:
        matched = resolve_route(routes, path, method)
        assert matched is not None, f"No route matched {method} {path}"
        assert matched["id"] == expected_route, (
            f"{method} {path} matched {matched['id']} instead of {expected_route}"
        )
        if expected_upstream is not None:
            assert matched["upstream_id"] == expected_upstream
            assert matched["upstream_id"] in upstreams_by_id

    print(
        f"PASS: Verified APISIX config.yaml, {len(upstreams_by_id) - 1} HTTPS service upstreams + MinIO, "
        f"{len(routes)} routes, and {len(routing_cases)} simulated routing/security cases."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
