export const EQ_BANDS = [
  { freq: 60, label: 'Tuba / Subgraves (60 Hz)', shortLabel: 'Tuba', type: 'lowshelf' },
  { freq: 170, label: 'Tambora / Golpe (170 Hz)', shortLabel: 'Tambora', type: 'peaking' },
  { freq: 400, label: 'Cuerpo (400 Hz)', shortLabel: 'Cuerpo', type: 'peaking' },
  { freq: 1000, label: 'Voces (1 kHz)', shortLabel: 'Voces', type: 'peaking' },
  { freq: 3000, label: 'Trompetas y Clarinetes (3 kHz)', shortLabel: 'Metales', type: 'peaking' },
  { freq: 10000, label: 'Brillo (10 kHz)', shortLabel: 'Brillo', type: 'highshelf' },
];

export const EQ_PRESETS = {
  plano: [0, 0, 0, 0, 0, 0],
  banda: [5, 4, -1, 1, 3, 2],
  cumbia: [4, 3, 0, 1, 2, 3],
  voz: [-2, -1, 1, 5, 3, 1],
  suave: [1, 1, 0, 0, -3, -4],
};

const KARAOKE_WEIGHTS = {
  suave: 0.55,
  normal: 0.82,
  maximo: 1.0,
};

export function getKaraokeWeight(enabled, intensity = 'normal') {
  if (!enabled) return 0;
  return KARAOKE_WEIGHTS[intensity] ?? KARAOKE_WEIGHTS.normal;
}

export function processKaraokeStereoBlock(leftIn, rightIn, options = {}) {
  const {
    enabled = false,
    intensity = 'normal',
    sampleRate = 44100,
    lpState = { s1: 0, s2: 0 },
  } = options;

  const len = Math.min(leftIn.length, rightIn.length);
  const leftOut = new Float32Array(len);
  const rightOut = new Float32Array(len);

  if (!enabled) {
    leftOut.set(leftIn.subarray(0, len));
    rightOut.set(rightIn.subarray(0, len));
    return { leftOut, rightOut };
  }

  const weight = getKaraokeWeight(true, intensity);
  // Filtro pasa-bajos de 2 polos alrededor de ~175 Hz para proteger tuba y tambora (<160 Hz)
  const cutoffHz = 175;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sampleRate;
  const alpha = dt / (rc + dt);

  let s1 = lpState.s1 || 0;
  let s2 = lpState.s2 || 0;

  for (let i = 0; i < len; i++) {
    const L = leftIn[i];
    const R = rightIn[i];
    const mid = 0.5 * (L + R);

    s1 += alpha * (mid - s1);
    s2 += alpha * (s1 - s2);

    const vocalMidAboveBass = mid - s2;
    leftOut[i] = L - weight * vocalMidAboveBass;
    rightOut[i] = R - weight * vocalMidAboveBass;
  }

  lpState.s1 = s1;
  lpState.s2 = s2;

  return { leftOut, rightOut };
}

