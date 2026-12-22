const META_TAG_RE = /^\[(ti|ar|al|by|offset|re|ve|length):.*\]$/i;
const TIMESTAMP_RE = /\[\d{1,3}:\d{2}(?:\.\d{1,3})?\]/g;

export function stripLrcTimestamps(rawLrc) {
  if (!rawLrc) return '';
  const lines = String(rawLrc).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out = [];

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (META_TAG_RE.test(trimmed)) continue;
    const cleaned = trimmed.replace(TIMESTAMP_RE, '').replace(/\s+/g, ' ').trim();
    if (cleaned) out.push(cleaned);
  }

  return out.join('\n');
}

function cleanQueryTerm(str) {
  return String(str || '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\bofficial\s*(music\s*)?video\b|\bvideo\s*oficial\b|\blyrics?\b|\bletra\b|\baudio\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchLyricsFromLrclib({
  title,
  artist = '',
  fetchImpl = globalThis.fetch?.bind(globalThis),
}) {
  const cleanTitle = cleanQueryTerm(title);
  const cleanArtist = cleanQueryTerm(artist);
  if (!cleanTitle) {
    return {
      ok: false,
      lyrics: '',
      source: '',
      userMessage: 'Escribe o selecciona primero el nombre de la canción para buscar su letra.',
    };
  }
  if (!fetchImpl) {
    return {
      ok: false,
      lyrics: '',
      source: '',
      userMessage: 'No hay servicio de conexión disponible en este navegador.',
    };
  }

  const params = new URLSearchParams({ track_name: cleanTitle });
  if (cleanArtist && cleanArtist.toLowerCase() !== 'artista desconocido' && cleanArtist.toLowerCase() !== 'memoria usb') {
    params.set('artist_name', cleanArtist);
  }

  const searchUrl = `https://lrclib.net/api/search?${params.toString()}`;
  const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = abortCtrl ? setTimeout(() => abortCtrl.abort(), 12000) : null;

  try {
    const resp = await fetchImpl(searchUrl, abortCtrl ? { signal: abortCtrl.signal } : undefined);
    if (!resp.ok) {
      return {
        ok: false,
        lyrics: '',
        source: '',
        userMessage: 'No se pudo consultar el buscador de letras en este momento.',
      };
    }

    const list = await resp.json();
    const candidates = Array.isArray(list) ? list : [];

    for (const item of candidates) {
      const rawSynced = String(item?.syncedLyrics || '').trim();
      const plain = String(item?.plainLyrics || '').trim();
      const syncedPlain = stripLrcTimestamps(rawSynced);
      const chosen = plain || syncedPlain;
      if (chosen) {
        return {
          ok: true,
          lyrics: chosen,
          syncedLyrics: rawSynced,
          source: 'LRCLIB',
          matchedTitle: item?.trackName || cleanTitle,
          matchedArtist: item?.artistName || cleanArtist,
          userMessage: rawSynced
            ? 'Letra sincronizada encontrada: avanzará sola junto con la canción.'
            : 'Letra encontrada automáticamente y lista para Karaoke.',
        };
      }
    }

    // Segundo intento solo con título si venía artista muy específico (ej. canal de YouTube)
    if (cleanArtist) {
      const fallbackUrl = `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}`;
      const fallbackResp = await fetchImpl(fallbackUrl, abortCtrl ? { signal: abortCtrl.signal } : undefined);
      if (fallbackResp.ok) {
        const fbList = await fallbackResp.json();
        for (const item of Array.isArray(fbList) ? fbList : []) {
          const rawSynced = String(item?.syncedLyrics || '').trim();
          const chosen = String(item?.plainLyrics || '').trim() || stripLrcTimestamps(rawSynced);
          if (chosen) {
            return {
              ok: true,
              lyrics: chosen,
              syncedLyrics: rawSynced,
              source: 'LRCLIB',
              matchedTitle: item?.trackName || cleanTitle,
              matchedArtist: item?.artistName || '',
              userMessage: rawSynced
                ? 'Letra sincronizada encontrada: avanzará sola junto con la canción.'
                : 'Letra encontrada automáticamente y lista para Karaoke.',
            };
          }
        }
      }
    }

    return {
      ok: false,
      lyrics: '',
      source: '',
      userMessage: 'No se encontró una letra automática para esta canción. Puedes pegarla manualmente cuando quieras.',
    };
  } catch {
    return {
      ok: false,
      lyrics: '',
      source: '',
      userMessage: 'Sin señal para buscar la letra ahora mismo. Intenta cuando mejore el internet.',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
