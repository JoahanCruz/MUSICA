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
  extractSongViaLocalHelper,
} from '../src/audio/video-to-audio.js';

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
