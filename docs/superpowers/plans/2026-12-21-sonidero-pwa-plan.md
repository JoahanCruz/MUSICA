# Música Tío (Sonidero PWA) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir una PWA instalable en Windows y alojada en GitHub Pages que funcione 100% offline en eventos de sonido con mezcladora y permita buscar/descargar música gratuita online, verificar y limpiar archivos contra virus (offline y online), importar/exportar memorias USB, activar Karaoke especial para música de banda y usar un Ecualizador extra opcional, actualizándose automáticamente sin cortar eventos en vivo.

**Architecture:** Aplicación web progresiva estática basada en ES Modules nativos sin pasos de compilación ni servidores externos, servida con rutas estrictamente relativas (`./`) desde GitHub Pages. Separa la lógica en seis módulos desacoplados probados directamente en el motor Chromium de Microsoft Edge mediante un arnés ligero (`tests/run_tests.py` + `tests/runner.html`) que ejercita las APIs reales del navegador (`IndexedDB`, `Web Crypto API`, `Web Audio API`, `Blob`, `Response`) conectados a una interfaz tipo consola sonidera de botones gigantes en español cotidiano.

**Tech Stack:** HTML5, CSS3, JavaScript ES2022 Modules, Web Audio API, IndexedDB, File System Access API (con respaldos universales), Web Crypto API (`SHA-256`), Service Worker + Web App Manifest, Python 3 + Microsoft Edge Headless Browser Test Runner, GitHub Actions (GitHub Pages).

**Spec:** `docs/superpowers/specs/2026-12-21-sonidero-pwa-design.md`

## Global Constraints

- Rutas estrictamente relativas (`./`) en HTML, CSS, JS, Manifest y Service Worker para funcionar bajo `https://<usuario>.github.io/<repositorio>/`.
- Cero dependencias externas en tiempo de ejecución (sin CDNs remotos de fuentes, iconos o librerías JS que fallen cuando no haya internet en el pueblo).
- Todo texto visible para el usuario final debe estar en español claro y cotidiano; prohibido exponer errores técnicos crudos (`CORS`, `NetworkError`, `QuotaExceededError`, `DecodeError`).
- Botones interactivos principales con altura mínima de `48px` y alto contraste oscuro para operación junto a consola/mezcladora.
- El Ecualizador Extra inicia siempre `APAGADO` (`eqEnabled: false`) por defecto para respetar la mezcladora física externa.
- El Modo Karaoke debe preservar frecuencias graves por debajo de `160 Hz` para no eliminar la tuba ni la tambora al cancelar la voz central.
- Ninguna actualización automática del Service Worker puede recargar ni cortar la página mientras haya música reproduciéndose (`isPlaying === true`).
- Ningún archivo descargado o leído de USB puede guardarse en `IndexedDB` sin pasar antes por el escáner y sanitizador de seguridad.

## Review Focus

- **Virus de USB disfrazado con doble extensión, acceso directo `.lnk` o caracter invisible RTLO (`Banda\u202E3pm.exe`):** Debe ser bloqueado de inmediato offline, sin guardarse en biblioteca, y reportado como amenaza detectada en la USB.
- **Canción MP3 auténtica pero con etiquetas ID3 infectadas con scripts o basura binaria pegada al final del archivo:** Debe limpiarse desde la raíz recortando los bloques ajenos, devolver estado `"sanitized"` y conservar únicamente los frames de audio válidos.
- **Internet lento o intermitente que falla a mitad de una descarga:** Debe reintentar automáticamente hasta 3 veces y, si no logra completarse, cancelar sin guardar fragmentos corruptos y mostrar un aviso amigable en español.
- **Clic accidental para tocar otra canción cuando la fiesta lleva más de 15 segundos bailando (`Seguro de Fiesta` activo):** No debe cortar la canción actual; debe pedir confirmación o sugerir enviarla a `"Sigue Después"`.
- **Actualización nueva detectada en GitHub Pages mientras está sonando música en vivo:** Debe descargarse/prepararse pero posponer su aplicación (`deferred: true`) hasta que la reproducción se detenga.

---

### Task 1: Arnés de Pruebas en Navegador Real y Escudo Antivirus / Sanitizador de Audio

**Files:**
- Create: `.gitignore`
- Create: `tests/test-harness.js`
- Create: `tests/runner.html`
- Create: `tests/run_tests.py`
- Create: `security/blocked-hashes.json`
- Create: `src/security/scanner.js`
- Test: `tests/scanner.test.js`

