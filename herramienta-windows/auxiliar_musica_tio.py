#!/usr/bin/env python3
"""Auxiliar local seguro para Música Tío (Windows).

Escucha únicamente en 127.0.0.1:47821 para permitir que la PWA de Música Tío
extraiga audio y subtítulos/letras de enlaces de video mediante yt-dlp (+ ffmpeg)
sin depender de servidores externos en la nube.
"""

import argparse
import base64
import html
import http.server
import ipaddress
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 47821
SERVICE_NAME = "musica-tio-auxiliar"
SERVICE_VERSION = "1.3.0"
MAX_AUDIO_BYTES = 40 * 1024 * 1024  # 40 MB límite de seguridad para RAM del navegador
MAX_VIDEO_BYTES = 150 * 1024 * 1024  # 150 MB límite para videos Karaoke MP4 (720p)
MEDIA_TOKEN_TTL_SEC = 300
MEDIA_STREAM_CHUNK_BYTES = 262144

REMOTE_HELPER_URLS = (
    "https://joahancruz.github.io/MUSICA/herramienta-windows/auxiliar_musica_tio.py",
    "https://raw.githubusercontent.com/JoahanCruz/MUSICA/main/herramienta-windows/auxiliar_musica_tio.py",
)
AUTO_UPDATE_INITIAL_DELAY_SEC = 15
AUTO_UPDATE_INTERVAL_SEC = 1800
YTDLP_UPDATE_INTERVAL_SEC = 7 * 86400

AUDIO_EXTENSIONS = (".mp3", ".m4a", ".ogg", ".opus", ".webm", ".wav", ".flac")
VIDEO_EXTENSIONS = (".mp4", ".m4v", ".webm", ".mkv")
PENDING_MEDIA_FILES = {}
PENDING_MEDIA_LOCK = threading.Lock()
ACTIVE_JOBS_LOCK = threading.Lock()
ACTIVE_EXTRACTIONS = 0
UPDATE_LOCK = threading.Lock()
ALLOWED_ORIGIN_RE = re.compile(
    r"^(https://[a-z0-9-]+\.github\.io|http://(localhost|127\.0\.0\.1)(:\d+)?)$",
    re.IGNORECASE,
)


def is_allowed_origin(origin):
    if not origin:
        return False
    return bool(ALLOWED_ORIGIN_RE.match(origin.strip()))


def _is_private_or_local_host(hostname):
    host = (hostname or "").strip().lower().strip("[]")
    if not host:
        return True
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        return True
    try:
        ip = ipaddress.ip_address(host)
        return (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_reserved
            or ip.is_multicast
            or ip.is_unspecified
        )
    except ValueError:
        return False


def validate_video_url(raw_url):
    url = str(raw_url or "").strip()
    if not url:
        return False, "Pega un enlace de video válido para empezar."
    if url.startswith("-") or any(ord(ch) < 32 for ch in url):
        return False, "El enlace contiene caracteres no permitidos."
    if len(url) > 2048:
        return False, "El enlace es demasiado largo."

    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return False, "Solo se aceptan enlaces que empiecen con http:// o https://."
    if not parsed.hostname:
        return False, "El enlace de video no es válido."
    if _is_private_or_local_host(parsed.hostname):
        return False, "Por seguridad no se permiten enlaces a direcciones internas o locales."

    return True, url


def vtt_to_plain_lyrics(vtt_text):
    if not vtt_text:
        return ""

    raw_lines = str(vtt_text).replace("\r\n", "\n").replace("\r", "\n").split("\n")
    cleaned = []

    for raw in raw_lines:
        line = raw.strip()
        if not line:
            continue
        upper = line.upper()
        if (
            upper.startswith("WEBVTT")
            or upper.startswith("KIND:")
            or upper.startswith("LANGUAGE:")
            or upper.startswith("NOTE")
            or upper.startswith("STYLE")
        ):
            continue
        if "-->" in line:
            continue
        if re.fullmatch(r"\d+", line):
            continue

        # Quitar etiquetas VTT/HTML como <c>, </c>, <00:00:01.500>
        line = re.sub(r"<[^>]+>", "", line)
        line = html.unescape(line)
        line = re.sub(r"\s+", " ", line).strip()
        if not line:
            continue

        # Ignorar repeticiones consecutivas típicas de subtítulos automáticos de YouTube
        if cleaned and cleaned[-1].lower() == line.lower():
            continue
        cleaned.append(line)

    return "\n".join(cleaned)


