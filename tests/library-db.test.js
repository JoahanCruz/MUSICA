import { test, assert } from './test-harness.js';
import { createLibraryDB, resolveSongGroup } from '../src/storage/library-db.js';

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

test('clasifica canciones por grupo, autodetecta grupo desde artista limpio, crea grupos personalizados y filtra por grupo', async () => {
  const db = createLibraryDB({ memoryOnly: true });
  await db.init();

  const first = await db.addSong({
    title: 'El Ahuate',
    artist: 'Banda Los Costeños - Topic',
    genre: 'Banda',
    format: 'mp3',
    bytes: new Uint8Array([1, 2, 3]),
    sha256: 'grp_hash_1',
  });
  assert.equal(resolveSongGroup(first.song), 'Banda Los Costeños');

  await db.addCustomGroup('Los Costeños');
  await db.addCustomGroup('los costeños'); // No debe duplicar
  await db.updateSongMeta(first.song.id, { group: 'Los Costeños' });

  await db.addSong({
    title: 'Canción Sin Grupo',
    artist: 'Memoria USB',
    genre: 'Otros',
    format: 'mp3',
    bytes: new Uint8Array([4, 5, 6]),
    sha256: 'grp_hash_2',
  });

  const info = await db.listGroups();
  assert.equal(info.groups.length, 1);
  assert.equal(info.groups[0].name, 'Los Costeños');
  assert.equal(info.groups[0].count, 1);
  assert.equal(info.ungroupedCount, 1);

  const onlyCostenos = await db.listSongs({ group: 'Los Costeños' });
  assert.equal(onlyCostenos.length, 1);
  assert.equal(onlyCostenos[0].title, 'El Ahuate');

  const ungrouped = await db.listSongs({ group: '__UNGROUPED__' });
  assert.equal(ungrouped.length, 1);
  assert.equal(ungrouped[0].title, 'Canción Sin Grupo');
});
