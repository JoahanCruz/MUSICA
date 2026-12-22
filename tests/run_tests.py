import argparse
import functools
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time

EDGE_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
]

ALL_SUITES = [
    "scanner",
    "library-db",
    "usb-transfer",
    "music-sources",
    "video-lyrics",
    "dsp-engine",
    "karaoke-sync",
    "updater",
    "app-integration",
]


def find_browser():
    for path in EDGE_CANDIDATES:
        if os.path.exists(path):
            return path
    raise RuntimeError("No se encontró Microsoft Edge ni Chrome para ejecutar las pruebas.")


def resolve_suites(repo_root, suite_arg):
    if suite_arg == "all":
        return ALL_SUITES
    if suite_arg == "existing":
        found = [
            s for s in ALL_SUITES
            if os.path.exists(os.path.join(repo_root, "tests", f"{s}.test.js"))
        ]
        return found or ["scanner"]
    return [s.strip() for s in suite_arg.split(",") if s.strip()]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--suite", default="existing")
    parser.add_argument("--timeout", type=float, default=20.0)
    args = parser.parse_args()

    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    suites = resolve_suites(repo_root, args.suite)
    suite_param = ",".join(suites)

    report_box = {}
    done_event = threading.Event()

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def do_POST(self):
            if self.path == "/__test_results__":
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8", errors="replace")
                report_box["data"] = json.loads(raw)
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"ok":true}')
                done_event.set()
                return
            self.send_response(404)
            self.end_headers()

        def log_message(self, fmt, *log_args):
            pass

    handler_cls = functools.partial(QuietHandler, directory=repo_root)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    browser = find_browser()
    profile_dir = tempfile.mkdtemp(prefix="musica_tio_test_")
    url = f"http://127.0.0.1:{port}/tests/runner.html?suite={suite_param}"

    proc = subprocess.Popen(
        [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            f"--user-data-dir={profile_dir}",
            url,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    try:
        finished = done_event.wait(timeout=args.timeout)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except Exception:
            proc.kill()
        server.shutdown()
        shutil.rmtree(profile_dir, ignore_errors=True)

    if not finished or "data" not in report_box:
        print(f"ERROR: Timeout ({args.timeout}s) esperando resultados del navegador para suites: {suite_param}")
        sys.exit(1)

    data = report_box["data"]
    for item in data.get("results", []):
        status = item.get("status")
        suite = item.get("suite")
        name = item.get("name")
        print(f"[{status}] ({suite}) {name}")
        if status != "PASS" and item.get("error"):
            print(f"       -> {item['error']}")

    passed = data.get("passed", 0)
    failed = data.get("failed", 0)
    print(f"RESUMEN: {passed} pasaron, {failed} fallaron")
    sys.exit(0 if failed == 0 and passed > 0 else 1)


if __name__ == "__main__":
    main()
