import { test, assert } from './test-harness.js';
import { createLibraryDB } from '../src/storage/library-db.js';
import { detectAudioFormat } from '../src/security/scanner.js';
import {
  stripLrcTimestamps,
  fetchLyricsFromLrclib,
} from '../src/search/lyrics-finder.js';
import {
  isVideoPlatformUrl,
  isDirectVideoUrl,
  audioBufferToWavBytes,
  checkLocalHelperHealth,
  searchYoutubeViaLocalHelper,
  triggerHelperSelfUpdate,
  extractSongViaLocalHelper,
  saveFullVideoBytes,
} from '../src/audio/video-to-audio.js';

function makeValidMp4() {
  const enc = new TextEncoder();
  const ftyp = new Uint8Array([
    0x00, 0x00, 0x00, 0x18,
    ...enc.encode('ftyp'),
    ...enc.encode('mp42'),
    0x00, 0x00, 0x00, 0x00,
    ...enc.encode('mp42'),
    ...enc.encode('isom'),
  ]);
  const moov = new Uint8Array(120);
  moov[3] = 120;
  moov.set(enc.encode('moov'), 4);
  const out = new Uint8Array(ftyp.length + moov.length);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  return out;
}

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

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

test('limpia marcas de tiempo LRC y busca letras gratuitas en LRCLIB', async () => {
  const lrc = '[00:12.34] Qué bonito es el sauce\n[00:16.10] y la palma en el viento\n[ti:El Sauce]';
  const clean = stripLrcTimestamps(lrc);
  assert.equal(clean, 'Qué bonito es el sauce\ny la palma en el viento');

  const fakeFetch = async (url) => {
    assert.match(String(url), /lrclib\.net\/api\/search/);
    return new Response(JSON.stringify([
      {
        trackName: 'El Sinaloense',
        artistName: 'Banda El Recodo',
        plainLyrics: '',
        syncedLyrics: '[00:05.00] Desde Navolato vengo\n[00:09.00] dicen que nací en El Roble',
      },
    ]), { status: 200 });
  };

  const found = await fetchLyricsFromLrclib({
    title: 'El Sinaloense',
    artist: 'Banda El Recodo',
    fetchImpl: fakeFetch,
  });
  assert.equal(found.ok, true);
  assert.equal(found.lyrics, 'Desde Navolato vengo\ndicen que nací en El Roble');
  assert.equal(found.source, 'LRCLIB');
});

test('distingue enlaces de YouTube/redes frente a videos directos .mp4/.webm y codifica WAV válido', () => {
  assert.equal(isVideoPlatformUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isVideoPlatformUrl('https://youtu.be/dQw4w9WgXcQ'), true);
  assert.equal(isVideoPlatformUrl('https://www.tiktok.com/@banda/video/12345'), true);
  assert.equal(isVideoPlatformUrl('https://archive.org/download/demo/video.mp4'), false);
  assert.equal(isDirectVideoUrl('https://archive.org/download/demo/video.mp4?dl=1'), true);
  assert.equal(isDirectVideoUrl('https://www.youtube.com/watch?v=abc'), false);

  const sampleRate = 22050;
  const ch0 = new Float32Array(1000).fill(0.25);
  const ch1 = new Float32Array(1000).fill(-0.25);
  const fakeBuffer = {
    numberOfChannels: 2,
    length: 1000,
    sampleRate,
    getChannelData: (c) => (c === 0 ? ch0 : ch1),
  };

  const wavBytes = audioBufferToWavBytes(fakeBuffer);
  assert.equal(detectAudioFormat(wavBytes), 'wav');
  assert.equal(wavBytes.byteLength, 44 + 1000 * 2 * 2);
});

