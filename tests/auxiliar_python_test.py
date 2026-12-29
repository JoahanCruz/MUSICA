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

    def test_vtt_to_lrc_preserves_cue_timestamps_and_deduplicates_rolling_captions(self):
        mod = load_helper_module()
        sample_vtt = """WEBVTT
Kind: captions
Language: es

00:00:24.500 --> 00:00:28.000 align:start position:0%
Desde <00:00:25.000><c>Navolato</c> vengo

00:00:28.000 --> 00:00:31.000
Desde Navolato vengo
dicen que nací en El Roble

00:00:31.000 --> 00:00:34.000
dicen que nací en El Roble
"""
        lrc = mod.vtt_to_lrc(sample_vtt)
        self.assertEqual(lrc, "[00:24.50] Desde Navolato vengo\n[00:28.00] dicen que nací en El Roble")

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
                self.assertEqual(data["version"], "1.3.0")
                self.assertTrue(data["supportsVideo"])
                self.assertTrue(data["supportsSearch"])
                self.assertTrue(data["supportsAutoUpdate"])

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

    def test_extract_video_audio_and_lyrics_reads_mp3_metadata_and_vtt_subtitles(self):
        mod = load_helper_module()
        orig_find = mod.find_binaries
        orig_run = mod.subprocess.run

        def fake_run(cmd, **kwargs):
            out_idx = cmd.index("-o") + 1
            temp_dir = os.path.dirname(cmd[out_idx])
            with open(os.path.join(temp_dir, "demo123.mp3"), "wb") as f:
                f.write(b"\xff\xfb\x90\x00" + b"\x55" * 413)
            with open(os.path.join(temp_dir, "demo123.info.json"), "w", encoding="utf-8") as f:
                json.dump({"title": "El Ahuate", "uploader": "Banda Prueba", "duration": 210}, f)
            with open(os.path.join(temp_dir, "demo123.es.vtt"), "w", encoding="utf-8") as f:
                f.write("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nSonando El Ahuate\n")

            class FakeProc:
                returncode = 0
                stdout = ""
                stderr = ""
            return FakeProc()

        try:
            mod.find_binaries = lambda: {"yt_dlp": "yt-dlp", "ffmpeg": "C:/ffmpeg/bin/ffmpeg.exe"}
            mod.subprocess.run = fake_run
            code, res = mod.extract_video_audio_and_lyrics("https://www.youtube.com/watch?v=demo123")
            self.assertEqual(code, 200)
            self.assertTrue(res["ok"])
            self.assertEqual(res["title"], "El Ahuate")
            self.assertEqual(res["artist"], "Banda Prueba")
            self.assertEqual(res["format"], "mp3")
            self.assertEqual(res["durationSec"], 210)
            self.assertEqual(res["lyrics"], "Sonando El Ahuate")
            self.assertEqual(res["lyricsLrc"], "[00:01.00] Sonando El Ahuate")
            self.assertTrue(len(res["audioBase64"]) > 0)
        finally:
            mod.find_binaries = orig_find
            mod.subprocess.run = orig_run

    def test_extract_video_mode_downloads_mp4_and_streams_via_media_endpoint(self):
        mod = load_helper_module()
        orig_find = mod.find_binaries
        orig_run = mod.subprocess.run
        recorded_cmds = []
        fake_mp4 = (
            b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom"
            + b"\x00\x00\x00\x10moov\x00\x00\x00\x08mvhd"
            + b"\x11" * 256
        )

        def fake_run(cmd, **kwargs):
            recorded_cmds.append(list(cmd))
            out_idx = cmd.index("-o") + 1
            temp_dir = os.path.dirname(cmd[out_idx])
            with open(os.path.join(temp_dir, "demo_vid.mp4"), "wb") as f:
                f.write(fake_mp4)
            with open(os.path.join(temp_dir, "demo_vid.info.json"), "w", encoding="utf-8") as f:
                json.dump({"title": "Karaoke El Ahuate", "uploader": "Banda Los Costeños", "duration": 215}, f)

            class FakeProc:
                returncode = 0
                stdout = ""
                stderr = ""
            return FakeProc()

        server = mod.create_server(host="127.0.0.1", port=0)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            mod.find_binaries = lambda: {"yt_dlp": "yt-dlp", "ffmpeg": "C:/ffmpeg/bin/ffmpeg.exe"}
            mod.subprocess.run = fake_run

            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/extract",
                data=json.dumps({
                    "url": "https://www.youtube.com/watch?v=demo_vid",
                    "mode": "video",
                }).encode("utf-8"),
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "Origin": "https://usuario.github.io",
                },
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                data = json.loads(resp.read().decode("utf-8"))

            self.assertEqual(len(recorded_cmds), 1)
            self.assertIn("--merge-output-format", recorded_cmds[0])
            self.assertIn("mp4", recorded_cmds[0])
            self.assertNotIn("--extract-audio", recorded_cmds[0])

            self.assertTrue(data["ok"])
            self.assertEqual(data["mode"], "video")
            self.assertEqual(data["mediaType"], "video")
            self.assertEqual(data["format"], "mp4")
            self.assertEqual(data["title"], "Karaoke El Ahuate")
            self.assertEqual(data["sizeBytes"], len(fake_mp4))
            self.assertTrue(data["mediaPath"].startswith("/media/"))

            media_url = f"http://127.0.0.1:{port}{data['mediaPath']}"
            media_req = urllib.request.Request(
                media_url,
                headers={"Origin": "https://usuario.github.io"},
            )
            with urllib.request.urlopen(media_req, timeout=5) as mresp:
                self.assertEqual(mresp.status, 200)
                self.assertEqual(mresp.headers.get("Content-Type"), "video/mp4")
                self.assertEqual(mresp.headers.get("Access-Control-Allow-Origin"), "https://usuario.github.io")
                self.assertEqual(mresp.headers.get("Access-Control-Allow-Private-Network"), "true")
                self.assertEqual(mresp.read(), fake_mp4)

            # Descarga de un solo uso y limpieza automática
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(media_url, timeout=5)
            self.assertEqual(ctx.exception.code, 404)
        finally:
            mod.find_binaries = orig_find
            mod.subprocess.run = orig_run
            server.shutdown()
            server.server_close()

    def test_find_binaries_prefers_portable_bin_folder(self):
        import tempfile
        import shutil
        mod = load_helper_module()
        orig_which = mod.shutil.which
        temp_root = tempfile.mkdtemp(prefix="portable_test_")
        try:
            bin_dir = os.path.join(temp_root, "portable", "bin")
            os.makedirs(bin_dir, exist_ok=True)
            fake_yt = os.path.join(bin_dir, "yt-dlp.exe")
            fake_ff = os.path.join(bin_dir, "ffmpeg.exe")
            with open(fake_yt, "wb") as f:
                f.write(b"fake")
            with open(fake_ff, "wb") as f:
                f.write(b"fake")

            mod.shutil.which = lambda _name: "C:/system/other.exe"
            bins = mod.find_binaries(base_dir=temp_root)
            self.assertEqual(bins["yt_dlp"], fake_yt)
            self.assertEqual(bins["ffmpeg"], fake_ff)
        finally:
            mod.shutil.which = orig_which
            shutil.rmtree(temp_root, ignore_errors=True)

    def test_search_youtube_videos_returns_thumbnails_and_metadata(self):
        mod = load_helper_module()
        orig_find = mod.find_binaries
        orig_run = mod.subprocess.run
        recorded_cmds = []

        fake_search_json = {
            "entries": [
                {
                    "id": "Fx3vl6i78qY",
                    "title": "El Ahuate",
                    "channel": "Banda los Costeños",
                    "duration": 234,
                    "view_count": 2882342,
                    "url": "https://www.youtube.com/watch?v=Fx3vl6i78qY",
                    "thumbnails": [
                        {"url": "https://i.ytimg.com/vi/Fx3vl6i78qY/hq720.jpg?w=360", "width": 360, "height": 202},
                        {"url": "https://i.ytimg.com/vi/Fx3vl6i78qY/hq720.jpg?w=720", "width": 720, "height": 404},
                    ],
                },
                {
                    "id": "H60OoN8Y4eQ",
                    "title": "El Ahuate Karaoke",
                    "uploader": "Karaoke Banda",
                    "duration": 238,
                    "view_count": 45200,
                    "thumbnails": [],
                },
                {
                    "id": "UC_channel_only",
                    "title": "Canal Sin Video",
                    "url": "https://www.youtube.com/@BandaOficial",
                },
            ]
        }

        def fake_run(cmd, **kwargs):
            recorded_cmds.append(list(cmd))

            class FakeProc:
                returncode = 0
                stdout = json.dumps(fake_search_json)
                stderr = ""

            return FakeProc()

        server = mod.create_server(host="127.0.0.1", port=0)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            mod.find_binaries = lambda: {"yt_dlp": "yt-dlp", "ffmpeg": "ffmpeg"}
            mod.subprocess.run = fake_run

            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/search",
                data=json.dumps({"query": "banda los costeños el ahuate", "limit": 8}).encode("utf-8"),
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "Origin": "https://usuario.github.io",
                },
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("Access-Control-Allow-Origin"), "https://usuario.github.io")
                self.assertEqual(resp.headers.get("Access-Control-Allow-Private-Network"), "true")
                data = json.loads(resp.read().decode("utf-8"))

            self.assertEqual(len(recorded_cmds), 1)
            self.assertIn("--flat-playlist", recorded_cmds[0])
            self.assertIn("--dump-single-json", recorded_cmds[0])
            self.assertIn("ytsearch8:banda los costeños el ahuate", recorded_cmds[0])

            self.assertTrue(data["ok"])
            self.assertEqual(len(data["results"]), 2)
            first = data["results"][0]
            self.assertEqual(first["videoId"], "Fx3vl6i78qY")
            self.assertEqual(first["title"], "El Ahuate")
            self.assertEqual(first["artist"], "Banda los Costeños")
            self.assertEqual(first["durationSec"], 234)
            self.assertEqual(first["viewCount"], 2882342)
            self.assertEqual(first["videoUrl"], "https://www.youtube.com/watch?v=Fx3vl6i78qY")
            self.assertTrue(first["thumbnailUrl"].startswith("https://"))

            second = data["results"][1]
            self.assertEqual(second["videoId"], "H60OoN8Y4eQ")
            self.assertEqual(second["thumbnailUrl"], "https://i.ytimg.com/vi/H60OoN8Y4eQ/mqdefault.jpg")

            # Permite pedir hasta 36-80 resultados para el botón "Ver más canciones"
            code36, _res36 = mod.search_youtube_videos("banda sinaloense", limit=36)
            self.assertEqual(code36, 200)
            self.assertIn("ytsearch36:banda sinaloense", recorded_cmds[-1])

            # Búsqueda vacía devuelve 400 en español
            empty_req = urllib.request.Request(
                f"http://127.0.0.1:{port}/search",
                data=json.dumps({"query": ""}).encode("utf-8"),
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(empty_req, timeout=5)
            self.assertEqual(ctx.exception.code, 400)
            err_data = json.loads(ctx.exception.read().decode("utf-8"))
            self.assertFalse(err_data["ok"])
            self.assertIn("canción", err_data["error"].lower())
        finally:
            mod.find_binaries = orig_find
            mod.subprocess.run = orig_run
            server.shutdown()
            server.server_close()

    def test_validate_and_apply_self_update_atomic_and_safe(self):
        import shutil
        import tempfile

        mod = load_helper_module()
        self.assertGreater(mod._parse_version_tuple("1.10.0"), mod._parse_version_tuple("1.3.0"))

        # Rechaza HTML de portal cautivo Wi-Fi
        ok_html, reason_html, _ = mod.validate_remote_helper_source(
            "<html><body>Iniciar sesion Wi-Fi</body></html>", current_version="1.3.0"
        )
        self.assertFalse(ok_html)
        self.assertNotEqual(reason_html, "update_ready")

        # Rechaza código con error de sintaxis
        bad_syntax = (
            'SERVICE_NAME = "musica-tio-auxiliar"\n'
            'SERVICE_VERSION = "1.4.0"\n'
            'def create_server(\n'
            'def main():\n    pass\n'
            + "# " + ("x" * 2100)
        )
        ok_syn, reason_syn, _ = mod.validate_remote_helper_source(bad_syntax, current_version="1.3.0")
        self.assertFalse(ok_syn)
        self.assertEqual(reason_syn, "invalid_syntax")

        # Construir fuente v1.4.0 válida y v1.3.0 actual
        def make_fake_src(ver):
            return (
                f'SERVICE_NAME = "musica-tio-auxiliar"\n'
                f'SERVICE_VERSION = "{ver}"\n'
                f'def create_server():\n    return None\n'
                f'def main():\n    return None\n'
                + "# relleno seguro " * 160
            )

        ok_same, reason_same, ver_same = mod.validate_remote_helper_source(
            make_fake_src("1.3.0"), current_version="1.3.0"
        )
        self.assertFalse(ok_same)
        self.assertEqual(reason_same, "up_to_date")
        self.assertEqual(ver_same, "1.3.0")

        ok_new, reason_new, ver_new = mod.validate_remote_helper_source(
            make_fake_src("1.4.0"), current_version="1.3.0"
        )
        self.assertTrue(ok_new)
        self.assertEqual(reason_new, "update_ready")
        self.assertEqual(ver_new, "1.4.0")

        # Actualización atómica en disco con respaldo .bak
        temp_dir = tempfile.mkdtemp(prefix="selfupd_test_")
        try:
            target = os.path.join(temp_dir, "auxiliar_musica_tio.py")
            with open(target, "w", encoding="utf-8") as f:
                f.write(make_fake_src("1.3.0"))

            res = mod.check_and_apply_self_update(
                target_path=target,
                current_version="1.3.0",
                fetch_fn=lambda _url: make_fake_src("1.4.0").encode("utf-8"),
            )
            self.assertTrue(res["ok"])
            self.assertTrue(res["updated"])
            self.assertEqual(res["previousVersion"], "1.3.0")
            self.assertEqual(res["newVersion"], "1.4.0")

            with open(target, "r", encoding="utf-8") as f:
                self.assertIn('SERVICE_VERSION = "1.4.0"', f.read())
            with open(target + ".bak", "r", encoding="utf-8") as f:
                self.assertIn('SERVICE_VERSION = "1.3.0"', f.read())
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)

        # POST /check-update cuando ya está al día
        orig_fetch = mod._fetch_remote_helper_bytes
        server = mod.create_server(host="127.0.0.1", port=0)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            mod._fetch_remote_helper_bytes = lambda: make_fake_src("1.3.0").encode("utf-8")
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/check-update",
                data=b"{}",
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "Origin": "https://usuario.github.io",
                },
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("Access-Control-Allow-Origin"), "https://usuario.github.io")
                body = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(body["ok"])
                self.assertFalse(body["updated"])
        finally:
            mod._fetch_remote_helper_bytes = orig_fetch
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
