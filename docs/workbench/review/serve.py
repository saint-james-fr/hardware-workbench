#!/usr/bin/env python3
"""Catalog review UI + comment sync for agents (hardware-workbench docs)."""
from __future__ import annotations

import json
import os
from http.server import HTTPServer, SimpleHTTPRequestHandler

DIR = os.path.dirname(os.path.abspath(__file__))
COMMENTS = os.path.join(DIR, "comments.json")
PORT = 8767


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIR, **kwargs)

    def log_message(self, fmt, *args):
        if args and str(args[0]).startswith("GET /api"):
            return
        super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        if self.path == "/api/comments":
            payload = (
                json.loads(open(COMMENTS, encoding="utf-8").read())
                if os.path.isfile(COMMENTS)
                else {"meta": {}, "items": {}, "global": {}, "signoff": {}}
            )
            self._send_json(payload)
            return
        if self.path == "/api/health":
            self._send_json({"ok": True, "comments_path": COMMENTS})
            return
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/comments":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length)
        try:
            data = json.loads(body.decode("utf-8"))
        except json.JSONDecodeError:
            self.send_error(400, "Invalid JSON")
            return
        if not isinstance(data, dict):
            self.send_error(400, "Expected object")
            return
        if "meta" not in data:
            data["meta"] = {}
        data["meta"]["updatedAt"] = __import__("datetime").datetime.utcnow().isoformat() + "Z"
        tmp = COMMENTS + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
            f.write("\n")
        os.replace(tmp, COMMENTS)
        self._send_json({"ok": True, "path": COMMENTS})

    def _send_json(self, obj):
        payload = json.dumps(obj).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


def main():
    os.chdir(DIR)
    print(f"HWB catalog review → http://127.0.0.1:{PORT}/index.html")
    print(f"Agent reads decisions → {COMMENTS}")
    HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()