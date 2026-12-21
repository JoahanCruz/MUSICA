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
