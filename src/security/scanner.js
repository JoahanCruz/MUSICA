const DANGEROUS_EXTENSIONS = new Set([
  'exe', 'scr', 'lnk', 'bat', 'cmd', 'vbs', 'vbe', 'ps1', 'psm1',
  'js', 'jse', 'wsf', 'wsh', 'hta', 'msi', 'msp', 'dll', 'com',
  'pif', 'jar', 'inf', 'reg', 'cpl', 'sh', 'php', 'py', 'iso', 'img',
]);

const HIGH_RISK_INNER_EXTENSIONS = new Set([
  'exe', 'scr', 'lnk', 'bat', 'cmd', 'vbs', 'ps1', 'hta', 'msi', 'pif', 'com', 'js', 'wsf',
]);

const SUSPICIOUS_TEXT_PATTERNS = [
  '<script',
  'javascript:',
  'powershell',
  'cmd.exe',
  'wscript',
  'cscript',
  'mshta',
  'rundll32',
  'regsvr32',
  'eval(',
  'this program cannot be run in dos mode',
  'autorun]',
];

const BITRATES_MPEG1 = {
  3: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], // Layer I
  2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],    // Layer II
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],     // Layer III
};

const BITRATES_MPEG2 = {
  3: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],    // Layer I
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],         // Layer II
  1: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],         // Layer III
};

const SAMPLE_RATES = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000],  // MPEG 2.5
};

function hasBidiOrControlChars(name) {
  return /[\u0000-\u001F\u202A-\u202E\u2066-\u2069]/.test(name);
}

export function isSuspiciousUsbSidecarFile(fileName) {
  const raw = String(fileName || '').trim();
  if (!raw) return false;
  if (hasBidiOrControlChars(raw)) return true;

  const base = raw.split(/[\\/]/).pop().toLowerCase();
  if (base === 'autorun.inf' || base === 'desktop.ini.exe') return true;

  const parts = base.split('.').filter(Boolean);
  if (parts.length < 2) return false;
  const lastExt = parts[parts.length - 1];
  if (DANGEROUS_EXTENSIONS.has(lastExt)) return true;

  for (let i = 1; i < parts.length - 1; i++) {
    if (HIGH_RISK_INNER_EXTENSIONS.has(parts[i])) return true;
  }
  return false;
}

