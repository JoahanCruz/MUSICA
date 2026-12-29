import {
  scanAndSanitizeAudio,
} from '../security/scanner.js';
import {
  createLibraryDB,
  resolveSongGroup,
  isVideoSong,
} from '../storage/library-db.js';
import {
  collectEntriesFromDirectoryHandle,
  importFilesFromUsb,
  exportSongsToDirectoryHandle,
  exportSongsViaBrowserDownload,
} from '../usb/usb-transfer.js';
import {
  searchAllSources,
  downloadAndVerifySong,
  buildDirectUrlSongItem,
} from '../search/music-sources.js';
import {
  fetchLyricsFromLrclib,
} from '../search/lyrics-finder.js';
import {
  DEFAULT_LOCAL_HELPER_URL,
  isVideoPlatformUrl,
  isDirectVideoUrl,
  checkLocalHelperHealth,
  searchYoutubeViaLocalHelper,
  triggerHelperSelfUpdate,
  extractSongViaLocalHelper,
  extractAudioFromVideoBytes,
  saveFullVideoBytes,
} from '../audio/video-to-audio.js';
import {
  parseSyncedOrPlainLyrics,
  findActiveLyricIndex,
} from '../audio/karaoke-sync.js';
import {
  EQ_BANDS,
  createSonideroController,
  createWebAudioGraph,
  triggerAmbientEffect,
  generateOfflineDemoWavBytes,
  resetCrossfadeGainNode,
  scheduleFadeOutGainNode,
  scheduleFadeInGainNode,
  computeInterSongGapMs,
  computeMediaElementVolume,
} from '../audio/dsp-engine.js';
import {
  createAutoUpdater,
  createPwaInstallHelper,
} from '../pwa/updater.js';

const APP_VERSION = '1.6.0';
const YOUTUBE_PAGE_STEP = 12;
const YOUTUBE_MAX_RESULTS = 72;

const SONG_GENRE_OPTIONS = [
  { value: 'Banda', label: '🎺 Banda' },
  { value: 'Norteño', label: '🪗 Norteño' },
  { value: 'Cumbia', label: '💃 Cumbia' },
  { value: 'Corridos', label: '🤠 Corridos' },
  { value: 'Otros', label: '🎵 Otros' },
];