export function createSonideroController(options = {}) {
  const partyLockSec = Number(options.partyLockSec ?? 15);
  const listeners = new Set();

  const state = {
    currentSong: null,
    isPlaying: false,
    partyLockEnabled: true,
    crossfadeSec: 3,
    queue: [],
    history: [],
    karaokeEnabled: false,
    karaokeIntensity: 'normal',
    eqEnabled: false, // Apagado por defecto para respetar su mezcladora física
    eqPreset: 'plano',
    eqGains: [0, 0, 0, 0, 0, 0],
    normalizerEnabled: true,
    micTalkoverActive: false,
    masterVolume: 1.0,
    targetMasterGain: 1.0,
  };

  function emit() {
    const snapshot = getState();
    for (const fn of listeners) {
      fn(snapshot);
    }
  }

  function getState() {
    return {
      ...state,
      queue: state.queue.slice(),
      history: state.history.slice(),
      eqGains: state.eqGains.slice(),
    };
  }

  function recalcTargetGain() {
    const duckFactor = state.micTalkoverActive ? 0.2 : 1.0;
    state.targetMasterGain = Number((state.masterVolume * duckFactor).toFixed(4));
  }

  function requestPlayTrack(song, currentElapsedSec = 0, force = false) {
    if (!song) return { action: 'ignored' };

    const mustConfirm =
      state.partyLockEnabled &&
      state.isPlaying &&
      state.currentSong &&
      currentElapsedSec >= partyLockSec &&
      !force;

    if (mustConfirm) {
      return {
        action: 'confirm_required',
        currentSong: state.currentSong,
        requestedSong: song,
      };
    }

    if (state.currentSong) {
      state.history.unshift(state.currentSong);
      if (state.history.length > 30) state.history.length = 30;
    }

    state.currentSong = song;
    state.isPlaying = true;
    emit();
    return { action: 'playing', song };
  }

  function setPlayingState(playing) {
    state.isPlaying = Boolean(playing);
    emit();
  }

  function enqueueNext(song) {
    if (!song) return;
    state.queue.unshift({ ...song, queueItemId: `q_${Date.now()}_${Math.random()}` });
    emit();
  }

  function enqueueEnd(song) {
    if (!song) return;
    state.queue.push({ ...song, queueItemId: `q_${Date.now()}_${Math.random()}` });
    emit();
  }

  function removeFromQueue(queueItemId) {
    const idx = state.queue.findIndex((item) => item.queueItemId === queueItemId);
    if (idx >= 0) {
      state.queue.splice(idx, 1);
      emit();
    }
  }

  function removeSongIdFromQueue(songId) {
    const before = state.queue.length;
    state.queue = state.queue.filter((item) => item.id !== songId);
    if (state.queue.length !== before) {
      emit();
    }
  }

  function updateSongGenre(songId, genre) {
    let changed = false;
    if (state.currentSong && state.currentSong.id === songId) {
      state.currentSong = { ...state.currentSong, genre };
      changed = true;
    }
    state.queue = state.queue.map((item) => {
      if (item.id === songId) {
        changed = true;
        return { ...item, genre };
      }
      return item;
    });
    state.history = state.history.map((item) => {
      if (item.id === songId) {
        changed = true;
        return { ...item, genre };
      }
      return item;
    });
    if (changed) emit();
  }

  function clearQueue() {
    state.queue.length = 0;
    emit();
  }

  function advanceQueue() {
    if (state.queue.length === 0) {
      state.isPlaying = false;
      emit();
      return null;
    }
    const nextSong = state.queue.shift();
    if (state.currentSong) {
      state.history.unshift(state.currentSong);
      if (state.history.length > 30) state.history.length = 30;
    }
    state.currentSong = nextSong;
    state.isPlaying = true;
    emit();
    return nextSong;
  }

  function playPreviousFromHistory() {
    if (state.history.length === 0) return null;
    const prev = state.history.shift();
    if (state.currentSong) {
      state.queue.unshift(state.currentSong);
    }
    state.currentSong = prev;
    state.isPlaying = true;
    emit();
    return prev;
  }

  function setPartyLockEnabled(enabled) {
    state.partyLockEnabled = Boolean(enabled);
    emit();
  }

  function setCrossfadeSec(sec) {
    state.crossfadeSec = Math.max(0, Math.min(10, Number(sec) || 0));
    emit();
  }

  function setKaraoke(enabled, intensity = state.karaokeIntensity) {
    state.karaokeEnabled = Boolean(enabled);
    if (intensity in KARAOKE_WEIGHTS) {
      state.karaokeIntensity = intensity;
    }
    emit();
  }

  function setEqEnabled(enabled) {
    state.eqEnabled = Boolean(enabled);
    emit();
  }

  function setEqPreset(presetName) {
    if (presetName in EQ_PRESETS) {
      state.eqPreset = presetName;
      state.eqGains = EQ_PRESETS[presetName].slice();
      emit();
    }
  }

  function setEqBandGain(bandIndex, dbValue) {
    if (bandIndex >= 0 && bandIndex < EQ_BANDS.length) {
      const clamped = Math.max(-12, Math.min(12, Number(dbValue) || 0));
      state.eqGains[bandIndex] = clamped;
      state.eqPreset = 'personalizado';
      emit();
    }
  }

  function setNormalizerEnabled(enabled) {
    state.normalizerEnabled = Boolean(enabled);
    emit();
  }

  function setMasterVolume(vol) {
    state.masterVolume = Math.max(0, Math.min(1, Number(vol)));
    recalcTargetGain();
    emit();
  }

  function setMicTalkover(active) {
    state.micTalkoverActive = Boolean(active);
    recalcTargetGain();
    emit();
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    getState,
    subscribe,
    requestPlayTrack,
    setPlayingState,
    enqueueNext,
    enqueueEnd,
    removeFromQueue,
    removeSongIdFromQueue,
    updateSongGenre,
    clearQueue,
    advanceQueue,
    playPreviousFromHistory,
    setPartyLockEnabled,
    setCrossfadeSec,
    setKaraoke,
    setEqEnabled,
    setEqPreset,
    setEqBandGain,
    setNormalizerEnabled,
    setMasterVolume,
    setMicTalkover,
  };
}

