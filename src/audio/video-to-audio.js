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
    return { online: false, ytDlpAvailable: false, ffmpegAvailable: false };
  }

  const base = normalizeHelperUrl(helperUrl);
  const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = abortCtrl ? setTimeout(() => abortCtrl.abort(), timeoutMs) : null;

  try {
    const resp = await fetchImpl(`${base}/health`, abortCtrl ? { signal: abortCtrl.signal } : undefined);
    if (!resp.ok) return { online: false, ytDlpAvailable: false, ffmpegAvailable: false };
    const data = await resp.json();
    return {
      online: Boolean(data?.ok),
      ytDlpAvailable: Boolean(data?.ytDlpAvailable),
      ffmpegAvailable: Boolean(data?.ffmpegAvailable),
      version: String(data?.version || ''),
    };
  } catch {
    return { online: false, ytDlpAvailable: false, ffmpegAvailable: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function extractSongViaLocalHelper({
  url,
  customTitle = '',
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

  const base = normalizeHelperUrl(helperUrl);
  if (typeof onProgress === 'function') {
    onProgress({ phase: 'Extrayendo audio y letra con el Auxiliar de Windows...', percent: 25 });
  }

  let helperData;
  try {
    const resp = await fetchImpl(`${base}/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: targetUrl }),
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

  if (typeof onProgress === 'function') {
    onProgress({ phase: 'Revisando que el audio esté libre de virus...', percent: 70 });
  }

  let audioBytes;
  try {
    audioBytes = base64ToUint8Array(helperData.audioBase64);
  } catch {
    return {
      ok: false,
      status: 'decode_error',
      userMessage: 'No se pudo reconstruir el audio enviado por el Auxiliar de Windows.',
    };
  }

  const title = String(customTitle || helperData.title || 'Canción desde Video').trim();
  const artist = String(helperData.artist || 'Video Extraído').trim();
  const ext = String(helperData.format || 'mp3').toLowerCase();

  const verdict = await scanAndSanitizeAudio({
    fileName: `${title}.${ext}`.replace(/[\\/]/g, '_'),
    bytes: audioBytes,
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

  if (!lyricsLrc) {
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
      source: 'video_helper',
    });
  } catch {
    return {
      ok: false,
      status: 'storage_full',
      userMessage: 'No se pudo guardar la canción porque el disco de tu computadora ya no tiene espacio libre.',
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

  return {
    ok: true,
    status: verdict.status,
    song: saveRes.song,
    userMessage: lyricsNote
      ? `"${saveRes.song.title}" guardada (${lyricsNote}) y revisada contra virus.`
      : `"${saveRes.song.title}" revisada contra virus y guardada. Sin letra automática disponible.`,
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