**Interfaces:**
- Consumes: none
- Produces:
  - Arnés de pruebas: `test(name, fn)`, `assert.equal(a, b, msg?)`, `assert.deepEqual(a, b, msg?)`, `assert.ok(cond, msg?)`, `assert.match(str, regex, msg?)` en `tests/test-harness.js`, ejecutable vía `python tests/run_tests.py --suite <nombre|all>`.
  - En `src/security/scanner.js`:
    - `computeSha256Hex(bytes: Uint8Array) -> Promise<string>`
    - `detectAudioFormat(bytes: Uint8Array) -> 'mp3' | 'wav' | 'ogg' | 'flac' | 'm4a' | null`
    - `scanAndSanitizeAudio(input: { fileName: string, bytes: Uint8Array, isOnline?: boolean, blockedHashes?: Set<string>, onlineHashChecker?: (sha256: string) => Promise<{ malicious: boolean, source?: string }>, decodeValidator?: (bytes: Uint8Array) => Promise<boolean> }) -> Promise<{ status: 'clean' | 'sanitized' | 'blocked', format: string | null, cleanBytes: Uint8Array | null, sha256: string | null, userMessage: string, threats: string[] }>`
    - `isSuspiciousUsbSidecarFile(fileName: string) -> boolean`

- [ ] **Step 1: Crear `.gitignore`, `security/blocked-hashes.json` y el arnés de pruebas (`tests/test-harness.js`, `tests/runner.html`, `tests/run_tests.py`)**

- `tests/run_tests.py`: levanta un `ThreadingHTTPServer` local en `127.0.0.1:<puerto_libre>` sirviendo la raíz del proyecto y recibiendo `POST /__test_results__` con el JSON `{ passed, failed, results }`; lanza Microsoft Edge (`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe --headless=new --disable-gpu --user-data-dir=<temp>`) hacia `http://127.0.0.1:<port>/tests/runner.html?suite=<suite>`, imprime cada resultado y termina con código `0` si `failed == 0` o `1` si falla o expira el timeout. *(Nota en Windows sandbox: ejecutar `python tests/run_tests.py` fuera del sandbox si el proceso hijo headless de Edge requiere sockets locales).*
- `security/blocked-hashes.json`: `{ "updatedAt": "2026-12-21", "hashes": ["275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f"] }`.

- [ ] **Step 2: Escribir las pruebas fallidas del escáner y sanitizador en `tests/scanner.test.js`**

```javascript
import { test, assert } from './test-harness.js';
import {
  computeSha256Hex,
  detectAudioFormat,
  scanAndSanitizeAudio,
  isSuspiciousUsbSidecarFile,
} from '../src/security/scanner.js';

function buildValidMp3Frames(frameCount = 6) {
  // MPEG1 Layer 3, 128kbps, 44100Hz -> 0xFF 0xFB 0x90 0x00 (417 bytes por frame)
  const frameLen = 417;
  const out = new Uint8Array(frameCount * frameLen);
  for (let i = 0; i < frameCount; i++) {
    const offset = i * frameLen;
    out[offset] = 0xff;
    out[offset + 1] = 0xfb;
    out[offset + 2] = 0x90;
    out[offset + 3] = 0x00;
    out.fill(0x55, offset + 4, offset + frameLen);
  }
  return out;
}

test('acepta un MP3 limpio válido y calcula su SHA-256', async () => {
  const mp3 = buildValidMp3Frames();
  assert.equal(detectAudioFormat(mp3), 'mp3');
  const res = await scanAndSanitizeAudio({ fileName: 'El_Sinaloense.mp3', bytes: mp3 });
  assert.equal(res.status, 'clean');
  assert.equal(res.format, 'mp3');
  assert.equal(res.cleanBytes.byteLength, mp3.byteLength);
  assert.equal(res.sha256.length, 64);
});

test('bloquea ejecutable Windows MZ disfrazado de .mp3 y trampas USB (.lnk / RTLO / doble extensión)', async () => {
  const fakeExe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, ...new TextEncoder().encode('This program cannot be run in DOS mode')]);
  const resExe = await scanAndSanitizeAudio({ fileName: 'Banda_MS.mp3', bytes: fakeExe });
  assert.equal(resExe.status, 'blocked');
  assert.equal(resExe.cleanBytes, null);

  const mp3 = buildValidMp3Frames();
  const resRtlo = await scanAndSanitizeAudio({ fileName: 'Cancion\u202E3pm.exe', bytes: mp3 });
  assert.equal(resRtlo.status, 'blocked');

  const resDouble = await scanAndSanitizeAudio({ fileName: 'Corrido.mp3.bat', bytes: mp3 });
  assert.equal(resDouble.status, 'blocked');

  assert.equal(isSuspiciousUsbSidecarFile('Mi_Musica.lnk'), true);
  assert.equal(isSuspiciousUsbSidecarFile('autorun.inf'), true);
});

test('limpia desde la raíz etiquetas ID3 con script malicioso y basura pegada al final conservando el audio MP3', async () => {
  const maliciousTagPayload = new TextEncoder().encode('<script>powershell -enc AAAA</script>');
  const size = maliciousTagPayload.length;
  const id3Header = new Uint8Array([
    0x49, 0x44, 0x33, 0x03, 0x00, 0x00,
    (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f,
  ]);
  const audioFrames = buildValidMp3Frames(6);
  const trailingExeGarbage = new Uint8Array([0x4d, 0x5a, ...new TextEncoder().encode('cmd.exe /c calc.exe')]);

  const dirtyMp3 = new Uint8Array(id3Header.length + size + audioFrames.length + trailingExeGarbage.length);
  dirtyMp3.set(id3Header, 0);
  dirtyMp3.set(maliciousTagPayload, id3Header.length);
  dirtyMp3.set(audioFrames, id3Header.length + size);
  dirtyMp3.set(trailingExeGarbage, id3Header.length + size + audioFrames.length);

  const res = await scanAndSanitizeAudio({ fileName: 'Tamborazo_Sucio.mp3', bytes: dirtyMp3 });
  assert.equal(res.status, 'sanitized');
  assert.equal(res.cleanBytes.byteLength, audioFrames.byteLength);
  assert.deepEqual(Array.from(res.cleanBytes), Array.from(audioFrames));
});

test('bloquea archivo por huella SHA-256 en lista negra o verificador online', async () => {
  const mp3 = buildValidMp3Frames(4);
  const hash = await computeSha256Hex(mp3);
  const resBlockedList = await scanAndSanitizeAudio({
    fileName: 'Infectada.mp3',
    bytes: mp3,
    blockedHashes: new Set([hash]),
  });
  assert.equal(resBlockedList.status, 'blocked');

  const resOnline = await scanAndSanitizeAudio({
    fileName: 'Sospechosa.mp3',
    bytes: mp3,
    isOnline: true,
    onlineHashChecker: async () => ({ malicious: true, source: 'Reputación Online' }),
  });
  assert.equal(resOnline.status, 'blocked');
});
```