export function createWebAudioGraph(audioContext, mediaElement, controller) {
  const sourceNode = audioContext.createMediaElementSource(mediaElement);

  // Karaoke: Out_L = L - weight * HighPass165Hz(0.5*(L+R)), Out_R = R - weight * HighPass165Hz(0.5*(L+R))
  const splitter = audioContext.createChannelSplitter(2);
  const merger = audioContext.createChannelMerger(2);
  const midGainL = audioContext.createGain();
  const midGainR = audioContext.createGain();
  midGainL.gain.value = 0.5;
  midGainR.gain.value = 0.5;

  const vocalHighPass = audioContext.createBiquadFilter();
  vocalHighPass.type = 'highpass';
  vocalHighPass.frequency.value = 165;
  vocalHighPass.Q.value = 0.707;

  const karaokeCancelGain = audioContext.createGain();
  karaokeCancelGain.gain.value = 0;

  sourceNode.connect(splitter);
  splitter.connect(merger, 0, 0);
  splitter.connect(merger, 1, 1);

  splitter.connect(midGainL, 0);
  splitter.connect(midGainR, 1);
  midGainL.connect(vocalHighPass);
  midGainR.connect(vocalHighPass);
  vocalHighPass.connect(karaokeCancelGain);
  karaokeCancelGain.connect(merger, 0, 0);
  karaokeCancelGain.connect(merger, 0, 1);

  // Ecualizador de 6 bandas (0 dB planos cuando eqEnabled === false)
  const eqFilters = EQ_BANDS.map((band) => {
    const f = audioContext.createBiquadFilter();
    f.type = band.type;
    f.frequency.value = band.freq;
    f.Q.value = 1.0;
    f.gain.value = 0;
    return f;
  });

  let chainTail = merger;
  for (const filter of eqFilters) {
    chainTail.connect(filter);
    chainTail = filter;
  }

  // Nivelador / Limitador Anti-Saturación
  const compressor = audioContext.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.25;

  const directBypassGain = audioContext.createGain();
  const compressedGain = audioContext.createGain();
  directBypassGain.gain.value = 0;
  compressedGain.gain.value = 1;

  chainTail.connect(compressor);
  compressor.connect(compressedGain);
  chainTail.connect(directBypassGain);

  const crossfadeGain = audioContext.createGain();
  crossfadeGain.gain.value = 1.0;

  const masterGain = audioContext.createGain();
  masterGain.gain.value = 1.0;

  compressedGain.connect(crossfadeGain);
  directBypassGain.connect(crossfadeGain);
  crossfadeGain.connect(masterGain);
  masterGain.connect(audioContext.destination);

  function syncFromState(st) {
    const now = audioContext.currentTime || 0;
    const cancelVal = -getKaraokeWeight(st.karaokeEnabled, st.karaokeIntensity);
    karaokeCancelGain.gain.setTargetAtTime(cancelVal, now, 0.03);

    for (let i = 0; i < eqFilters.length; i++) {
      const targetDb = st.eqEnabled ? (st.eqGains[i] || 0) : 0;
      eqFilters[i].gain.setTargetAtTime(targetDb, now, 0.03);
    }

    compressedGain.gain.setTargetAtTime(st.normalizerEnabled ? 1 : 0, now, 0.03);
    directBypassGain.gain.setTargetAtTime(st.normalizerEnabled ? 0 : 1, now, 0.03);
    masterGain.gain.setTargetAtTime(st.targetMasterGain, now, 0.08);
  }

  syncFromState(controller.getState());
  const unsubscribe = controller.subscribe(syncFromState);

  return {
    crossfadeGain,
    masterGain,
    syncFromState,
    destroy: () => unsubscribe(),
  };
}

export function triggerAmbientEffect(audioContext, effectId) {
  if (!audioContext) return;
  const now = audioContext.currentTime;

  if (effectId === 'fanfarria') {
    const notes = [523.25, 659.25, 783.99, 1046.5]; // Do-Mi-Sol-Do estilo trompeta alegre
    notes.forEach((freq, idx) => {
      const osc = audioContext.createOscillator();
      const g = audioContext.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);
      g.gain.setValueAtTime(0.001, now + idx * 0.12);
      g.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.12 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + (idx === 3 ? 0.55 : 0.14));
      osc.connect(g);
      g.connect(audioContext.destination);
      osc.start(now + idx * 0.12);
      osc.stop(now + idx * 0.12 + 0.6);
    });
    return;
  }

  if (effectId === 'sirena') {
    const osc = audioContext.createOscillator();
    const g = audioContext.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.linearRampToValueAtTime(880, now + 0.45);
    osc.frequency.linearRampToValueAtTime(440, now + 0.9);
    osc.frequency.linearRampToValueAtTime(920, now + 1.35);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
    osc.connect(g);
    g.connect(audioContext.destination);
    osc.start(now);
    osc.stop(now + 1.52);
    return;
  }

  if (effectId === 'redoble') {
    const dur = 0.9;
    const bufferSize = Math.floor(audioContext.sampleRate * dur);
    const noiseBuffer = audioContext.createBuffer(1, bufferSize, audioContext.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const env = 0.35 + 0.65 * Math.abs(Math.sin((i / audioContext.sampleRate) * Math.PI * 16));
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const noise = audioContext.createBufferSource();
    noise.buffer = noiseBuffer;
    const bp = audioContext.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1100;
    const g = audioContext.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    noise.connect(bp);
    bp.connect(g);
    g.connect(audioContext.destination);
    noise.start(now);
    return;
  }

  // 'campana' / aviso amable
  [880, 1318.5].forEach((freq, idx) => {
    const osc = audioContext.createOscillator();
    const g = audioContext.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.16);
    g.gain.setValueAtTime(0.22, now + idx * 0.16);
    g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.7);
    osc.connect(g);
    g.connect(audioContext.destination);
    osc.start(now + idx * 0.16);
    osc.stop(now + idx * 0.16 + 0.75);
  });
}