def _parse_vtt_timestamp_to_sec(ts_str):
    s = str(ts_str or "").strip().replace(",", ".")
    parts = s.split(":")
    try:
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
        if len(parts) == 2:
            return int(parts[0]) * 60 + float(parts[1])
    except ValueError:
        return None
    return None


def _format_lrc_timestamp(sec):
    total_cs = max(0, int(round(float(sec) * 100)))
    minutes = total_cs // 6000
    seconds = (total_cs % 6000) // 100
    centis = total_cs % 100
    return f"[{minutes:02d}:{seconds:02d}.{centis:02d}]"


def vtt_to_lrc(vtt_text):
    if not vtt_text:
        return ""

    raw_lines = str(vtt_text).replace("\r\n", "\n").replace("\r", "\n").split("\n")
    entries = []
    seen_texts = []
    current_start_sec = None

    for raw in raw_lines:
        line = raw.strip()
        if not line:
            continue
        upper = line.upper()
        if (
            upper.startswith("WEBVTT")
            or upper.startswith("KIND:")
            or upper.startswith("LANGUAGE:")
            or upper.startswith("NOTE")
            or upper.startswith("STYLE")
        ):
            continue
        if "-->" in line:
            start_token = line.split("-->", 1)[0].strip().split()[0]
            current_start_sec = _parse_vtt_timestamp_to_sec(start_token)
            continue
        if re.fullmatch(r"\d+", line):
            continue

        line = re.sub(r"<[^>]+>", "", line)
        line = html.unescape(line)
        line = re.sub(r"\s+", " ", line).strip()
        if not line or current_start_sec is None:
            continue

        if seen_texts and seen_texts[-1].lower() == line.lower():
            continue
        seen_texts.append(line)
        entries.append(f"{_format_lrc_timestamp(current_start_sec)} {line}")

    return "\n".join(entries)


def safe_print(*args, **kwargs):
    try:
        print(*args, **kwargs)
    except Exception:
        pass


def _find_in_winget_dirs(exe_name):
    local_app = os.environ.get("LOCALAPPDATA", "")
    if not local_app:
        return None
    links_path = os.path.join(local_app, "Microsoft", "WinGet", "Links", exe_name)
    if os.path.isfile(links_path):
        return links_path
    pkg_root = os.path.join(local_app, "Microsoft", "WinGet", "Packages")
    if os.path.isdir(pkg_root):
        target_low = exe_name.lower()
        for root, _dirs, files in os.walk(pkg_root):
            for fname in files:
                if fname.lower() == target_low:
                    return os.path.join(root, fname)
    return None


def _find_in_portable_bin(exe_name, base_dir=None):
    root = base_dir or os.path.dirname(os.path.abspath(__file__))
    for rel in (os.path.join("portable", "bin", exe_name), os.path.join("bin", exe_name)):
        candidate = os.path.join(root, rel)
        if os.path.isfile(candidate):
            return candidate
    return None


def find_binaries(base_dir=None):
    yt_dlp = _find_in_portable_bin("yt-dlp.exe", base_dir) or shutil.which("yt-dlp") or _find_in_winget_dirs("yt-dlp.exe")
    ffmpeg = _find_in_portable_bin("ffmpeg.exe", base_dir) or shutil.which("ffmpeg") or _find_in_winget_dirs("ffmpeg.exe")
    return {
        "yt_dlp": yt_dlp,
        "ffmpeg": ffmpeg,
    }


def _pick_best_subtitle_file(temp_dir):
    vtt_files = [
        os.path.join(temp_dir, name)
        for name in os.listdir(temp_dir)
        if name.lower().endswith(".vtt")
    ]
    if not vtt_files:
        return None

    def rank(path):
        low = os.path.basename(path).lower()
        if ".es" in low and ".es-" not in low:
            return 0
        if ".es-" in low or ".es." in low:
            return 1
        if ".en" in low:
            return 2
        return 3

    vtt_files.sort(key=rank)
    return vtt_files[0]