- [ ] **Step 3: Ejecutar prueba para verificar que falla**

Run: `python tests/run_tests.py --suite scanner`
Expected: FAIL al cargar `../src/security/scanner.js` (404 / módulo inexistente).

- [ ] **Step 4: Implementar `src/security/scanner.js`**

Implementar:
1. `computeSha256Hex` con `crypto.subtle.digest('SHA-256', bytes)`.
2. Validación de nombre (`\u202E`, caracteres de control, extensiones prohibidas `.exe|.scr|.lnk|.bat|.cmd|.vbs|.ps1|.js|.hta|.msi|.dll|.com|.pif|.jar|.inf` al final o como doble extensión).
3. `detectAudioFormat` verificando firmas reales: `RIFF....WAVE` (`wav`), `OggS` (`ogg`), `fLaC` (`flac`), bytes 4..8 `ftyp` (`m4a`), o `ID3` / sincronía MPEG válida (`mp3`).
4. Escaneo de firmas ejecutables y scripts (`MZ` al inicio o incrustado, `\x7FELF`, `<script`, `powershell`, `cmd.exe`, `wscript`, `eval(`, `javascript:`).
5. Sanitizador de raíz MP3: salta bloque `ID3v2` (tamaño synchsafe) si trae patrones sospechosos o extrae desde el primer frame MPEG válido; camina frame por frame calculando longitud exacta según tabla MPEG1/MPEG2/MPEG2.5 Layer III y copia exclusivamente los frames MPEG válidos contiguos, eliminando de raíz etiquetas infectadas y datos *overlay* pegados al final. Si no existen al menos 3 frames válidos (o si otro formato contiene payload malicioso, o `decodeValidator` devuelve `false`), retorna `status: 'blocked'` con mensaje claro en español.
6. Verificación contra `blockedHashes` y `onlineHashChecker` cuando `isOnline === true`.

- [ ] **Step 5: Ejecutar pruebas y verificar que pasan**

Run: `python tests/run_tests.py --suite scanner`
Expected: PASS (4 passed, 0 failed).

- [ ] **Step 6: Inicializar repositorio Git y hacer commit de Task 1**

```powershell
git init; git add .gitignore security/blocked-hashes.json src/security/scanner.js tests/ docs/; git commit -m "feat(security): add browser test runner and offline/online audio malware scanner with MP3 root sanitizer"
```

---

### Task 2: Base de Datos Musical Offline (`IndexedDB` Real) y Detección de Duplicados

**Files:**
- Create: `src/storage/library-db.js`
- Test: `tests/library-db.test.js`

