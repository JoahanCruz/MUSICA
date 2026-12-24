import {
  scanAndSanitizeAudio,
  isSuspiciousUsbSidecarFile,
} from '../security/scanner.js';

const IGNORED_USB_DIRS = new Set([
  'system volume information',
  '$recycle.bin',
  'found.000',
  '__macosx',
]);

const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'mp4', 'webm']);

function getFileExtension(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx + 1).toLowerCase();
}

export function inferGenreFromText(text) {
  const s = String(text || '').toLowerCase();
  if (/banda|sinalo|tamborazo|recodo|recoditos|limon|ms\b|tuba|coste[ñn]os|arrolladora|adictiva|trakalosa|jerez|cuisillos|peque[ñn]os musical|machos|julion|nodal/.test(s)) return 'Banda';
  if (/norte[ñn]|tigres|acordeon|invasores|cadetes|ramon ayala|intocable|pesado|cardenales|huracanes|tucanes|bronco|duelo|pescado/.test(s)) return 'Norteño';
  if (/cumbia|sonora|angeles azules|tropical|sabroso|ca[ñn]averal|kumbia|margarita|agrupacion|villano|junior klan/.test(s)) return 'Cumbia';
  if (/corrido|chalino|peso pluma|natanael|ariel camacho|tigrillos/.test(s)) return 'Corridos';
  return 'Otros';
}

export function parseSongTitleAndArtist(fileName, pathHint = '') {
  const base = String(fileName || '').split(/[\\/]/).pop();
  const stem = base.replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/^[\d]{1,3}[\s._-]+/, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let artist = 'Memoria USB';
  let title = stem || 'Canción Importada';

  const dashIdx = stem.indexOf(' - ');
  if (dashIdx > 0) {
    artist = stem.slice(0, dashIdx).trim() || artist;
    title = stem.slice(dashIdx + 3).trim() || title;
  }

  const genre = inferGenreFromText(`${artist} ${title} ${pathHint}`);
  return { title, artist, genre };
}

export async function collectEntriesFromDirectoryHandle(dirHandle, currentPath = '') {
  const collected = [];
  if (!dirHandle || typeof dirHandle.values !== 'function') return collected;

  for await (const handle of dirHandle.values()) {
    const name = String(handle.name || '');
    if (!name || name.startsWith('.')) continue;

    if (handle.kind === 'directory') {
      if (IGNORED_USB_DIRS.has(name.toLowerCase())) continue;
      const subPath = currentPath ? `${currentPath}/${name}` : name;
      const nested = await collectEntriesFromDirectoryHandle(handle, subPath);
      collected.push(...nested);
    } else if (handle.kind === 'file') {
      const ext = getFileExtension(name);
      const suspicious = isSuspiciousUsbSidecarFile(name);
      if (!suspicious && !AUDIO_EXTENSIONS.has(ext)) {
        continue;
      }
      const relPath = currentPath ? `${currentPath}/${name}` : name;
      collected.push({
        name,
        path: relPath,
        getBytes: async () => {
          const file = await handle.getFile();
          const buf = await file.arrayBuffer();
          return new Uint8Array(buf);
        },
      });
    }
  }

  return collected;
}

