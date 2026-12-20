#!/usr/bin/env python3
"""Assembles and validates infra/apisix/apisix.yaml from routes/*.yaml."""

from __future__ import annotations

import argparse
from pathlib import Path
import sys
import yaml

APISIX_DIR = Path(__file__).resolve().parent
ROUTES_DIR = APISIX_DIR / "routes"
OUTPUT_FILE = APISIX_DIR / "apisix.yaml"

SERVICE_ORDER = [
    "auth.yaml",
    "call.yaml",
    "media.yaml",
    "events.yaml",
    "location.yaml",
    "expense.yaml",
    "group.yaml",
]


def build_base_config() -> dict:
    return {
        "ssls": [
            {
                "id": "circleup-gateway-tls",
                "snis": [
                    "localhost",
                    "apisix",
                    "host.docker.internal",
                    "127.0.0.1",
                ],
                "cert": "${{APISIX_TLS_CERT}}",
                "key": "${{APISIX_TLS_KEY}}",
            }
        ],
        "global_rules": [
            {
                "id": "strip-untrusted-identity-headers",
                "plugins": {
                    "serverless-pre-function": {
                        "phase": "rewrite",
                        "functions": [
                            (
                                'return function(conf, ctx)\n'
                                '    local core = require("apisix.core")\n'
                                '    core.request.set_header(ctx, "X-User-Id", nil)\n'
                                '    core.request.set_header(ctx, "X-User-Role", nil)\n'
                                '    core.request.set_header(ctx, "X-User-Region", nil)\n'
                                '    core.request.set_header(ctx, "X-User-Org", nil)\n'
                                'end\n'
                            )
                        ],
                    }
                },
            },
            {
                "id": "gateway-cors",
                "plugins": {
                    "cors": {
                        "allow_origins": (
                            "https://localhost:9443,"
                            "http://localhost:5173,"
                            "https://localhost:5173,"
                            "http://127.0.0.1:5173,"
                            "https://127.0.0.1:5173"
                        ),
                        "allow_origins_by_regex": [
                            r"^https?://(localhost|127\.0\.0\.1)(:[0-9]+)?$",
                            r"^https://192\.168\.[0-9]{1,3}\.[0-9]{1,3}(:[0-9]+)?$",
                            r"^https://10\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}(:[0-9]+)?$",
                        ],
                        "allow_methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
                        "allow_headers": (
                            "Authorization,Content-Type,Idempotency-Key,"
                            "X-Requested-With,Sec-WebSocket-Protocol"
                        ),
                        "expose_headers": "Content-Length,Content-Type",
                        "allow_credential": True,
                        "max_age": 3600,
                    }
                },
            },
            {
                "id": "enforce-https-redirect",
                "plugins": {
                    "redirect": {
                        "http_to_https": True,
                        "ret_code": 301,
                    }
                },
            },
        ],
    }


def load_and_merge() -> dict:
    merged = build_base_config()
    upstreams = []
    routes = []
    seen_upstream_ids: set[str] = set()
    seen_route_ids: set[str] = set()

    for filename in SERVICE_ORDER:
        route_file = ROUTES_DIR / filename
        if not route_file.is_file():
            raise FileNotFoundError(f"Missing service route file: {route_file}")
        data = yaml.safe_load(route_file.read_text(encoding="utf-8"))
        for upstream in data.get("upstreams", []):
            uid = upstream["id"]
            if uid in seen_upstream_ids:
                raise ValueError(f"Duplicate upstream id: {uid}")
            seen_upstream_ids.add(uid)
            upstreams.append(upstream)
        for route in data.get("routes", []):
            rid = route["id"]
            if rid in seen_route_ids:
                raise ValueError(f"Duplicate route id: {rid}")
            seen_route_ids.add(rid)
            routes.append(route)

    merged["upstreams"] = upstreams
    merged["routes"] = routes
    return merged


def render_yaml(data: dict) -> str:
    header = (
        "# Generated from infra/apisix/routes/*.yaml by build-apisix-yaml.py.\n"
        "# Do not embed literal private keys or certificates here.\n"
    )
    body = yaml.safe_dump(data, sort_keys=False, default_flow_style=False, width=4096)
    # Quote APISIX env placeholders so multiline PEMs with escaped \n survive YAML parsing.
    body = body.replace("cert: ${{APISIX_TLS_CERT}}", 'cert: "${{APISIX_TLS_CERT}}"')
    body = body.replace("key: ${{APISIX_TLS_KEY}}", 'key: "${{APISIX_TLS_KEY}}"')
    return header + body + "#END\n"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="Verify apisix.yaml matches routes/*.yaml")
    args = parser.parse_args()

    rendered = render_yaml(load_and_merge())
    if args.check:
        if not OUTPUT_FILE.is_file():
            print(f"ERROR: Missing {OUTPUT_FILE}", file=sys.stderr)
            return 1
        actual = OUTPUT_FILE.read_text(encoding="utf-8")
        if actual != rendered:
            print("ERROR: infra/apisix/apisix.yaml is out of sync with routes/*.yaml", file=sys.stderr)
            return 1
        print("OK: infra/apisix/apisix.yaml is up to date")
        return 0

    OUTPUT_FILE.write_text(rendered, encoding="utf-8", newline="\n")
    print(f"Wrote {OUTPUT_FILE}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

