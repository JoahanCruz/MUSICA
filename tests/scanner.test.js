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

function buildMinimalFtypBox(brand = 'mp42', payloadSize = 128) {
  const enc = new TextEncoder();
  const ftyp = new Uint8Array([
    0x00, 0x00, 0x00, 0x18,
    ...enc.encode('ftyp'),
    ...enc.encode(brand),
    0x00, 0x00, 0x00, 0x00,
    ...enc.encode(brand),
    ...enc.encode('isom'),
  ]);
  const moovSize = 8 + payloadSize;
  const moov = new Uint8Array(moovSize);
  moov[0] = (moovSize >> 24) & 0xff;
  moov[1] = (moovSize >> 16) & 0xff;
  moov[2] = (moovSize >> 8) & 0xff;
  moov[3] = moovSize & 0xff;
  moov.set(enc.encode('moov'), 4);
  const out = new Uint8Array(ftyp.length + moov.length);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  return out;
}

test('acepta video MP4 limpio (ftyp + moov) con formato mp4 y bloquea ejecutable MZ o script oculto disfrazado de .mp4', async () => {
  const mp4 = buildMinimalFtypBox('mp42', 128);
  const m4a = buildMinimalFtypBox('M4A ', 128);
  assert.equal(detectAudioFormat(mp4, 'Karaoke_Banda.mp4'), 'mp4');
  assert.equal(detectAudioFormat(m4a, 'Solo_Audio.m4a'), 'm4a');

  let receivedFormat = null;
  const resClean = await scanAndSanitizeAudio({
    fileName: 'Karaoke_Banda.mp4',
    bytes: mp4,
    decodeValidator: async (_bytes, fmt) => {
      receivedFormat = fmt;
      return true;
    },
  });
  assert.equal(resClean.status, 'clean');
  assert.equal(resClean.format, 'mp4');
  assert.equal(receivedFormat, 'mp4');

  const fakeExe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, ...new TextEncoder().encode('This program cannot be run in DOS mode')]);
  const resMz = await scanAndSanitizeAudio({ fileName: 'Karaoke.mp4', bytes: fakeExe });
  assert.equal(resMz.status, 'blocked');

  const scriptPayload = new TextEncoder().encode('<script>powershell -enc AAAA</script>');
  const dirtyMp4 = new Uint8Array(mp4.length + scriptPayload.length);
  dirtyMp4.set(mp4, 0);
  dirtyMp4.set(scriptPayload, mp4.length);
  const resScript = await scanAndSanitizeAudio({ fileName: 'Karaoke_Sucio.mp4', bytes: dirtyMp4 });
  assert.equal(resScript.status, 'blocked');

  const resDouble = await scanAndSanitizeAudio({ fileName: 'Karaoke.mp4.exe', bytes: mp4 });
  assert.equal(resDouble.status, 'blocked');
});