export async function importFilesFromUsb({
  entries = [],
  db,
  isOnline = false,
  blockedHashes = null,
  onlineHashChecker = null,
  decodeValidator = null,
  onProgress = null,
}) {
  let imported = 0;
  let sanitized = 0;
  let blocked = 0;
  let duplicates = 0;
  const usbThreatAlerts = [];
  const details = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const name = String(entry?.name || `Archivo_${i + 1}`);

    if (typeof onProgress === 'function') {
      onProgress({
        current: i + 1,
        total: entries.length,
        fileName: name,
        phase: 'Revisando seguridad...',
      });
    }

    if (isSuspiciousUsbSidecarFile(name)) {
      const alertMsg = `Amenaza en USB ignorada: "${name}" es un acceso directo o ejecutable peligroso (no lo abras en Windows).`;
      usbThreatAlerts.push(alertMsg);
      details.push({ fileName: name, status: 'usb_threat', message: alertMsg });
      continue;
    }

    const ext = getFileExtension(name);
    if (ext && !AUDIO_EXTENSIONS.has(ext)) {
      continue;
    }

    let rawBytes;
    try {
      rawBytes = await entry.getBytes();
    } catch {
      blocked += 1;
      details.push({
        fileName: name,
        status: 'blocked',
        message: `No se pudo leer "${name}" de la memoria USB.`,
      });
      continue;
    }

    const verdict = await scanAndSanitizeAudio({
      fileName: name,
      bytes: rawBytes,
      isOnline,
      blockedHashes,
      onlineHashChecker,
      decodeValidator,
    });

    if (verdict.status === 'blocked') {
      blocked += 1;
      details.push({
        fileName: name,
        status: 'blocked',
        message: verdict.userMessage,
      });
      continue;
    }

    const meta = parseSongTitleAndArtist(name, entry.path || '');
    let saveRes;
    try {
      saveRes = await db.addSong({
        title: meta.title,
        artist: meta.artist,
        genre: meta.genre,
        format: verdict.format,
        bytes: verdict.cleanBytes,
        sha256: verdict.sha256,
        source: 'usb',
      });
    } catch {
      details.push({
        fileName: name,
        status: 'storage_full',
        message: `No se pudo guardar "${meta.title}" porque el disco duro de la computadora se quedó sin espacio libre.`,
      });
      break;
    }

    if (saveRes.duplicate) {
      duplicates += 1;
      details.push({
        fileName: name,
        status: 'duplicate',
        message: `"${meta.title}" ya estaba guardada en tu biblioteca.`,
      });
    } else {
      imported += 1;
      if (verdict.status === 'sanitized') {
        sanitized += 1;
      }
      details.push({
        fileName: name,
        status: verdict.status,
        message: verdict.userMessage,
      });
    }
  }

  return {
    imported,
    sanitized,
    blocked,
    duplicates,
    usbThreatAlerts,
    details,
  };
}

function sanitizeSegmentForWindows(str) {
  return String(str || '')
    .replace(/[\/\\:|]+/g, ' - ')
    .replace(/[*?"<>\u0000-\u001F]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*-\s*){2,}/g, ' - ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .trim();
}

export function buildSafeExportFileName(song) {
  const safeTitle = sanitizeSegmentForWindows(song?.title) || 'Cancion';
  const safeArtist = sanitizeSegmentForWindows(song?.artist);
  const ext = sanitizeSegmentForWindows(song?.format || 'mp3').toLowerCase() || 'mp3';

  const base = safeArtist && safeArtist.toLowerCase() !== 'artista desconocido'
    ? `${safeArtist} - ${safeTitle}`
    : safeTitle;

  return `${base.slice(0, 180)}.${ext}`;
}

export async function exportSongsToDirectoryHandle({
  songs = [],
  db,
  dirHandle,
  onProgress = null,
}) {
  let exported = 0;
  const fileNames = [];
  const usedNames = new Set();

  for (let i = 0; i < songs.length; i++) {
    const item = songs[i];
    const full = await db.getSongWithAudio(item.id);
    if (!full || !full.audioBlob) continue;

    let fileName = buildSafeExportFileName(full);
    if (usedNames.has(fileName.toLowerCase())) {
      const dotIdx = fileName.lastIndexOf('.');
      fileName = `${fileName.slice(0, dotIdx)} (${i + 1})${fileName.slice(dotIdx)}`;
    }
    usedNames.add(fileName.toLowerCase());

    if (typeof onProgress === 'function') {
      onProgress({
        current: i + 1,
        total: songs.length,
        fileName,
      });
    }

    const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(full.audioBlob);
    await writable.close();

    exported += 1;
    fileNames.push(fileName);
  }

  return { exported, fileNames };
}

export async function exportSongsViaBrowserDownload({ songs = [], db }) {
  let exported = 0;
  for (const item of songs) {
    const full = await db.getSongWithAudio(item.id);
    if (!full || !full.audioBlob) continue;
    const fileName = buildSafeExportFileName(full);
    const url = URL.createObjectURL(full.audioBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    exported += 1;
  }
  return { exported };
}
