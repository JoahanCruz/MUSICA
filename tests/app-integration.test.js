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

  for (const label of ['Mi Música', 'Descargar Música', 'Karaoke y Ecualizador', 'Memoria USB', 'Hablar']) {
    assert.ok(html.includes(label), `Falta etiqueta clave en UI: ${label}`);
  }
});
