import { test, assert } from './test-harness.js';
import { createLibraryDB } from '../src/storage/library-db.js';
import {
  importFilesFromUsb,
  collectEntriesFromDirectoryHandle,
  exportSongsToDirectoryHandle,
  buildSafeExportFileName,
} from '../src/usb/usb-transfer.js';

function makeMp3() {
  const frameLen = 417;
  const out = new Uint8Array(5 * frameLen);
  for (let i = 0; i < 5; i++) {
    out[i * frameLen] = 0xff;
    out[i * frameLen + 1] = 0xfb;
    out[i * frameLen + 2] = 0x90;
    out[i * frameLen + 3] = 0x00;
  }
  return out;
}

test('importa canciones limpias de USB, detecta virus .lnk/.exe típicos de USB y evita duplicados', async () => {
  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const cleanMp3 = makeMp3();
  const fakeVirus = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);

  const entries = [
    { name: 'Banda El Recodo - El Toro Mambo.mp3', getBytes: async () => cleanMp3 },
    { name: 'Banda El Recodo - Copia.mp3', getBytes: async () => cleanMp3 },
    { name: 'Cancion_Trampa.mp3', getBytes: async () => fakeVirus },
    { name: 'Fotos_Fiesta.lnk', getBytes: async () => fakeVirus },
  ];

  const report = await importFilesFromUsb({ entries, db, isOnline: false });
  assert.equal(report.imported, 1);
  assert.equal(report.duplicates, 1);
  assert.equal(report.blocked, 1);
  assert.equal(report.usbThreatAlerts.length, 1);

  const saved = await db.listSongs();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].artist, 'Banda El Recodo');
  assert.equal(saved[0].title, 'El Toro Mambo');
  assert.equal(saved[0].genre, 'Banda');
});

test('recorre subcarpetas de una memoria USB ignorando System Volume Information y exporta con nombres seguros', async () => {
  const cleanMp3 = makeMp3();
  const fakeRootHandle = {
    async *values() {
      yield {
        kind: 'directory',
        name: 'System Volume Information',
        async *values() {
          yield { kind: 'file', name: 'indexer.dat', getFile: async () => new Blob([cleanMp3]) };
        },
      };
      yield {
        kind: 'directory',
        name: 'Tanda_Cumbias',
        async *values() {
          yield {
            kind: 'file',
            name: 'Sonora - Cumbia Sampuesana.mp3',
            getFile: async () => new Blob([cleanMp3]),
          };
        },
      };
    },
  };

  const collected = await collectEntriesFromDirectoryHandle(fakeRootHandle);
  assert.equal(collected.length, 1);
  assert.equal(collected[0].name, 'Sonora - Cumbia Sampuesana.mp3');

  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const { song } = await db.addSong({
    title: 'Mi Gusto Es / En Vivo: 2026*',
    artist: 'Banda Sinaloense',
    genre: 'Banda',
    format: 'mp3',
    bytes: cleanMp3,
    sha256: '1234abcd',
  });

  const writtenFiles = new Map();
  const fakeDirHandle = {
    async getFileHandle(fileName) {
      return {
        async createWritable() {
          let buf = null;
          return {
            async write(data) { buf = data; },
            async close() { writtenFiles.set(fileName, buf); },
          };
        },
      };
    },
  };

  assert.equal(
    buildSafeExportFileName(song),
    'Banda Sinaloense - Mi Gusto Es - En Vivo - 2026.mp3'
  );

  const res = await exportSongsToDirectoryHandle({
    songs: [song],
    db,
    dirHandle: fakeDirHandle,
  });
  assert.equal(res.exported, 1);
  assert.equal(writtenFiles.size, 1);
});

test('maneja error de disco lleno (QuotaExceededError) al importar USB con mensaje claro en español sin romper el proceso', async () => {
  const cleanMp3 = makeMp3();
  const fullDiskDb = {
    async addSong() {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
  };

  const report = await importFilesFromUsb({
    entries: [{ name: 'Banda - Cancion Grande.mp3', getBytes: async () => cleanMp3 }],
    db: fullDiskDb,
    isOnline: false,
  });

  assert.equal(report.imported, 0);
  assert.equal(report.details.length, 1);
  assert.match(report.details[0].message, /espacio|disco/i);
});