def _pick_audio_file(temp_dir):
    candidates = []
    for name in os.listdir(temp_dir):
        low = name.lower()
        if any(low.endswith(ext) for ext in AUDIO_EXTENSIONS):
            candidates.append(os.path.join(temp_dir, name))
    if not candidates:
        return None
    # Preferir mp3 o m4a si existen varios
    candidates.sort(key=lambda p: (0 if p.lower().endswith(".mp3") else 1 if p.lower().endswith(".m4a") else 2))
    return candidates[0]


def _pick_video_file(temp_dir):
    candidates = []
    for name in os.listdir(temp_dir):
        low = name.lower()
        if low.endswith(".part"):
            continue
        if any(low.endswith(ext) for ext in VIDEO_EXTENSIONS):
            candidates.append(os.path.join(temp_dir, name))
    if not candidates:
        return None

    def rank(path):
        low = path.lower()
        if low.endswith(".mp4"):
            ext_rank = 0
        elif low.endswith(".m4v"):
            ext_rank = 1
        elif low.endswith(".webm"):
            ext_rank = 2
        else:
            ext_rank = 3
        try:
            size = os.path.getsize(path)
        except OSError:
            size = 0
        return (ext_rank, -size)

    candidates.sort(key=rank)
    return candidates[0]


def _cleanup_expired_media():
    now = time.monotonic()
    expired_dirs = []
    with PENDING_MEDIA_LOCK:
        for tok in list(PENDING_MEDIA_FILES.keys()):
            entry = PENDING_MEDIA_FILES[tok]
            if now >= entry["expires_at"]:
                PENDING_MEDIA_FILES.pop(tok, None)
                expired_dirs.append(entry["temp_dir"])
    for temp_dir in expired_dirs:
        shutil.rmtree(temp_dir, ignore_errors=True)


def _register_pending_media(file_path, temp_dir, mime_type):
    token = secrets.token_urlsafe(24)
    with PENDING_MEDIA_LOCK:
        PENDING_MEDIA_FILES[token] = {
            "file_path": file_path,
            "temp_dir": temp_dir,
            "mime_type": mime_type,
            "expires_at": time.monotonic() + MEDIA_TOKEN_TTL_SEC,
        }
    return f"/media/{token}"


def is_helper_busy():
    with ACTIVE_JOBS_LOCK:
        active = ACTIVE_EXTRACTIONS
    with PENDING_MEDIA_LOCK:
        pending = len(PENDING_MEDIA_FILES)
    return active > 0 or pending > 0


def _parse_version_tuple(ver_str):
    parts = []
    for token in str(ver_str or "0.0.0").strip().split("."):
        try:
            parts.append(int(token))
        except ValueError:
            parts.append(0)
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts[:3])


def validate_remote_helper_source(source_text, current_version=SERVICE_VERSION):
    text = str(source_text or "").replace("\r\n", "\n").replace("\r", "\n")
    if len(text) < 2000 or len(text) > 512000:
        return False, "invalid_size", ""
    required_markers = (
        'SERVICE_NAME = "musica-tio-auxiliar"',
        "def create_server(",
        "def main(",
    )
    if not all(marker in text for marker in required_markers):
        return False, "invalid_signature", ""
    match = re.search(r'^SERVICE_VERSION\s*=\s*"(\d+\.\d+\.\d+)"', text, re.MULTILINE)
    if not match:
        return False, "missing_version", ""
    remote_ver = match.group(1)
    if _parse_version_tuple(remote_ver) <= _parse_version_tuple(current_version):
        return False, "up_to_date", remote_ver
    try:
        compile(text, "auxiliar_musica_tio_remote.py", "exec")
    except SyntaxError:
        return False, "invalid_syntax", remote_ver
    return True, "update_ready", remote_ver


def _fetch_remote_helper_bytes(urls=REMOTE_HELPER_URLS, timeout=20):
    stamp = int(time.time())
    last_err = None
    for base_url in urls:
        url = f"{base_url}?t={stamp}"
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "Cache-Control": "no-cache",
                    "Pragma": "no-cache",
                    "User-Agent": f"JuniorSoundAuxiliar/{SERVICE_VERSION}",
                },
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if resp.status == 200:
                    return resp.read()
        except Exception as exc:
            last_err = exc
    if last_err:
        raise last_err
    return b""


