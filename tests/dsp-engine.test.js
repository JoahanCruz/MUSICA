import { test, assert } from './test-harness.js';
import {
  EQ_BANDS,
  EQ_PRESETS,
  processKaraokeStereoBlock,
  createSonideroController,
  generateOfflineDemoWavBytes,
  resetCrossfadeGainNode,
  scheduleFadeOutGainNode,
  scheduleFadeInGainNode,
  computeInterSongGapMs,
  computeMediaElementVolume,
} from '../src/audio/dsp-engine.js';
import { detectAudioFormat, scanAndSanitizeAudio } from '../src/security/scanner.js';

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

  const outVoice = processKaraokeStereoBlock(voiceL, voiceR, {
    enabled: true,
    intensity: 'maximo',
    sampleRate,
  });
  const outTuba = processKaraokeStereoBlock(tubaL, tubaR, {
    enabled: true,
    intensity: 'maximo',
    sampleRate,
  });

  const rms = (arr) => Math.sqrt(arr.slice(1000).reduce((s, x) => s + x * x, 0) / (arr.length - 1000));
  assert.ok(rms(outVoice.leftOut) < 0.18, 'La voz central de 1 kHz debe reducirse drásticamente');
  assert.ok(rms(outTuba.leftOut) > 0.45, 'La tuba de 75 Hz debe conservar cuerpo y potencia');
});

test('Seguro de Fiesta evita cortar por accidente una canción que lleva >15s sonando, EQ inicia apagado y genera WAV demo válido', async () => {
  const ctrl = createSonideroController({ partyLockSec: 15 });
  assert.equal(ctrl.getState().eqEnabled, false);
  assert.equal(EQ_BANDS.length, 6);
  assert.equal(EQ_PRESETS.banda.length, 6);

  const first = ctrl.requestPlayTrack({ id: '1', title: 'El Sinaloense' }, 0);
  assert.equal(first.action, 'playing');

  const accidental = ctrl.requestPlayTrack({ id: '2', title: 'La Chona' }, 40, false);
  assert.equal(accidental.action, 'confirm_required');
  assert.equal(ctrl.getState().currentSong.id, '1');

  const forced = ctrl.requestPlayTrack({ id: '3', title: 'Mi Gusto Es' }, 40, true);
  assert.equal(forced.action, 'playing');
  assert.equal(ctrl.getState().currentSong.id, '3');

  ctrl.enqueueNext({ id: '2', title: 'La Chona' });
  ctrl.enqueueEnd({ id: '4', title: 'Cumbia Sampuesana' });
  assert.equal(ctrl.getState().queue.length, 2);

  const next = ctrl.advanceQueue();
  assert.equal(next.id, '2');

  ctrl.setMicTalkover(true);
  assert.equal(ctrl.getState().targetMasterGain, 0.2);
  ctrl.setMicTalkover(false);
  assert.equal(ctrl.getState().targetMasterGain, 1.0);

  ctrl.setEqEnabled(true);
  ctrl.setEqPreset('banda');
  assert.equal(ctrl.getState().eqEnabled, true);
  assert.deepEqual(ctrl.getState().eqGains, EQ_PRESETS.banda);

  const wavDemo = generateOfflineDemoWavBytes();
  assert.equal(detectAudioFormat(wavDemo), 'wav');
  const scanDemo = await scanAndSanitizeAudio({ fileName: 'Prueba_Banda_Karaoke.wav', bytes: wavDemo });
  assert.equal(scanDemo.status, 'clean');
});

test('Seguro de Fiesta protege también contra reiniciar por error la misma canción en curso (>15s) y limpia canciones borradas de la cola', () => {
  const ctrl = createSonideroController({ partyLockSec: 15 });
  ctrl.requestPlayTrack({ id: '1', title: 'El Sinaloense' }, 0);

  const sameSongAccidental = ctrl.requestPlayTrack({ id: '1', title: 'El Sinaloense' }, 42, false);
  assert.equal(sameSongAccidental.action, 'confirm_required');

  ctrl.enqueueEnd({ id: '2', title: 'Borrar Esta' });
  ctrl.enqueueEnd({ id: '3', title: 'Sigue Viva' });
  ctrl.enqueueNext({ id: '2', title: 'Borrar Esta Copia' });
  ctrl.removeSongIdFromQueue('2');
  assert.equal(ctrl.getState().queue.length, 1);
  assert.equal(ctrl.getState().queue[0].id, '3');
});

test('resetCrossfadeGainNode cancela rampas previas al 5% y computeMediaElementVolume evita doble atenuación cuadrática', () => {
  const calls = [];
  const fakeGainNode = {
    gain: {
      cancelScheduledValues: (t) => calls.push(['cancel', t]),
      setValueAtTime: (v, t) => calls.push(['set', v, t]),
    },
  };
  resetCrossfadeGainNode(fakeGainNode, 12.5);
  assert.deepEqual(calls, [['cancel', 12.5], ['set', 1.0, 12.5]]);

  assert.equal(computeMediaElementVolume(0.5, true), 1.0);
  assert.equal(computeMediaElementVolume(0.5, false), 0.5);
});

test('scheduleFadeOutGainNode, scheduleFadeInGainNode, computeInterSongGapMs y updateSongGenre gestionan transiciones suaves y clasificación', () => {
  const outCalls = [];
  const fakeOutNode = {
    gain: {
      value: 1.0,
      cancelScheduledValues: (t) => outCalls.push(['cancel', t]),
      setValueAtTime: (v, t) => outCalls.push(['set', v, t]),
      linearRampToValueAtTime: (v, t) => outCalls.push(['ramp', v, t]),
    },
  };
  scheduleFadeOutGainNode(fakeOutNode, 10, 3);
  assert.deepEqual(outCalls, [['cancel', 10], ['set', 1.0, 10], ['ramp', 0.0001, 13]]);

  const inCalls = [];
  const fakeInNode = {
    gain: {
      value: 0.0001,
      cancelScheduledValues: (t) => inCalls.push(['cancel', t]),
      setValueAtTime: (v, t) => inCalls.push(['set', v, t]),
      linearRampToValueAtTime: (v, t) => inCalls.push(['ramp', v, t]),
    },
  };
  scheduleFadeInGainNode(fakeInNode, 20, 2);
  assert.deepEqual(inCalls, [['cancel', 20], ['set', 0.0001, 20], ['ramp', 1.0, 22]]);

  assert.equal(computeInterSongGapMs(0), 0);
  assert.equal(computeInterSongGapMs(3), 900);
  assert.equal(computeInterSongGapMs(6), 1400);

  const ctrl = createSonideroController();
  ctrl.requestPlayTrack({ id: '1', title: 'Prueba', genre: 'Banda' }, 0);
  ctrl.enqueueEnd({ id: '1', title: 'Prueba Copia', genre: 'Banda' });
  ctrl.updateSongGenre('1', 'Cumbia');
  assert.equal(ctrl.getState().currentSong.genre, 'Cumbia');
  assert.equal(ctrl.getState().queue[0].genre, 'Cumbia');
});