**Interfaces:**
- Consumes: `sha256` y `cleanBytes` producidos por `src/security/scanner.js`
- Produces:
  - `createLibraryDB(options?: { memoryOnly?: boolean, dbName?: string }) -> LibraryDB`
  - Métodos de `LibraryDB`:
    - `init() -> Promise<void>`
    - `addSong(song: { title: string, artist?: string, genre?: string, format: string, bytes: Uint8Array | Blob, sha256: string, durationSec?: number, lyrics?: string, source?: string }) -> Promise<{ added: boolean, duplicate: boolean, song: Object }>`
    - `listSongs(filter?: { query?: string, genre?: string, favoritesOnly?: boolean }) -> Promise<Array<Object>>`
    - `getSongWithAudio(id: string) -> Promise<Object | null>`
    - `updateSongMeta(id: string, patch: { title?: string, artist?: string, genre?: string, lyrics?: string, favorite?: boolean }) -> Promise<Object>`
    - `deleteSong(id: string) -> Promise<void>`
    - `getSetting(key: string, fallback?: any) -> Promise<any>`
    - `setSetting(key: string, value: any) -> Promise<void>`
    - `getStorageEstimate() -> Promise<{ usedBytes: number, quotaBytes: number, songCount: number }>`

- [ ] **Step 1: Escribir las pruebas fallidas en `tests/library-db.test.js` (probando `IndexedDB` real de Edge)**

```javascript
import { test, assert } from './test-harness.js';
import { createLibraryDB } from '../src/storage/library-db.js';

test('guarda canciones en IndexedDB real, evita duplicados por SHA-256, filtra por búsqueda/género y guarda letras', async () => {
  const db = createLibraryDB({ dbName: `test_db_${Date.now()}` });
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

  await db.addSong({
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

  const updated = await db.updateSongMeta(first.song.id, { lyrics: 'Qué bonito es el sauce...', favorite: true });
  assert.equal(updated.lyrics, 'Qué bonito es el sauce...');
  assert.equal(updated.favorite, true);

  const full = await db.getSongWithAudio(first.song.id);
  assert.ok(full && full.audioBlob);
});
```

- [ ] **Step 2: Ejecutar prueba para verificar que falla**

Run: `python tests/run_tests.py --suite library-db`
Expected: FAIL al importar `../src/storage/library-db.js`.

- [ ] **Step 3: Implementar `src/storage/library-db.js`**

Usar `IndexedDB` nativo con tres almacenes (`songs` con índice `sha256`, `audioBlobs` separado para mantener `listSongs()` instantáneo incluso con cientos de MP3s, y `settings`), más respaldo en memoria si `memoryOnly: true`. Solicitar almacenamiento persistente (`navigator.storage?.persist?.()`) para proteger la biblioteca offline en Windows.

- [ ] **Step 4: Ejecutar pruebas y verificar que pasan**

Run: `python tests/run_tests.py --suite library-db`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/storage/library-db.js tests/library-db.test.js tests/runner.html; git commit -m "feat(storage): add IndexedDB offline song library with separated audio blobs and SHA-256 deduplication"
```

---

### Task 3: Importador y Exportador Seguro de Memorias USB

**Files:**
- Create: `src/usb/usb-transfer.js`
- Test: `tests/usb-transfer.test.js`

**Interfaces:**
- Consumes: `scanAndSanitizeAudio`, `isSuspiciousUsbSidecarFile` (`src/security/scanner.js`), `LibraryDB` (`src/storage/library-db.js`)
- Produces:
  - `importFilesFromUsb(params: { entries: Array<{ name: string, getBytes: () => Promise<Uint8Array> }>, db: LibraryDB, isOnline?: boolean, blockedHashes?: Set<string>, onProgress?: (info: Object) => void }) -> Promise<{ imported: number, sanitized: number, blocked: number, duplicates: number, usbThreatAlerts: string[], details: Array<Object> }>`
  - `collectEntriesFromDirectoryHandle(dirHandle: FileSystemDirectoryHandle) -> Promise<Array<{ name: string, path: string, getBytes: () => Promise<Uint8Array> }>>`
  - `exportSongsToDirectoryHandle(params: { songs: Array<{ id: string, title: string, artist?: string, format: string }>, db: LibraryDB, dirHandle: Object, onProgress?: (info: Object) => void }) -> Promise<{ exported: number, fileNames: string[] }>`
  - `buildSafeExportFileName(song: { title: string, artist?: string, format: string }) -> string`

- [ ] **Step 1: Escribir las pruebas fallidas en `tests/usb-transfer.test.js`**

```javascript
import { test, assert } from './test-harness.js';
import { createLibraryDB } from '../src/storage/library-db.js';
import {
  importFilesFromUsb,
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
});