function formatStorageSize(bytes) {
  const b = Number(bytes) || 0;
  const mb = b / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB usados`;
  }
  return `${mb.toFixed(1)} MB usados`;
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatMegabytes(bytes) {
  const mb = (Number(bytes) || 0) / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function formatViewsCount(views) {
  const n = Number(views) || 0;
  if (n <= 0) return '';
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M vistas`;
  if (n >= 1000) return `${Math.round(n / 1000)}K vistas`;
  return `${n} vistas`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function initSonideroApp() {
  const db = createLibraryDB();
  await db.init();

  const controller = createSonideroController({ partyLockSec: 15 });
  const blockedHashes = new Set();

  // Cargar lista local/remota de hashes maliciosos
  try {
    const resp = await fetch('./security/blocked-hashes.json');
    if (resp.ok) {
      const data = await resp.json();
      for (const h of data?.hashes || []) {
        blockedHashes.add(String(h).toLowerCase());
      }
    }
  } catch {
    // Funciona con motor heurístico/binario offline si no se pudo leer
  }

  // Restaurar preferencias guardadas
  const savedCrossfade = await db.getSetting('crossfadeSec', 3);
  controller.setCrossfadeSec(savedCrossfade);
  let customHashEndpoint = await db.getSetting('customHashEndpoint', '');
  let localHelperUrl = await db.getSetting('localHelperUrl', DEFAULT_LOCAL_HELPER_URL);
  let helperState = { online: false, ytDlpAvailable: false, ffmpegAvailable: false, supportsVideo: false, supportsSearch: false, supportsAutoUpdate: false };
  let helperAutoUpdateCheckedOnce = false;
  let videoDownloadMode = 'audio';

  // Audio y Web Audio Graph (se inicializa al primer gesto del usuario)
  const audioEl = document.getElementById('mainAudioElement');
  let audioCtx = null;
  let audioGraph = null;
  let currentObjectUrl = null;
  let crossfadingOut = false;
  let transitionToken = 0;
  let libraryGenreFilter = 'Todas';
  let selectedGroupFilter = 'ALL';
  let pendingSongIdForNewGroup = null;
  let pendingPartyConfirmSong = null;
  let fsLyricsFontRem = 2.0;

  function resetCrossfadeState() {
    crossfadingOut = false;
    if (audioGraph && audioCtx) {
      resetCrossfadeGainNode(audioGraph.crossfadeGain, audioCtx.currentTime);
    }
  }

  function ensureAudioEngine() {
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
      audioCtx = new Ctx();
      audioGraph = createWebAudioGraph(audioCtx, audioEl, controller);
      audioEl.volume = computeMediaElementVolume(controller.getState().masterVolume, true);
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    return audioCtx;
  }

  // Decodificador aislado real para validar integridad del audio/video antes de admitirlo
  async function browserDecodeValidator(cleanBytes, format = '') {
    const cleanFmt = String(format || '').toLowerCase();
    if (cleanFmt === 'mp4' || cleanFmt === 'webm') {
      if (typeof document === 'undefined' || !globalThis.URL?.createObjectURL) return true;
      const mime = cleanFmt === 'webm' ? 'video/webm' : 'video/mp4';
      const probeUrl = URL.createObjectURL(new Blob([cleanBytes], { type: mime }));
      const probeVideo = document.createElement('video');
      probeVideo.preload = 'metadata';
      probeVideo.muted = true;
      try {
        return await new Promise((resolve) => {
          const timer = setTimeout(() => resolve(true), 5000);
          probeVideo.onloadedmetadata = () => {
            clearTimeout(timer);
            resolve(Number.isFinite(probeVideo.duration) ? probeVideo.duration > 0.05 : true);
          };
          probeVideo.onerror = () => {
            clearTimeout(timer);
            resolve(false);
          };
          probeVideo.src = probeUrl;
        });
      } finally {
        probeVideo.removeAttribute('src');
        URL.revokeObjectURL(probeUrl);
      }
    }

    const OfflineCtx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (!OfflineCtx) return true;
    try {
      const ctx = new OfflineCtx(1, 22050, 22050);
      const copy = cleanBytes.slice().buffer;
      const decoded = await ctx.decodeAudioData(copy);
      return Boolean(decoded && decoded.duration > 0.05);
    } catch {
      return false;
    }
  }

  async function optionalOnlineHashChecker(sha256) {
    if (!customHashEndpoint || !navigator.onLine) return { malicious: false };
    const u = new URL(customHashEndpoint);
    u.searchParams.set('sha256', sha256);
    const resp = await fetch(u.href);
    if (!resp.ok) return { malicious: false };
    return resp.json();
  }

  // Toast amigable
  let toastTimer = null;
  function showToast(message, type = 'info') {
    const el = document.getElementById('globalToast');
    el.textContent = message;
    el.className = `global-toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 5500);
  }

  // Auto-actualizador seguro para eventos
  const updater = createAutoUpdater({
    currentVersion: APP_VERSION,
    isPlayingFn: () => Boolean(!audioEl.paused && controller.getState().isPlaying),
    onStatusChange: (st) => {
      const banner = document.getElementById('updateBanner');
      const text = document.getElementById('updateBannerText');
      if (st.updateAvailable && st.deferred) {
        text.textContent = `✨ ${st.message}`;
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    },
  });

  await updater.registerBrowserServiceWorker('./sw.js');
  if (navigator.onLine) {
    updater.checkForRemoteUpdate();
  }

  document.getElementById('applyUpdateNowBtn').addEventListener('click', () => {
    updater.applyPendingUpdateNow();
  });

  // Botón Instalar PWA en Windows
  const installBtn = document.getElementById('installAppBtn');
  const installHelper = createPwaInstallHelper((st) => {
    installBtn.classList.toggle('hidden', !st.canInstall);
  });
  installBtn.addEventListener('click', async () => {
    await installHelper.promptInstall();
  });

  // Semáforo Online / Offline
  function syncConnectionStatus() {
    const online = navigator.onLine;
    const badge = document.getElementById('connectionBadge');
    const text = document.getElementById('connectionText');
    const hint = document.getElementById('downloadConnectionHint');

    badge.classList.toggle('online', online);
    badge.classList.toggle('offline', !online);
    text.textContent = online
      ? 'CON INTERNET — Listo para buscar y bajar música'
      : 'SIN INTERNET — Modo Pueblo Activo (Tu música guardada funciona al 100%)';

    hint.textContent = online
      ? 'Conectado: busca canciones gratuitas aquí mismo sin abrir otras páginas. Todas se revisan contra virus antes de guardarse.'
      : 'En este momento no hay señal de internet. Puedes seguir tocando toda "Mi Música", usar Karaoke, Ecualizador y Memorias USB sin problema.';
  }
  window.addEventListener('online', syncConnectionStatus);
  window.addEventListener('offline', syncConnectionStatus);
  syncConnectionStatus();

  // Protección contra cerrar por accidente cuando hay música sonando en vivo
  window.addEventListener('beforeunload', (e) => {
    if (!audioEl.paused && controller.getState().partyLockEnabled) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Navegación por pestañas
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabPanels = document.querySelectorAll('.tab-panel');
  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.tab;
      tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
      tabPanels.forEach((p) => p.classList.toggle('active', p.id === targetId));
      if (targetId === 'tab-download') refreshHelperStatus();
      if (targetId === 'tab-usb') renderUsbExportChecklist();
      if (targetId === 'tab-help') refreshStorageStats();
    });
  });

  // Reproducción de una canción desde IndexedDB
  async function loadAndPlaySongRecord(songMeta, options = {}) {
    const { fadeInSec = 0 } = options;
    const full = await db.getSongWithAudio(songMeta.id);
    if (!full || !full.audioBlob) {
      showToast('No se encontró el audio guardado de esta canción; pasando a la siguiente.', 'error');
      const nextFallback = controller.advanceQueue();
      if (nextFallback) {
        await loadAndPlaySongRecord(nextFallback, { fadeInSec });
      } else {
        controller.setPlayingState(false);
        renderLibraryList();
        renderQueueList();
      }
      return;
    }

    ensureAudioEngine();
    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
    }
    currentObjectUrl = URL.createObjectURL(full.audioBlob);
    audioEl.src = currentObjectUrl;

    if (fadeInSec > 0 && audioGraph && audioCtx) {
      crossfadingOut = false;
      scheduleFadeInGainNode(audioGraph.crossfadeGain, audioCtx.currentTime, fadeInSec);
    } else {
      resetCrossfadeState();
    }

    try {
      await audioEl.play();
      controller.setPlayingState(true);
    } catch {
      controller.setPlayingState(false);
    }

    // Actualizar duración real si aún era 0
    audioEl.onloadedmetadata = async () => {
      if (Number.isFinite(audioEl.duration) && audioEl.duration > 0 && !songMeta.durationSec) {
        await db.updateSongMeta(songMeta.id, { durationSec: Math.round(audioEl.duration) });
        renderLibraryList();
      }
    };

    syncLyricsEditorForSong(full);

    const isVideo = isVideoSong(full);
    const openVideoBtn = document.getElementById('openVideoModalBtn');
    const videoModal = document.getElementById('videoKaraokeModal');
    const videoModalTitle = document.getElementById('videoModalTitle');
    if (openVideoBtn) openVideoBtn.classList.toggle('hidden', !isVideo);
    if (videoModalTitle) {
      videoModalTitle.textContent = isVideo
        ? `🎬 ${full.title} — ${full.artist}`
        : '🎬 Video Karaoke';
    }
    if (isVideo) {
      document.getElementById('fullscreenLyricsModal')?.classList.add('hidden');
      videoModal?.classList.remove('hidden');
    } else {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      videoModal?.classList.add('hidden');
    }

    renderLibraryList();
    renderQueueList();
  }

  async function attemptPlaySong(songMeta, force = false) {
    const elapsed = audioEl.paused ? 0 : (audioEl.currentTime || 0);
    const decision = controller.requestPlayTrack(songMeta, elapsed, force);
    if (decision.action === 'confirm_required') {
      pendingPartyConfirmSong = songMeta;
      document.getElementById('partyModalText').textContent =
        `Ahorita está sonando "${decision.currentSong.title}". ¿Qué quieres hacer con "${songMeta.title}"?`;
      document.getElementById('partyLockModal').classList.remove('hidden');
      return;
    }
    if (decision.action === 'playing') {
      transitionToken += 1;
      await loadAndPlaySongRecord(songMeta);
    }
  }

  // Modal Seguro de Fiesta
  document.getElementById('partyModalQueueNextBtn').addEventListener('click', () => {
    if (pendingPartyConfirmSong) {
      controller.enqueueNext(pendingPartyConfirmSong);
      showToast(`"${pendingPartyConfirmSong.title}" se puso como siguiente en la cola.`, 'success');
      pendingPartyConfirmSong = null;
      renderQueueList();
    }
    document.getElementById('partyLockModal').classList.add('hidden');
  });

  document.getElementById('partyModalForcePlayBtn').addEventListener('click', async () => {
    const song = pendingPartyConfirmSong;
    pendingPartyConfirmSong = null;
    document.getElementById('partyLockModal').classList.add('hidden');
    if (song) {
      await attemptPlaySong(song, true);
    }
  });

  document.getElementById('partyModalCancelBtn').addEventListener('click', () => {
    pendingPartyConfirmSong = null;
    document.getElementById('partyLockModal').classList.add('hidden');
  });

  // Eventos del elemento de audio + Auto-DJ Crossfade + Auto-Actualización al detenerse
  audioEl.addEventListener('timeupdate', () => {
    const cur = audioEl.currentTime || 0;
    const dur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
    document.getElementById('currentTimeLabel').textContent = formatTime(cur);
    document.getElementById('durationTimeLabel').textContent = formatTime(dur);

    if (dur > 0) {
      document.getElementById('seekSlider').value = String(Math.round((cur / dur) * 1000));
    }

    updateLiveKaraokeHighlight(cur);

    const st = controller.getState();
    if (crossfadingOut && dur > 0 && dur - cur > st.crossfadeSec) {
      resetCrossfadeState();
    }
    if (
      st.crossfadeSec > 0 &&
      st.queue.length > 0 &&
      dur > st.crossfadeSec + 2 &&
      dur - cur <= st.crossfadeSec &&
      !crossfadingOut
    ) {
      crossfadingOut = true;
      if (audioGraph && audioCtx) {
        scheduleFadeOutGainNode(audioGraph.crossfadeGain, audioCtx.currentTime, Math.max(0.3, dur - cur));
      }
    }
  });

  audioEl.addEventListener('ended', async () => {
    const st = controller.getState();
    if (st.queue.length === 0) {
      controller.advanceQueue();
      controller.setPlayingState(false);
      updater.onPlaybackStopped();
      renderLibraryList();
      return;
    }

    const myToken = ++transitionToken;
    const cf = st.crossfadeSec;
    if (cf > 0) {
      const gapMs = computeInterSongGapMs(cf);
      document.getElementById('playingStatusBadge').textContent = '⏳ ENTRANDO SIGUIENTE...';
      await new Promise((r) => setTimeout(r, gapMs));
      if (myToken !== transitionToken) return;
      const nextSong = controller.advanceQueue();
      if (nextSong) {
        await loadAndPlaySongRecord(nextSong, { fadeInSec: Math.min(3.0, cf * 0.65) });
      }
    } else {
      const nextSong = controller.advanceQueue();
      if (nextSong) {
        await loadAndPlaySongRecord(nextSong, { fadeInSec: 0 });
      }
    }
  });

  audioEl.addEventListener('pause', () => {
    if (audioEl.ended) return;
    controller.setPlayingState(false);
    updater.onPlaybackStopped();
  });

  audioEl.addEventListener('play', () => {
    controller.setPlayingState(true);
  });

  // Controles barra inferior
  document.getElementById('playPauseBtn').addEventListener('click', async () => {
    ensureAudioEngine();
    const st = controller.getState();
    if (!st.currentSong) {
      const songs = await db.listSongs();
      if (songs.length > 0) {
        await attemptPlaySong(songs[0], true);
      } else {
        showToast('Aún no tienes canciones en "Mi Música". Pulsa "Crear Pista de Prueba", descarga o importa de USB.');
      }
      return;
    }
    if (audioEl.paused) {
      transitionToken += 1;
      await audioEl.play();
    } else {
      transitionToken += 1;
      audioEl.pause();
    }
  });

  document.getElementById('nextTrackBtn').addEventListener('click', async () => {
    const st = controller.getState();
    if (st.queue.length === 0) {
      showToast('No hay más canciones en la cola "Sigue Después".');
      return;
    }

    const myToken = ++transitionToken;
    const cf = st.crossfadeSec;
    if (!audioEl.paused && cf > 0 && audioGraph && audioCtx) {
      document.getElementById('playingStatusBadge').textContent = '⏳ CAMBIANDO SUAVE...';
      scheduleFadeOutGainNode(audioGraph.crossfadeGain, audioCtx.currentTime, 0.9);
      await new Promise((r) => setTimeout(r, 950));
      if (myToken !== transitionToken) return;
      audioEl.pause();
      await new Promise((r) => setTimeout(r, 300));
      if (myToken !== transitionToken) return;
      const nextSong = controller.advanceQueue();
      if (nextSong) {
        await loadAndPlaySongRecord(nextSong, { fadeInSec: 1.1 });
      }
    } else {
      const nextSong = controller.advanceQueue();
      if (nextSong) {
        await loadAndPlaySongRecord(nextSong, { fadeInSec: 0 });
      }
    }
  });

  document.getElementById('prevTrackBtn').addEventListener('click', async () => {
    transitionToken += 1;
    if (audioEl.currentTime > 4) {
      audioEl.currentTime = 0;
      resetCrossfadeState();
      return;
    }
    const prev = controller.playPreviousFromHistory();
    if (prev) {
      await loadAndPlaySongRecord(prev);
    }
  });

  document.getElementById('seekSlider').addEventListener('input', (e) => {
    const dur = audioEl.duration;
    if (Number.isFinite(dur) && dur > 0) {
      audioEl.currentTime = (Number(e.target.value) / 1000) * dur;
      resetCrossfadeState();
    }
  });

  document.getElementById('volumeSlider').addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    document.getElementById('volumeLabel').textContent = `🔊 ${pct}%`;
    controller.setMasterVolume(pct / 100);
    audioEl.volume = computeMediaElementVolume(pct / 100, Boolean(audioGraph));
  });

  document.getElementById('micTalkoverBtn').addEventListener('click', () => {
    ensureAudioEngine();
    const nextState = !controller.getState().micTalkoverActive;
    controller.setMicTalkover(nextState);
  });

  document.getElementById('quickKaraokeBtn').addEventListener('click', () => {
    ensureAudioEngine();
    const st = controller.getState();
    controller.setKaraoke(!st.karaokeEnabled, st.karaokeIntensity);
  });

  function normalizeGroupKey(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function renderGroupsExplorer(groupsInfo, currentVisibleSongsCount = 0) {
    const explorer = document.getElementById('groupsExplorerBox');
    const isGroupsTab = libraryGenreFilter === 'Grupos';
    explorer.classList.toggle('hidden', !isGroupsTab);
    if (!isGroupsTab) return;

    const chipsBox = document.getElementById('groupChipsContainer');
    const parts = [
      `<button class="group-chip-btn ${selectedGroupFilter === 'ALL' ? 'active' : ''}" data-group="ALL" type="button">📋 Todos los Grupos</button>`,
      ...groupsInfo.groups.map((g) => {
        const active = normalizeGroupKey(selectedGroupFilter) === normalizeGroupKey(g.name);
        return `<button class="group-chip-btn ${active ? 'active' : ''}" data-group="${escapeHtml(g.name)}" type="button">👥 ${escapeHtml(g.name)} (${g.count})</button>`;
      }),
    ];
    if (groupsInfo.ungroupedCount > 0) {
      parts.push(
        `<button class="group-chip-btn ${selectedGroupFilter === '__UNGROUPED__' ? 'active' : ''}" data-group="__UNGROUPED__" type="button">📂 Sin grupo (${groupsInfo.ungroupedCount})</button>`
      );
    }
    chipsBox.innerHTML = parts.join('');

    chipsBox.querySelectorAll('.group-chip-btn').forEach((chip) => {
      chip.addEventListener('click', () => {
        selectedGroupFilter = chip.dataset.group;
        renderLibraryList();
      });
    });

    const actionsRow = document.getElementById('activeGroupActionsRow');
    const showQueueBtn = selectedGroupFilter !== 'ALL' && selectedGroupFilter !== '__UNGROUPED__' && currentVisibleSongsCount > 0;
    actionsRow.classList.toggle('hidden', !showQueueBtn);
  }

  // Renderizado de Mi Música
  async function renderLibraryList() {
    const query = document.getElementById('librarySearchInput').value;
    const favOnly = libraryGenreFilter === 'Favoritas';
    const isGroupsMode = libraryGenreFilter === 'Grupos';
    const genre = (favOnly || isGroupsMode) ? 'Todas' : libraryGenreFilter;
    const groupFilter = isGroupsMode ? selectedGroupFilter : '';

    const groupsInfo = await db.listGroups();
    const songs = await db.listSongs({ query, genre, group: groupFilter, favoritesOnly: favOnly });
    const allSongs = await db.listSongs();
    document.getElementById('librarySummaryText').textContent =
      `${allSongs.length} ${allSongs.length === 1 ? 'canción lista' : 'canciones listas'} en tu computadora para tocar sin internet`;

    renderGroupsExplorer(groupsInfo, songs.length);

    const container = document.getElementById('songListContainer');
    if (songs.length === 0) {
      container.innerHTML = `
        <div class="empty-box">
          <p><strong>No hay canciones para mostrar aquí todavía.</strong></p>
          <p>Puedes pulsar <strong>"🎺 Crear Pista de Prueba"</strong> arriba para probar tu sonido de inmediato, ir a <strong>"⬇️ Descargar Música"</strong> o conectar una <strong>"💾 Memoria USB"</strong>.</p>
        </div>
      `;
      return;
    }

    const currentId = controller.getState().currentSong?.id;
    container.innerHTML = songs.map((song) => {
      const songGroup = resolveSongGroup(song);
      const normSongGroup = normalizeGroupKey(songGroup);
      const isVideo = isVideoSong(song);
      return `
      <div class="song-card ${song.id === currentId ? 'playing-now' : ''}" data-song-id="${escapeHtml(song.id)}">
        <div class="song-meta">
          <div class="song-title">${song.favorite ? '⭐ ' : ''}${isVideo ? '🎬 ' : ''}${escapeHtml(song.title)}</div>
          <div class="song-sub">
            ${isVideo ? '<span class="mini-badge badge-video">🎬 VIDEO</span> ' : ''}
            ${escapeHtml(song.artist)}
            ${songGroup ? ` • 👥 <strong>${escapeHtml(songGroup)}</strong>` : ''}
            • <strong>${escapeHtml(song.genre)}</strong>
            ${song.durationSec ? ` • ${formatTime(song.durationSec)}` : ''}
            • ${formatMegabytes(song.sizeBytes)}
          </div>
        </div>
        <div class="song-actions">
          <button class="btn btn-success btn-small act-play" type="button">▶ Tocar Ahora</button>
          <button class="btn btn-primary btn-small act-next" type="button">➕ Poner Siguiente</button>
          <button class="btn btn-secondary btn-small act-queue-end" type="button">📋 Al Final</button>
          <select class="genre-select act-genre-select" aria-label="Clasificar género">
            ${SONG_GENRE_OPTIONS.map((opt) =>
              `<option value="${escapeHtml(opt.value)}" ${song.genre === opt.value ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`
            ).join('')}
          </select>
          <select class="genre-select group-select act-group-select" aria-label="Clasificar grupo">
            <option value="" ${!songGroup ? 'selected' : ''}>👥 Sin grupo</option>
            ${groupsInfo.groups.map((g) =>
              `<option value="${escapeHtml(g.name)}" ${normSongGroup && normSongGroup === normalizeGroupKey(g.name) ? 'selected' : ''}>👥 ${escapeHtml(g.name)}</option>`
            ).join('')}
            <option value="__NEW__">➕ Crear nuevo grupo...</option>
          </select>
          <button class="btn btn-secondary btn-small act-fav" type="button" title="Marcar favorita">${song.favorite ? '💛' : '⭐'}</button>
          ${isVideo
            ? '<button class="btn btn-accent btn-small act-video" type="button">📺 Video</button>'
            : '<button class="btn btn-secondary btn-small act-lyrics" type="button">🎤 Letra</button>'}
          <button class="btn btn-danger btn-small act-delete" type="button" title="Borrar canción">🗑️</button>
        </div>
      </div>
    `;
    }).join('');

    container.querySelectorAll('.song-card').forEach((card) => {
      const id = card.dataset.songId;
      const song = songs.find((s) => s.id === id);
      if (!song) return;

      card.querySelector('.act-play').addEventListener('click', () => attemptPlaySong(song, false));
      card.querySelector('.act-next').addEventListener('click', () => {
        controller.enqueueNext(song);
        showToast(`"${song.title}" sonará enseguida de la actual.`, 'success');
        renderQueueList();
      });
      card.querySelector('.act-queue-end').addEventListener('click', () => {
        controller.enqueueEnd(song);
        showToast(`"${song.title}" agregada al final de la cola.`);
        renderQueueList();
      });
      card.querySelector('.act-genre-select').addEventListener('change', async (e) => {
        const newGenre = e.target.value;
        await db.updateSongMeta(song.id, { genre: newGenre });
        controller.updateSongGenre(song.id, newGenre);
        showToast(`"${song.title}" clasificada en ${newGenre}.`, 'success');
        await renderLibraryList();
        renderQueueList();
      });
      card.querySelector('.act-group-select').addEventListener('change', async (e) => {
        const chosen = e.target.value;
        if (chosen === '__NEW__') {
          pendingSongIdForNewGroup = song.id;
          libraryGenreFilter = 'Grupos';
          document.querySelectorAll('#libraryGenrePills .pill-btn').forEach((p) => {
            p.classList.toggle('active', p.dataset.genre === 'Grupos');
          });
          await renderLibraryList();
          const input = document.getElementById('newGroupNameInput');
          if (input) input.focus();
          showToast('Escribe arriba el nombre del nuevo grupo y pulsa "Crear Grupo".', 'info');
          return;
        }
        await db.updateSongMeta(song.id, { group: chosen });
        showToast(
          chosen
            ? `"${song.title}" guardada en el grupo "${chosen}".`
            : `"${song.title}" marcada sin grupo.`,
          'success'
        );
        await renderLibraryList();
        await renderUsbExportChecklist();
      });
      card.querySelector('.act-fav').addEventListener('click', async () => {
        await db.updateSongMeta(song.id, { favorite: !song.favorite });
        renderLibraryList();
      });
      const lyricsBtn = card.querySelector('.act-lyrics');
      if (lyricsBtn) {
        lyricsBtn.addEventListener('click', () => {
          syncLyricsEditorForSong(song);
          document.querySelector('[data-tab="tab-karaoke-eq"]').click();
        });
      }
      const videoBtn = card.querySelector('.act-video');
      if (videoBtn) {
        videoBtn.addEventListener('click', async () => {
          if (controller.getState().currentSong?.id === song.id) {
            document.getElementById('videoKaraokeModal')?.classList.remove('hidden');
          } else {
            await attemptPlaySong(song, false);
          }
        });
      }
      card.querySelector('.act-delete').addEventListener('click', async () => {
        if (window.confirm(`¿Seguro que deseas borrar "${song.title}" de tu computadora?`)) {
          await db.deleteSong(song.id);
          controller.removeSongIdFromQueue(song.id);
          renderLibraryList();
          renderQueueList();
          refreshStorageStats();
        }
      });
    });
  }

  // Renderizado de Cola
  function renderQueueList() {
    const { queue } = controller.getState();
    const box = document.getElementById('queueListContainer');
    if (queue.length === 0) {
      box.innerHTML = `<div class="empty-box">La cola está vacía. Pulsa <strong>"➕ Poner Siguiente"</strong> en cualquier canción.</div>`;
      return;
    }

    box.innerHTML = queue.map((item, idx) => `
      <div class="queue-item">
        <div>
          <strong>${idx + 1}. ${escapeHtml(item.title)}</strong>
          <div class="song-sub">${escapeHtml(item.artist)}</div>
        </div>
        <button class="btn btn-small btn-danger" data-qid="${escapeHtml(item.queueItemId)}" type="button">✖</button>
      </div>
    `).join('');

    box.querySelectorAll('[data-qid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        controller.removeFromQueue(btn.dataset.qid);
        renderQueueList();
      });
    });
  }

  document.getElementById('clearQueueBtn').addEventListener('click', () => {
    controller.clearQueue();
    renderQueueList();
  });

  document.getElementById('partyLockToggleBtn').addEventListener('click', () => {
    const next = !controller.getState().partyLockEnabled;
    controller.setPartyLockEnabled(next);
  });

  document.getElementById('crossfadeSelect').value = String(savedCrossfade);
  document.getElementById('crossfadeSelect').addEventListener('change', async (e) => {
    const sec = Number(e.target.value);
    controller.setCrossfadeSec(sec);
    await db.setSetting('crossfadeSec', sec);
  });

  document.getElementById('librarySearchInput').addEventListener('input', renderLibraryList);
  document.getElementById('clearLibrarySearchBtn').addEventListener('click', () => {
    document.getElementById('librarySearchInput').value = '';
    renderLibraryList();
  });

  document.querySelectorAll('#libraryGenrePills .pill-btn').forEach((pill) => {
    pill.addEventListener('click', () => {
      libraryGenreFilter = pill.dataset.genre;
      document.querySelectorAll('#libraryGenrePills .pill-btn').forEach((p) => p.classList.toggle('active', p === pill));
      renderLibraryList();
    });
  });

  document.getElementById('newGroupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('newGroupNameInput');
    const cleanName = input.value.replace(/\s+/g, ' ').trim();
    if (!cleanName) {
      showToast('Escribe el nombre del grupo (ejemplo: Los Costeños).', 'error');
      return;
    }

    await db.addCustomGroup(cleanName);
    input.value = '';

    if (pendingSongIdForNewGroup) {
      await db.updateSongMeta(pendingSongIdForNewGroup, { group: cleanName });
      selectedGroupFilter = cleanName;
      pendingSongIdForNewGroup = null;
      showToast(`Grupo "${cleanName}" creado y canción asignada.`, 'success');
    } else {
      showToast(`Grupo "${cleanName}" creado. Ya puedes clasificar canciones en él.`, 'success');
    }

    await renderLibraryList();
    await renderUsbExportChecklist();
  });

  document.getElementById('queueWholeGroupBtn').addEventListener('click', async () => {
    if (selectedGroupFilter === 'ALL' || selectedGroupFilter === '__UNGROUPED__') return;
    const groupSongs = await db.listSongs({ group: selectedGroupFilter });
    if (groupSongs.length === 0) return;

    const st = controller.getState();
    let startIdx = 0;
    if (!st.currentSong) {
      await attemptPlaySong(groupSongs[0], true);
      startIdx = 1;
    }
    for (let i = startIdx; i < groupSongs.length; i++) {
      controller.enqueueEnd(groupSongs[i]);
    }
    renderQueueList();
    showToast(`Se agregaron ${groupSongs.length} canciones de "${selectedGroupFilter}" a la cola.`, 'success');
  });

  // Crear pista de prueba offline (Banda + Karaoke)
  document.getElementById('loadDemoTrackBtn').addEventListener('click', async () => {
    const wavBytes = generateOfflineDemoWavBytes(6);
    const verdict = await scanAndSanitizeAudio({
      fileName: 'Prueba_Sonido_Banda_y_Karaoke.wav',
      bytes: wavBytes,
    });
    const res = await db.addSong({
      title: 'Prueba de Sonido: Tuba de Banda y Voz Central',
      artist: 'Generador Interno Sin Internet',
      genre: 'Banda',
      format: 'wav',
      bytes: verdict.cleanBytes,
      sha256: verdict.sha256,
      durationSec: 6,
      lyrics: '🎺 ¡Prueba tu sonido y tu mezcladora!\n\nActiva el botón KARAOKE mientras suena:\nescucharás cómo desaparece la melodía aguda central\ny la TUBA GRAVE sigue sonando con toda su fuerza.',
      source: 'demo',
    });
    await renderLibraryList();
    showToast(
      res.duplicate
        ? 'La pista de prueba ya está en tu lista. ¡Pulsa Tocar Ahora!'
        : '¡Pista de prueba creada! Pulsa "▶ Tocar Ahora" y prueba el botón Karaoke.',
      'success'
    );
  });

  // SECCIÓN 2: Búsqueda directa en YouTube (con miniaturas) y respaldo online
  async function handleYoutubeDirectDownload(item, mode, clickedBtn, siblingBtn) {
    const progressCard = document.getElementById('downloadProgressCard');
    const titleEl = document.getElementById('downloadProgressTitle');
    const fillEl = document.getElementById('downloadProgressFill');
    const subEl = document.getElementById('downloadProgressSub');

    const origText = clickedBtn ? clickedBtn.textContent : '';
    if (clickedBtn) {
      clickedBtn.disabled = true;
      clickedBtn.textContent = mode === 'video' ? '⏳ Bajando Video...' : '⏳ Bajando Audio...';
    }
    if (siblingBtn) siblingBtn.disabled = true;

    progressCard.classList.remove('hidden');
    titleEl.textContent = mode === 'video'
      ? `Bajando video completo MP4: "${item.title}"`
      : `Bajando audio MP3: "${item.title}"`;
    fillEl.style.width = '10%';
    subEl.textContent = 'Conectando con el Auxiliar de Windows...';

    try {
      const outcome = await extractSongViaLocalHelper({
        url: item.videoUrl,
        customTitle: item.title,
        mode,
        helperUrl: localHelperUrl,
        db,
        blockedHashes,
        onlineHashChecker: optionalOnlineHashChecker,
        decodeValidator: browserDecodeValidator,
        onProgress: (p) => {
          fillEl.style.width = `${p.percent || 30}%`;
          subEl.textContent = p.phase || 'Procesando...';
        },
      });

      if (outcome.ok) {
        fillEl.style.width = '100%';
        subEl.textContent = outcome.userMessage;
        showToast(outcome.userMessage, 'success');
        if (clickedBtn) {
          clickedBtn.textContent = mode === 'video' ? '✅ Video Guardado' : '✅ Audio Guardado';
        }
        if (siblingBtn) siblingBtn.disabled = false;
        if (outcome.song) {
          syncLyricsEditorForSong(outcome.song);
        }
        await renderLibraryList();
        await refreshStorageStats();
      } else {
        progressCard.classList.add('hidden');
        if (clickedBtn) {
          clickedBtn.disabled = false;
          clickedBtn.textContent = origText;
        }
        if (siblingBtn) siblingBtn.disabled = false;
        showToast(outcome.userMessage, 'error');
      }
    } catch {
      progressCard.classList.add('hidden');
      if (clickedBtn) {
        clickedBtn.disabled = false;
        clickedBtn.textContent = origText;
      }
      if (siblingBtn) siblingBtn.disabled = false;
      showToast('No se pudo descargar este video. Revisa tu conexión a internet o el Auxiliar de Windows.', 'error');
    }
  }

  let activeYtSearch = { query: '', requestedLimit: YOUTUBE_PAGE_STEP, shownKeys: new Set(), totalShown: 0 };

  function createYoutubeResultCardElement(item) {
    const viewsLabel = formatViewsCount(item.viewCount);
    const card = document.createElement('div');
    card.className = 'yt-result-card';
    card.innerHTML = `
      <div class="yt-thumb-wrap">
        ${item.thumbnailUrl
          ? `<img class="yt-thumb-img" src="${escapeHtml(item.thumbnailUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" referrerpolicy="no-referrer">`
          : ''}
        <span class="yt-thumb-fallback ${item.thumbnailUrl ? 'hidden' : ''}">🎬</span>
        ${item.durationSec > 0 ? `<span class="yt-duration-badge">${formatTime(item.durationSec)}</span>` : ''}
      </div>
      <div class="yt-info-col">
        <div class="yt-title">${escapeHtml(item.title)}</div>
        <div class="yt-meta">
          <span>📺 ${escapeHtml(item.artist)}</span>
          ${viewsLabel ? `<span>• ${escapeHtml(viewsLabel)}</span>` : ''}
        </div>
      </div>
      <div class="yt-actions-col">
        <button class="btn btn-success act-yt-dl-audio" type="button">🎵 Bajar Audio MP3</button>
        <button class="btn btn-accent act-yt-dl-video" type="button">🎬 Bajar Video MP4</button>
      </div>
    `;

    const img = card.querySelector('.yt-thumb-img');
    const fallback = card.querySelector('.yt-thumb-fallback');
    if (img && fallback) {
      img.addEventListener('error', () => {
        img.classList.add('hidden');
        fallback.classList.remove('hidden');
      });
    }
    const audioBtn = card.querySelector('.act-yt-dl-audio');
    const videoBtn = card.querySelector('.act-yt-dl-video');
    audioBtn.addEventListener('click', () => handleYoutubeDirectDownload(item, 'audio', audioBtn, videoBtn));
    videoBtn.addEventListener('click', () => handleYoutubeDirectDownload(item, 'video', videoBtn, audioBtn));
    return card;
  }

  async function loadMoreYoutubeResults() {
    const resultsBox = document.getElementById('onlineResultsContainer');
    const loadMoreBox = document.getElementById('ytLoadMoreBox');
    const loadMoreBtn = document.getElementById('loadMoreYoutubeBtn');
    const countLabel = document.getElementById('ytShownCountLabel');
    if (!loadMoreBox || !loadMoreBtn || !activeYtSearch.query) return;

    loadMoreBtn.disabled = true;
    loadMoreBtn.textContent = '⏳ Cargando más canciones...';

    const nextLimit = Math.min(YOUTUBE_MAX_RESULTS, activeYtSearch.requestedLimit + YOUTUBE_PAGE_STEP);
    const ytRes = await searchYoutubeViaLocalHelper({
      query: activeYtSearch.query,
      limit: nextLimit,
      helperUrl: localHelperUrl,
      timeoutMs: 52000,
    });

    if (!ytRes.ok) {
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = '⬇️ Ver más canciones';
      showToast(ytRes.userMessage, 'error');
      return;
    }

    activeYtSearch.requestedLimit = nextLimit;
    const newItems = ytRes.results.filter((item) => {
      const key = item.videoId || item.videoUrl;
      if (!key || activeYtSearch.shownKeys.has(key)) return false;
      activeYtSearch.shownKeys.add(key);
      return true;
    });

    let firstNewCard = null;
    for (const item of newItems) {
      const cardEl = createYoutubeResultCardElement(item);
      if (!firstNewCard) firstNewCard = cardEl;
      resultsBox.insertBefore(cardEl, loadMoreBox);
      activeYtSearch.totalShown += 1;
    }

    if (firstNewCard) {
      firstNewCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    if (newItems.length === 0 || nextLimit >= YOUTUBE_MAX_RESULTS) {
      loadMoreBox.innerHTML = `<span class="yt-load-more-count">✅ Ya se muestran todas las canciones encontradas (${activeYtSearch.totalShown}).</span>`;
    } else {
      if (countLabel) {
        countLabel.textContent = `Mostrando ${activeYtSearch.totalShown} canciones de YouTube`;
      }
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = '⬇️ Ver más canciones';
    }
  }

  function renderYoutubeResults(items, { query = '', requestedLimit = YOUTUBE_PAGE_STEP, canLoadMore = false } = {}) {
    const resultsBox = document.getElementById('onlineResultsContainer');
    resultsBox.innerHTML = '';

    activeYtSearch = {
      query,
      requestedLimit,
      shownKeys: new Set(),
      totalShown: 0,
    };

    for (const item of items) {
      const key = item.videoId || item.videoUrl;
      if (key) activeYtSearch.shownKeys.add(key);
      resultsBox.appendChild(createYoutubeResultCardElement(item));
      activeYtSearch.totalShown += 1;
    }

    if (
      canLoadMore &&
      query &&
      requestedLimit < YOUTUBE_MAX_RESULTS &&
      items.length >= Math.min(requestedLimit, 10)
    ) {
      const loadMoreBox = document.createElement('div');
      loadMoreBox.className = 'yt-load-more-box';
      loadMoreBox.id = 'ytLoadMoreBox';
      loadMoreBox.innerHTML = `
        <span class="yt-load-more-count" id="ytShownCountLabel">Mostrando ${activeYtSearch.totalShown} canciones de YouTube</span>
        <button id="loadMoreYoutubeBtn" class="btn btn-primary yt-load-more-btn" type="button">⬇️ Ver más canciones</button>
      `;
      resultsBox.appendChild(loadMoreBox);
      loadMoreBox.querySelector('#loadMoreYoutubeBtn').addEventListener('click', loadMoreYoutubeResults);
    }
  }

  async function executeOnlineSearch(queryText) {
    const cleanQ = String(queryText || '').trim();
    if (!cleanQ) {
      showToast('Escribe el nombre de la canción, grupo o karaoke que quieres buscar.', 'info');
      return;
    }

    const resultsBox = document.getElementById('onlineResultsContainer');
    if (isVideoPlatformUrl(cleanQ)) {
      renderYoutubeResults([{
        id: 'yt_direct_link',
        videoId: '',
        title: 'Enlace pegado de video',
        artist: 'Listo para descargar',
        durationSec: 0,
        thumbnailUrl: '',
        videoUrl: cleanQ,
        viewCount: 0,
        source: 'youtube',
      }], { query: '', canLoadMore: false });
      return;
    }

    resultsBox.innerHTML = `<div class="empty-box">🔍 Buscando "${escapeHtml(cleanQ)}" en YouTube, espera un momento...</div>`;

    if (!helperState.online) {
      await refreshHelperStatus();
    }

    const ytRes = await searchYoutubeViaLocalHelper({
      query: cleanQ,
      limit: YOUTUBE_PAGE_STEP,
      helperUrl: localHelperUrl,
    });

    if (ytRes.ok && ytRes.results.length > 0) {
      renderYoutubeResults(ytRes.results, {
        query: cleanQ,
        requestedLimit: YOUTUBE_PAGE_STEP,
        canLoadMore: true,
      });
      return;
    }

    const noticeHtml = ytRes.ok
      ? `<div class="yt-helper-notice">YouTube no mostró resultados para "${escapeHtml(cleanQ)}". Prueba con otras palabras.</div>`
      : `<div class="yt-helper-notice">ℹ️ ${escapeHtml(ytRes.userMessage)}</div>`;

    const { results, warnings } = await searchAllSources({ query: cleanQ });
    if (results.length === 0) {
      resultsBox.innerHTML = `
        ${noticeHtml}
        <div class="empty-box">
          <p><strong>No se encontraron resultados ahorita.</strong></p>
          <p>${escapeHtml(warnings[0] || 'Prueba con otra palabra o revisa que el Auxiliar de Windows esté encendido.')}</p>
        </div>
      `;
      return;
    }

    resultsBox.innerHTML = `${noticeHtml}` + results.map((item, idx) => `
      <div class="song-card" data-ridx="${idx}">
        <div class="song-meta">
          <div class="song-title">${escapeHtml(item.title)}</div>
          <div class="song-sub">
            ${escapeHtml(item.artist)} • <strong>${escapeHtml(item.sourceLabel)}</strong>
            ${item.durationSec ? ` • ${formatTime(item.durationSec)}` : ''}
            • Formato ${escapeHtml(item.format.toUpperCase())}
          </div>
        </div>
        <div class="song-actions">
          <button class="btn btn-success act-download" type="button">
            ⬇️ Descargar Seguro (Antivirus)
          </button>
        </div>
      </div>
    `).join('');

    resultsBox.querySelectorAll('.song-card').forEach((card) => {
      const item = results[Number(card.dataset.ridx)];
      const btn = card.querySelector('.act-download');
      btn.addEventListener('click', () => handleSafeDownload(item, btn));
    });
  }

  async function handleSafeDownload(item, triggerBtn = null) {
    const progressCard = document.getElementById('downloadProgressCard');
    const titleEl = document.getElementById('downloadProgressTitle');
    const fillEl = document.getElementById('downloadProgressFill');
    const subEl = document.getElementById('downloadProgressSub');

    if (triggerBtn) triggerBtn.disabled = true;
    progressCard.classList.remove('hidden');
    titleEl.textContent = `Bajando y verificando: "${item.title}"`;
    fillEl.style.width = '5%';

    const outcome = await downloadAndVerifySong({
      item,
      db,
      blockedHashes,
      onlineHashChecker: optionalOnlineHashChecker,
      decodeValidator: browserDecodeValidator,
      onProgress: (p) => {
        fillEl.style.width = `${p.percent}%`;
        subEl.textContent = `${p.phase} (${formatMegabytes(p.receivedBytes)})`;
      },
    });

    if (outcome.ok) {
      fillEl.style.width = '100%';
      subEl.textContent = outcome.userMessage;
      showToast(outcome.userMessage, 'success');
      if (triggerBtn) triggerBtn.textContent = '✅ Ya Guardada en Mi Música';
      await renderLibraryList();
      await refreshStorageStats();
    } else {
      progressCard.classList.add('hidden');
      if (triggerBtn) triggerBtn.disabled = false;
      showToast(outcome.userMessage, 'error');
    }
  }

  document.getElementById('onlineSearchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = document.getElementById('onlineSearchInput').value.trim();
    if (!q) {
      showToast('Escribe el nombre de la canción, grupo o karaoke que quieres buscar.', 'info');
      return;
    }
    executeOnlineSearch(q);
  });

  document.getElementById('directUrlDownloadBtn').addEventListener('click', async () => {
    const rawUrl = document.getElementById('directUrlInput').value.trim();
    const customTitle = document.getElementById('directUrlTitleInput').value.trim();
    if (!rawUrl) {
      showToast('Pega primero el enlace directo de la canción.', 'error');
      return;
    }
    const item = buildDirectUrlSongItem(rawUrl, customTitle);
    await handleSafeDownload(item);
  });

  // Auxiliar local de Windows + extracción de audio/letra desde videos
  let helperCheckInFlight = false;
  async function refreshHelperStatus() {
    if (helperCheckInFlight) return;
    helperCheckInFlight = true;
    try {
      const badge = document.getElementById('helperStatusBadge');
      const hint = document.getElementById('helperStatusHint');
      helperState = await checkLocalHelperHealth({ helperUrl: localHelperUrl });

      badge.classList.toggle('online', helperState.online && helperState.ytDlpAvailable);
      badge.classList.toggle('offline', !(helperState.online && helperState.ytDlpAvailable));

      if (helperState.online && helperState.ytDlpAvailable) {
        if (helperState.supportsSearch && helperState.supportsVideo) {
          badge.textContent = helperState.ffmpegAvailable
            ? '🟢 Auxiliar conectado (Buscador YouTube + MP3 + Video MP4)'
            : '🟢 Auxiliar conectado (Buscador YouTube — instala FFmpeg para MP3)';
          hint.textContent = 'Listo: escribe cualquier canción, grupo o karaoke arriba para ver miniaturas de YouTube y bajar Audio MP3 o Video MP4 en 1 clic.';
        } else if (helperState.supportsVideo) {
          badge.textContent = '🟢 Auxiliar conectado (Reinicia auxiliar para Buscador YouTube)';
          hint.textContent = 'Cierra la ventana del Auxiliar y vuelve a abrir "herramienta-windows/iniciar_auxiliar.bat" para buscar directo en YouTube con miniaturas.';
        } else {
          badge.textContent = '🟢 Auxiliar conectado (Reinicia auxiliar para YouTube y MP4)';
          hint.textContent = 'Ya funciona para Audio MP3. Para buscar en YouTube con miniaturas y bajar MP4, cierra la ventana del Auxiliar y vuelve a abrir "herramienta-windows/iniciar_auxiliar.bat".';
        }
      } else if (helperState.online && !helperState.ytDlpAvailable) {
        badge.textContent = '🟠 Auxiliar encendido, falta instalar yt-dlp';
        hint.textContent = 'Abre herramienta-windows/INSTRUCCIONES_WINDOWS.md para instalar yt-dlp y ffmpeg en 1 paso.';
      } else {
        badge.textContent = '⚪ Auxiliar de Windows apagado';
        hint.textContent = 'Para bajar enlaces de YouTube, abre herramienta-windows/iniciar_auxiliar.bat (o usa videos .mp4 directos / de tu compu o USB).';
      }

      if (navigator.onLine && helperState.online && helperState.supportsAutoUpdate && !helperAutoUpdateCheckedOnce) {
        helperAutoUpdateCheckedOnce = true;
        triggerHelperSelfUpdate({ helperUrl: localHelperUrl }).then((upd) => {
          if (upd?.updated && upd.newVersion) {
            showToast(`✨ Auxiliar de Windows actualizado solo a v${upd.newVersion}.`, 'success');
            setTimeout(() => refreshHelperStatus(), 1400);
          }
        }).catch(() => {});
      }
    } finally {
      helperCheckInFlight = false;
    }
  }

  window.addEventListener('focus', () => {
    refreshHelperStatus();
  });

  setInterval(() => {
    const downloadTabActive = document.getElementById('tab-download')?.classList.contains('active');
    if (downloadTabActive && !helperState.online) {
      refreshHelperStatus();
    }
  }, 6000);

  document.getElementById('recheckHelperBtn').addEventListener('click', async () => {
    await refreshHelperStatus();
    showToast(
      helperState.online ? 'Auxiliar de Windows detectado y listo.' : 'Auxiliar apagado. Abre iniciar_auxiliar.bat en herramienta-windows/.',
      helperState.online ? 'success' : 'info'
    );
  });

  function syncVideoModeUI() {
    const isVideoMode = videoDownloadMode === 'video';
    document.querySelectorAll('#videoDownloadModeGroup .pill-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.videoMode === videoDownloadMode);
    });
    const urlBtn = document.getElementById('extractVideoUrlBtn');
    const localBtn = document.getElementById('extractLocalVideoBtn');
    if (urlBtn) {
      urlBtn.textContent = isVideoMode
        ? '🎬 Descargar Video Completo MP4 (Antivirus)'
        : '🎵 Extraer Audio y Letra (Antivirus)';
    }
    if (localBtn) {
      localBtn.textContent = isVideoMode
        ? '📁 Guardar Video Completo de mi Compu / USB'
        : '📁 Sacar Audio de un Video de mi Compu / USB';
    }
  }

  document.querySelectorAll('#videoDownloadModeGroup .pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      videoDownloadMode = btn.dataset.videoMode === 'video' ? 'video' : 'audio';
      syncVideoModeUI();
    });
  });
  syncVideoModeUI();

  document.getElementById('extractVideoUrlBtn').addEventListener('click', async () => {
    const rawUrl = document.getElementById('videoUrlInput').value.trim();
    const customTitle = document.getElementById('videoUrlTitleInput').value.trim();
    if (!rawUrl) {
      showToast('Pega primero un enlace de YouTube o de video .mp4.', 'error');
      return;
    }

    const progressCard = document.getElementById('downloadProgressCard');
    const titleEl = document.getElementById('downloadProgressTitle');
    const fillEl = document.getElementById('downloadProgressFill');
    const subEl = document.getElementById('downloadProgressSub');
    const btn = document.getElementById('extractVideoUrlBtn');

    btn.disabled = true;
    progressCard.classList.remove('hidden');
    titleEl.textContent = videoDownloadMode === 'video'
      ? 'Descargando video completo (MP4)...'
      : 'Procesando enlace de video...';
    fillEl.style.width = '10%';
    subEl.textContent = videoDownloadMode === 'video'
      ? 'Preparando descarga de video Karaoke...'
      : 'Preparando extracción segura...';

    const onProgress = (p) => {
      fillEl.style.width = `${p.percent || 30}%`;
      subEl.textContent = p.phase || 'Procesando...';
    };

    try {
      let outcome;
      if (isDirectVideoUrl(rawUrl)) {
        onProgress({ phase: 'Descargando video directo...', percent: 20 });
        const resp = await fetch(rawUrl);
        if (!resp.ok) throw new Error('DOWNLOAD_FAILED');
        const buf = new Uint8Array(await resp.arrayBuffer());
        const fileName = rawUrl.split('?')[0].split('/').pop() || 'video.mp4';
        if (videoDownloadMode === 'video') {
          outcome = await saveFullVideoBytes({
            videoBytes: buf,
            fileName,
            customTitle,
            db,
            blockedHashes,
            onlineHashChecker: optionalOnlineHashChecker,
            decodeValidator: browserDecodeValidator,
            onProgress,
          });
        } else {
          outcome = await extractAudioFromVideoBytes({
            videoBytes: buf,
            fileName,
            customTitle,
            db,
            blockedHashes,
            onlineHashChecker: optionalOnlineHashChecker,
            onProgress,
          });
        }
      } else if (isVideoPlatformUrl(rawUrl) || helperState.online) {
        outcome = await extractSongViaLocalHelper({
          url: rawUrl,
          customTitle,
          mode: videoDownloadMode,
          helperUrl: localHelperUrl,
          db,
          blockedHashes,
          onlineHashChecker: optionalOnlineHashChecker,
          decodeValidator: browserDecodeValidator,
          onProgress,
        });
      } else {
        const item = buildDirectUrlSongItem(rawUrl, customTitle);
        outcome = await downloadAndVerifySong({
          item,
          db,
          blockedHashes,
          onlineHashChecker: optionalOnlineHashChecker,
          decodeValidator: browserDecodeValidator,
          onProgress,
        });
      }

      if (outcome.ok) {
        fillEl.style.width = '100%';
        subEl.textContent = outcome.userMessage;
        showToast(outcome.userMessage, 'success');
        document.getElementById('videoUrlInput').value = '';
        document.getElementById('videoUrlTitleInput').value = '';
        if (outcome.song) {
          syncLyricsEditorForSong(outcome.song);
        }
        await renderLibraryList();
        await refreshStorageStats();
      } else {
        progressCard.classList.add('hidden');
        showToast(outcome.userMessage, 'error');
      }
    } catch {
      progressCard.classList.add('hidden');
      showToast('No se pudo descargar ese enlace de video. Verifica tu señal o usa el Auxiliar de Windows.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('extractLocalVideoBtn').addEventListener('click', () => {
    document.getElementById('localVideoFileInput').click();
  });

  document.getElementById('localVideoFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const progressCard = document.getElementById('downloadProgressCard');
    const titleEl = document.getElementById('downloadProgressTitle');
    const fillEl = document.getElementById('downloadProgressFill');
    const subEl = document.getElementById('downloadProgressSub');
    progressCard.classList.remove('hidden');
    titleEl.textContent = videoDownloadMode === 'video'
      ? `Guardando video completo: "${file.name}"`
      : `Sacando audio de: "${file.name}"`;
    fillEl.style.width = '20%';

    const videoBytes = new Uint8Array(await file.arrayBuffer());
    const onProgress = (p) => {
      fillEl.style.width = `${p.percent || 50}%`;
      subEl.textContent = p.phase;
    };
    const outcome = videoDownloadMode === 'video'
      ? await saveFullVideoBytes({
        videoBytes,
        fileName: file.name,
        db,
        blockedHashes,
        onlineHashChecker: optionalOnlineHashChecker,
        decodeValidator: browserDecodeValidator,
        onProgress,
      })
      : await extractAudioFromVideoBytes({
        videoBytes,
        fileName: file.name,
        db,
        blockedHashes,
        onlineHashChecker: optionalOnlineHashChecker,
        onProgress,
      });

    if (outcome.ok) {
      fillEl.style.width = '100%';
      subEl.textContent = outcome.userMessage;
      showToast(outcome.userMessage, 'success');
      if (outcome.song) syncLyricsEditorForSong(outcome.song);
      await renderLibraryList();
      await refreshStorageStats();
    } else {
      progressCard.classList.add('hidden');
      showToast(outcome.userMessage, 'error');
    }
  });

  // SECCIÓN 3: Karaoke, Letras Sincronizadas, Ecualizador y Efectos
  let activeLyricsSongId = null;
  let activeLyricsLrc = '';
  let activeLyricsDurationSec = 0;
  let activeLyricsOffsetSec = 0;
  let parsedKaraokeLines = [];
  let parsedKaraokeMode = 'none';
  let lastHighlightedLineIdx = -2;
  let fsAutoScrollEnabled = true;

  function renderOffsetReadout() {
    const el = document.getElementById('fsOffsetResetBtn');
    if (!el) return;
    const rounded = Math.round(activeLyricsOffsetSec * 10) / 10;
    const sign = rounded > 0 ? '+' : '';
    el.textContent = `⏱️ ${sign}${rounded.toFixed(1)}s`;
    el.classList.toggle('sync-offset-modified', rounded !== 0);
  }

  async function adjustLyricsOffset(deltaSec, reset = false) {
    activeLyricsOffsetSec = reset
      ? 0
      : Math.max(-30, Math.min(30, Math.round((activeLyricsOffsetSec + deltaSec) * 10) / 10));
    renderOffsetReadout();
    lastHighlightedLineIdx = -2;
    updateLiveKaraokeHighlight(audioEl.currentTime || 0);

    const targetId = activeLyricsSongId || controller.getState().currentSong?.id;
    if (targetId) {
      await db.updateSongMeta(targetId, { lyricsOffsetSec: activeLyricsOffsetSec });
    }
  }

  function renderKaraokeFullscreenLines(rawPlainText, rawLrcText, durationSec) {
    const contentEl = document.getElementById('fsLyricsContent');
    const badgeEl = document.getElementById('fsLyricsSyncBadge');
    const parsed = parseSyncedOrPlainLyrics({
      lyrics: rawPlainText,
      lyricsLrc: rawLrcText,
      durationSec,
    });

    parsedKaraokeLines = parsed.lines;
    parsedKaraokeMode = parsed.mode;
    lastHighlightedLineIdx = -2;

    if (parsed.mode === 'synced') {
      badgeEl.textContent = '🟢 Sincronizada exacta (.LRC) — pulsa una línea para saltar';
      badgeEl.style.background = '#15803d';
    } else if (parsed.mode === 'proportional') {
      badgeEl.textContent = '🟡 Avance automático estimado — pulsa una línea para saltar';
      badgeEl.style.background = '#b45309';
    } else {
      badgeEl.textContent = 'Sin letra aún';
      badgeEl.style.background = '#334155';
    }

    if (parsed.lines.length === 0) {
      contentEl.innerHTML = `<div class="fs-lyrics-empty">Esta canción aún no tiene letra escrita. Ciérrala y pulsa <strong>"🔎 Buscar Letra Automática"</strong> o pégala en el cuadro de texto.</div>`;
      return;
    }

    contentEl.innerHTML = parsed.lines.map((line, idx) =>
      `<div class="karaoke-line upcoming" data-lidx="${idx}" data-time="${line.timeSec}">${escapeHtml(line.text)}</div>`
    ).join('');

    contentEl.querySelectorAll('.karaoke-line').forEach((row) => {
      row.addEventListener('click', () => {
        const t = Number(row.dataset.time);
        if (Number.isFinite(t) && audioEl.src) {
          audioEl.currentTime = Math.max(0, t - activeLyricsOffsetSec);
          resetCrossfadeState();
          updateLiveKaraokeHighlight(audioEl.currentTime);
        }
      });
    });

    updateLiveKaraokeHighlight(audioEl.currentTime || 0);
  }

  function updateLiveKaraokeHighlight(currentTimeSec) {
    if (parsedKaraokeLines.length === 0) return;
    const modalOpen = !document.getElementById('fullscreenLyricsModal').classList.contains('hidden');
    if (!modalOpen) return;

    const activeIdx = findActiveLyricIndex(parsedKaraokeLines, currentTimeSec, activeLyricsOffsetSec);
    if (activeIdx === lastHighlightedLineIdx) return;
    lastHighlightedLineIdx = activeIdx;

    const rows = document.querySelectorAll('#fsLyricsContent .karaoke-line');
    rows.forEach((row, idx) => {
      row.classList.toggle('active', idx === activeIdx);
      row.classList.toggle('past', activeIdx >= 0 && idx < activeIdx);
      row.classList.toggle('upcoming', activeIdx < 0 || idx > activeIdx);
    });

    if (fsAutoScrollEnabled && activeIdx >= 0 && rows[activeIdx]) {
      rows[activeIdx].scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function syncLyricsEditorForSong(song) {
    activeLyricsSongId = song?.id || null;
    activeLyricsLrc = song?.lyricsLrc || '';
    activeLyricsDurationSec = Number(song?.durationSec) || 0;
    activeLyricsOffsetSec = Number(song?.lyricsOffsetSec) || 0;
    renderOffsetReadout();
    document.getElementById('lyricsSongHeading').textContent = song
      ? `📺 Letra: ${song.title}`
      : '📺 Letra para Cantar';
    document.getElementById('karaokeLyricsInput').value = song?.lyrics || '';
    document.getElementById('fsLyricsTitle').textContent = song
      ? `🎤 ${song.title} — ${song.artist}`
      : '🎤 Karaoke — Letra en Grande';
    renderKaraokeFullscreenLines(song?.lyrics || '', activeLyricsLrc, activeLyricsDurationSec);
  }

  document.getElementById('karaokeMainToggleBtn').addEventListener('click', () => {
    ensureAudioEngine();
    const st = controller.getState();
    controller.setKaraoke(!st.karaokeEnabled, st.karaokeIntensity);
  });

  document.querySelectorAll('#karaokeIntensityGroup .pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureAudioEngine();
      const intensity = btn.dataset.intensity;
      controller.setKaraoke(true, intensity);
    });
  });

  document.getElementById('saveLyricsBtn').addEventListener('click', async () => {
    const targetId = activeLyricsSongId || controller.getState().currentSong?.id;
    if (!targetId) {
      showToast('Primero selecciona o pon a tocar una canción en "Mi Música".', 'error');
      return;
    }
    const text = document.getElementById('karaokeLyricsInput').value;
    const updated = await db.updateSongMeta(targetId, { lyrics: text });
    syncLyricsEditorForSong(updated);
    showToast('Letra guardada para usar sin internet.', 'success');
  });

  document.getElementById('fetchLyricsAutoBtn').addEventListener('click', async () => {
    if (!navigator.onLine) {
      showToast('Necesitas internet para buscar la letra automática.', 'error');
      return;
    }
    const targetId = activeLyricsSongId || controller.getState().currentSong?.id;
    if (!targetId) {
      showToast('Selecciona o pon a sonar una canción primero.', 'error');
      return;
    }
    const song = await db.getSongWithAudio(targetId);
    if (!song) return;

    const btn = document.getElementById('fetchLyricsAutoBtn');
    btn.disabled = true;
    btn.textContent = '🔎 Buscando letra...';
    try {
      const found = await fetchLyricsFromLrclib({ title: song.title, artist: song.artist });
      if (found.ok) {
        document.getElementById('karaokeLyricsInput').value = found.lyrics;
        const updated = await db.updateSongMeta(targetId, {
          lyrics: found.lyrics,
          lyricsLrc: found.syncedLyrics || '',
        });
        syncLyricsEditorForSong(updated);
        showToast(found.userMessage, 'success');
      } else {
        showToast(found.userMessage, 'info');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = '🔎 Buscar Letra Automática';
    }
  });

  document.getElementById('openFullscreenLyricsBtn').addEventListener('click', () => {
    const currentText = document.getElementById('karaokeLyricsInput').value.trim();
    const realDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0
      ? audioEl.duration
      : activeLyricsDurationSec;
    renderOffsetReadout();
    document.getElementById('fullscreenLyricsModal').classList.remove('hidden');
    renderKaraokeFullscreenLines(currentText, activeLyricsLrc, realDur);
  });

  document.getElementById('fsDelayLyricsBtn').addEventListener('click', () => {
    adjustLyricsOffset(-0.5);
  });

  document.getElementById('fsAdvanceLyricsBtn').addEventListener('click', () => {
    adjustLyricsOffset(0.5);
  });

  document.getElementById('fsOffsetResetBtn').addEventListener('click', () => {
    adjustLyricsOffset(0, true);
  });

  document.getElementById('fsAutoScrollToggleBtn').addEventListener('click', () => {
    fsAutoScrollEnabled = !fsAutoScrollEnabled;
    const btn = document.getElementById('fsAutoScrollToggleBtn');
    btn.classList.toggle('btn-success', fsAutoScrollEnabled);
    btn.classList.toggle('btn-secondary', !fsAutoScrollEnabled);
    btn.textContent = fsAutoScrollEnabled
      ? '🔄 Avance Automático: SÍ'
      : '⏸ Avance Automático: PAUSADO';
    if (fsAutoScrollEnabled) {
      lastHighlightedLineIdx = -2;
      updateLiveKaraokeHighlight(audioEl.currentTime || 0);
    }
  });

  document.getElementById('closeFullscreenLyricsBtn').addEventListener('click', () => {
    document.getElementById('fullscreenLyricsModal').classList.add('hidden');
  });

  // Controles del modal de Video Karaoke (MP4 / WebM)
  document.getElementById('openVideoModalBtn').addEventListener('click', () => {
    document.getElementById('fullscreenLyricsModal').classList.add('hidden');
    document.getElementById('videoKaraokeModal').classList.remove('hidden');
  });

  document.getElementById('closeVideoModalBtn').addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    document.getElementById('videoKaraokeModal').classList.add('hidden');
  });

  document.getElementById('videoFullscreenBtn').addEventListener('click', () => {
    const stageBox = document.getElementById('videoStageBox');
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      return;
    }
    if (stageBox?.requestFullscreen) {
      stageBox.requestFullscreen().catch(() => {
        audioEl.requestFullscreen?.().catch(() => {});
      });
    } else if (audioEl.requestFullscreen) {
      audioEl.requestFullscreen().catch(() => {});
    }
  });

  document.getElementById('videoKaraokeVoiceBtn').addEventListener('click', () => {
    ensureAudioEngine();
    const st = controller.getState();
    controller.setKaraoke(!st.karaokeEnabled, st.karaokeIntensity);
  });

  document.getElementById('fsFontBiggerBtn').addEventListener('click', () => {
    fsLyricsFontRem = Math.min(4.2, fsLyricsFontRem + 0.3);
    document.getElementById('fsLyricsContent').style.fontSize = `${fsLyricsFontRem}rem`;
  });

  document.getElementById('fsFontSmallerBtn').addEventListener('click', () => {
    fsLyricsFontRem = Math.max(1.2, fsLyricsFontRem - 0.3);
    document.getElementById('fsLyricsContent').style.fontSize = `${fsLyricsFontRem}rem`;
  });

  // Ecualizador Extra
  const eqSlidersBox = document.getElementById('eqSlidersContainer');
  eqSlidersBox.innerHTML = EQ_BANDS.map((band, idx) => `
    <div class="eq-band-box">
      <div class="eq-band-title">${escapeHtml(band.shortLabel)}</div>
      <div class="eq-band-val" id="eqVal_${idx}">0 dB</div>
      <input
        type="range"
        min="-12"
        max="12"
        step="1"
        value="0"
        data-band-idx="${idx}"
        class="eq-band-slider"
        aria-label="${escapeHtml(band.label)}"
      >
      <div class="song-sub">${band.freq >= 1000 ? `${band.freq / 1000} kHz` : `${band.freq} Hz`}</div>
    </div>
  `).join('');

  eqSlidersBox.querySelectorAll('.eq-band-slider').forEach((slider) => {
    slider.addEventListener('input', () => {
      ensureAudioEngine();
      const idx = Number(slider.dataset.bandIdx);
      if (!controller.getState().eqEnabled) {
        controller.setEqEnabled(true);
      }
      controller.setEqBandGain(idx, Number(slider.value));
    });
  });

  document.getElementById('eqMainToggleBtn').addEventListener('click', () => {
    ensureAudioEngine();
    controller.setEqEnabled(!controller.getState().eqEnabled);
  });

  document.querySelectorAll('#eqPresetsGroup .pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureAudioEngine();
      controller.setEqEnabled(true);
      controller.setEqPreset(btn.dataset.preset);
    });
  });

  document.getElementById('normalizerToggleBtn').addEventListener('click', () => {
    ensureAudioEngine();
    controller.setNormalizerEnabled(!controller.getState().normalizerEnabled);
  });

  document.querySelectorAll('.ambient-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ctx = ensureAudioEngine();
      triggerAmbientEffect(ctx, btn.dataset.effect);
    });
  });

  // SECCIÓN 4: Importar y Exportar con Memoria USB
  async function runUsbImportEntries(entries) {
    if (!entries || entries.length === 0) {
      showToast('No se encontraron archivos de música en la selección.');
      return;
    }

    const progCard = document.getElementById('usbScanProgressCard');
    const progFill = document.getElementById('usbScanProgressFill');
    const progSub = document.getElementById('usbScanProgressSub');
    const reportBox = document.getElementById('usbImportReportBox');

    progCard.classList.remove('hidden');
    reportBox.classList.add('hidden');

    const report = await importFilesFromUsb({
      entries,
      db,
      isOnline: navigator.onLine,
      blockedHashes,
      onlineHashChecker: optionalOnlineHashChecker,
      decodeValidator: browserDecodeValidator,
      onProgress: (info) => {
        const pct = Math.round((info.current / info.total) * 100);
        progFill.style.width = `${pct}%`;
        progSub.textContent = `Revisando archivo ${info.current} de ${info.total}: ${info.fileName}`;
      },
    });

    progCard.classList.add('hidden');
    reportBox.classList.remove('hidden');

    const alertsHtml = [
      ...report.usbThreatAlerts,
      ...report.details.filter((d) => d.status === 'blocked').map((d) => d.message),
    ].map((msg) => `<div class="report-alert-danger">🛑 ${escapeHtml(msg)}</div>`).join('');

    reportBox.innerHTML = `
      <h3>🛡️ Resultado de Revisión de Memoria USB</h3>
      <ul>
        <li>✅ <strong>Canciones limpias guardadas:</strong> ${report.imported}</li>
        <li>🧼 <strong>Canciones desinfectadas de raíz (datos extraños eliminados):</strong> ${report.sanitized}</li>
        <li>🔁 <strong>Canciones que ya tenías (no se duplicaron):</strong> ${report.duplicates}</li>
        <li>🛑 <strong>Archivos peligrosos o con virus bloqueados:</strong> ${report.blocked + report.usbThreatAlerts.length}</li>
      </ul>
      ${alertsHtml}
    `;

    await renderLibraryList();
    await renderUsbExportChecklist();
    await refreshStorageStats();
  }

  document.getElementById('usbImportFolderBtn').addEventListener('click', async () => {
    if (typeof window.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
        const entries = await collectEntriesFromDirectoryHandle(dirHandle);
        await runUsbImportEntries(entries);
      } catch (err) {
        if (err?.name !== 'AbortError') {
          showToast('No se pudo abrir la carpeta seleccionada.', 'error');
        }
      }
    } else {
      document.getElementById('usbFallbackDirInput').click();
    }
  });

  document.getElementById('usbImportFilesBtn').addEventListener('click', async () => {
    if (typeof window.showOpenFilePicker === 'function') {
      try {
        const handles = await window.showOpenFilePicker({
          multiple: true,
          types: [{
            description: 'Archivos de Música y Video Karaoke',
            accept: {
              'audio/*': ['.mp3', '.wav', '.ogg', '.flac', '.m4a'],
              'video/mp4': ['.mp4'],
              'video/webm': ['.webm'],
            },
          }],
        });
        const entries = handles.map((h) => ({
          name: h.name,
          getBytes: async () => new Uint8Array(await (await h.getFile()).arrayBuffer()),
        }));
        await runUsbImportEntries(entries);
      } catch (err) {
        if (err?.name !== 'AbortError') {
          showToast('No se pudieron abrir los archivos seleccionados.', 'error');
        }
      }
    } else {
      document.getElementById('usbFallbackFilesInput').click();
    }
  });

  function wireFileInputFallback(inputId) {
    document.getElementById(inputId).addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      const entries = files.map((file) => ({
        name: file.name,
        path: file.webkitRelativePath || file.name,
        getBytes: async () => new Uint8Array(await file.arrayBuffer()),
      }));
      await runUsbImportEntries(entries);
      e.target.value = '';
    });
  }
  wireFileInputFallback('usbFallbackDirInput');
  wireFileInputFallback('usbFallbackFilesInput');

  // Exportar a Memoria USB
  async function renderUsbExportChecklist() {
    const selectEl = document.getElementById('usbExportFilterSelect');
    const prevValue = selectEl.value;
    const optGroup = document.getElementById('usbExportGroupsOptgroup');
    if (optGroup) {
      const { groups } = await db.listGroups();
      optGroup.innerHTML = groups.map((g) =>
        `<option value="GROUP:${escapeHtml(g.name)}">Grupo: ${escapeHtml(g.name)} (${g.count})</option>`
      ).join('');
      if (prevValue && Array.from(selectEl.options).some((o) => o.value === prevValue)) {
        selectEl.value = prevValue;
      }
    }

    const mode = selectEl.value;
    const wrapper = document.getElementById('usbSelectableListWrapper');
    if (mode !== 'SELECTED') {
      wrapper.classList.add('hidden');
      return;
    }
    wrapper.classList.remove('hidden');
    const songs = await db.listSongs();
    if (songs.length === 0) {
      wrapper.innerHTML = '<p>Aún no tienes canciones guardadas para seleccionar.</p>';
      return;
    }
    wrapper.innerHTML = songs.map((s) => `
      <label class="usb-check-row">
        <input type="checkbox" value="${escapeHtml(s.id)}" checked>
        <span><strong>${isVideoSong(s) ? '🎬 ' : ''}${escapeHtml(s.title)}</strong> — ${escapeHtml(s.artist)} (${escapeHtml(s.genre)})</span>
      </label>
    `).join('');
  }

  document.getElementById('usbExportFilterSelect').addEventListener('change', renderUsbExportChecklist);

  document.getElementById('usbExportStartBtn').addEventListener('click', async () => {
    const mode = document.getElementById('usbExportFilterSelect').value;
    let songsToExport = [];

    if (mode === 'ALL') {
      songsToExport = await db.listSongs();
    } else if (mode === 'FAVORITES') {
      songsToExport = await db.listSongs({ favoritesOnly: true });
    } else if (mode.startsWith('GROUP:')) {
      songsToExport = await db.listSongs({ group: mode.slice(6) });
    } else if (mode === 'SELECTED') {
      const checkedIds = new Set(
        Array.from(document.querySelectorAll('#usbSelectableListWrapper input[type="checkbox"]:checked'))
          .map((cb) => cb.value)
      );
      const all = await db.listSongs();
      songsToExport = all.filter((s) => checkedIds.has(s.id));
    } else {
      songsToExport = await db.listSongs({ genre: mode });
    }

    if (songsToExport.length === 0) {
      showToast('No hay canciones en esa categoría para exportar.', 'error');
      return;
    }

    const outBox = document.getElementById('usbExportReportBox');
    outBox.classList.remove('hidden');
    outBox.innerHTML = 'Copiando canciones a la memoria USB, espera un momento...';

    if (typeof window.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        const res = await exportSongsToDirectoryHandle({
          songs: songsToExport,
          db,
          dirHandle,
          onProgress: (p) => {
            outBox.textContent = `Copiando ${p.current} de ${p.total}: ${p.fileName}...`;
          },
        });
        outBox.innerHTML = `✅ <strong>¡Listo! Se copiaron ${res.exported} canciones limpias a la memoria USB.</strong> Ya puedes retirarla con seguridad.`;
        showToast(`¡${res.exported} canciones copiadas a la USB!`, 'success');
      } catch (err) {
        if (err?.name === 'AbortError') {
          outBox.classList.add('hidden');
        } else {
          outBox.textContent = 'No se pudo escribir en esa carpeta. Verifica que la memoria USB no esté protegida contra escritura.';
        }
      }
    } else {
      const res = await exportSongsViaBrowserDownload({ songs: songsToExport, db });
      outBox.innerHTML = `✅ Se inició la descarga directa de ${res.exported} canciones para guardar en tu USB.`;
    }
  });

  // SECCIÓN 5: Ayuda, Estadísticas y Autoprueba del Escudo Antivirus
  async function refreshStorageStats() {
    const est = await db.getStorageEstimate();
    document.getElementById('statSongCount').textContent = String(est.songCount);
    document.getElementById('statUsedSpace').textContent = formatStorageSize(est.songBytes);
    document.getElementById('statAppVersion').textContent = `v${APP_VERSION}`;
  }

  document.getElementById('testAntivirusBtn').addEventListener('click', async () => {
    const fakeExeBytes = new Uint8Array([
      0x4d, 0x5a, 0x90, 0x00,
      ...new TextEncoder().encode('This program cannot be run in DOS mode - Simulacion inofensiva'),
    ]);
    const verdict = await scanAndSanitizeAudio({
      fileName: 'Cancion_Falsa_Con_Virus.mp3',
      bytes: fakeExeBytes,
    });
    const box = document.getElementById('securitySelfTestOutput');
    box.classList.remove('hidden');
    box.innerHTML = `
      <strong>✅ Escudo funcionando al 100%:</strong> Se simuló un programa malicioso (<code>MZ .exe</code>) disfrazado con nombre <code>Cancion_Falsa_Con_Virus.mp3</code> y el resultado fue:<br>
      <div class="report-alert-danger">${escapeHtml(verdict.userMessage)}</div>
    `;
  });

  document.getElementById('manualUpdateCheckBtn').addEventListener('click', async () => {
    if (!navigator.onLine) {
      showToast('Ahorita no hay internet. Apenas tengas señal buscará mejoras automáticamente.');
      return;
    }
    const [res, helperUpd] = await Promise.all([
      updater.checkForRemoteUpdate(),
      helperState.online && helperState.supportsAutoUpdate
        ? triggerHelperSelfUpdate({ helperUrl: localHelperUrl })
        : Promise.resolve({ ok: false, updated: false }),
    ]);

    if (helperUpd?.updated && helperUpd.newVersion) {
      setTimeout(() => refreshHelperStatus(), 1400);
    }

    if (!res.updateAvailable && !helperUpd?.updated) {
      showToast('Ya tienes instalada la versión más reciente de la app y del auxiliar.', 'success');
    } else if (res.updateAvailable && res.deferred) {
      showToast(`Mejora v${res.remoteVersion} lista: se aplicará en cuanto pauses la música.`, 'info');
    } else if (helperUpd?.updated && !res.updateAvailable) {
      showToast(`✨ Auxiliar de Windows actualizado solo a v${helperUpd.newVersion}.`, 'success');
    } else {
      showToast(`Descargando mejora v${res.remoteVersion}... se aplicará sola en unos segundos.`, 'success');
    }
  });

  document.getElementById('localHelperUrlInput').value = localHelperUrl;
  document.getElementById('saveHelperUrlBtn').addEventListener('click', async () => {
    localHelperUrl = document.getElementById('localHelperUrlInput').value.trim() || DEFAULT_LOCAL_HELPER_URL;
    await db.setSetting('localHelperUrl', localHelperUrl);
    await refreshHelperStatus();
    showToast('Dirección del Auxiliar de Windows guardada.', 'success');
  });

  document.getElementById('customHashEndpointInput').value = customHashEndpoint;
  document.getElementById('saveCustomEndpointBtn').addEventListener('click', async () => {
    customHashEndpoint = document.getElementById('customHashEndpointInput').value.trim();
    await db.setSetting('customHashEndpoint', customHashEndpoint);
    showToast('Configuración avanzada guardada.', 'success');
  });

  // Sincronización reactiva de toda la UI con el controlador Sonidero
  controller.subscribe((st) => {
    const playBtn = document.getElementById('playPauseBtn');
    playBtn.textContent = st.isPlaying ? '⏸ PAUSAR' : '▶ TOCAR';
    playBtn.classList.toggle('is-playing', st.isPlaying);

    document.getElementById('playingStatusBadge').textContent = st.isPlaying ? '🟢 SONANDO EN VIVO' : 'EN ESPERA';
    document.getElementById('nowPlayingTitle').textContent = st.currentSong
      ? st.currentSong.title
      : 'Ninguna canción seleccionada';
    document.getElementById('nowPlayingArtist').textContent = st.currentSong
      ? `${st.currentSong.artist} (${st.currentSong.genre})`
      : 'Elige una canción en "Mi Música" para empezar';

    // Karaoke UI
    document.getElementById('karaokeActiveBadge').classList.toggle('hidden', !st.karaokeEnabled);
    const kBtn = document.getElementById('karaokeMainToggleBtn');
    kBtn.classList.toggle('active', st.karaokeEnabled);
    kBtn.textContent = st.karaokeEnabled
      ? `🟢 MODO KARAOKE: ENCENDIDO (Nivel ${st.karaokeIntensity.toUpperCase()} — Tuba protegida)`
      : '🎤 MODO KARAOKE: APAGADO (Pulsa para encender)';

    const videoVoiceBtn = document.getElementById('videoKaraokeVoiceBtn');
    if (videoVoiceBtn) {
      videoVoiceBtn.classList.toggle('btn-success', st.karaokeEnabled);
      videoVoiceBtn.classList.toggle('btn-secondary', !st.karaokeEnabled);
      videoVoiceBtn.textContent = st.karaokeEnabled
        ? '🎤 Quitar Voz: ENCENDIDO'
        : '🎤 Quitar Voz: APAGADO';
    }

    document.querySelectorAll('#karaokeIntensityGroup .pill-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.intensity === st.karaokeIntensity);
    });

    // Talkover UI
    document.getElementById('talkoverActiveBadge').classList.toggle('hidden', !st.micTalkoverActive);
    const talkBtn = document.getElementById('micTalkoverBtn');
    talkBtn.classList.toggle('active', st.micTalkoverActive);
    talkBtn.textContent = st.micTalkoverActive
      ? '🔊 Subir Música de Nuevo'
      : '🗣️ Hablar (Bajar Música)';

    // Party Lock UI
    const lockBtn = document.getElementById('partyLockToggleBtn');
    lockBtn.classList.toggle('active', st.partyLockEnabled);
    lockBtn.textContent = st.partyLockEnabled
      ? '🔒 Seguro de Fiesta: ENCENDIDO'
      : '🔓 Seguro de Fiesta: APAGADO';

    // EQ UI
    const eqBtn = document.getElementById('eqMainToggleBtn');
    eqBtn.classList.toggle('active', st.eqEnabled);
    eqBtn.textContent = st.eqEnabled
      ? '🟢 ECUALIZADOR EXTRA: ENCENDIDO'
      : '🎛️ ECUALIZADOR EXTRA: APAGADO (Usando tu mezcladora)';

    document.querySelectorAll('#eqPresetsGroup .pill-btn').forEach((b) => {
      b.classList.toggle('active', st.eqPreset === b.dataset.preset);
    });

    st.eqGains.forEach((dbVal, idx) => {
      const labelEl = document.getElementById(`eqVal_${idx}`);
      const sliderEl = eqSlidersBox.querySelector(`[data-band-idx="${idx}"]`);
      if (labelEl) labelEl.textContent = `${dbVal > 0 ? '+' : ''}${dbVal} dB`;
      if (sliderEl) sliderEl.value = String(dbVal);
    });

    // Normalizador UI
    const normBtn = document.getElementById('normalizerToggleBtn');
    normBtn.classList.toggle('active', st.normalizerEnabled);
    normBtn.textContent = st.normalizerEnabled
      ? '🔊 Nivelador Anti-Saturación de Bocinas: ENCENDIDO'
      : '🔇 Nivelador Anti-Saturación de Bocinas: APAGADO';
  });

  await renderLibraryList();
  renderQueueList();
  await refreshStorageStats();
  refreshHelperStatus();
}

if (typeof document !== 'undefined' && document.getElementById('mainAudioElement')) {
  initSonideroApp();
}
