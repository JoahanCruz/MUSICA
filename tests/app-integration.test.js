import { test, assert } from './test-harness.js';

test('index.html, manifest.webmanifest y sw.js usan rutas relativas para GitHub Pages y todos los activos precacheados existen', async () => {
  const htmlResp = await fetch('../index.html');
  assert.equal(htmlResp.status, 200, 'index.html debe existir');
  const html = await htmlResp.text();

  const manifest = await (await fetch('../manifest.webmanifest')).json();
  const sw = await (await fetch('../sw.js')).text();

  assert.ok(!html.includes('href="/'), 'No debe tener href absolutos desde raíz');
  assert.ok(!html.includes('src="/'), 'No debe tener src absolutos desde raíz');
  assert.equal(manifest.start_url, './index.html');

  const matches = [...sw.matchAll(/'(\.\/[^']*)'/g)].map((m) => m[1]);
  assert.ok(matches.length >= 10, 'Service Worker debe precachear todo el App Shell');
  for (const relPath of matches) {
    const target = relPath === './' ? '../index.html' : `../${relPath.slice(2)}`;
    const resp = await fetch(target);
    assert.equal(resp.status, 200, `Activo faltante en Service Worker: ${relPath}`);
  }

  for (const label of ['Mi Música', 'Grupos', 'Descargar Música', 'Karaoke y Ecualizador', 'Memoria USB', 'Hablar']) {
    assert.ok(html.includes(label), `Falta etiqueta clave en UI: ${label}`);
  }

  assert.ok(html.includes('Junior Sound'), 'index.html debe mostrar la marca Junior Sound');
  assert.equal(manifest.short_name, 'Junior Sound', 'manifest.short_name debe ser Junior Sound');
  assert.ok(!html.includes('quickPresetsContainer'), 'No debe existir quickPresetsContainer');
  assert.ok(!html.includes('Búsqueda rápida con 1 clic'), 'No debe mostrarse Búsqueda rápida con 1 clic');
  assert.ok(html.includes('videoDownloadModeGroup'), 'Debe existir #videoDownloadModeGroup');
  assert.ok(html.includes('videoKaraokeModal'), 'Debe existir #videoKaraokeModal');
  assert.ok(html.includes('openVideoModalBtn'), 'Debe existir #openVideoModalBtn');
  assert.ok(html.includes('videoFullscreenBtn'), 'Debe existir #videoFullscreenBtn');
  assert.ok(html.includes('<video id="mainAudioElement"'), '#mainAudioElement debe ser una etiqueta <video>');
  assert.ok(html.includes('Buscar en YouTube'), 'Debe mostrar el botón Buscar en YouTube');
});