def check_and_apply_self_update(target_path=None, current_version=SERVICE_VERSION, fetch_fn=None):
    with UPDATE_LOCK:
        script_path = target_path or os.path.abspath(__file__)
        try:
            raw_bytes = fetch_fn(REMOTE_HELPER_URLS[0]) if callable(fetch_fn) else _fetch_remote_helper_bytes()
        except Exception:
            return {"ok": False, "updated": False, "reason": "offline"}

        if not raw_bytes:
            return {"ok": False, "updated": False, "reason": "empty_response"}

        try:
            source_text = raw_bytes.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
        except UnicodeDecodeError:
            return {"ok": False, "updated": False, "reason": "invalid_encoding"}

        ok, status, remote_ver = validate_remote_helper_source(source_text, current_version=current_version)
        if not ok:
            if status == "up_to_date":
                return {
                    "ok": True,
                    "updated": False,
                    "currentVersion": current_version,
                    "remoteVersion": remote_ver,
                }
            return {"ok": False, "updated": False, "reason": status, "remoteVersion": remote_ver}

        tmp_path = script_path + ".new"
        bak_path = script_path + ".bak"
        try:
            with open(tmp_path, "w", encoding="utf-8", newline="\n") as tf:
                tf.write(source_text)
                tf.flush()
                os.fsync(tf.fileno())
            if os.path.isfile(script_path):
                shutil.copy2(script_path, bak_path)
            os.replace(tmp_path, script_path)
        except Exception as exc:
            safe_print(f"[ERROR Auto-Update] {type(exc).__name__}: {exc}")
            try:
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
            except Exception:
                pass
            return {"ok": False, "updated": False, "reason": "write_failed"}

        safe_print(f"[Auto-Update] Auxiliar actualizado de v{current_version} a v{remote_ver}.")
        return {
            "ok": True,
            "updated": True,
            "previousVersion": current_version,
            "newVersion": remote_ver,
        }


