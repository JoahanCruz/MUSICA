import importlib.util
import json
import os
import sys
import threading
import unittest
import urllib.error
import urllib.request

HELPER_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "herramienta-windows", "auxiliar_musica_tio.py")
)


def load_helper_module():
    spec = importlib.util.spec_from_file_location("auxiliar_musica_tio", HELPER_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class AuxiliarMusicaTioTests(unittest.TestCase):
    def test_validate_video_url_allows_http_and_blocks_dangerous_inputs(self):
        mod = load_helper_module()
        self.assertTrue(mod.validate_video_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ")[0])
        self.assertTrue(mod.validate_video_url("https://youtu.be/dQw4w9WgXcQ")[0])
        self.assertFalse(mod.validate_video_url("file:///C:/Windows/System32/cmd.exe")[0])
        self.assertFalse(mod.validate_video_url("javascript:alert(1)")[0])
        self.assertFalse(mod.validate_video_url("--exec calc.exe")[0])
        self.assertFalse(mod.validate_video_url("http://127.0.0.1:8000/secret")[0])

    def test_vtt_to_plain_lyrics_removes_headers_timestamps_and_rolling_duplicates(self):
        mod = load_helper_module()
        sample_vtt = """WEBVTT
Kind: captions
Language: es

00:00:01.000 --> 00:00:04.000 align:start position:0%
Desde <00:00:01.500><c>Navolato</c> vengo

00:00:04.000 --> 00:00:06.000
Desde Navolato vengo
dicen que nací en El Roble

00:00:06.000 --> 00:00:08.500
dicen que nací en El Roble
"""
        lyrics = mod.vtt_to_plain_lyrics(sample_vtt)
        self.assertEqual(lyrics, "Desde Navolato vengo\ndicen que nací en El Roble")

    def test_health_and_cors_private_network_headers(self):
        mod = load_helper_module()
        server = mod.create_server(host="127.0.0.1", port=0)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/health",
                headers={"Origin": "https://usuario.github.io"},
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("Access-Control-Allow-Origin"), "https://usuario.github.io")
                self.assertEqual(resp.headers.get("Access-Control-Allow-Private-Network"), "true")
                data = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(data["ok"])
                self.assertEqual(data["service"], "musica-tio-auxiliar")

            # Preflight OPTIONS con solicitud de red privada
            opt_req = urllib.request.Request(
                f"http://127.0.0.1:{port}/extract",
                method="OPTIONS",
                headers={
                    "Origin": "https://usuario.github.io",
                    "Access-Control-Request-Private-Network": "true",
                },
            )
            with urllib.request.urlopen(opt_req, timeout=5) as opt_resp:
                self.assertEqual(opt_resp.status, 204)
                self.assertEqual(opt_resp.headers.get("Access-Control-Allow-Private-Network"), "true")

            # URL peligrosa rechazada en español
            bad_req = urllib.request.Request(
                f"http://127.0.0.1:{port}/extract",
                data=json.dumps({"url": "file:///etc/passwd"}).encode("utf-8"),
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(bad_req, timeout=5)
            self.assertEqual(ctx.exception.code, 400)
            body = json.loads(ctx.exception.read().decode("utf-8"))
            self.assertFalse(body["ok"])
            self.assertIn("enlace", body["error"].lower())
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