test('extrae audio y letra mediante el Auxiliar de Windows, usa LRCLIB si faltan subtítulos y revisa antivirus', async () => {
  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const validMp3 = makeValidMp3();

  // 1) Health check positivo
  const health = await checkLocalHelperHealth({
    helperUrl: 'http://127.0.0.1:47821',
    fetchImpl: async () => new Response(JSON.stringify({
      ok: true,
      ytDlpAvailable: true,
      ffmpegAvailable: true,
      version: '1.0.0',
    }), { status: 200 }),
  });
  assert.equal(health.online, true);
  assert.equal(health.ytDlpAvailable, true);

  // 2) Extracción exitosa sin subtítulos -> cae automáticamente a LRCLIB
  const res = await extractSongViaLocalHelper({
    url: 'https://www.youtube.com/watch?v=abc12345',
    helperUrl: 'http://127.0.0.1:47821',
    db,
    fetchImpl: async (u) => {
      if (String(u).includes('/extract')) {
        return new Response(JSON.stringify({
          ok: true,
          title: 'El Toro Mambo',
          artist: 'Banda El Recodo',
          format: 'mp3',
          durationSec: 185,
          lyrics: '',
          audioBase64: bytesToBase64(validMp3),
        }), { status: 200 });
      }
      if (String(u).includes('lrclib.net')) {
        return new Response(JSON.stringify([
          { plainLyrics: 'Arriba Sinaloa señores\ncon la tambora sonando' },
        ]), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.song.title, 'El Toro Mambo');
  assert.equal(res.song.lyrics, 'Arriba Sinaloa señores\ncon la tambora sonando');
  assert.equal((await db.listSongs()).length, 1);

  // 3) Si /extract devuelve subtítulos con tiempos (lyricsLrc), se preservan tal cual en IndexedDB
  const lrcRes = await extractSongViaLocalHelper({
    url: 'https://www.youtube.com/watch?v=sync7777',
    helperUrl: 'http://127.0.0.1:47821',
    db,
    fetchImpl: async (u) => {
      if (String(u).includes('/extract')) {
        return new Response(JSON.stringify({
          ok: true,
          title: 'El Ahuate Sync',
          artist: 'Banda Los Costeños',
          format: 'mp3',
          durationSec: 210,
          lyrics: 'Sonando',
          lyricsLrc: '[00:19.50] Sonando',
          audioBase64: bytesToBase64(makeValidMp3().map((b, i) => (i === 10 ? 0x44 : b))),
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    },
  });
  assert.equal(lrcRes.ok, true);
  assert.equal(lrcRes.song.lyricsLrc, '[00:19.50] Sonando');

  // 4) Si el auxiliar devolviera un ejecutable MZ disfrazado de MP3, el Escudo Antivirus lo bloquea
  const fakeVirus = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, ...new Array(60).fill(0x41)]);
  const blockedRes = await extractSongViaLocalHelper({
    url: 'https://www.youtube.com/watch?v=bad99999',
    helperUrl: 'http://127.0.0.1:47821',
    db,
    fetchImpl: async () => new Response(JSON.stringify({
      ok: true,
      title: 'Falso Audio',
      artist: 'Malware',
      format: 'mp3',
      audioBase64: bytesToBase64(fakeVirus),
    }), { status: 200 }),
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.status, 'blocked');
  assert.equal((await db.listSongs()).length, 2);
});

test('descarga video completo MP4 desde el Auxiliar v1.1.0, avisa si el Auxiliar es antiguo y guarda video local MP4 con antivirus', async () => {
  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const validMp4 = makeValidMp4();

  // 1) Health check reporta supportsVideo
  const health = await checkLocalHelperHealth({
    helperUrl: 'http://127.0.0.1:47821',
    fetchImpl: async () => new Response(JSON.stringify({
      ok: true,
      ytDlpAvailable: true,
      ffmpegAvailable: true,
      supportsVideo: true,
      version: '1.1.0',
    }), { status: 200 }),
  });
  assert.equal(health.supportsVideo, true);

  // 2) Modo video envía mode: "video", descarga bytes desde /media/<token> y guarda como video mp4
  let postedBody = null;
  const videoRes = await extractSongViaLocalHelper({
    url: 'https://www.youtube.com/watch?v=karaoke123',
    mode: 'video',
    helperUrl: 'http://127.0.0.1:47821',
    db,
    fetchImpl: async (u, opts) => {
      if (String(u).includes('/extract')) {
        postedBody = JSON.parse(opts.body);
        return new Response(JSON.stringify({
          ok: true,
          mode: 'video',
          mediaType: 'video',
          title: 'El Ahuate Karaoke',
          artist: 'Banda Los Costeños',
          format: 'mp4',
          durationSec: 230,
          lyrics: '',
          lyricsLrc: '',
          sizeBytes: validMp4.byteLength,
          mediaPath: '/media/tok1234567890abcdef',
        }), { status: 200 });
      }
      if (String(u).endsWith('/media/tok1234567890abcdef')) {
        return new Response(validMp4, { status: 200, headers: { 'Content-Type': 'video/mp4' } });
      }
      return new Response('[]', { status: 200 });
    },
  });

  assert.equal(postedBody.mode, 'video');
  assert.equal(videoRes.ok, true);
  assert.equal(videoRes.song.format, 'mp4');
  assert.equal(videoRes.song.mediaType, 'video');
  assert.equal(videoRes.song.mimeType, 'video/mp4');
  assert.match(videoRes.userMessage, /video/i);

  // 3) Si el auxiliar es versión anterior (sin mediaPath y responde mp3) avisa claramente en español
  const outdatedRes = await extractSongViaLocalHelper({
    url: 'https://www.youtube.com/watch?v=old123',
    mode: 'video',
    helperUrl: 'http://127.0.0.1:47821',
    db,
    fetchImpl: async () => new Response(JSON.stringify({
      ok: true,
      title: 'Solo Audio Viejo',
      artist: 'Banda',
      format: 'mp3',
      audioBase64: bytesToBase64(makeValidMp3()),
    }), { status: 200 }),
  });
  assert.equal(outdatedRes.ok, false);
  assert.equal(outdatedRes.status, 'helper_outdated');
  assert.match(outdatedRes.userMessage, /auxiliar/i);

  // 4) saveFullVideoBytes guarda MP4 local válido y bloquea MZ falso
  const anotherMp4 = validMp4.slice();
  anotherMp4[anotherMp4.length - 1] = 0x77;
  const savedLocal = await saveFullVideoBytes({
    videoBytes: anotherMp4,
    fileName: 'Cumbia_Karaoke.mp4',
    db,
  });
  assert.equal(savedLocal.ok, true);
  assert.equal(savedLocal.song.format, 'mp4');
  assert.equal(savedLocal.song.mediaType, 'video');

  const fakeVirus = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, ...new Array(60).fill(0x41)]);
  const blockedLocal = await saveFullVideoBytes({
    videoBytes: fakeVirus,
    fileName: 'Trampa_Karaoke.mp4',
    db,
  });
  assert.equal(blockedLocal.ok, false);
  assert.equal(blockedLocal.status, 'blocked');
});

test('busca videos en YouTube con miniaturas vía Auxiliar v1.2.0 y detecta si el Auxiliar está apagado o desactualizado', async () => {
  const health = await checkLocalHelperHealth({
    helperUrl: 'http://127.0.0.1:47821',
    fetchImpl: async () => new Response(JSON.stringify({
      ok: true,
      ytDlpAvailable: true,
      ffmpegAvailable: true,
      supportsVideo: true,
      supportsSearch: true,
      version: '1.2.0',
    }), { status: 200 }),
  });
  assert.equal(health.supportsSearch, true);

  let sentBody = null;
  const searchRes = await searchYoutubeViaLocalHelper({
    query: 'el ahuate costeños',
    limit: 8,
    helperUrl: 'http://127.0.0.1:47821',
    fetchImpl: async (u, opts) => {
      assert.ok(String(u).endsWith('/search'));
      sentBody = JSON.parse(opts.body);
      return new Response(JSON.stringify({
        ok: true,
        results: [
          {
            videoId: 'Fx3vl6i78qY',
            title: 'El Ahuate',
            artist: 'Banda los Costeños',
            durationSec: 234,
            thumbnailUrl: 'https://i.ytimg.com/vi/Fx3vl6i78qY/mqdefault.jpg',
            videoUrl: 'https://www.youtube.com/watch?v=Fx3vl6i78qY',
            viewCount: 2882342,
          },
        ],
      }), { status: 200 });
    },
  });

  assert.equal(sentBody.query, 'el ahuate costeños');
  assert.equal(sentBody.limit, 8);
  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.results.length, 1);
  assert.equal(searchRes.results[0].source, 'youtube');
  assert.equal(searchRes.results[0].thumbnailUrl, 'https://i.ytimg.com/vi/Fx3vl6i78qY/mqdefault.jpg');
  assert.equal(searchRes.results[0].videoUrl, 'https://www.youtube.com/watch?v=Fx3vl6i78qY');

  // Auxiliar viejo (404 en /search)
  const outdated = await searchYoutubeViaLocalHelper({
    query: 'banda',
    helperUrl: 'http://127.0.0.1:47821',
    fetchImpl: async () => new Response(JSON.stringify({ ok: false, error: 'Ruta no encontrada.' }), { status: 404 }),
  });
  assert.equal(outdated.ok, false);
  assert.equal(outdated.status, 'helper_outdated');
  assert.equal(outdated.results.length, 0);

  // Auxiliar apagado (error de red)
  const offline = await searchYoutubeViaLocalHelper({
    query: 'banda',
    helperUrl: 'http://127.0.0.1:47821',
    fetchImpl: async () => {
      throw new Error('Failed to fetch');
    },
  });
  assert.equal(offline.ok, false);
  assert.equal(offline.status, 'helper_offline');
  assert.equal(offline.results.length, 0);
});

test('detecta supportsAutoUpdate en /health y dispara POST /check-update', async () => {
  const health = await checkLocalHelperHealth({
    helperUrl: 'http://127.0.0.1:47821',
    fetchImpl: async () => new Response(JSON.stringify({
      ok: true,
      ytDlpAvailable: true,
      ffmpegAvailable: true,
      supportsVideo: true,
      supportsSearch: true,
      supportsAutoUpdate: true,
      version: '1.3.0',
    }), { status: 200 }),
  });
  assert.equal(health.supportsAutoUpdate, true);

  let method = '';
  const upd = await triggerHelperSelfUpdate({
    helperUrl: 'http://127.0.0.1:47821',
    fetchImpl: async (u, opts) => {
      assert.ok(String(u).endsWith('/check-update'));
      method = opts.method;
      return new Response(JSON.stringify({
        ok: true,
        updated: true,
        previousVersion: '1.3.0',
        newVersion: '1.4.0',
      }), { status: 200 });
    },
  });
  assert.equal(method, 'POST');
  assert.equal(upd.ok, true);
  assert.equal(upd.updated, true);
  assert.equal(upd.newVersion, '1.4.0');
});