export function generateOfflineDemoWavBytes(durationSec = 5) {
  const sampleRate = 22050;
  const numChannels = 2;
  const numSamples = sampleRate * durationSec;
  const dataBytes = numSamples * numChannels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  function writeStr(offset, str) {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  const melodyNotes = [587.33, 659.25, 739.99, 880.0, 739.99, 659.25, 587.33, 739.99];
  let bytePos = 44;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const beat = Math.floor(t * 2.5);
    const beatPhase = (t * 2.5) % 1;

    // Tuba central grave (73.4 Hz y 110 Hz) -> se conserva en Karaoke (<160 Hz)
    const tubaFreq = beat % 2 === 0 ? 73.42 : 110.0;
    const tubaEnv = Math.exp(-3.2 * beatPhase);
    const tuba = 0.36 * tubaEnv * Math.sin(2 * Math.PI * tubaFreq * t);

    // Armonía lateral estéreo (trompeta izq / clarinete der) -> se conserva en Karaoke
    const chordL = 0.16 * Math.sin(2 * Math.PI * 293.66 * t) * (beatPhase > 0.45 ? 1 : 0.2);
    const chordR = 0.16 * Math.sin(2 * Math.PI * 369.99 * t) * (beatPhase > 0.45 ? 1 : 0.2);

    // Melodía "vocal" central aguda -> desaparece al encender Karaoke
    const leadFreq = melodyNotes[beat % melodyNotes.length];
    const leadVocalCenter = 0.28 * Math.sin(2 * Math.PI * leadFreq * t) * Math.exp(-1.5 * beatPhase);

    const left = Math.max(-0.98, Math.min(0.98, tuba + chordL + leadVocalCenter));
    const right = Math.max(-0.98, Math.min(0.98, tuba + chordR + leadVocalCenter));

    view.setInt16(bytePos, Math.round(left * 32767), true);
    view.setInt16(bytePos + 2, Math.round(right * 32767), true);
    bytePos += 4;
  }

  return new Uint8Array(buffer);
}

export function resetCrossfadeGainNode(crossfadeGainNode, currentTime = 0) {
  if (!crossfadeGainNode?.gain) return;
  crossfadeGainNode.gain.cancelScheduledValues?.(currentTime);
  crossfadeGainNode.gain.setValueAtTime?.(1.0, currentTime);
}

export function scheduleFadeOutGainNode(crossfadeGainNode, currentTime = 0, durationSec = 3) {
  if (!crossfadeGainNode?.gain) return;
  const startVal = Number.isFinite(crossfadeGainNode.gain.value) ? crossfadeGainNode.gain.value : 1.0;
  crossfadeGainNode.gain.cancelScheduledValues?.(currentTime);
  crossfadeGainNode.gain.setValueAtTime?.(Math.max(0.001, startVal), currentTime);
  crossfadeGainNode.gain.linearRampToValueAtTime?.(0.0001, currentTime + Math.max(0.05, durationSec));
}

export function scheduleFadeInGainNode(crossfadeGainNode, currentTime = 0, durationSec = 2) {
  if (!crossfadeGainNode?.gain) return;
  if (durationSec <= 0) {
    resetCrossfadeGainNode(crossfadeGainNode, currentTime);
    return;
  }
  crossfadeGainNode.gain.cancelScheduledValues?.(currentTime);
  crossfadeGainNode.gain.setValueAtTime?.(0.0001, currentTime);
  crossfadeGainNode.gain.linearRampToValueAtTime?.(1.0, currentTime + durationSec);
}

export function computeInterSongGapMs(crossfadeSec = 0) {
  const sec = Number(crossfadeSec) || 0;
  if (sec <= 0) return 0;
  if (sec <= 3) return 900;
  return 1400;
}

export function computeMediaElementVolume(masterVolume, hasWebAudioGraph) {
  if (hasWebAudioGraph) return 1.0;
  return Math.max(0, Math.min(1, Number(masterVolume) || 0));
}