def maybe_auto_update_yt_dlp(base_dir=None):
    if is_helper_busy():
        return False
    yt_path = _find_in_portable_bin("yt-dlp.exe", base_dir)
    if not yt_path or not os.path.isfile(yt_path):
        return False
    stamp_file = os.path.join(os.path.dirname(yt_path), ".last_ytdlp_update")
    now = time.time()
    try:
        if os.path.isfile(stamp_file):
            with open(stamp_file, "r", encoding="utf-8") as sf:
                last_ts = float((sf.read() or "0").strip() or "0")
            if now - last_ts < YTDLP_UPDATE_INTERVAL_SEC:
                return False
    except Exception:
        pass

    try:
        proc = subprocess.run(
            [yt_path, "-U"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=90,
            shell=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode == 0:
            with open(stamp_file, "w", encoding="utf-8") as sf:
                sf.write(str(int(now)))
            return True
    except Exception:
        pass
    return False


def _spawn_restarted_helper_and_shutdown(server, port):
    deadline = time.monotonic() + 30
    while is_helper_busy() and time.monotonic() < deadline:
        time.sleep(0.5)
    try:
        subprocess.Popen(
            [sys.executable, os.path.abspath(__file__), "--port", str(port)],
            close_fds=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except Exception as exc:
        safe_print(f"[ERROR Reinicio] {type(exc).__name__}: {exc}")
        return
    try:
        server.shutdown()
    except Exception:
        pass


def _start_auto_update_daemon(server, port):
    def worker():
        time.sleep(AUTO_UPDATE_INITIAL_DELAY_SEC)
        while True:
            try:
                if not is_helper_busy():
                    res = check_and_apply_self_update()
                    if res.get("updated"):
                        _spawn_restarted_helper_and_shutdown(server, port)
                        return
                    maybe_auto_update_yt_dlp()
            except Exception:
                pass
            time.sleep(AUTO_UPDATE_INTERVAL_SEC)

    t = threading.Thread(target=worker, daemon=True)
    t.start()
    return t


def extract_video_audio_and_lyrics(url, mode="audio"):
    global ACTIVE_EXTRACTIONS
    _cleanup_expired_media()
    clean_mode = "video" if str(mode or "audio").strip().lower() == "video" else "audio"

    ok, result = validate_video_url(url)
    if not ok:
        return 400, {"ok": False, "error": result}

    bins = find_binaries()
    yt_dlp = bins["yt_dlp"]
    ffmpeg = bins["ffmpeg"]

    if not yt_dlp:
        return 503, {
            "ok": False,
            "error": (
                "Falta instalar yt-dlp en esta computadora con Windows. "
                "Sigue la guía en herramienta-windows/INSTRUCCIONES_WINDOWS.md."
            ),
        }

    with ACTIVE_JOBS_LOCK:
        ACTIVE_EXTRACTIONS += 1
    temp_dir = tempfile.mkdtemp(prefix="musica_tio_dl_")
    keep_temp_dir = False
    try:
        output_tpl = os.path.join(temp_dir, "%(id)s.%(ext)s")
        cmd = [
            yt_dlp,
            "--no-playlist",
            "--no-warnings",
            "--ignore-errors",
            "--write-info-json",
            "--write-subs",
            "--write-auto-subs",
            "--sub-langs",
            "es.*,es,en",
            "--sub-format",
            "vtt",
            "-o",
            output_tpl,
        ]

        if clean_mode == "video":
            if ffmpeg:
                cmd.extend([
                    "--ffmpeg-location",
                    os.path.dirname(ffmpeg),
                    "-f",
                    "bestvideo[height<=720][ext=mp4][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]/best[ext=mp4]/best",
                    "--merge-output-format",
                    "mp4",
                ])
            else:
                cmd.extend([
                    "-f",
                    "best[height<=720][ext=mp4]/best[ext=mp4]/best[ext=webm]/best",
                ])
        elif ffmpeg:
            cmd.extend([
                "--ffmpeg-location",
                os.path.dirname(ffmpeg),
                "--extract-audio",
                "--audio-format",
                "mp3",
                "--audio-quality",
                "192K",
            ])
        else:
            cmd.extend([
                "-f",
                "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
            ])

        cmd.extend(["--", result])

        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=300 if clean_mode == "video" else 180,
            shell=False,
        )

        media_path_disk = _pick_video_file(temp_dir) if clean_mode == "video" else _pick_audio_file(temp_dir)
        if not media_path_disk:
            stderr_low = (proc.stderr or "").lower()
            if "sign in to confirm" in stderr_low or "not a bot" in stderr_low or "captcha" in stderr_low:
                return 422, {
                    "ok": False,
                    "error": (
                        "La plataforma pidió una verificación humana o inicio de sesión y no permite descargar este enlace automáticamente."
                    ),
                }
            if "private video" in stderr_low or "unavailable" in stderr_low:
                return 404, {
                    "ok": False,
                    "error": "Este video es privado o ya no está disponible.",
                }
            kind_label = "video" if clean_mode == "video" else "audio"
            return 502, {
                "ok": False,
                "error": (
                    f"No se pudo obtener el {kind_label} de este enlace. Verifica que el enlace sea público y que tengas buena señal de internet."
                ),
            }

        file_size = os.path.getsize(media_path_disk)
        if clean_mode == "video" and file_size > MAX_VIDEO_BYTES:
            return 413, {
                "ok": False,
                "error": "El video pesa demasiado y rebasa el límite recomendado de 150 MB para guardarlo seguro en la app.",
            }
        if clean_mode == "audio" and file_size > MAX_AUDIO_BYTES:
            return 413, {
                "ok": False,
                "error": "El audio dura demasiado y rebasa el límite recomendado de 40 MB para guardarlo seguro en la app.",
            }

        # Metadatos
        title = os.path.splitext(os.path.basename(media_path_disk))[0]
        artist = "Video Extraído"
        duration_sec = 0
        for name in os.listdir(temp_dir):
            if name.lower().endswith(".info.json"):
                try:
                    with open(os.path.join(temp_dir, name), "r", encoding="utf-8") as fh:
                        info = json.load(fh)
                    title = str(info.get("track") or info.get("title") or title).strip()
                    artist = str(
                        info.get("artist")
                        or info.get("creator")
                        or info.get("uploader")
                        or info.get("channel")
                        or artist
                    ).strip()
                    duration_sec = int(info.get("duration") or 0)
                except Exception:
                    pass
                break

        # Subtítulos / letra si el video la incluía
        lyrics = ""
        lyrics_lrc = ""
        lyrics_source = ""
        sub_path = _pick_best_subtitle_file(temp_dir)
        if sub_path:
            try:
                with open(sub_path, "r", encoding="utf-8", errors="replace") as sf:
                    raw_vtt = sf.read()
                lyrics = vtt_to_plain_lyrics(raw_vtt)
                lyrics_lrc = vtt_to_lrc(raw_vtt)
                if lyrics:
                    lyrics_source = "Subtítulos del video"
            except Exception:
                lyrics = ""
                lyrics_lrc = ""

        if clean_mode == "video":
            ext = os.path.splitext(media_path_disk)[1].lstrip(".").lower() or "mp4"
            mime = "video/webm" if ext == "webm" else "video/mp4"
            media_path = _register_pending_media(media_path_disk, temp_dir, mime)
            keep_temp_dir = True
            return 200, {
                "ok": True,
                "mode": "video",
                "mediaType": "video",
                "title": title,
                "artist": artist,
                "format": ext,
                "durationSec": duration_sec,
                "lyrics": lyrics,
                "lyricsLrc": lyrics_lrc,
                "lyricsSource": lyrics_source,
                "sizeBytes": file_size,
                "mediaPath": media_path,
            }

        with open(media_path_disk, "rb") as af:
            audio_bytes = af.read()

        ext = os.path.splitext(media_path_disk)[1].lstrip(".").lower() or "mp3"
        return 200, {
            "ok": True,
            "mode": "audio",
            "mediaType": "audio",
            "title": title,
            "artist": artist,
            "format": ext,
            "durationSec": duration_sec,
            "lyrics": lyrics,
            "lyricsLrc": lyrics_lrc,
            "lyricsSource": lyrics_source,
            "audioBase64": base64.b64encode(audio_bytes).decode("ascii"),
        }
    except subprocess.TimeoutExpired:
        return 504, {
            "ok": False,
            "error": "La descarga tardó demasiado por la conexión lenta. Intenta de nuevo cuando mejore la señal.",
        }
    except Exception as exc:
        safe_print(f"[ERROR Auxiliar] {type(exc).__name__}: {exc}")
        return 500, {
            "ok": False,
            "error": "Ocurrió un error interno al procesar el video en el Auxiliar de Windows.",
        }
    finally:
        with ACTIVE_JOBS_LOCK:
            ACTIVE_EXTRACTIONS = max(0, ACTIVE_EXTRACTIONS - 1)
        if not keep_temp_dir:
            shutil.rmtree(temp_dir, ignore_errors=True)


def _pick_best_thumbnail(entry, vid_id):
    thumbs = entry.get("thumbnails") or []
    preferred = []
    fallback = []
    for t in thumbs:
        if not isinstance(t, dict):
            continue
        url = str(t.get("url") or "").strip()
        if not (url.startswith("https://") or url.startswith("http://")):
            continue
        width = int(t.get("width") or 0)
        fallback.append(url)
        if 300 <= width <= 720:
            preferred.append((width, url))
    if preferred:
        preferred.sort(key=lambda pair: pair[0])
        return preferred[0][1]
    if fallback:
        return fallback[-1]
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", str(vid_id or "")):
        return f"https://i.ytimg.com/vi/{vid_id}/mqdefault.jpg"
    return ""


def search_youtube_videos(query, limit=12):
    q = str(query or "").strip()
    if not q:
        return 400, {
            "ok": False,
            "error": "Escribe el nombre de la canción o grupo que quieres buscar.",
        }
    if len(q) > 200 or any(ord(ch) < 32 for ch in q):
        return 400, {
            "ok": False,
            "error": "La búsqueda contiene caracteres no válidos.",
        }
    try:
        clean_limit = max(1, min(80, int(limit or 12)))
    except (TypeError, ValueError):
        clean_limit = 12

    bins = find_binaries()
    yt_dlp = bins["yt_dlp"]
    if not yt_dlp:
        return 503, {
            "ok": False,
            "error": (
                "Falta instalar yt-dlp en esta computadora con Windows. "
                "Ejecuta herramienta-windows/INSTALAR_TODO_AQUI.bat."
            ),
        }

    cmd = [
        yt_dlp,
        "--flat-playlist",
        "--dump-single-json",
        "--no-warnings",
        "--ignore-errors",
        "--",
        f"ytsearch{clean_limit}:{q}",
    ]

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=50,
            shell=False,
        )
        raw_out = (proc.stdout or "").strip()
        if not raw_out:
            return 502, {
                "ok": False,
                "error": "YouTube no devolvió resultados en este momento. Revisa tu conexión a internet.",
            }
        data = json.loads(raw_out)
        entries = data.get("entries") or []
        results = []
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            vid_id = str(entry.get("id") or "").strip()
            raw_url = str(entry.get("url") or "").strip()
            if not vid_id:
                continue
            if any(seg in raw_url.lower() for seg in ("/channel/", "/user/", "/@")):
                continue
            video_url = (
                raw_url
                if raw_url.startswith("http://") or raw_url.startswith("https://")
                else f"https://www.youtube.com/watch?v={vid_id}"
            )
            title = str(entry.get("title") or "").strip()
            if not title:
                continue
            artist = str(
                entry.get("channel")
                or entry.get("uploader")
                or entry.get("creator")
                or "YouTube"
            ).strip()
            try:
                duration_sec = int(float(entry.get("duration") or 0))
            except (TypeError, ValueError):
                duration_sec = 0
            try:
                view_count = int(entry.get("view_count") or 0)
            except (TypeError, ValueError):
                view_count = 0

            results.append({
                "videoId": vid_id,
                "title": title,
                "artist": artist,
                "durationSec": max(0, duration_sec),
                "thumbnailUrl": _pick_best_thumbnail(entry, vid_id),
                "videoUrl": video_url,
                "viewCount": max(0, view_count),
            })

        return 200, {
            "ok": True,
            "query": q,
            "results": results,
        }
    except subprocess.TimeoutExpired:
        return 504, {
            "ok": False,
            "error": "La búsqueda en YouTube tardó demasiado por la conexión lenta. Intenta de nuevo.",
        }
    except Exception as exc:
        safe_print(f"[ERROR Búsqueda] {type(exc).__name__}: {exc}")
        return 502, {
            "ok": False,
            "error": "No se pudo completar la búsqueda en YouTube. Revisa tu conexión a internet.",
        }


def make_handler_class():
    class AuxiliarHandler(http.server.BaseHTTPRequestHandler):
        def _send_cors_headers(self):
            origin = self.headers.get("Origin", "")
            if is_allowed_origin(origin):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")

        def _send_json(self, status_code, payload):
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status_code)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self):
            self.send_response(204)
            self._send_cors_headers()
            self.end_headers()

        def do_GET(self):
            path = urllib.parse.urlparse(self.path).path
            if path == "/health":
                bins = find_binaries()
                self._send_json(200, {
                    "ok": True,
                    "service": SERVICE_NAME,
                    "version": SERVICE_VERSION,
                    "supportsVideo": True,
                    "supportsSearch": True,
                    "supportsAutoUpdate": True,
                    "ytDlpAvailable": bool(bins["yt_dlp"]),
                    "ffmpegAvailable": bool(bins["ffmpeg"]),
                })
                return
            if path == "/search":
                qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                q = (qs.get("q") or [""])[0]
                limit = (qs.get("limit") or ["10"])[0]
                status_code, payload = search_youtube_videos(q, limit)
                self._send_json(status_code, payload)
                return
            if path.startswith("/media/"):
                token = path[len("/media/"):]
                if not re.fullmatch(r"[A-Za-z0-9_-]{16,64}", token):
                    self._send_json(404, {"ok": False, "error": "Archivo no encontrado."})
                    return
                _cleanup_expired_media()
                with PENDING_MEDIA_LOCK:
                    entry = PENDING_MEDIA_FILES.pop(token, None)
                if not entry or not os.path.isfile(entry["file_path"]):
                    if entry:
                        shutil.rmtree(entry["temp_dir"], ignore_errors=True)
                    self._send_json(404, {"ok": False, "error": "El archivo temporal expiró o ya fue descargado."})
                    return
                try:
                    file_size = os.path.getsize(entry["file_path"])
                    self.send_response(200)
                    self._send_cors_headers()
                    self.send_header("Content-Type", entry["mime_type"])
                    self.send_header("Content-Length", str(file_size))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    with open(entry["file_path"], "rb") as fh:
                        while True:
                            chunk = fh.read(MEDIA_STREAM_CHUNK_BYTES)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                finally:
                    shutil.rmtree(entry["temp_dir"], ignore_errors=True)
                return
            self._send_json(404, {"ok": False, "error": "Ruta no encontrada."})

        def do_POST(self):
            path = urllib.parse.urlparse(self.path).path
            if path == "/check-update":
                try:
                    content_len = int(self.headers.get("Content-Length", "0"))
                    if content_len > 0 and content_len <= 16384:
                        self.rfile.read(content_len)
                except Exception:
                    pass
                if is_helper_busy():
                    self._send_json(200, {"ok": True, "updated": False, "deferred": True})
                    return
                res = check_and_apply_self_update()
                self._send_json(200, res)
                if res.get("updated"):
                    srv = self.server
                    port = srv.server_address[1]
                    threading.Thread(
                        target=lambda: (time.sleep(0.25), _spawn_restarted_helper_and_shutdown(srv, port)),
                        daemon=True,
                    ).start()
                return

            if path not in ("/extract", "/search"):
                self._send_json(404, {"ok": False, "error": "Ruta no encontrada."})
                return

            try:
                content_len = int(self.headers.get("Content-Length", "0"))
                if content_len <= 0 or content_len > 16384:
                    raise ValueError("Invalid body size")
                body = self.rfile.read(content_len).decode("utf-8", errors="replace")
                data = json.loads(body)
            except Exception:
                self._send_json(400, {"ok": False, "error": "La solicitud enviada no es válida."})
                return

            if path == "/search":
                status_code, payload = search_youtube_videos(
                    data.get("query", ""),
                    limit=data.get("limit", 10),
                )
                self._send_json(status_code, payload)
                return

            status_code, payload = extract_video_audio_and_lyrics(
                data.get("url", ""),
                mode=data.get("mode", "audio"),
            )
            self._send_json(status_code, payload)

        def log_message(self, fmt, *args):
            pass

    return AuxiliarHandler


