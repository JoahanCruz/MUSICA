import { scanAndSanitizeAudio } from '../security/scanner.js';
import { inferGenreFromText } from '../usb/usb-transfer.js';
import { fetchLyricsFromLrclib } from '../search/lyrics-finder.js';

export const DEFAULT_LOCAL_HELPER_URL = 'http://127.0.0.1:47821';

const VIDEO_PLATFORM_HOST_RE = /(?:^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|tiktok\.com|facebook\.com|fb\.watch|instagram\.com|vimeo\.com|dailymotion\.com)$/i;
const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)(?:[?#].*)?$/i;

export function isVideoPlatformUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    return VIDEO_PLATFORM_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function isDirectVideoUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || isVideoPlatformUrl(s)) return false;
  return /^https?:\/\//i.test(s) && DIRECT_VIDEO_EXT_RE.test(s);
}

export function audioBufferToWavBytes(audioBuffer) {
  const numChannels = Math.min(2, Math.max(1, audioBuffer.numberOfChannels || 1));
  const sampleRate = Math.round(audioBuffer.sampleRate || 44100);
  const length = audioBuffer.length || 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  function writeAscii(offset, text) {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  }

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i] || 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

function base64ToUint8Array(base64Str) {
  const binary = atob(String(base64Str || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function normalizeHelperUrl(rawUrl) {
  return String(rawUrl || DEFAULT_LOCAL_HELPER_URL).trim().replace(/\/+$/, '');
}

export async function checkLocalHelperHealth({
  helperUrl = DEFAULT_LOCAL_HELPER_URL,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  timeoutMs = 2500,
} = {}) {
  if (!fetchImpl) {
    return { online: false, ytDlpAvailable: false, ffmpegAvailable: false, supportsVideo: false, supportsSearch: false, supportsAutoUpdate: false };
  }

  const base = normalizeHelperUrl(helperUrl);
  const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = abortCtrl ? setTimeout(() => abortCtrl.abort(), timeoutMs) : null;

  try {
    const resp = await fetchImpl(`${base}/health`, abortCtrl ? { signal: abortCtrl.signal } : undefined);
    if (!resp.ok) return { online: false, ytDlpAvailable: false, ffmpegAvailable: false, supportsVideo: false, supportsSearch: false, supportsAutoUpdate: false };
    const data = await resp.json();
    return {
      online: Boolean(data?.ok),
      ytDlpAvailable: Boolean(data?.ytDlpAvailable),
      ffmpegAvailable: Boolean(data?.ffmpegAvailable),
      supportsVideo: Boolean(data?.supportsVideo),
      supportsSearch: Boolean(data?.supportsSearch),
      supportsAutoUpdate: Boolean(data?.supportsAutoUpdate),
      version: String(data?.version || ''),
    };
  } catch {
    return { online: false, ytDlpAvailable: false, ffmpegAvailable: false, supportsVideo: false, supportsSearch: false, supportsAutoUpdate: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function triggerHelperSelfUpdate({
  helperUrl = DEFAULT_LOCAL_HELPER_URL,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  timeoutMs = 25000,
} = {}) {
  if (!fetchImpl) return { ok: false, updated: false };
  const base = normalizeHelperUrl(helperUrl);
  const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = abortCtrl ? setTimeout(() => abortCtrl.abort(), timeoutMs) : null;
  try {
    const resp = await fetchImpl(`${base}/check-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      ...(abortCtrl ? { signal: abortCtrl.signal } : {}),
    });
    if (!resp.ok) return { ok: false, updated: false };
    return await resp.json();
  } catch {
    return { ok: false, updated: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function searchYoutubeViaLocalHelper({
  query,
  limit = 10,
  helperUrl = DEFAULT_LOCAL_HELPER_URL,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  timeoutMs = 38000,
} = {}) {
  const q = String(query || '').trim();
  if (!q) {
    return {
      ok: false,
      status: 'empty_query',
      results: [],
      userMessage: 'Escribe el nombre de la canción o grupo para buscar en YouTube.',
    };
  }

  if (!fetchImpl) {
    return {
      ok: false,
      status: 'helper_offline',
      results: [],
      userMessage: 'No se pudo conectar con el Auxiliar de Windows.',
    };
  }

  const base = normalizeHelperUrl(helperUrl);
  const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = abortCtrl ? setTimeout(() => abortCtrl.abort(), timeoutMs) : null;

  try {
    const resp = await fetchImpl(`${base}/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: q, limit }),
      ...(abortCtrl ? { signal: abortCtrl.signal } : {}),
    });

    if (resp.status === 404) {
      return {
        ok: false,
        status: 'helper_outdated',
        results: [],
        userMessage:
          'Tu Auxiliar de Windows está en una versión anterior. Cierra la ventana del Auxiliar y vuelve a abrir "herramienta-windows/iniciar_auxiliar.bat" (o copia la carpeta actualizada) para activar el buscador directo de YouTube.',
      };
    }

    const json = await resp.json().catch(() => null);
    if (!resp.ok || !json?.ok) {
      return {
        ok: false,
        status: 'helper_error',
        results: [],
        userMessage: json?.error || 'No se pudo buscar en YouTube en este momento.',
      };
    }

    const rawList = Array.isArray(json.results) ? json.results : [];
    const results = rawList.map((r, idx) => ({
      id: `yt_${r?.videoId || idx}`,
      videoId: String(r?.videoId || ''),
      title: String(r?.title || 'Video de YouTube'),
      artist: String(r?.artist || 'YouTube'),
      durationSec: Number(r?.durationSec) || 0,
      thumbnailUrl: String(r?.thumbnailUrl || ''),
      videoUrl: String(r?.videoUrl || ''),
      viewCount: Number(r?.viewCount) || 0,
      source: 'youtube',
    }));

    return { ok: true, status: 'ok', results, userMessage: '' };
  } catch {
    return {
      ok: false,
      status: 'helper_offline',
      results: [],
      userMessage:
        'Para buscar directamente en YouTube con miniaturas, enciende el Auxiliar de Windows ("herramienta-windows/iniciar_auxiliar.bat").',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function extractSongViaLocalHelper({
  url,
  customTitle = '',
  mode = 'audio',
  helperUrl = DEFAULT_LOCAL_HELPER_URL,
  db,
  blockedHashes = null,
  onlineHashChecker = null,
  decodeValidator = null,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  onProgress = null,
}) {
  const targetUrl = String(url || '').trim();
  if (!targetUrl) {
    return { ok: false, status: 'invalid_url', userMessage: 'Pega primero el enlace de video.' };
  }

  const cleanMode = mode === 'video' ? 'video' : 'audio';
  const base = normalizeHelperUrl(helperUrl);
  if (typeof onProgress === 'function') {
    onProgress({
      phase: cleanMode === 'video'
        ? 'Bajando video completo (MP4) con el Auxiliar de Windows...'
        : 'Extrayendo audio y letra con el Auxiliar de Windows...',
      percent: 25,
    });
  }

  let helperData;
  try {
    const resp = await fetchImpl(`${base}/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: targetUrl, mode: cleanMode }),
    });

    const json = await resp.json().catch(() => null);
    if (!resp.ok || !json?.ok) {
      return {
        ok: false,
        status: 'helper_error',
        userMessage: json?.error || 'El Auxiliar de Windows no pudo extraer este enlace.',
      };
    }
    helperData = json;
  } catch {
    return {
      ok: false,
      status: 'helper_offline',
      userMessage:
        'El Auxiliar de Windows está apagado. Abre "herramienta-windows/iniciar_auxiliar.bat" (o instala el inicio automático una sola vez) para extraer enlaces de YouTube.',
    };
  }

  const returnedExt = String(helperData.format || (cleanMode === 'video' ? 'mp4' : 'mp3')).toLowerCase();
  if (
    cleanMode === 'video' &&
    !helperData.mediaPath &&
    returnedExt !== 'mp4' &&
    returnedExt !== 'webm'
  ) {
    return {
      ok: false,
      status: 'helper_outdated',
      userMessage:
        'Tu Auxiliar de Windows todavía está en una versión anterior que solo saca audio. Cierra la ventana del Auxiliar (o reinicia la compu) y vuelve a abrir "herramienta-windows/iniciar_auxiliar.bat" para descargar videos completos.',
    };
  }

  let mediaBytes;
  if (helperData.mediaPath) {
    if (typeof onProgress === 'function') {
      onProgress({ phase: 'Descargando video completo del Auxiliar de Windows...', percent: 55 });
    }
    try {
      const mediaResp = await fetchImpl(`${base}${helperData.mediaPath}`);
      if (!mediaResp.ok) throw new Error('MEDIA_FETCH_FAILED');
      mediaBytes = new Uint8Array(await mediaResp.arrayBuffer());
    } catch {
      return {
        ok: false,
        status: 'helper_error',
        userMessage: 'No se pudo recibir el video completo desde el Auxiliar de Windows.',
      };
    }
  } else {
    try {
      mediaBytes = base64ToUint8Array(helperData.audioBase64);
    } catch {
      return {
        ok: false,
        status: 'decode_error',
        userMessage: 'No se pudo reconstruir el audio enviado por el Auxiliar de Windows.',
      };
    }
  }

  if (typeof onProgress === 'function') {
    onProgress({
      phase: cleanMode === 'video'
        ? 'Revisando que el video esté libre de virus...'
        : 'Revisando que el audio esté libre de virus...',
      percent: 72,
    });
  }

  const title = String(customTitle || helperData.title || (cleanMode === 'video' ? 'Video Karaoke' : 'Canción desde Video')).trim();
  const artist = String(helperData.artist || 'Video Extraído').trim();
  const ext = returnedExt;

  const verdict = await scanAndSanitizeAudio({
    fileName: `${title}.${ext}`.replace(/[\\/]/g, '_'),
    bytes: mediaBytes,
    isOnline: true,
    blockedHashes,
    onlineHashChecker,
    decodeValidator,
  });

  if (verdict.status === 'blocked') {
    return { ok: false, status: 'blocked', userMessage: verdict.userMessage };
  }

  let lyrics = String(helperData.lyrics || '').trim();
  let lyricsLrc = String(helperData.lyricsLrc || '').trim();
  let lyricsNote = lyricsLrc
    ? 'con letra sincronizada del video'
    : (lyrics ? 'con letra del video' : '');

  if (cleanMode !== 'video' && !lyricsLrc) {
    if (typeof onProgress === 'function') {
      onProgress({ phase: 'Buscando la letra sincronizada para Karaoke...', percent: 88 });
    }
    const foundLyrics = await fetchLyricsFromLrclib({ title, artist, fetchImpl });
    if (foundLyrics.ok) {
      if (foundLyrics.syncedLyrics) {
        lyricsLrc = foundLyrics.syncedLyrics;
        lyrics = foundLyrics.lyrics;
        lyricsNote = 'con letra sincronizada';
      } else if (!lyrics) {
        lyrics = foundLyrics.lyrics;
        lyricsNote = 'con letra encontrada automáticamente';
      }
    }
  }

  let saveRes;
  try {
    saveRes = await db.addSong({
      title,
      artist,
      genre: inferGenreFromText(`${title} ${artist}`),
      format: verdict.format,
      bytes: verdict.cleanBytes,
      sha256: verdict.sha256,
      durationSec: Number(helperData.durationSec) || 0,
      lyrics,
      lyricsLrc,
      source: cleanMode === 'video' ? 'video_helper_full' : 'video_helper',
    });
  } catch {
    return {
      ok: false,
      status: 'storage_full',
      userMessage: 'No se pudo guardar el archivo porque el disco de tu computadora ya no tiene espacio libre.',
    };
  }

  if (saveRes.duplicate) {
    return {
      ok: true,
      status: 'duplicate',
      song: saveRes.song,
      userMessage: `"${saveRes.song.title}" ya estaba guardada en tu biblioteca.`,
    };
  }

  const isSavedVideo = verdict.format === 'mp4' || verdict.format === 'webm';
  return {
    ok: true,
    status: verdict.status,
    song: saveRes.song,
    userMessage: isSavedVideo
      ? `Video Karaoke "${saveRes.song.title}" guardado y revisado contra virus. ¡Listo para ver en pantalla o pasar a USB!`
      : (lyricsNote
        ? `"${saveRes.song.title}" guardada (${lyricsNote}) y revisada contra virus.`
        : `"${saveRes.song.title}" revisada contra virus y guardada. Sin letra automática disponible.`),
  };
}

export async function extractAudioFromVideoBytes({
  videoBytes,
  fileName,
  customTitle = '',
  db,
  blockedHashes = null,
  onlineHashChecker = null,
  onProgress = null,
}) {
  const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioCtx) {
    return {
      ok: false,
      status: 'unsupported',
      userMessage: 'Este navegador no permite extraer audio de videos locales.',
    };
  }

  if (typeof onProgress === 'function') {
    onProgress({ phase: 'Extrayendo la pista de audio del video...', percent: 45 });
  }

  const ctx = new AudioCtx();
  let decoded;
  try {
    const copy = videoBytes.slice().buffer;
    decoded = await ctx.decodeAudioData(copy);
  } catch {
    return {
      ok: false,
      status: 'decode_error',
      userMessage: 'No se pudo sacar el sonido de este video (formato no compatible o archivo dañado).',
    };
  } finally {
    try {
      await ctx.close();
    } catch {
      // Ignorado
    }
  }

  const wavBytes = audioBufferToWavBytes(decoded);
  const guessedTitle = String(
    customTitle || String(fileName || 'Audio de Video').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_/g, ' ')
  ).trim();

  if (typeof onProgress === 'function') {
    onProgress({ phase: 'Revisando que el audio esté libre de virus...', percent: 80 });
  }

  const verdict = await scanAndSanitizeAudio({
    fileName: `${guessedTitle}.wav`.replace(/[\\/]/g, '_'),
    bytes: wavBytes,
    isOnline: Boolean(globalThis.navigator?.onLine),
    blockedHashes,
    onlineHashChecker,
  });

  if (verdict.status === 'blocked') {
    return { ok: false, status: 'blocked', userMessage: verdict.userMessage };
  }

  let lyrics = '';
  let lyricsLrc = '';
  if (globalThis.navigator?.onLine) {
    const found = await fetchLyricsFromLrclib({ title: guessedTitle });
    if (found.ok) {
      lyrics = found.lyrics;
      lyricsLrc = found.syncedLyrics || '';
    }
  }

  let saveRes;
  try {
    saveRes = await db.addSong({
      title: guessedTitle,
      artist: 'Video Local / Enlace Directo',
      genre: inferGenreFromText(guessedTitle),
      format: 'wav',
      bytes: verdict.cleanBytes,
      sha256: verdict.sha256,
      durationSec: Math.round(decoded.duration || 0),
      lyrics,
      lyricsLrc,
      source: 'video_local',
    });
  } catch {
    return {
      ok: false,
      status: 'storage_full',
      userMessage: 'No se pudo guardar el audio porque el disco de tu computadora ya no tiene espacio libre.',
    };
  }

  return {
    ok: true,
    status: saveRes.duplicate ? 'duplicate' : verdict.status,
    song: saveRes.song,
    userMessage: saveRes.duplicate
      ? `"${saveRes.song.title}" ya estaba guardada en tu biblioteca.`
      : `"${saveRes.song.title}" extraída del video, revisada contra virus y guardada.`,
  };
}

export async function saveFullVideoBytes({
  videoBytes,
  fileName,
  customTitle = '',
  db,
  blockedHashes = null,
  onlineHashChecker = null,
  decodeValidator = null,
  onProgress = null,
}) {
  if (typeof onProgress === 'function') {
    onProgress({ phase: 'Revisando que el video esté libre de virus...', percent: 65 });
  }

  const rawName = String(fileName || 'video_karaoke.mp4').trim();
  const extMatch = rawName.match(/\.(mp4|webm|m4v)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
  const guessedTitle = String(
    customTitle || rawName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_/g, ' ')
  ).trim() || 'Video Karaoke';

  const verdict = await scanAndSanitizeAudio({
    fileName: `${guessedTitle}.${ext}`.replace(/[\\/]/g, '_'),
    bytes: videoBytes,
    isOnline: Boolean(globalThis.navigator?.onLine),
    blockedHashes,
    onlineHashChecker,
    decodeValidator,
  });

  if (verdict.status === 'blocked') {
    return { ok: false, status: 'blocked', userMessage: verdict.userMessage };
  }

  let saveRes;
  try {
    saveRes = await db.addSong({
      title: guessedTitle,
      artist: 'Video Karaoke',
      genre: inferGenreFromText(guessedTitle),
      format: verdict.format,
      bytes: verdict.cleanBytes,
      sha256: verdict.sha256,
      durationSec: 0,
      lyrics: '',
      lyricsLrc: '',
      source: 'video_file',
    });
  } catch {
    return {
      ok: false,
      status: 'storage_full',
      userMessage: 'No se pudo guardar el video porque el disco de tu computadora ya no tiene espacio libre.',
    };
  }

  return {
    ok: true,
    status: saveRes.duplicate ? 'duplicate' : verdict.status,
    song: saveRes.song,
    userMessage: saveRes.duplicate
      ? `El video "${saveRes.song.title}" ya estaba guardado en tu biblioteca.`
      : `Video Karaoke "${saveRes.song.title}" revisado contra virus y guardado completo.`,
  };
}
