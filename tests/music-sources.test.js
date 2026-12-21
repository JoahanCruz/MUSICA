import { test, assert } from './test-harness.js';
import { createLibraryDB } from '../src/storage/library-db.js';
import {
  QUICK_GENRE_PRESETS,
  searchAllSources,
  downloadAndVerifySong,
} from '../src/search/music-sources.js';

function makeValidMp3() {
  const frameLen = 417;
  const out = new Uint8Array(6 * frameLen);
  for (let i = 0; i < 6; i++) {
    out[i * frameLen] = 0xff;
    out[i * frameLen + 1] = 0xfb;
    out[i * frameLen + 2] = 0x90;
    out[i * frameLen + 3] = 0x00;
  }
  return out;
}

test('busca en Catálogo Familiar e Internet Archive devolviendo enlaces directos MP3 sin abrir páginas externas', async () => {
  assert.ok(Array.isArray(QUICK_GENRE_PRESETS) && QUICK_GENRE_PRESETS.length >= 4);

  const fakeFetch = async (url) => {
    const u = String(url);
    if (u.includes('catalogo-familiar.json')) {
      return new Response(JSON.stringify({
        tracks: [{
          id: 'fam-1',
          title: 'Toro Mambo Especial',
          artist: 'Banda del Pueblo',
          genre: 'Banda',
          format: 'mp3',
          downloadUrl: 'https://archive.org/download/demo/toro.mp3',
        }],
      }), { status: 200 });
    }
    if (u.includes('archive.org/advancedsearch.php')) {
      return new Response(JSON.stringify({
        response: {
          docs: [{
            identifier: 'banda-sinaloense-coleccion',
            title: 'Colección Banda Sinaloense',
            creator: 'Banda Libre',
          }],
        },
      }), { status: 200 });
    }
    if (u.includes('archive.org/metadata/banda-sinaloense-coleccion')) {
      return new Response(JSON.stringify({
        files: [
          { name: '01_El_Sinaloense.mp3', format: 'VBR MP3', title: 'El Sinaloense', length: '184.2' },
          { name: 'banda_files.xml', format: 'Metadata' },
        ],
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const { results } = await searchAllSources({ query: 'banda', fetchImpl: fakeFetch });
  assert.ok(results.length >= 2);
  assert.equal(results[0].sourceLabel, 'Enviadas por la Familia');
  assert.ok(results.some((r) => r.downloadUrl.endsWith('01_El_Sinaloense.mp3')));
});

test('reintenta automáticamente ante cortes de internet lento y escanea virus antes de guardar', async () => {
  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const mp3 = makeValidMp3();
  let attempts = 0;

  const flakyFetch = async () => {
    attempts += 1;
    if (attempts < 3) throw new Error('Failed to fetch');
    return new Response(mp3, {
      status: 200,
      headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(mp3.byteLength) },
    });
  };

  const res = await downloadAndVerifySong({
    item: {
      title: 'El Sinaloense',
      artist: 'Banda Libre',
      genre: 'Banda',
      downloadUrl: 'https://archive.org/download/demo/sinaloense.mp3',
    },
    db,
    fetchImpl: flakyFetch,
    maxRetries: 3,
    retryDelayMs: 10,
  });

  assert.equal(attempts, 3);
  assert.equal(res.ok, true);
  assert.equal((await db.listSongs()).length, 1);
});

test('si el internet se cae definitivamente o el servidor devuelve un virus/HTML, bloquea sin guardar basura', async () => {
  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const deadFetch = async () => {
    throw new Error('NetworkError when attempting to fetch resource');
  };

  const resDead = await downloadAndVerifySong({
    item: { title: 'Canción Lejana', artist: 'Banda', downloadUrl: 'https://example.com/a.mp3' },
    db,
    fetchImpl: deadFetch,
    maxRetries: 2,
    retryDelayMs: 5,
  });

  assert.equal(resDead.ok, false);
  assert.match(resDead.userMessage, /internet|conexión/i);
  assert.equal((await db.listSongs()).length, 0);

  // Servidor malicioso que devuelve ejecutable MZ disfrazado
  const virusFetch = async () => new Response(new Uint8Array([0x4d, 0x5a, 0x90, 0x00, ...new Array(60).fill(1)]), {
    status: 200,
    headers: { 'Content-Type': 'audio/mpeg' },
  });

  const resVirus = await downloadAndVerifySong({
    item: { title: 'Trampa', artist: 'Malware', downloadUrl: 'https://example.com/trampa.mp3' },
    db,
    fetchImpl: virusFetch,
    maxRetries: 1,
  });

  assert.equal(resVirus.ok, false);
  assert.equal(resVirus.status, 'blocked');
  assert.equal((await db.listSongs()).length, 0);
});

test('rechaza y reintenta descargas truncadas (menos bytes que Content-Length) o congeladas por timeout, y maneja disco lleno en español', async () => {
  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const partialMp3 = makeValidMp3(); // ~2502 bytes
  let truncAttempts = 0;

  const truncatedFetch = async () => {
    truncAttempts += 1;
    return new Response(partialMp3, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(partialMp3.byteLength * 4),
      },
    });
  };

  const resTrunc = await downloadAndVerifySong({
    item: { title: 'Truncada', artist: 'Banda', downloadUrl: 'https://example.com/trunc.mp3' },
    db,
    fetchImpl: truncatedFetch,
    maxRetries: 2,
    retryDelayMs: 5,
  });
  assert.equal(truncAttempts, 2);
  assert.equal(resTrunc.ok, false);
  assert.equal((await db.listSongs()).length, 0);

  // Conexión colgada que nunca responde
  const hungFetch = (_url, opts = {}) => new Promise((_resolve, reject) => {
    opts.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
  });

  const resHung = await downloadAndVerifySong({
    item: { title: 'Colgada', artist: 'Banda', downloadUrl: 'https://example.com/hung.mp3' },
    db,
    fetchImpl: hungFetch,
    maxRetries: 2,
    retryDelayMs: 5,
    attemptTimeoutMs: 40,
  });
  assert.equal(resHung.ok, false);
  assert.match(resHung.userMessage, /internet|conexión/i);

  // Disco lleno al guardar
  const fullDiskDb = {
    async addSong() {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
  };
  const okFetch = async () => new Response(partialMp3, {
    status: 200,
    headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(partialMp3.byteLength) },
  });
  const resFull = await downloadAndVerifySong({
    item: { title: 'Sin Espacio', artist: 'Banda', downloadUrl: 'https://example.com/full.mp3' },
    db: fullDiskDb,
    fetchImpl: okFetch,
    maxRetries: 1,
  });
  assert.equal(resFull.ok, false);
  assert.match(resFull.userMessage, /espacio|disco/i);
});