def create_server(host=DEFAULT_HOST, port=DEFAULT_PORT):
    return http.server.ThreadingHTTPServer((host, port), make_handler_class())


def main():
    parser = argparse.ArgumentParser(description="Auxiliar local seguro para Junior Sound")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--no-auto-update", action="store_true")
    args = parser.parse_args()

    bins = find_binaries()
    safe_print(f"Auxiliar Junior Sound v{SERVICE_VERSION} listo en http://{DEFAULT_HOST}:{args.port}")
    safe_print(f" - yt-dlp disponible: {'SI' if bins['yt_dlp'] else 'NO (ejecuta INSTALAR_TODO_AQUI.bat)'}")
    safe_print(f" - ffmpeg disponible: {'SI' if bins['ffmpeg'] else 'NO (usará audio directo m4a/webm)'}")
    safe_print(" - Auto-actualización por internet: ACTIVA (revisa cada 30 min)")
    safe_print("Deja esta ventana abierta (o usa INSTALAR_TODO_AQUI.bat para iniciarlo oculto con Windows).")

    server = None
    last_err = None
    for _attempt in range(15):
        try:
            server = create_server(host=DEFAULT_HOST, port=args.port)
            break
        except OSError as exc:
            last_err = exc
            time.sleep(0.4)
    if server is None:
        safe_print(f"[ERROR] No se pudo abrir el puerto {args.port}: {last_err}")
        return

    if not args.no_auto_update:
        _start_auto_update_daemon(server, args.port)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        safe_print("\nAuxiliar detenido.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
