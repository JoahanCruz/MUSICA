import { test, assert } from './test-harness.js';
import {
  parseLrcSyncedLines,
  parseSyncedOrPlainLyrics,
  findActiveLyricIndex,
} from '../src/audio/karaoke-sync.js';
import { fetchLyricsFromLrclib } from '../src/search/lyrics-finder.js';
import { createLibraryDB } from '../src/storage/library-db.js';

test('parseLrcSyncedLines convierte marcas [mm:ss.xx] y ordena líneas correctamente', () => {
  const raw = [
    '[ti:El Sinaloense]',
    '[00:15.50] Dicen que nací en El Roble',
    '[00:08.00] Desde Navolato vengo',
    '[00:22.00][01:02.10] Ay qué bonito es bailar',
  ].join('\n');

  const lines = parseLrcSyncedLines(raw);
  assert.equal(lines.length, 4);
  assert.equal(lines[0].timeSec, 8);
  assert.equal(lines[0].text, 'Desde Navolato vengo');
  assert.equal(lines[1].timeSec, 15.5);
  assert.equal(lines[2].timeSec, 22);
  assert.equal(lines[3].timeSec, 62.1);
});

test('parseSyncedOrPlainLyrics usa modo synced con LRC y modo proporcional con letra plana', () => {
  const synced = parseSyncedOrPlainLyrics({
    lyrics: 'Desde Navolato vengo\nDicen que nací en El Roble',
    lyricsLrc: '[00:05.00] Desde Navolato vengo\n[00:12.00] Dicen que nací en El Roble',
    durationSec: 120,
  });
  assert.equal(synced.mode, 'synced');
  assert.equal(findActiveLyricIndex(synced.lines, 2), -1);
  assert.equal(findActiveLyricIndex(synced.lines, 5.2), 0);
  assert.equal(findActiveLyricIndex(synced.lines, 18), 1);

  const plain = parseSyncedOrPlainLyrics({
    lyrics: 'Línea uno\nLínea dos\nLínea tres\nLínea cuatro',
    lyricsLrc: '',
    durationSec: 100,
  });
  assert.equal(plain.mode, 'proportional');
  assert.equal(plain.lines.length, 4);
  assert.ok(plain.lines[1].timeSec > plain.lines[0].timeSec);
  assert.ok(findActiveLyricIndex(plain.lines, 55) >= 1);
});

test('fetchLyricsFromLrclib devuelve syncedLyrics y LibraryDB persiste lyricsLrc', async () => {
  const lrc = '[00:05.00] Arriba Sinaloa\n[00:10.00] Con toda la banda';
  const res = await fetchLyricsFromLrclib({
    title: 'El Ahuate',
    artist: 'Banda Los Costeños',
    fetchImpl: async () => new Response(JSON.stringify([{
      trackName: 'El Ahuate',
      artistName: 'Banda Los Costeños',
      syncedLyrics: lrc,
      plainLyrics: 'Arriba Sinaloa\nCon toda la banda',
    }]), { status: 200 }),
  });

  assert.equal(res.ok, true);
  assert.equal(res.syncedLyrics, lrc);

  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const saved = await db.addSong({
    title: 'El Ahuate',
    artist: 'Banda Los Costeños',
    genre: 'Banda',
    format: 'mp3',
    bytes: new Uint8Array([1, 2, 3]),
    sha256: 'ahuate_sync_hash',
    lyrics: res.lyrics,
    lyricsLrc: res.syncedLyrics,
  });
  assert.equal(saved.song.lyricsLrc, lrc);

  const updated = await db.updateSongMeta(saved.song.id, { lyricsLrc: '[00:01.00] Nueva' });
  assert.equal(updated.lyricsLrc, '[00:01.00] Nueva');
});

test('findActiveLyricIndex respeta offsetSec sin adelantarse y LibraryDB persiste lyricsOffsetSec', async () => {
  const lines = [
    { timeSec: 10.0, text: 'Primera línea' },
    { timeSec: 15.0, text: 'Segunda línea' },
  ];

  // Sin adelanto artificial (+0.15s eliminado)
  assert.equal(findActiveLyricIndex(lines, 9.9, 0), -1);
  assert.equal(findActiveLyricIndex(lines, 10.2, 0), 0);

  // Atrasar letra (-1.0s): a los 10.2s aún no entra; entra hasta 11.0s
  assert.equal(findActiveLyricIndex(lines, 10.2, -1.0), -1);
  assert.equal(findActiveLyricIndex(lines, 11.0, -1.0), 0);

  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const saved = await db.addSong({
    title: 'Corrido Offset',
    artist: 'Banda Test',
    genre: 'Banda',
    format: 'mp3',
    bytes: new Uint8Array([4, 5, 6]),
    sha256: 'offset_hash_1',
    lyricsOffsetSec: -1.5,
  });
  assert.equal(saved.song.lyricsOffsetSec, -1.5);

  const updated = await db.updateSongMeta(saved.song.id, { lyricsOffsetSec: 0.5 });
  assert.equal(updated.lyricsOffsetSec, 0.5);
});
