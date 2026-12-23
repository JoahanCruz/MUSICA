const LRC_TAG_RE = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const LRC_META_RE = /^\[(ti|ar|al|by|offset|re|ve|length):.*\]$/i;

export function parseLrcSyncedLines(rawLrc) {
  if (!rawLrc) return [];
  const rawLines = String(rawLrc).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const parsed = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || LRC_META_RE.test(trimmed)) continue;

    const tags = [...trimmed.matchAll(LRC_TAG_RE)];
    if (tags.length === 0) continue;

    const text = trimmed.replace(LRC_TAG_RE, '').replace(/\s+/g, ' ').trim();
    if (!text) continue;

    for (const match of tags) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      const fracStr = match[3] || '';
      const frac = fracStr
        ? parseInt(fracStr, 10) / Math.pow(10, fracStr.length)
        : 0;
      const timeSec = Number((minutes * 60 + seconds + frac).toFixed(3));
      parsed.push({ timeSec, text });
    }
  }

  return parsed.sort((a, b) => a.timeSec - b.timeSec);
}

export function parseSyncedOrPlainLyrics({ lyrics = '', lyricsLrc = '', durationSec = 0 } = {}) {
  const fromLrcField = parseLrcSyncedLines(lyricsLrc);
  if (fromLrcField.length > 0) {
    return { mode: 'synced', lines: fromLrcField };
  }

  const fromLyricsField = parseLrcSyncedLines(lyrics);
  if (fromLyricsField.length > 0) {
    return { mode: 'synced', lines: fromLyricsField };
  }

  const plainLines = String(lyrics || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (plainLines.length === 0) {
    return { mode: 'none', lines: [] };
  }

  // Distribuir suavemente entre ~12% (máx 14s para intros de banda) y ~92% de la duración
  const dur = Number(durationSec) > 0 ? Number(durationSec) : plainLines.length * 4;
  const startSec = Math.min(14, dur * 0.12);
  const usableSpan = Math.max(plainLines.length, dur * 0.80);
  const step = usableSpan / plainLines.length;

  const lines = plainLines.map((text, idx) => ({
    timeSec: Number((startSec + idx * step).toFixed(2)),
    text,
  }));

  return { mode: 'proportional', lines };
}

export function findActiveLyricIndex(lines, currentTimeSec, offsetSec = 0) {
  if (!Array.isArray(lines) || lines.length === 0) return -1;
  const t = (Number(currentTimeSec) || 0) + (Number(offsetSec) || 0);
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (t >= lines[i].timeSec) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}
