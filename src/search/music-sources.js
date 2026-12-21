import { scanAndSanitizeAudio } from '../security/scanner.js';
import { inferGenreFromText } from '../usb/usb-transfer.js';

export const QUICK_GENRE_PRESETS = [
  { id: 'familia', label: '⭐ Enviadas por la Familia', query: '__FAMILIA__' },
  { id: 'banda', label: '🎺 Banda Sinaloense', query: 'banda sinaloense' },
  { id: 'tamborazo', label: '🥁 Tamborazo', query: 'tamborazo banda' },
  { id: 'norteno', label: '🪗 Norteñas', query: 'musica nortena' },
  { id: 'cumbia', label: '💃 Cumbias para Bailar', query: 'cumbia sonora' },
  { id: 'corridos', label: '🤠 Corridos y Rancheras', query: 'corridos banda' },
];

const DANGEROUS_CONTENT_TYPES = [
  'text/html',
  'application/x-msdownload',
  'application/x-dosexec',
  'application/x-executable',
  'application/javascript',
  'text/javascript',
];

function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function parseDurationToSeconds(val) {
  if (!val) return 0;
  if (typeof val === 'number') return Math.round(val);
  const str = String(val).trim();
  if (/^\d+(\.\d+)?$/.test(str)) {
    return Math.round( parseFloat(str) );
  }
  const parts = str.split(':').map((n) => parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function encodeArchivePath(fileName) {
  return String(fileName || '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function cleanDisplayTitle(rawName) {
  return String(rawName || '')
    .split('/')
    .pop()
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/^[\d]{1,3}[\s._-]+/, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function searchFamilyCatalog(query, fetchImpl) {
  const catalogUrl = new URL('../../catalogo-familiar.json', import.meta.url).href;
  const resp = await fetchImpl(catalogUrl, { cache: 'no-cache' });
  if (!resp.ok) return [];
  const data = await resp.json();
  const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
  const normQ = normalizeText(query);

  return tracks
    .filter((t) => {
      if (!t?.downloadUrl) return false;
      if (!normQ || query === '__FAMILIA__') return true;
      const hay = normalizeText(`${t.title} ${t.artist} ${t.genre}`);
      return hay.includes(normQ);
    })
    .map((t, idx) => ({
      id: t.id || `fam_${idx}`,
      title: t.title || 'Canción Familiar',
      artist: t.artist || 'Catálogo Familiar',
      genre: t.genre || inferGenreFromText(`${t.title} ${t.artist}`),
      durationSec: Number(t.durationSec) || 0,
      downloadUrl: t.downloadUrl,
      sourceLabel: 'Enviadas por la Familia',
      format: (t.format || 'mp3').toLowerCase(),
    }));
}

async function searchInternetArchive(query, fetchImpl) {
  if (!query || query === '__FAMILIA__') return [];
  const qExpr = `(${query}) AND mediatype:(audio)`;
  const searchUrl =
    `https://archive.org/advancedsearch.php?q=${encodeURIComponent(qExpr)}` +
    '&fl[]=identifier&fl[]=title&fl[]=creator&rows=6&page=1&output=json';

  const resp = await fetchImpl(searchUrl);
  if (!resp.ok) return [];
  const data = await resp.json();
  const docs = Array.isArray(data?.response?.docs) ? data.response.docs : [];

  const metaResponses = await Promise.allSettled(
    docs.slice(0, 6).map(async (doc) => {
      const metaUrl = `https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`;
      const r = await fetchImpl(metaUrl);
      if (!r.ok) return [];
      const meta = await r.json();
      const files = Array.isArray(meta?.files) ? meta.files : [];

      const seenStems = new Set();
      const extracted = [];

      // Priorizar archivos MP3 originales sobre derivados _64kb
      const audioFiles = files.filter((f) => {
        const name = String(f?.name || '').toLowerCase();
        if (!name.endsWith('.mp3') && !name.endsWith('.ogg') && !name.endsWith('.flac')) return false;
        if (name.includes('sample') || name.endsWith('.m3u')) return false;
        return true;
      }).sort((a, b) => {
        const a64 = String(a.name).includes('_64kb') ? 1 : 0;
        const b64 = String(b.name).includes('_64kb') ? 1 : 0;
        return a64 - b64;
      });

      for (const file of audioFiles) {
        if (extracted.length >= 6) break;
        const stem = String(file.name).replace(/_64kb\.mp3$/i, '').replace(/\.[a-z0-9]+$/i, '').toLowerCase();
        if (seenStems.has(stem)) continue;
        seenStems.add(stem);

        const ext = String(file.name).split('.').pop().toLowerCase();
        const title = (file.title && String(file.title).trim()) || cleanDisplayTitle(file.name) || doc.title || 'Canción';
        const creatorRaw = file.creator || doc.creator || doc.title || 'Archivo Abierto';
        const artist = Array.isArray(creatorRaw) ? creatorRaw[0] : String(creatorRaw);

        extracted.push({
          id: `ia_${doc.identifier}_${extracted.length}`,
          title,
          artist,
          genre: inferGenreFromText(`${query} ${title} ${artist}`),
          durationSec: parseDurationToSeconds(file.length),
          downloadUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeArchivePath(file.name)}`,
          sourceLabel: 'Biblioteca Abierta',
          format: ext,
        });
      }
      return extracted;
    })
  );

  const items = [];
  for (const res of metaResponses) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      items.push(...res.value);
    }
  }
  return items;
}

async function searchAudius(query, fetchImpl) {
  if (!query || query === '__FAMILIA__') return [];
  const hostsResp = await fetchImpl('https://api.audius.co');
  if (!hostsResp.ok) return [];
  const hostsJson = await hostsResp.json();
  const hosts = Array.isArray(hostsJson?.data) ? hostsJson.data : [];
  if (hosts.length === 0) return [];

  const host = hosts[0].replace(/\/$/, '');
  const url = `${host}/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=MusicaTioSonidero`;
  const resp = await fetchImpl(url);
  if (!resp.ok) return [];
  const json = await resp.json();
  const list = Array.isArray(json?.data) ? json.data : [];

  return list.slice(0, 10).map((track) => ({
    id: `audius_${track.id}`,
    title: track.title || 'Pista Libre',
    artist: track.user?.name || 'Artista Independiente',
    genre: inferGenreFromText(`${query} ${track.genre || ''} ${track.title || ''}`),
    durationSec: Number(track.duration) || 0,
    downloadUrl: `${host}/v1/tracks/${encodeURIComponent(track.id)}/stream?app_name=MusicaTioSonidero`,
    sourceLabel: 'Red Musical Abierta',
    format: 'mp3',
  }));
}

export function buildDirectUrlSongItem(rawUrl, customTitle = '') {
  const cleanUrl = String(rawUrl || '').trim();
  const urlPath = cleanUrl.split('?')[0];
  const extMatch = urlPath.match(/\.(mp3|wav|ogg|flac|m4a)$/i);
  const format = extMatch ? extMatch[1].toLowerCase() : 'mp3';
  const guessedTitle = customTitle.trim() || cleanDisplayTitle(decodeURIComponent(urlPath)) || 'Canción desde Enlace';

  return {
    id: `direct_${Date.now()}`,
    title: guessedTitle,
    artist: 'Descarga Directa',
    genre: inferGenreFromText(guessedTitle),
    durationSec: 0,
    downloadUrl: cleanUrl,
    sourceLabel: 'Enlace Directo',
    format,
  };
}

export async function searchAllSources({
  query,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  includeFamilyCatalog = true,
}) {
  const q = String(query || '').trim();
  const warnings = [];
  if (!fetchImpl) {
    return { results: [], warnings: ['No hay servicio de conexión disponible en este navegador.'] };
  }

  const tasks = [];
  if (includeFamilyCatalog) {
    tasks.push(searchFamilyCatalog(q, fetchImpl));
  }
  if (q && q !== '__FAMILIA__') {
    tasks.push(searchInternetArchive(q, fetchImpl));
    tasks.push(searchAudius(q, fetchImpl));
  }

  const settled = await Promise.allSettled(tasks);
  const results = [];
  let failedCount = 0;

  for (const s of settled) {
    if (s.status === 'fulfilled' && Array.isArray(s.value)) {
      results.push(...s.value);
    } else if (s.status === 'rejected') {
      failedCount += 1;
    }
  }

  if (results.length === 0 && failedCount > 0) {
    warnings.push('La conexión a internet está muy débil o sin señal en este momento. Intenta de nuevo cuando mejore la señal.');
  }

  return { results, warnings };
}

async function readResponseBytesWithProgress(response, onProgress, bumpTimer = null) {
  const totalBytes = Number(response.headers?.get?.('Content-Length')) || 0;
  const hasContentEncoding = Boolean(response.headers?.get?.('Content-Encoding'));

  if (!response.body || typeof response.body.getReader !== 'function') {
    const buf = await response.arrayBuffer();
    if (bumpTimer) bumpTimer();
    const u8 = new Uint8Array(buf);
    if (totalBytes > 0 && !hasContentEncoding && u8.byteLength < totalBytes) {
      throw new Error('INCOMPLETE_STREAM');
    }
    if (typeof onProgress === 'function') {
      onProgress({ phase: 'Descarga recibida', percent: 100, receivedBytes: u8.byteLength });
    }
    return u8;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let receivedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (bumpTimer) bumpTimer();
    if (done) break;
    if (value) {
      chunks.push(value);
      receivedBytes += value.byteLength;
      if (typeof onProgress === 'function') {
        const percent = totalBytes > 0
          ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100))
          : 50;
        onProgress({
          phase: 'Descargando canción...',
          percent,
          receivedBytes,
        });
      }
    }
  }

  if (totalBytes > 0 && !hasContentEncoding && receivedBytes < totalBytes) {
    throw new Error('INCOMPLETE_STREAM');
  }

  const merged = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export async function downloadAndVerifySong({
  item,
  db,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  blockedHashes = null,
  onlineHashChecker = null,
  decodeValidator = null,
  maxRetries = 3,
  retryDelayMs = 800,
  attemptTimeoutMs = 25000,
  onProgress = null,
}) {
  const url = String(item?.downloadUrl || '').trim();
  if (!url || (!url.startsWith('https://') && !url.startsWith('http://') && !url.startsWith('./'))) {
    return {
      ok: false,
      status: 'invalid_url',
      userMessage: 'El enlace de la canción no es válido.',
    };
  }

  let response = null;
  let downloadedBytes = null;

  for (let attempt = 1; attempt <= Math.max(1, maxRetries); attempt++) {
    const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timerId = null;
    const bumpTimer = () => {
      if (!abortCtrl) return;
      clearTimeout(timerId);
      timerId = setTimeout(() => abortCtrl.abort(), attemptTimeoutMs);
    };

    try {
      if (typeof onProgress === 'function') {
        onProgress({
          phase: attempt === 1
            ? 'Conectando para descargar...'
            : `Señal lenta: reintentando descarga (intento ${attempt} de ${maxRetries})...`,
          percent: 5,
          receivedBytes: 0,
        });
      }

      bumpTimer();
      response = await fetchImpl(url, abortCtrl ? { signal: abortCtrl.signal } : undefined);
      bumpTimer();
      if (!response.ok) {
        throw new Error(`HTTP_${response.status}`);
      }

      const contentType = String(response.headers?.get?.('Content-Type') || '').toLowerCase();
      if (DANGEROUS_CONTENT_TYPES.some((bad) => contentType.includes(bad))) {
        clearTimeout(timerId);
        return {
          ok: false,
          status: 'blocked',
          userMessage: 'Bloqueado por seguridad: el sitio intentó enviar una página o programa en vez de música.',
        };
      }

      downloadedBytes = await readResponseBytesWithProgress(response, onProgress, bumpTimer);
      clearTimeout(timerId);
      break;
    } catch {
      clearTimeout(timerId);
      downloadedBytes = null;
      if (attempt < maxRetries) {
        await sleep(retryDelayMs * attempt);
      }
    }
  }

  if (!downloadedBytes) {
    return {
      ok: false,
      status: 'network_error',
      userMessage: 'No se pudo completar la descarga porque la conexión a internet está muy lenta o se cortó. Intenta de nuevo en un momento.',
    };
  }

  if (typeof onProgress === 'function') {
    onProgress({
      phase: 'Revisando que no tenga virus...',
      percent: 99,
      receivedBytes: downloadedBytes.byteLength,
    });
  }

  const ext = String(item?.format || 'mp3').toLowerCase();
  const safeCheckName = `${item?.title || 'Cancion'}.${ext}`.replace(/[\\/]/g, '_');

  const verdict = await scanAndSanitizeAudio({
    fileName: safeCheckName,
    bytes: downloadedBytes,
    isOnline: true,
    blockedHashes,
    onlineHashChecker,
    decodeValidator,
  });

  if (verdict.status === 'blocked') {
    return {
      ok: false,
      status: 'blocked',
      userMessage: verdict.userMessage,
    };
  }

  let saveRes;
  try {
    saveRes = await db.addSong({
      title: item?.title || 'Canción Descargada',
      artist: item?.artist || 'Descarga Gratuita',
      genre: item?.genre || inferGenreFromText(`${item?.title} ${item?.artist}`),
      format: verdict.format,
      bytes: verdict.cleanBytes,
      sha256: verdict.sha256,
      durationSec: Number(item?.durationSec) || 0,
      source: 'download',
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
      userMessage: `"${saveRes.song.title}" ya estaba guardada en tu computadora, lista para tocar sin internet.`,
    };
  }

  return {
    ok: true,
    status: verdict.status,
    song: saveRes.song,
    userMessage: verdict.status === 'sanitized'
      ? `"${saveRes.song.title}" se limpió de datos extraños y ya quedó guardada para tocar sin internet.`
      : `"${saveRes.song.title}" revisada contra virus y guardada para tocar sin internet.`,
  };
}