test('exporta canciones seleccionadas escribiendo archivos con nombres seguros en la carpeta USB destino', async () => {
  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const cleanMp3 = makeMp3();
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
```

- [ ] **Step 2: Ejecutar prueba para verificar que falla**

Run: `python tests/run_tests.py --suite usb-transfer`
Expected: FAIL al cargar `../src/usb/usb-transfer.js`.

- [ ] **Step 3: Implementar `src/usb/usb-transfer.js`**

Recorrer recursivamente entradas de carpeta USB ignorando `System Volume Information` y archivos ocultos `.`, alertar sobre archivos `.lnk`, `autorun.inf` o ejecutables sueltos en la memoria, extraer `Artista - Título` del nombre del archivo, inferir género si coincide con palabras clave (*banda*, *norte*, *cumbia*, *corrido*), validar cada archivo con `scanAndSanitizeAudio` antes de guardarlo en `LibraryDB`, y exportar limpiando caracteres prohibidos de Windows (`<>:"/\|?*`) con respaldo de descarga individual si el navegador no soporta `showDirectoryPicker`.

- [ ] **Step 4: Ejecutar pruebas y verificar que pasan**

Run: `python tests/run_tests.py --suite usb-transfer`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/usb/usb-transfer.js tests/usb-transfer.test.js tests/runner.html; git commit -m "feat(usb): add USB flash drive import with malware screening and clean directory export"
```

---

### Task 4: Buscador Multi-Fuente Online y Gestor de Descargas para Internet Lento

**Files:**
- Create: `catalogo-familiar.json`
- Create: `src/search/music-sources.js`
- Test: `tests/music-sources.test.js`

**Interfaces:**
- Consumes: `scanAndSanitizeAudio` (`src/security/scanner.js`), `LibraryDB` (`src/storage/library-db.js`)
- Produces:
  - `QUICK_GENRE_PRESETS: Array<{ id: string, label: string, query: string }>`
  - `searchAllSources(params: { query: string, fetchImpl?: typeof fetch, includeFamilyCatalog?: boolean }) -> Promise<{ results: Array<{ id: string, title: string, artist: string, genre: string, durationSec?: number, downloadUrl: string, sourceLabel: string, format: string }>, warnings: string[] }>`
  - `downloadAndVerifySong(params: { item: { title: string, artist: string, genre?: string, downloadUrl: string, format?: string }, db: LibraryDB, fetchImpl?: typeof fetch, blockedHashes?: Set<string>, maxRetries?: number, onProgress?: (p: { phase: string, percent: number, receivedBytes: number }) => void }) -> Promise<{ ok: boolean, status: string, userMessage: string, song?: Object }>`

- [ ] **Step 1: Crear `catalogo-familiar.json` y escribir las pruebas fallidas en `tests/music-sources.test.js`**

```javascript
import { test, assert } from './test-harness.js';
import { createLibraryDB } from '../src/storage/library-db.js';
import {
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
        response: { docs: [{ identifier: 'banda-sinaloense-coleccion', title: 'Colección Banda Sinaloense', creator: 'Banda Libre' }] },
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
  });

  assert.equal(attempts, 3);
  assert.equal(res.ok, true);
  assert.equal((await db.listSongs()).length, 1);
});

test('si el internet se cae definitivamente tras los reintentos no guarda basura y responde en español claro', async () => {
  const db = createLibraryDB({ memoryOnly: true });
  await db.init();
  const deadFetch = async () => { throw new Error('NetworkError when attempting to fetch resource'); };

  const res = await downloadAndVerifySong({
    item: { title: 'Canción Lejana', artist: 'Banda', downloadUrl: 'https://example.com/a.mp3' },
    db,
    fetchImpl: deadFetch,
    maxRetries: 2,
  });

  assert.equal(res.ok, false);
  assert.match(res.userMessage, /internet|conexión/i);
  assert.equal((await db.listSongs()).length, 0);
});
```

- [ ] **Step 2: Ejecutar prueba para verificar que falla**

Run: `python tests/run_tests.py --suite music-sources`
Expected: FAIL al cargar `../src/search/music-sources.js`.

- [ ] **Step 3: Implementar `src/search/music-sources.js`**

Consultas paralelas tolerantes a fallos (`Promise.allSettled`) contra `./catalogo-familiar.json`, Internet Archive (`advancedsearch.php` + `metadata/{identifier}` filtrando archivos reales `.mp3/.ogg/.flac`) y Audius (`https://api.audius.co` -> `/v1/tracks/search`), más descargador `downloadAndVerifySong` con seguimiento de `ReadableStream`, rechazo de `Content-Type` peligrosos (`text/html`, ejecutables), hasta 3 reintentos con espera progresiva para internet rural lento y escaneo obligatorio con `scanAndSanitizeAudio` antes de guardar en `LibraryDB`.