export async function computeSha256Hex(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const copy = u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength
    ? u8.buffer
    : u8.slice().buffer;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < arr.length; i++) {
    hex += arr[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function asciiAt(bytes, offset, text) {
  if (offset < 0 || offset + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function startsWithDangerousMagic(bytes) {
  if (bytes.length < 2) return false;
  // Windows MZ / DOS / PE executable
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  // Linux ELF executable
  if (bytes.length >= 4 && bytes[0] === 0x7f && asciiAt(bytes, 1, 'ELF')) return true;
  // ZIP / JAR / MSI / Office macro package disguised as audio
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return true;
  // OLE Compound File (.msi, .doc, .xls)
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return true;
  // Shell script shebang
  if (bytes[0] === 0x23 && bytes[1] === 0x21) return true;
  return false;
}

export function parseMpegFrameHeader(bytes, offset) {
  if (offset < 0 || offset + 4 > bytes.length) return null;
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];

  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;

  const versionBits = (b1 >> 3) & 0x03;
  if (versionBits === 0x01) return null; // reservado

  const layerBits = (b1 >> 1) & 0x03;
  if (layerBits === 0x00) return null; // reservado

  const bitrateIdx = (b2 >> 4) & 0x0f;
  if (bitrateIdx === 0x00 || bitrateIdx === 0x0f) return null;

  const sampleRateIdx = (b2 >> 2) & 0x03;
  if (sampleRateIdx === 0x03) return null;

  const padding = (b2 >> 1) & 0x01;
  const bitrateTable = versionBits === 0x03 ? BITRATES_MPEG1[layerBits] : BITRATES_MPEG2[layerBits];
  const bitrateKbps = bitrateTable ? bitrateTable[bitrateIdx] : 0;
  const sampleRate = SAMPLE_RATES[versionBits]?.[sampleRateIdx] || 0;
  if (!bitrateKbps || !sampleRate) return null;

  const bitrateBps = bitrateKbps * 1000;
  let frameLength = 0;
  if (layerBits === 0x03) {
    frameLength = Math.floor((12 * bitrateBps / sampleRate + padding) * 4);
  } else if (layerBits === 0x01 && versionBits !== 0x03) {
    frameLength = Math.floor((72 * bitrateBps) / sampleRate + padding);
  } else {
    frameLength = Math.floor((144 * bitrateBps) / sampleRate + padding);
  }

  if (frameLength < 24 || frameLength > 8192) return null;
  return { frameLength, bitrateKbps, sampleRate };
}

function readId3v2Length(bytes) {
  if (bytes.length < 10 || !asciiAt(bytes, 0, 'ID3')) return 0;
  const verMajor = bytes[3];
  const flags = bytes[5];
  if (verMajor > 10) return 0;
  const b6 = bytes[6];
  const b7 = bytes[7];
  const b8 = bytes[8];
  const b9 = bytes[9];
  if ((b6 | b7 | b8 | b9) & 0x80) return 0;
  const tagBodyLen = (b6 << 21) | (b7 << 14) | (b8 << 7) | b9;
  const footerLen = (flags & 0x10) ? 10 : 0;
  return 10 + tagBodyLen + footerLen;
}

const VIDEO_FTYP_BRANDS = new Set([
  'isom', 'mp41', 'mp42', 'avc1', 'M4V ', 'MSNV', 'iso2', 'iso5', 'iso6', 'dash',
]);

function getExtensionLower(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx + 1).toLowerCase();
}

export function detectAudioFormat(bytes, fileName = '') {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;
  if (startsWithDangerousMagic(bytes)) return null;

  const ext = getExtensionLower(fileName);

  if (asciiAt(bytes, 0, 'RIFF') && asciiAt(bytes, 8, 'WAVE')) return 'wav';
  if (asciiAt(bytes, 0, 'OggS')) return 'ogg';
  if (asciiAt(bytes, 0, 'fLaC')) return 'flac';

  if (asciiAt(bytes, 4, 'ftyp')) {
    const boxSize = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    if (boxSize < 16 || boxSize > Math.min(4096, bytes.length)) return null;
    const majorBrand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (ext === 'm4a' || majorBrand === 'M4A ' || majorBrand === 'M4B ') return 'm4a';
    if (ext === 'mp4' || ext === 'm4v' || VIDEO_FTYP_BRANDS.has(majorBrand)) return 'mp4';
    return 'm4a';
  }

  // WebM EBML header (0x1A 0x45 0xDF 0xA3)
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    const headerScanLen = Math.min(bytes.length, 64);
    let headerAscii = '';
    for (let i = 0; i < headerScanLen; i++) {
      const c = bytes[i];
      headerAscii += (c >= 32 && c <= 126) ? String.fromCharCode(c).toLowerCase() : ' ';
    }
    if (ext === 'webm' || headerAscii.includes('webm')) return 'webm';
  }

  const id3Len = readId3v2Length(bytes);
  const searchLimit = Math.min(bytes.length - 4, id3Len + 4096);
  for (let pos = id3Len; pos <= searchLimit; pos++) {
    const first = parseMpegFrameHeader(bytes, pos);
    if (first) {
      const nextPos = pos + first.frameLength;
      if (nextPos === bytes.length || parseMpegFrameHeader(bytes, nextPos)) {
        return 'mp3';
      }
    }
    // Si no tenía cabecera ID3, solo aceptamos sincronía al inicio (o tras pocos bytes nulos)
    if (id3Len === 0 && bytes[pos] !== 0x00) break;
  }

  return null;
}

function scanRegionForThreats(bytes, start = 0, end = bytes.length) {
  const slice = bytes.subarray(start, Math.min(end, bytes.length));
  const threats = [];

  if (slice.length >= 2 && slice[0] === 0x4d && slice[1] === 0x5a) {
    threats.push('Cabecera de ejecutable Windows (MZ) detectada');
  }

  // Escaneo de texto ASCII en minúsculas para scripts y comandos maliciosos
  // En archivos grandes (>1 MB, p.ej. videos MP4) escaneamos inicio y cola final
  const headScanLen = Math.min(slice.length, 512 * 1024);
  let text = '';
  for (let i = 0; i < headScanLen; i++) {
    const c = slice[i];
    text += (c >= 32 && c <= 126) ? String.fromCharCode(c).toLowerCase() : ' ';
  }

  if (slice.length > 1024 * 1024) {
    const tailStart = Math.max(headScanLen, slice.length - 256 * 1024);
    text += ' ';
    for (let i = tailStart; i < slice.length; i++) {
      const c = slice[i];
      text += (c >= 32 && c <= 126) ? String.fromCharCode(c).toLowerCase() : ' ';
    }
  }

  for (const pat of SUSPICIOUS_TEXT_PATTERNS) {
    if (text.includes(pat)) {
      threats.push(`Código o comando sospechoso detectado (${pat})`);
    }
  }

  // Buscar firma PE ejecutable incrustada ("MZ" seguido cerca por "PE\0\0")
  for (let i = 0; i + 68 < slice.length; i++) {
    if (slice[i] === 0x4d && slice[i + 1] === 0x5a) {
      const peOffset = slice[i + 60] | (slice[i + 61] << 8) | (slice[i + 62] << 16) | (slice[i + 63] << 24);
      if (peOffset > 0 && peOffset < 1024 && i + peOffset + 4 <= slice.length) {
        if (
          slice[i + peOffset] === 0x50 &&
          slice[i + peOffset + 1] === 0x45 &&
          slice[i + peOffset + 2] === 0x00 &&
          slice[i + peOffset + 3] === 0x00
        ) {
          threats.push('Programa ejecutable Windows PE oculto dentro del archivo');
          break;
        }
      }
    }
  }

  return threats;
}

function sanitizeMp3Bytes(bytes) {
  const threatsRemoved = [];
  const id3Len = readId3v2Length(bytes);

  if (id3Len > 0) {
    if (id3Len >= bytes.length) {
      return { ok: false, threats: ['Etiqueta ID3 corrupta que abarca todo el archivo'] };
    }
    const tagThreats = scanRegionForThreats(bytes, 0, id3Len);
    if (tagThreats.length > 0) {
      threatsRemoved.push(...tagThreats.map((t) => `En metadatos iniciales: ${t}`));
    }
  }

  let firstFramePos = -1;
  const searchEnd = Math.min(bytes.length - 4, id3Len + 4096);
  for (let pos = id3Len; pos <= searchEnd; pos++) {
    const hdr = parseMpegFrameHeader(bytes, pos);
    if (hdr && (pos + hdr.frameLength === bytes.length || parseMpegFrameHeader(bytes, pos + hdr.frameLength))) {
      firstFramePos = pos;
      break;
    }
  }

  if (firstFramePos < 0) {
    return { ok: false, threats: ['No se encontraron cuadros de audio MP3 auténticos'] };
  }

  if (firstFramePos > id3Len) {
    const gapThreats = scanRegionForThreats(bytes, id3Len, firstFramePos);
    if (gapThreats.length > 0) {
      threatsRemoved.push(...gapThreats);
    }
  }

  let cursor = firstFramePos;
  let validFrames = 0;
  while (cursor + 4 <= bytes.length) {
    const hdr = parseMpegFrameHeader(bytes, cursor);
    if (!hdr || cursor + hdr.frameLength > bytes.length) break;
    cursor += hdr.frameLength;
    validFrames += 1;
  }

  if (validFrames < 3) {
    return { ok: false, threats: ['El archivo contiene muy pocos datos de audio válidos o está dañado'] };
  }

  // Revisar cola posterior a los frames de audio
  const trailingLen = bytes.length - cursor;
  let stripTrailing = false;
  if (trailingLen > 0) {
    const isCleanId3v1 =
      trailingLen === 128 &&
      asciiAt(bytes, cursor, 'TAG') &&
      scanRegionForThreats(bytes, cursor, bytes.length).length === 0;

    if (!isCleanId3v1) {
      stripTrailing = true;
      const tailThreats = scanRegionForThreats(bytes, cursor, bytes.length);
      if (tailThreats.length > 0) {
        threatsRemoved.push(...tailThreats.map((t) => `En cola final del archivo: ${t}`));
      } else {
        threatsRemoved.push(`Datos extraños no musicales al final (${trailingLen} bytes eliminados)`);
      }
    }
  }

  // Asegurar que el flujo de frames de audio en sí no tenga código ejecutable infiltrado
  const audioStreamThreats = scanRegionForThreats(bytes, firstFramePos, cursor);
  if (audioStreamThreats.length > 0) {
    return { ok: false, threats: audioStreamThreats };
  }

  const mustRebuild = threatsRemoved.length > 0 || stripTrailing;
  if (mustRebuild) {
    const cleanAudioOnly = bytes.slice(firstFramePos, cursor);
    return {
      ok: true,
      sanitized: true,
      cleanBytes: cleanAudioOnly,
      threats: threatsRemoved,
    };
  }

  return {
    ok: true,
    sanitized: false,
    cleanBytes: bytes,
    threats: [],
  };
}

export async function scanAndSanitizeAudio({
  fileName,
  bytes,
  isOnline = false,
  blockedHashes = null,
  onlineHashChecker = null,
  decodeValidator = null,
}) {
  const safeName = String(fileName || '').trim();
  if (!safeName || hasBidiOrControlChars(safeName)) {
    return {
      status: 'blocked',
      format: null,
      cleanBytes: null,
      sha256: null,
      threats: ['Nombre de archivo manipulado con caracteres ocultos peligrosos'],
      userMessage: 'Bloqueado por seguridad: el nombre del archivo usa caracteres ocultos típicos de virus.',
    };
  }

  if (isSuspiciousUsbSidecarFile(safeName)) {
    return {
      status: 'blocked',
      format: null,
      cleanBytes: null,
      sha256: null,
      threats: [`Extensión ejecutable o peligrosa en "${safeName}"`],
      userMessage: `Bloqueado por seguridad: "${safeName}" es un programa o acceso directo peligroso, no una canción.`,
    };
  }

  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (u8.byteLength < 32) {
    return {
      status: 'blocked',
      format: null,
      cleanBytes: null,
      sha256: null,
      threats: ['Archivo vacío o demasiado pequeño para ser música'],
      userMessage: `No se pudo usar "${safeName}" porque está vacío o incompleto.`,
    };
  }

  if (startsWithDangerousMagic(u8)) {
    return {
      status: 'blocked',
      format: null,
      cleanBytes: null,
      sha256: null,
      threats: ['Ejecutable o paquete binario disfrazado con nombre de canción'],
      userMessage: `¡Virus o programa bloqueado! "${safeName}" fingía ser música pero contiene un archivo ejecutable peligroso.`,
    };
  }

  const originalHash = await computeSha256Hex(u8);
  if (blockedHashes && blockedHashes.has(originalHash)) {
    return {
      status: 'blocked',
      format: null,
      cleanBytes: null,
      sha256: originalHash,
      threats: ['Huella digital SHA-256 registrada en lista negra de malware'],
      userMessage: `¡Archivo peligroso bloqueado! "${safeName}" coincide con un virus conocido y fue eliminado.`,
    };
  }

  const format = detectAudioFormat(u8, safeName);
  if (!format) {
    return {
      status: 'blocked',
      format: null,
      cleanBytes: null,
      sha256: originalHash,
      threats: ['Formato interno desconocido o no corresponde a audio o video real'],
      userMessage: `Bloqueado: "${safeName}" no es un archivo de audio o video auténtico o está dañado.`,
    };
  }

  let workingBytes = u8;
  let wasSanitized = false;
  let threatsNotes = [];

  if (format === 'mp3') {
    const mp3Check = sanitizeMp3Bytes(u8);
    if (!mp3Check.ok) {
      return {
        status: 'blocked',
        format: null,
        cleanBytes: null,
        sha256: originalHash,
        threats: mp3Check.threats,
        userMessage: `No es posible guardar "${safeName}" porque lleva código peligroso incrustado dentro del audio.`,
      };
    }
    workingBytes = mp3Check.cleanBytes;
    wasSanitized = mp3Check.sanitized;
    threatsNotes = mp3Check.threats;
  } else {
    // Para WAV: recortar datos pegados después del bloque RIFF si el interior está limpio
    if (format === 'wav' && u8.byteLength >= 12) {
      const riffSize = (u8[4] | (u8[5] << 8) | (u8[6] << 16) | (u8[7] << 24)) >>> 0;
      const expectedTotal = riffSize + 8;
      if (expectedTotal >= 44 && expectedTotal < u8.byteLength) {
        workingBytes = u8.slice(0, expectedTotal);
        wasSanitized = true;
        threatsNotes.push('Datos extraños pegados al final del WAV eliminados');
      }
    }
    const innerThreats = scanRegionForThreats(workingBytes, 0, workingBytes.byteLength);
    if (innerThreats.length > 0) {
      return {
        status: 'blocked',
        format: null,
        cleanBytes: null,
        sha256: originalHash,
        threats: innerThreats,
        userMessage: `No es posible guardar "${safeName}" porque contiene código sospechoso o virus en su interior.`,
      };
    }
  }

  const finalSha256 = wasSanitized ? await computeSha256Hex(workingBytes) : originalHash;
  if (blockedHashes && blockedHashes.has(finalSha256)) {
    return {
      status: 'blocked',
      format: null,
      cleanBytes: null,
      sha256: finalSha256,
      threats: ['Huella digital del audio en lista negra de amenazas'],
      userMessage: `¡Archivo peligroso bloqueado! "${safeName}" fue detectado en la lista de virus conocidos.`,
    };
  }

  if (isOnline && typeof onlineHashChecker === 'function') {
    try {
      const onlineVerdict = await onlineHashChecker(finalSha256);
      if (onlineVerdict && onlineVerdict.malicious) {
        return {
          status: 'blocked',
          format: null,
          cleanBytes: null,
          sha256: finalSha256,
          threats: [`Detectado como malicioso por ${onlineVerdict.source || 'verificación online'}`],
          userMessage: `¡Bloqueado por verificación en línea! "${safeName}" fue reportado con virus y se descartó.`,
        };
      }
    } catch {
      // Si el internet del pueblo parpadea, mantenemos activa toda la validación offline ya aprobada
    }
  }

  if (typeof decodeValidator === 'function') {
    let decodable = false;
    try {
      decodable = Boolean(await decodeValidator(workingBytes, format));
    } catch {
      decodable = false;
    }
    if (!decodable) {
      return {
        status: 'blocked',
        format: null,
        cleanBytes: null,
        sha256: finalSha256,
        threats: ['El audio falló la prueba de decodificación aislada'],
        userMessage: `No se guardó "${safeName}" porque el audio está corrupto y podría trabar el reproductor.`,
      };
    }
  }

  return {
    status: wasSanitized ? 'sanitized' : 'clean',
    format,
    cleanBytes: workingBytes,
    sha256: finalSha256,
    threats: threatsNotes,
    userMessage: wasSanitized
      ? `Se limpiaron datos extraños de raíz en "${safeName}" y la canción quedó segura.`
      : `"${safeName}" revisada y libre de amenazas.`,
  };
}
