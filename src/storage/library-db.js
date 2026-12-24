const FORMAT_TO_MIME = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

export function isVideoSong(song) {
  const fmt = String(song?.format || '').toLowerCase();
  return song?.mediaType === 'video' || fmt === 'mp4' || fmt === 'webm';
}

function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const GENERIC_ARTIST_NAMES = new Set([
  'artista desconocido',
  'memoria usb',
  'video extraido',
  'video local / enlace directo',
  'descarga directa',
  'descarga gratuita',
  'archivo abierto',
  'biblioteca abierta',
  'catalogo familiar',
  'generador interno sin internet',
  'artista independiente',
]);

export function cleanGroupNameFromArtist(artist) {
  const cleaned = String(artist || '')
    .replace(/(?:\s*-\s*topic|\s+oficial|\s+official|\s*vevo)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (GENERIC_ARTIST_NAMES.has(normalizeText(cleaned))) return '';
  return cleaned;
}

export function resolveSongGroup(song) {
  if (song && typeof song.group === 'string') {
    return song.group.trim();
  }
  return cleanGroupNameFromArtist(song?.artist);
}

function makeId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `song_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function toAudioBlob(bytesOrBlob, mimeType) {
  if (bytesOrBlob instanceof Blob) {
    return bytesOrBlob;
  }
  const u8 = bytesOrBlob instanceof Uint8Array ? bytesOrBlob : new Uint8Array(bytesOrBlob || []);
  return new Blob([u8], { type: mimeType });
}

function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Error en operación de base de datos local'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Error guardando datos locales'));
    tx.onabort = () => reject(tx.error || new Error('Operación local cancelada'));
  });
}

export function createLibraryDB(options = {}) {
  const {
    memoryOnly = false,
    dbName = 'musica_tio_library_v1',
  } = options;

  const useMemory = memoryOnly || typeof globalThis.indexedDB === 'undefined';
  let idb = null;
  let seq = 0;

  // Respaldo en memoria para pruebas rápidas o navegadores restringidos
  const memSongs = new Map();
  const memBlobs = new Map();
  const memSettings = new Map();

  async function init() {
    if (globalThis.navigator?.storage?.persist) {
      try {
        await globalThis.navigator.storage.persist();
      } catch {
        // Ignorado si el navegador no requiere permiso explícito
      }
    }

    if (useMemory || idb) return;

    idb = await new Promise((resolve, reject) => {
      const openReq = globalThis.indexedDB.open(dbName, 1);
      openReq.onupgradeneeded = () => {
        const db = openReq.result;
        if (!db.objectStoreNames.contains('songs')) {
          const songStore = db.createObjectStore('songs', { keyPath: 'id' });
          songStore.createIndex('by_sha256', 'sha256', { unique: false });
        }
        if (!db.objectStoreNames.contains('audioBlobs')) {
          db.createObjectStore('audioBlobs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };
      openReq.onsuccess = () => resolve(openReq.result);
      openReq.onerror = () => reject(openReq.error || new Error('No se pudo abrir la biblioteca musical'));
    });
  }

  async function findBySha256(sha256) {
    if (!sha256) return null;
    if (useMemory) {
      for (const s of memSongs.values()) {
        if (s.sha256 === sha256) return s;
      }
      return null;
    }
    const tx = idb.transaction('songs', 'readonly');
    const idx = tx.objectStore('songs').index('by_sha256');
    const match = await reqToPromise(idx.get(sha256));
    return match || null;
  }

  async function addSong({
    title,
    artist = 'Artista Desconocido',
    genre = 'Banda',
    group = undefined,
    format = 'mp3',
    bytes,
    sha256,
    durationSec = 0,
    lyrics = '',
    lyricsLrc = '',
    lyricsOffsetSec = 0,
    source = 'local',
  }) {
    await init();

    const existing = await findBySha256(sha256);
    if (existing) {
      return { added: false, duplicate: true, song: existing };
    }

    const cleanFormat = String(format || 'mp3').toLowerCase();
    const mimeType = FORMAT_TO_MIME[cleanFormat] || 'audio/mpeg';
    const blob = toAudioBlob(bytes, mimeType);
    const id = makeId();
    seq += 1;

    const meta = {
      id,
      title: String(title || 'Canción sin título').trim(),
      artist: String(artist || 'Artista Desconocido').trim(),
      genre: String(genre || 'Banda').trim(),
      group: group !== undefined ? String(group).trim() : cleanGroupNameFromArtist(artist),
      format: cleanFormat,
      mediaType: (cleanFormat === 'mp4' || cleanFormat === 'webm') ? 'video' : 'audio',
      mimeType,
      sha256: String(sha256 || ''),
      sizeBytes: blob.size,
      durationSec: Number(durationSec) || 0,
      lyrics: String(lyrics || ''),
      lyricsLrc: String(lyricsLrc || ''),
      lyricsOffsetSec: Number(lyricsOffsetSec) || 0,
      favorite: false,
      source: String(source || 'local'),
      createdAt: Date.now() + seq,
    };

    if (useMemory) {
      memSongs.set(id, meta);
      memBlobs.set(id, blob);
    } else {
      const tx = idb.transaction(['songs', 'audioBlobs'], 'readwrite');
      tx.objectStore('songs').put(meta);
      tx.objectStore('audioBlobs').put({ id, blob });
      await txDone(tx);
    }

    return { added: true, duplicate: false, song: meta };
  }

  async function listSongs(filter = {}) {
    await init();
    const { query = '', genre = '', group = '', favoritesOnly = false } = filter;

    let all = [];
    if (useMemory) {
      all = Array.from(memSongs.values());
    } else {
      const tx = idb.transaction('songs', 'readonly');
      all = await reqToPromise(tx.objectStore('songs').getAll());
    }

    const normQuery = normalizeText(query);
    const normGenre = normalizeText(genre);
    const normGroup = normalizeText(group);

    return all
      .filter((song) => {
        if (favoritesOnly && !song.favorite) return false;
        if (normGenre && normGenre !== 'todas' && normGenre !== 'todos' && normGenre !== 'grupos') {
          if (normalizeText(song.genre) !== normGenre) return false;
        }
        const songGroup = resolveSongGroup(song);
        if (group === '__UNGROUPED__') {
          if (songGroup !== '') return false;
        } else if (normGroup && normGroup !== 'todos' && normGroup !== 'todas' && normGroup !== 'all') {
          if (normalizeText(songGroup) !== normGroup) return false;
        }
        if (normQuery) {
          const haystack = normalizeText(`${song.title} ${song.artist} ${song.genre} ${songGroup}`);
          if (!haystack.includes(normQuery)) return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async function addCustomGroup(name) {
    const clean = String(name || '').replace(/\s+/g, ' ').trim();
    const current = await getSetting('customGroups', []);
    const list = Array.isArray(current) ? current.slice() : [];
    if (!clean) return list;

    const norm = normalizeText(clean);
    if (!list.some((g) => normalizeText(g) === norm)) {
      list.push(clean);
      await setSetting('customGroups', list);
    }
    return list;
  }

  async function listGroups() {
    const allSongs = await listSongs();
    const saved = await getSetting('customGroups', []);
    const customList = Array.isArray(saved) ? saved : [];
    const byNorm = new Map();

    for (const rawName of customList) {
      const clean = String(rawName || '').trim();
      if (!clean) continue;
      const key = normalizeText(clean);
      if (!byNorm.has(key)) {
        byNorm.set(key, { name: clean, count: 0 });
      }
    }

    let ungroupedCount = 0;
    for (const song of allSongs) {
      const songGroup = resolveSongGroup(song);
      if (!songGroup) {
        ungroupedCount += 1;
        continue;
      }
      const key = normalizeText(songGroup);
      if (!byNorm.has(key)) {
        byNorm.set(key, { name: songGroup, count: 1 });
      } else {
        byNorm.get(key).count += 1;
      }
    }

    const groups = Array.from(byNorm.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })
    );
    return { groups, ungroupedCount };
  }

  async function getSongWithAudio(id) {
    await init();
    if (useMemory) {
      const meta = memSongs.get(id);
      if (!meta) return null;
      const audioBlob = memBlobs.get(id) || null;
      return { ...meta, audioBlob, bytes: audioBlob };
    }

    const tx = idb.transaction(['songs', 'audioBlobs'], 'readonly');
    const meta = await reqToPromise(tx.objectStore('songs').get(id));
    if (!meta) return null;
    const blobRecord = await reqToPromise(tx.objectStore('audioBlobs').get(id));
    const audioBlob = blobRecord?.blob || null;
    return { ...meta, audioBlob, bytes: audioBlob };
  }

  async function updateSongMeta(id, patch = {}) {
    await init();
    const allowed = ['title', 'artist', 'genre', 'group', 'lyrics', 'lyricsLrc', 'lyricsOffsetSec', 'favorite', 'durationSec'];

    if (useMemory) {
      const current = memSongs.get(id);
      if (!current) throw new Error('Canción no encontrada');
      const updated = { ...current };
      for (const k of allowed) {
        if (k in patch) updated[k] = patch[k];
      }
      memSongs.set(id, updated);
      return updated;
    }

    const tx = idb.transaction('songs', 'readwrite');
    const store = tx.objectStore('songs');
    const current = await reqToPromise(store.get(id));
    if (!current) throw new Error('Canción no encontrada');
    const updated = { ...current };
    for (const k of allowed) {
      if (k in patch) updated[k] = patch[k];
    }
    store.put(updated);
    await txDone(tx);
    return updated;
  }

  async function deleteSong(id) {
    await init();
    if (useMemory) {
      memSongs.delete(id);
      memBlobs.delete(id);
      return;
    }
    const tx = idb.transaction(['songs', 'audioBlobs'], 'readwrite');
    tx.objectStore('songs').delete(id);
    tx.objectStore('audioBlobs').delete(id);
    await txDone(tx);
  }

  async function getSetting(key, fallback = null) {
    await init();
    if (useMemory) {
      return memSettings.has(key) ? memSettings.get(key) : fallback;
    }
    const tx = idb.transaction('settings', 'readonly');
    const rec = await reqToPromise(tx.objectStore('settings').get(key));
    return rec !== undefined ? rec.value : fallback;
  }

  async function setSetting(key, value) {
    await init();
    if (useMemory) {
      memSettings.set(key, value);
      return;
    }
    const tx = idb.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key, value });
    await txDone(tx);
  }

  async function getStorageEstimate() {
    const songs = await listSongs();
    const usedBySongs = songs.reduce((sum, s) => sum + (Number(s.sizeBytes) || 0), 0);
    let quotaBytes = 0;
    let totalUsed = usedBySongs;

    if (globalThis.navigator?.storage?.estimate) {
      try {
        const est = await globalThis.navigator.storage.estimate();
        quotaBytes = est.quota || 0;
        totalUsed = Math.max(usedBySongs, est.usage || 0);
      } catch {
        // Ignorado si no está disponible
      }
    }

    return {
      usedBytes: totalUsed,
      songBytes: usedBySongs,
      quotaBytes,
      songCount: songs.length,
    };
  }

  return {
    init,
    addSong,
    listSongs,
    addCustomGroup,
    listGroups,
    getSongWithAudio,
    updateSongMeta,
    deleteSong,
    getSetting,
    setSetting,
    getStorageEstimate,
  };
}