- [ ] **Step 4: Ejecutar pruebas y verificar que pasan**

Run: `python tests/run_tests.py --suite music-sources`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add catalogo-familiar.json src/search/music-sources.js tests/music-sources.test.js tests/runner.html; git commit -m "feat(search): add multi-source free music finder and slow-network resilient safe downloader"
```

---

### Task 5: Motor de Audio Sonidero (Cola con Seguro de Fiesta, Karaoke para Banda, Ecualizador Extra y Atenuador de Micrófono)

**Files:**
- Create: `src/audio/dsp-engine.js`
- Test: `tests/dsp-engine.test.js`

**Interfaces:**
- Consumes: objetos canción de `LibraryDB`
- Produces:
  - `EQ_BANDS: Array<{ freq: number, label: string, type: BiquadFilterType }>` (60, 170, 400, 1000, 3000, 10000 Hz)
  - `EQ_PRESETS: Record<'plano' | 'banda' | 'cumbia' | 'voz' | 'suave', number[]>`
  - `processKaraokeStereoBlock(leftIn: Float32Array, rightIn: Float32Array, options: { enabled: boolean, intensity: 'suave' | 'normal' | 'maximo', sampleRate?: number, lpState?: { prev: number } }) -> { leftOut: Float32Array, rightOut: Float32Array }`
  - `createSonideroController(options?: { partyLockSec?: number }) -> SonideroController`
  - `createWebAudioGraph(audioContext: BaseAudioContext, mediaElement: HTMLMediaElement, controller: SonideroController) -> Object`
  - `triggerAmbientEffect(audioContext: BaseAudioContext, effectId: 'fanfarria' | 'sirena' | 'redoble' | 'campana') -> void`
  - `generateOfflineDemoWavBytes() -> Uint8Array` (canción instrumental alegre de prueba generada 100% offline para verificar bocinas, karaoke y ecualizador recién instalada sin internet)

- [ ] **Step 1: Escribir las pruebas fallidas en `tests/dsp-engine.test.js`**

```javascript
import { test, assert } from './test-harness.js';
import {
  EQ_BANDS,
  EQ_PRESETS,
  processKaraokeStereoBlock,
  createSonideroController,
  generateOfflineDemoWavBytes,
} from '../src/audio/dsp-engine.js';
import { detectAudioFormat } from '../src/security/scanner.js';

test('Karaoke cancela una voz central de 1000 Hz pero preserva graves de tuba a 75 Hz (<160 Hz)', () => {
  const sampleRate = 44100;
  const N = 4410;
  const voiceL = new Float32Array(N);
  const voiceR = new Float32Array(N);
  const tubaL = new Float32Array(N);
  const tubaR = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const t = i / sampleRate;
    const v = Math.sin(2 * Math.PI * 1000 * t);
    const b = Math.sin(2 * Math.PI * 75 * t);
    voiceL[i] = v;
    voiceR[i] = v;
    tubaL[i] = b;
    tubaR[i] = b;
  }

  const outVoice = processKaraokeStereoBlock(voiceL, voiceR, { enabled: true, intensity: 'maximo', sampleRate });
  const outTuba = processKaraokeStereoBlock(tubaL, tubaR, { enabled: true, intensity: 'maximo', sampleRate });

  const rms = (arr) => Math.sqrt(arr.slice(1000).reduce((s, x) => s + x * x, 0) / (arr.length - 1000));
  assert.ok(rms(outVoice.leftOut) < 0.18, 'La voz central de 1 kHz debe reducirse drásticamente');
  assert.ok(rms(outTuba.leftOut) > 0.45, 'La tuba de 75 Hz debe conservar cuerpo y potencia');
});

