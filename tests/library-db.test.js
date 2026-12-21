import { test, assert } from './test-harness.js';
import { createLibraryDB } from '../src/storage/library-db.js';

test('guarda canciones en IndexedDB real, evita duplicados por SHA-256, filtra por búsqueda/género y guarda letras', async () => {
  const db = createLibraryDB({ dbName: `test_db_${Date.now()}_${Math.random()}` });
  await db.init();

  const bytesA = new Uint8Array([1, 2, 3, 4]);
  const first = await db.addSong({
    title: 'El Sauce y la Palma',
    artist: 'Banda Regional',
    genre: 'Banda',
    format: 'mp3',
    bytes: bytesA,
    sha256: 'aaaa1111',
    durationSec: 195,
  });
  assert.equal(first.added, true);
  assert.equal(first.duplicate, false);

  const dup = await db.addSong({
    title: 'Copia Repetida',
    artist: 'Otro',
    genre: 'Banda',
    format: 'mp3',
    bytes: bytesA,
    sha256: 'aaaa1111',
  });
  assert.equal(dup.added, false);
  assert.equal(dup.duplicate, true);

  const second = await db.addSong({
    title: 'La Yaquesita',
    artist: 'Conjunto Norteño',
    genre: 'Norteño',
    format: 'mp3',
    bytes: new Uint8Array([5, 6, 7]),
    sha256: 'bbbb2222',
  });

  const bandaOnly = await db.listSongs({ genre: 'Banda' });
  assert.equal(bandaOnly.length, 1);

  const searchRes = await db.listSongs({ query: 'yaquesita' });
  assert.equal(searchRes.length, 1);
  assert.equal(searchRes[0].artist, 'Conjunto Norteño');

  const updated = await db.updateSongMeta(first.song.id, {
    lyrics: 'Qué bonito es el sauce...',
    favorite: true,
  });
  assert.equal(updated.lyrics, 'Qué bonito es el sauce...');
  assert.equal(updated.favorite, true);

  const favs = await db.listSongs({ favoritesOnly: true });
  assert.equal(favs.length, 1);

  const full = await db.getSongWithAudio(first.song.id);
  assert.ok(full && full.audioBlob);

  await db.setSetting('crossfadeSec', 4);
  assert.equal(await db.getSetting('crossfadeSec', 0), 4);

  const estimate = await db.getStorageEstimate();
  assert.equal(estimate.songCount, 2);

  await db.deleteSong(second.song.id);
  assert.equal((await db.listSongs()).length, 1);
});