test('index.html inicia sin errores en el navegador, crea pista de prueba offline, ejecuta autoprueba antivirus y alterna Karaoke/EQ', async () => {
  const iframe = document.createElement('iframe');
  iframe.style.width = '1280px';
  iframe.style.height = '800px';
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';

  const runtimeErrors = [];
  const loaded = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timeout cargando index.html en iframe')), 8000);
    iframe.onload = () => {
      clearTimeout(timer);
      resolve();
    };
  });

  iframe.src = `../index.html?e2e=${Date.now()}`;
  document.body.appendChild(iframe);
  iframe.contentWindow.addEventListener('error', (e) => runtimeErrors.push(String(e.message)));
  iframe.contentWindow.addEventListener('unhandledrejection', (e) => runtimeErrors.push(String(e.reason)));

  try {
    await loaded;
    const doc = iframe.contentDocument;

    // Esperar a que initSonideroApp termine de inicializar IndexedDB y eventos
    await new Promise((r) => setTimeout(r, 450));
    assert.equal(runtimeErrors.length, 0, `Errores JS al iniciar: ${runtimeErrors.join('; ')}`);

    // Crear pista de prueba offline (Banda + Karaoke)
    doc.getElementById('loadDemoTrackBtn').click();
    await new Promise((r) => setTimeout(r, 500));
    const cards = doc.querySelectorAll('#songListContainer .song-card');
    assert.ok(cards.length >= 1, 'Debe aparecer al menos 1 tarjeta de canción tras crear la pista de prueba');

    // Clasificar la canción usando el menú desplegable a Cumbia y filtrar por Cumbia
    const genreSelect = doc.querySelector('#songListContainer .song-card .act-genre-select');
    assert.ok(genreSelect, 'Debe existir el selector desplegable .act-genre-select en cada canción');
    genreSelect.value = 'Cumbia';
    genreSelect.dispatchEvent(new iframe.contentWindow.Event('change'));
    await new Promise((r) => setTimeout(r, 300));
    doc.querySelector('#libraryGenrePills [data-genre="Cumbia"]').click();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(doc.querySelectorAll('#songListContainer .song-card').length, 1, 'La canción reclasificada debe aparecer en el filtro Cumbia');

    // Probar pestaña Grupos: crear grupo Los Costeños, asignar la canción y filtrar por ese grupo
    doc.querySelector('#libraryGenrePills [data-genre="Grupos"]').click();
    await new Promise((r) => setTimeout(r, 200));
    doc.getElementById('newGroupNameInput').value = 'Los Costeños';
    doc.getElementById('createGroupBtn').click();
    await new Promise((r) => setTimeout(r, 250));
    const groupSelect = doc.querySelector('#songListContainer .song-card .act-group-select');
    assert.ok(groupSelect, 'Debe existir el selector desplegable .act-group-select en cada canción');
    groupSelect.value = 'Los Costeños';
    groupSelect.dispatchEvent(new iframe.contentWindow.Event('change'));
    await new Promise((r) => setTimeout(r, 250));
    const chip = doc.querySelector('#groupChipsContainer [data-group="Los Costeños"]');
    assert.ok(chip, 'Debe aparecer el chip del grupo Los Costeños');
    chip.click();
    await new Promise((r) => setTimeout(r, 200));
    const groupCards = doc.querySelectorAll('#songListContainer .song-card');
    assert.equal(groupCards.length, 1, 'Debe mostrarse la canción dentro del grupo Los Costeños');
    assert.ok(groupCards[0].textContent.includes('Los Costeños'), 'La tarjeta debe mostrar el grupo asignado');

    // Cambiar a pestaña Ayuda y ejecutar autoprueba del Escudo Antivirus
    doc.querySelector('[data-tab="tab-help"]').click();
    doc.getElementById('testAntivirusBtn').click();
    await new Promise((r) => setTimeout(r, 250));
    const avOut = doc.getElementById('securitySelfTestOutput').textContent;
    assert.match(avOut, /Escudo funcionando al 100%/);

    // Cambiar a pestaña Karaoke y Ecualizador y verificar encendido + modal con controles de ajuste de tiempo
    doc.querySelector('[data-tab="tab-karaoke-eq"]').click();
    const eqBtn = doc.getElementById('eqMainToggleBtn');
    assert.match(eqBtn.textContent, /APAGADO/);
    eqBtn.click();
    assert.match(eqBtn.textContent, /ENCENDIDO/);

    assert.ok(doc.getElementById('fsDelayLyricsBtn'), 'Debe existir #fsDelayLyricsBtn');
    assert.ok(doc.getElementById('fsAdvanceLyricsBtn'), 'Debe existir #fsAdvanceLyricsBtn');
    doc.getElementById('openFullscreenLyricsBtn').click();
    assert.ok(!doc.getElementById('fullscreenLyricsModal').classList.contains('hidden'), 'El modal de Karaoke debe abrirse');
    doc.getElementById('closeFullscreenLyricsBtn').click();

    // Verificar que #mainAudioElement es <video> y probar selector de modo Video Completo MP4
    assert.equal(doc.getElementById('mainAudioElement').tagName, 'VIDEO');
    doc.querySelector('[data-tab="tab-download"]').click();
    assert.match(doc.getElementById('onlineSearchSubmitBtn').textContent, /Buscar en YouTube/i);
    const manualDetails = doc.getElementById('manualVideoLinkDetails');
    if (manualDetails) manualDetails.open = true;
    const videoModeBtn = doc.querySelector('#videoDownloadModeGroup [data-video-mode="video"]');
    assert.ok(videoModeBtn, 'Debe existir el botón de modo Video Completo');
    videoModeBtn.click();
    assert.match(doc.getElementById('extractVideoUrlBtn').textContent, /Video Completo/i);

    // Probar buscador de YouTube + botón "Ver más canciones" (12 -> 24)
    const origFetch = iframe.contentWindow.fetch;
    try {
      iframe.contentWindow.fetch = async (url, opts) => {
        const u = String(url);
        if (u.endsWith('/health')) {
          return new iframe.contentWindow.Response(JSON.stringify({
            ok: true,
            ytDlpAvailable: true,
            ffmpegAvailable: true,
            supportsVideo: true,
            supportsSearch: true,
            version: '1.2.0',
          }), { status: 200 });
        }
        if (u.endsWith('/search')) {
          const body = JSON.parse(opts.body);
          const count = body.limit;
          const results = Array.from({ length: count }, (_, i) => ({
            videoId: `vid_${String(i).padStart(7, '0')}`,
            title: `Canción Banda ${i + 1}`,
            artist: 'Banda Prueba',
            durationSec: 200 + i,
            thumbnailUrl: '',
            videoUrl: `https://www.youtube.com/watch?v=vid_${String(i).padStart(7, '0')}`,
            viewCount: 1000 * (i + 1),
          }));
          return new iframe.contentWindow.Response(JSON.stringify({ ok: true, results }), { status: 200 });
        }
        return origFetch.call(iframe.contentWindow, url, opts);
      };

      doc.getElementById('onlineSearchInput').value = 'banda prueba';
      doc.getElementById('onlineSearchForm').dispatchEvent(new iframe.contentWindow.Event('submit', { cancelable: true }));
      await new Promise((r) => setTimeout(r, 250));
      assert.equal(doc.querySelectorAll('#onlineResultsContainer .yt-result-card').length, 12, 'Debe mostrar 12 resultados iniciales');
      const loadMoreBtn = doc.getElementById('loadMoreYoutubeBtn');
      assert.ok(loadMoreBtn, 'Debe aparecer el botón #loadMoreYoutubeBtn');
      loadMoreBtn.click();
      await new Promise((r) => setTimeout(r, 250));
      assert.equal(doc.querySelectorAll('#onlineResultsContainer .yt-result-card').length, 24, 'Debe agregar las 12 canciones nuevas (total 24)');
    } finally {
      iframe.contentWindow.fetch = origFetch;
    }

    assert.equal(runtimeErrors.length, 0, `Errores JS al abrir Karaoke, cambiar modo Video o cargar más canciones: ${runtimeErrors.join('; ')}`);
  } finally {
    iframe.remove();
  }
});