test('Seguro de Fiesta evita cortar por accidente una canción que lleva >15s sonando, EQ inicia apagado y genera WAV demo válido', () => {
  const ctrl = createSonideroController({ partyLockSec: 15 });
  assert.equal(ctrl.getState().eqEnabled, false);
  assert.equal(EQ_BANDS.length, 6);
  assert.equal(EQ_PRESETS.banda.length, 6);

  const first = ctrl.requestPlayTrack({ id: '1', title: 'El Sinaloense' }, 0);
  assert.equal(first.action, 'playing');

  const accidental = ctrl.requestPlayTrack({ id: '2', title: 'La Chona' }, 40, false);
  assert.equal(accidental.action, 'confirm_required');
  assert.equal(ctrl.getState().currentSong.id, '1');

  ctrl.enqueueNext({ id: '2', title: 'La Chona' });
  const next = ctrl.advanceQueue();
  assert.equal(next.id, '2');

  ctrl.setMicTalkover(true);
  assert.equal(ctrl.getState().targetMasterGain, 0.2);
  ctrl.setMicTalkover(false);
  assert.equal(ctrl.getState().targetMasterGain, 1.0);

  const wavDemo = generateOfflineDemoWavBytes();
  assert.equal(detectAudioFormat(wavDemo), 'wav');
});
```

- [ ] **Step 2: Ejecutar prueba para verificar que falla**

Run: `python tests/run_tests.py --suite dsp-engine`
Expected: FAIL al cargar `../src/audio/dsp-engine.js`.

- [ ] **Step 3: Implementar `src/audio/dsp-engine.js`**

Implementar grafo `Web Audio API` con cancelación vocal central (`ChannelSplitterNode` + sustracción `mid` ponderada + `BiquadFilterNode` lowpass `160 Hz` que rescata la tuba y la tambora), 6 filtros `BiquadFilterNode` para el Ecualizador Extra (puenteado en `0 dB` cuando `eqEnabled === false`), `DynamicsCompressorNode` como nivelador anti-saturación, rampa suave `setTargetAtTime` para *Hablar por Micrófono* (`0.20`) y *Crossfade*, sintetizador de 4 efectos de ambiente y generador de pista WAV estéreo de prueba (ritmo estilo banda con tuba en centro grave, armonía lateral y melodía vocal central a 880 Hz para que el familiar pueda comprobar con sus propios oídos cómo desaparece la melodía central y queda sonando la tuba al activar Karaoke).

- [ ] **Step 4: Ejecutar pruebas y verificar que pasan**

Run: `python tests/run_tests.py --suite dsp-engine`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/audio/dsp-engine.js tests/dsp-engine.test.js tests/runner.html; git commit -m "feat(audio): add Banda bass-preserving karaoke DSP, optional 6-band EQ, party lock queue, and demo synth"
```

---

### Task 6: PWA Instalable en Windows y Auto-Actualización sin Cortar Eventos

**Files:**
- Create: `version.json`
- Create: `manifest.webmanifest`
- Create: `assets/icon-192.svg`
- Create: `assets/icon-512.svg`
- Create: `sw.js`
- Create: `src/pwa/updater.js`
- Test: `tests/updater.test.js`

**Interfaces:**
- Consumes: estado `isPlaying` del reproductor (`SonideroController`)
- Produces:
  - `createAutoUpdater(params: { currentVersion: string, isPlayingFn: () => boolean, fetchImpl?: typeof fetch, applyReloadFn: () => void, onStatusChange?: (status: Object) => void }) -> AutoUpdater`

- [ ] **Step 1: Escribir las pruebas fallidas en `tests/updater.test.js`**

```javascript
import { test, assert } from './test-harness.js';
import { createAutoUpdater } from '../src/pwa/updater.js';

test('pospone la actualización mientras hay música sonando en vivo y la activa apenas se detiene', async () => {
  let playing = true;
  let waitingMessages = [];

  const updater = createAutoUpdater({
    currentVersion: '1.0.0',
    isPlayingFn: () => playing,
    fetchImpl: async () => new Response(JSON.stringify({ version: '1.1.0', notes: 'Mejoras nuevas' }), { status: 200 }),
    applyReloadFn: () => {},
  });

  updater.notifyServiceWorkerWaiting({
    postMessage: (msg) => waitingMessages.push(msg),
  });

  const check = await updater.checkForRemoteUpdate();
  assert.equal(check.updateAvailable, true);
  assert.equal(check.deferred, true);
  assert.equal(waitingMessages.length, 0);

  playing = false;
  updater.onPlaybackStopped();
  assert.deepEqual(waitingMessages[0], { type: 'SKIP_WAITING' });
});

test('si no hay música sonando aplica la actualización del Service Worker automáticamente', () => {
  let waitingMessages = [];
  const updater = createAutoUpdater({
    currentVersion: '1.0.0',
    isPlayingFn: () => false,
    applyReloadFn: () => {},
  });

  updater.notifyServiceWorkerWaiting({
    postMessage: (msg) => waitingMessages.push(msg),
  });

  assert.deepEqual(waitingMessages[0], { type: 'SKIP_WAITING' });
});
```

- [ ] **Step 2: Ejecutar prueba para verificar que falla**

Run: `python tests/run_tests.py --suite updater`
Expected: FAIL al cargar `../src/pwa/updater.js`.

- [ ] **Step 3: Crear `version.json`, `manifest.webmanifest`, iconos SVG, `sw.js` y `src/pwa/updater.js`**

