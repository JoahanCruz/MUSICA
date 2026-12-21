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

test('no entra en bucle de recarga infinita cuando version.json cambia pero aún no hay Service Worker en espera', async () => {
  let reloadCount = 0;
  const updater = createAutoUpdater({
    currentVersion: '1.0.0',
    isPlayingFn: () => false,
    fetchImpl: async () => new Response(JSON.stringify({ version: '1.1.0', notes: 'Mejora remota' }), { status: 200 }),
    applyReloadFn: () => { reloadCount += 1; },
  });

  const check = await updater.checkForRemoteUpdate();
  assert.equal(check.updateAvailable, true);
  assert.equal(reloadCount, 0, 'No debe llamar location.reload() sin nuevo Service Worker activado');

  updater.onPlaybackStopped();
  assert.equal(reloadCount, 0, 'Tampoco debe recargar en bucle al detener reproducción sin waitingWorker');
});

