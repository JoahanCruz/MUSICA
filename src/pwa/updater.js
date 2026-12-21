export function createAutoUpdater({
  currentVersion = '1.0.0',
  isPlayingFn = () => false,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  applyReloadFn = () => globalThis.location?.reload?.(),
  onStatusChange = null,
}) {
  let waitingWorker = null;
  let registrationRef = null;
  let updateAvailable = false;
  let deferred = false;
  let remoteVersion = currentVersion;
  let remoteNotes = '';
  let skipWaitingSent = false;

  function emitStatus(message) {
    if (typeof onStatusChange === 'function') {
      onStatusChange({
        currentVersion,
        remoteVersion,
        remoteNotes,
        updateAvailable,
        deferred,
        message,
      });
    }
  }

  function tryActivateWaitingWorker(force = false) {
    if (!waitingWorker || skipWaitingSent) return false;
    if (!force && isPlayingFn()) {
      deferred = true;
      emitStatus('Mejora nueva descargada: se aplicará sola en cuanto pauses la música para no cortar la fiesta.');
      return false;
    }
    deferred = false;
    skipWaitingSent = true;
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    emitStatus('Aplicando actualización automática...');
    return true;
  }

  function notifyServiceWorkerWaiting(swWorker) {
    if (!swWorker) return;
    waitingWorker = swWorker;
    updateAvailable = true;
    skipWaitingSent = false;
    tryActivateWaitingWorker(false);
  }

  async function checkForRemoteUpdate() {
    if (registrationRef?.update) {
      try {
        await registrationRef.update();
      } catch {
        // Sin señal momentánea
      }
    }

    if (fetchImpl) {
      try {
        const versionUrl = new URL('../../version.json', import.meta.url);
        versionUrl.searchParams.set('t', String(Date.now()));
        const resp = await fetchImpl(versionUrl.href, { cache: 'no-store' });
        if (resp.ok) {
          const info = await resp.json();
          if (info?.version && info.version !== currentVersion) {
            remoteVersion = String(info.version);
            remoteNotes = String(info.notes || '');
            updateAvailable = true;
          }
        }
      } catch {
        // Modo offline activo
      }
    }

    if (updateAvailable) {
      if (isPlayingFn()) {
        deferred = true;
        emitStatus(`Nueva versión ${remoteVersion} lista: esperando a que termine la música.`);
      } else {
        const activated = tryActivateWaitingWorker(false);
        if (!activated && remoteVersion !== currentVersion && !waitingWorker) {
          deferred = false;
          applyReloadFn();
        }
      }
    }

    return {
      updateAvailable,
      deferred,
      remoteVersion,
      remoteNotes,
    };
  }

  function onPlaybackStopped() {
    if (!updateAvailable) return;
    if (isPlayingFn()) return;

    if (waitingWorker) {
      tryActivateWaitingWorker(false);
    } else if (deferred && remoteVersion !== currentVersion) {
      deferred = false;
      applyReloadFn();
    }
  }

  function applyPendingUpdateNow() {
    if (waitingWorker) {
      tryActivateWaitingWorker(true);
    } else {
      applyReloadFn();
    }
  }

  async function registerBrowserServiceWorker(swUrl = './sw.js') {
    if (!globalThis.navigator?.serviceWorker) return null;

    const hadController = Boolean(globalThis.navigator.serviceWorker.controller);
    let reloading = false;

    globalThis.navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      if (!isPlayingFn()) {
        reloading = true;
        applyReloadFn();
      } else {
        deferred = true;
        updateAvailable = true;
        emitStatus('Actualización instalada: se activará al detener la canción actual.');
      }
    });

    try {
      const reg = await globalThis.navigator.serviceWorker.register(swUrl, { scope: './' });
      registrationRef = reg;

      if (reg.waiting) {
        notifyServiceWorkerWaiting(reg.waiting);
      }

      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && globalThis.navigator.serviceWorker.controller) {
            notifyServiceWorkerWaiting(installing);
          }
        });
      });

      if (globalThis.addEventListener) {
        globalThis.addEventListener('online', () => {
          checkForRemoteUpdate();
        });
      }

      return reg;
    } catch {
      return null;
    }
  }

  function getStatus() {
    return {
      currentVersion,
      remoteVersion,
      remoteNotes,
      updateAvailable,
      deferred,
    };
  }

  return {
    checkForRemoteUpdate,
    notifyServiceWorkerWaiting,
    onPlaybackStopped,
    applyPendingUpdateNow,
    registerBrowserServiceWorker,
    getStatus,
  };
}

export function createPwaInstallHelper(onStateChange = null) {
  let deferredPrompt = null;
  let isInstalled = Boolean(
    globalThis.matchMedia?.('(display-mode: standalone)')?.matches ||
    globalThis.navigator?.standalone
  );

  function notify() {
    if (typeof onStateChange === 'function') {
      onStateChange({
        canInstall: Boolean(deferredPrompt) && !isInstalled,
        isInstalled,
      });
    }
  }

  if (globalThis.addEventListener) {
    globalThis.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredPrompt = event;
      notify();
    });

    globalThis.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      isInstalled = true;
      notify();
    });
  }

  async function promptInstall() {
    if (!deferredPrompt) return { outcome: 'unavailable' };
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice?.outcome === 'accepted') {
      deferredPrompt = null;
    }
    notify();
    return choice;
  }

  return {
    promptInstall,
    getState: () => ({
      canInstall: Boolean(deferredPrompt) && !isInstalled,
      isInstalled,
    }),
  };
}