Implementar manifiesto PWA standalone para Windows, iconos SVG de consola de sonido, Service Worker offline-first con caché versionada y protocolo `SKIP_WAITING` controlado por `updater.js` para jamás interrumpir música activa, más captura de `beforeinstallprompt` y escucha automática del evento `online` cuando vuelve el internet en el pueblo.

- [ ] **Step 4: Ejecutar pruebas y verificar que pasan**

Run: `python tests/run_tests.py --suite updater`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add version.json manifest.webmanifest assets/ sw.js src/pwa/updater.js tests/updater.test.js tests/runner.html; git commit -m "feat(pwa): add Windows PWA manifest, offline service worker, and party-safe auto-updater"
```

---

### Task 7: Interfaz Amigable "Consola Sonidero", Integración Completa y Despliegue en GitHub Pages

**Files:**
- Create: `index.html`
- Create: `styles/main.css`
- Create: `src/ui/app.js`
- Create: `.github/workflows/deploy.yml`
- Create: `README.md`
- Test: `tests/app-integration.test.js`

**Interfaces:**
- Consumes: todos los módulos creados en Tasks 1–6
- Produces: aplicación PWA completa lista para usar en Windows y publicar en GitHub Pages

- [ ] **Step 1: Escribir prueba de integración en `tests/app-integration.test.js`**

```javascript
import { test, assert } from './test-harness.js';

test('index.html, manifest.webmanifest y sw.js usan rutas relativas para GitHub Pages y todos los activos precacheados existen', async () => {
  const html = await (await fetch('../index.html')).text();
  const manifest = await (await fetch('../manifest.webmanifest')).json();
  const sw = await (await fetch('../sw.js')).text();

  assert.ok(!html.includes('href="/'), 'No debe tener href absolutos desde raíz');
  assert.ok(!html.includes('src="/'), 'No debe tener src absolutos desde raíz');
  assert.equal(manifest.start_url, './index.html');

  const matches = [...sw.matchAll(/'(\.\/[^']+)'/g)].map((m) => m[1]);
  assert.ok(matches.length >= 8);
  for (const relPath of matches) {
    const target = relPath === './' ? '../index.html' : `../${relPath.slice(2)}`;
    const resp = await fetch(target);
    assert.equal(resp.status, 200, `Activo faltante en Service Worker: ${relPath}`);
  }

  for (const label of ['Mi Música', 'Descargar Música', 'Karaoke y Ecualizador', 'Memoria USB', 'Hablar']) {
    assert.ok(html.includes(label), `Falta etiqueta clave en UI: ${label}`);
  }
});
```

- [ ] **Step 2: Ejecutar prueba para verificar que falla**

Run: `python tests/run_tests.py --suite app-integration`
Expected: FAIL (404 en `../index.html`).

- [ ] **Step 3: Implementar `index.html`, `styles/main.css`, `src/ui/app.js`, `.github/workflows/deploy.yml` y `README.md`**

1. **Interfaz tipo Consola Sonidera Fácil:** Botones de `>= 52px`, tipografía grande de alto contraste, semáforo visible `CON INTERNET` / `SIN INTERNET (MODO PUEBLO)`, botón `Instalar Aplicación en Windows`, y las 5 pestañas claras (*🎵 Mi Música*, *⬇️ Descargar Música*, *🎤 Karaoke y Ecualizador*, *💾 Memoria USB*, *⚙️ Ayuda y Estado*).
2. **Reproductor fijo inferior:** Título enorme legible a distancia, `⏮`, `▶/⏸`, `⏭`, barra de tiempo gruesa, volumen, botón `🗣️ Hablar (Bajar Música)`, acceso rápido `🎤 Karaoke`, indicador `🔒 Seguro de Fiesta` con modal de confirmación claro, y visor/editor de Letras Gigantes.
3. **`.github/workflows/deploy.yml` + `README.md`:** Despliegue automático a GitHub Pages en cada push a `main` y guía clara en español para instalarlo en la computadora del familiar y enviarle canciones nuevas a distancia mediante `catalogo-familiar.json`.

- [ ] **Step 4: Ejecutar la suite completa de pruebas y verificar en navegador interactivo**

Run: `python tests/run_tests.py --suite all`
Expected: PASS en todas las suites (`scanner`, `library-db`, `usb-transfer`, `music-sources`, `dsp-engine`, `updater`, `app-integration`).

- [ ] **Step 5: Commit final**

```powershell
git add index.html styles/ src/ui/ .github/ README.md tests/app-integration.test.js tests/runner.html; git commit -m "feat(ui): complete Sonidero PWA console UI, offline/online integration, and GitHub Pages workflow"
```
