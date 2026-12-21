# Diseño del Proyecto: App de Música Offline/Online para Sonidero ("Música Tío")

**Fecha:** 2026-12-21  
**Estado:** Listo para aprobación del usuario  

---

## 1. Propósito y Contexto (El "Por Qué")

El usuario viajará de visita temporal a un pueblo donde casi no hay señal celular y el internet fijo es lento e inestable. Quiere dejar instalada en la computadora con Windows de un familiar una aplicación de música lista para trabajar en eventos (el familiar lleva bocinas y una mezcladora física para amenizar fiestas).

Como el familiar tiene poca experiencia con tecnología y el usuario no podrá regresar físicamente cada vez que él pida nuevas funciones o ajustes, la aplicación debe:
1. Alojarse gratuitamente en **GitHub Pages**.
2. Instalarse en Windows desde el navegador (Edge o Chrome) como una aplicación de escritorio real (icono propio, ventana independiente, arranque sin internet).
3. **Auto-actualizarse sola y sin intervención manual**: cuando el usuario suba mejoras al repositorio (`git push`), la próxima vez que la laptop del familiar detecte internet descargará la actualización en segundo plano sin pedirle reinstalar ni reconfigurar nada.

---

## 2. Objetivos, No-Objetivos y Anti-Objetivos

### Objetivos (Goals)
- **Operación 100% Offline para eventos:** Biblioteca musical, reproductor, cola de canciones, modo karaoke, ecualizador, efectos y lectura/escritura de memorias USB funcionan sin conexión a internet.
- **Búsqueda y descarga integrada (Online):** Buscar y descargar canciones (con énfasis en música de banda, norteño, cumbia y regional) dentro de la misma interfaz, sin abrir otros navegadores ni páginas externas, tolerando conexiones lentas.
- **Escudo Antivirus de Archivos (Offline y Online):** Revisar cada canción antes de guardarla (tanto descargas de internet como archivos importados desde memorias USB). Si detecta partes sospechosas removibles (como metadatos o datos basura adjuntos fuera del audio), limpiar el archivo conservando solo el audio puro; si detecta código ejecutable disfrazado o corrupción irreparable, bloquearlo/descartarlo y avisar en español claro que no se puede usar porque contiene virus o código peligroso.
- **Importación y Exportación USB sencilla:** Conectar una memoria USB, pulsar "Importar de USB", revisar seguridad y guardar en la biblioteca local; o pulsar "Exportar a USB", elegir canciones y copiarlas directo a una memoria conectada.
- **Modo Karaoke en tiempo real:** Reducción de voz en canciones normales preservando los graves (clave para no perder la tuba y la tambora en música de banda), más pantalla opcional para letras.
- **Ecualizador Extra opcional:** Apagado por defecto (ya que el familiar usa su propia mezcladora física), pero activable con un clic y con ajustes listos para Banda, Cumbia y Voz.
- **Interfaz ultra-amigable para personas no técnicas:** Botones grandes, etiquetas claras en español cotidiano, alto contraste para lugares con poca luz y protecciones contra clics accidentales durante un evento.

### No-Objetivos (Non-Goals)
- No extraerá música de plataformas de suscripción o cerradas (Spotify, Apple Music, YouTube) ni dependerá de servidores intermedios que requieran mantenimiento.
- No actuará como antivirus de todo el sistema operativo Windows fuera de los archivos que entran a la aplicación.
- No tendrá cuentas de usuario, contraseñas ni inicios de sesión para el familiar.

### Anti-Objetivos (Lo que convertiría el proyecto en un fracaso)
- Abrir pestañas del navegador, anuncios o enlaces externos cuando el familiar busque música.
- Reiniciar la aplicación o cortar el audio mientras está sonando música en vivo en una fiesta por aplicar una actualización automática.
- Mostrar mensajes técnicos o en inglés (`NetworkError`, `CORS`, `DecodeError`) que confundan al familiar.
- Perder las canciones ya descargadas en la computadora cuando llegue una actualización desde GitHub Pages.

---

## 3. Restricciones del Entorno

1. **Alojamiento estático puro:** GitHub Pages sirve únicamente archivos estáticos (`HTML`, `CSS`, `JS`, `JSON`, `Web Workers`, `Service Worker`) bajo HTTPS. Todas las integraciones externas deben soportar peticiones directas desde el navegador (CORS).
2. **Conectividad rural:** El internet puede cortarse a mitad de una búsqueda o descarga, o tener alta latencia (>1000 ms) y bajo ancho de banda.
3. **Dispositivo objetivo:** Computadora portátil/escritorio con Windows usando Chromium (Microsoft Edge, preinstalado en Windows, o Google Chrome), lo que habilita instalación PWA nativa, `IndexedDB` de gran capacidad (decenas de GB disponibles según disco libre) y `File System Access API` (`showDirectoryPicker` / `showOpenFilePicker`) para leer y escribir directamente en memorias USB. Se mantendrá compatibilidad de respaldo (`<input type="file">` y descarga estándar/ZIP) si se abre en otro navegador.
4. **Hardware de audio externo:** La salida de audio de la laptop va conectada a una mezcladora física y bocinas de potencia, por lo que los saltos bruscos de volumen o cortes abruptos son críticos.

---

## 4. Enfoques Evaluados y Elección

1. **Opción 1: PWA 100% en GitHub Pages sin servidores externos *(Elegida por el usuario)***
   - *Cómo funciona:* Aplicación web progresiva estática con `Service Worker`, almacenamiento local en `IndexedDB`, procesamiento DSP con `Web Audio API`, acceso a USB con `File System Access API`, escáner binario/heurístico en `Web Worker` y búsqueda directa contra catálogos abiertos CORS + catálogo remoto en el propio GitHub.
   - *Compromiso:* Solo puede buscar/descargar de fuentes abiertas que permiten acceso directo desde navegador (y del catálogo curado en GitHub), pero a cambio tiene **cero costo, actualizaciones ligerísimas para internet lento y cero servidores externos que puedan caerse cuando el usuario ya no esté en el pueblo**.
2. **Opción 2: PWA en GitHub Pages + Proxy gratuito en la nube (Cloudflare Worker)**
   - *Descartada:* Aunque permite llaves privadas de APIs como VirusTotal y más fuentes de scraping, añade cuentas externas y puntos de fallo a futuro.
3. **Opción 3: Instalador nativo `.exe` (Electron/Tauri) + GitHub Releases**
   - *Descartada:* Actualizaciones muy pesadas para internet rural y alertas de bloqueo de Windows SmartScreen al instalar sin firma comercial.

---

## 5. Diseño Detallado del Sistema

### 5.1 Decisiones Confirmadas por el Usuario
- **Despliegue y plataforma:** PWA para Windows alojada en GitHub Pages con auto-actualización automática al detectar internet.
- **Búsqueda y descarga interna:** Todo ocurre dentro de la misma pantalla de la app, orientada especialmente a música de banda/regional gratuita.
- **Revisión contra virus offline y online:** Obligatoria antes de guardar descargas y antes de importar desde USB; limpia si es posible sin dañar la canción, o rechaza y explica claramente si trae malware/virus.
- **Importación y exportación USB:** Selección directa de memoria o canciones para importar (previo escaneo) y para exportar hacia una memoria USB.
- **Audio:** Modo Karaoke integrado y Ecualizador opcional como extra.
- **Experiencia de usuario:** Muy sencilla, pensada para alguien con poco manejo tecnológico, incluyendo mejoras extra útiles para su trabajo con sonido y mezcladora.

### 5.2 Arquitectura Técnica (Decisiones del Constructor)

#### A. Stack Ligero y Duradero (Sin Fragilidad de Compilación Compleja)
- **Propuesta técnica:** Aplicación construida con **HTML5 + CSS3 moderno + JavaScript ES Modules (Vanilla JS modular o Vite con salida estática limpia para GitHub Pages)** y rutas relativas (`./`) para que funcione en cualquier URL `https://<usuario>.github.io/<repositorio>/` sin romperse por nombres de carpeta.
- **Por qué:** Cero dependencias pesadas que caduquen, carga instantánea incluso en computadoras modestas, y despliegue directo en GitHub Pages desde la rama principal o GitHub Actions. *(Se usará arquitectura modular limpia con pruebas unitarias automatizadas con Vitest para toda la lógica crítica: escáner antivirus, sanitizador de audio, almacenamiento, cola de reproducción, buscadores y Service Worker).*

#### B. Estrategia Offline-First y Auto-Actualización Segura en Eventos
- **`manifest.webmanifest`:** Configurado con `display: "standalone"`, orientación adaptable, iconos claros de alta visibilidad y colores oscuros de consola de sonido.
- **`sw.js` (Service Worker):**
  - Cachea de inmediato todo el *App Shell* (HTML, CSS, JS, iconos, fuentes locales/sistema, sonidos de efectos).
  - Cada vez que detecta conexión (`online` event o al abrir la app con señal), consulta silenciosamente a GitHub Pages si cambió la versión (`version.json` / actualización del `sw.js`).
  - **Regla de Oro Anti-Corte:** Si descarga una actualización nueva y **no hay música sonando**, aplica la actualización de inmediato de forma transparente. Si **hay música sonando en vivo**, deja la actualización lista en espera y muestra un aviso discreto no intrusivo (*"Actualización lista: se aplicará cuando termines de tocar o al pulsar aquí"*), aplicando sola apenas la reproducción esté detenida o en el siguiente arranque. Las canciones guardadas en `IndexedDB` nunca se tocan ni se borran al actualizar el código.

#### C. Motor de Búsqueda y Descarga Multi-Fuente (Online, Tolerante a Red Lenta)
Todo integrado en la pestaña **"Descargar Música"**, con botones rápidos de búsqueda con un toque (*"Banda Sinaloense"*, *"Tamborazo"*, *"Norteñas"*, *"Cumbias para Bailar"*, *"Corridos"*, *"Instrumental"*):
1. **Conector Internet Archive (`archive.org`):**
   - Consulta la API pública con CORS (`https://archive.org/advancedsearch.php` + `https://archive.org/metadata/{identifier}`) filtrando `mediatype:audio` y archivos reales `.mp3` / `.ogg` / `.flac` (excluyendo muestras de 30s o listas `.m3u`). Internet Archive aloja miles de discos libres, grabaciones en vivo y colecciones de banda, tamborazo, cumbia y regional mexicano.
2. **Conector Audius (Red Abierta de Música Gratuita con CORS):**
   - Consulta nodos públicos de descubrimiento (`https://api.audius.co`) para pistas gratuitas subidas por artistas independientes y bandas regionales que permiten streaming/descarga directa sin anuncios ni llaves API.
3. **Catálogo Familiar Remoto (`./catalogo-familiar.json` en el repositorio) + Enlace Directo:**
   - Archivo JSON en el propio repositorio de GitHub Pages que la app descarga cuando hay internet. Así, el usuario desde su casa puede agregar enlaces directos a canciones o colecciones para su tío en cualquier momento y le aparecerán en la sección **"Enviadas por la Familia"** listas para bajar con un clic. También incluye un campo opcional *"Pegar enlace directo de canción"* por si alguien le pasa un link `.mp3`.
4. **Gestor de Descargas para Internet Lento:**
   - Descarga por `fetch` con lectura de `ReadableStream` para mostrar porcentaje exacto y megabytes recibidos.
   - Si el internet es muy lento o parpadea, reintenta automáticamente hasta 3 veces con espera progresiva antes de rendirse, permite escuchar una vista previa antes de bajar (si quiere) y evita duplicados si la canción ya está guardada.

#### D. Escudo Antivirus y Sanitizador de Audio (Offline + Online)
Ejecutado en un proceso dedicado (módulo de seguridad) **antes** de que cualquier byte se guarde en la biblioteca local (`IndexedDB`), tanto al descargar como al importar desde USB:

1. **Inspección Offline (100% sin internet):**
   - **Filtro de nombre y extensión:** Rechaza extensiones ejecutables o scripts y detecta trampas de doble extensión (ej. `Banda_El_Recodo.mp3.exe`, `.scr`, `.lnk`, `.bat`, `.vbs`, `.cmd`, `.ps1`, `.js`, `.hta`, `.jar`, `.msi`) o caracteres invisibles Unicode (RTLO) usados por virus en memorias USB para ocultar `.exe`.
   - **Verificación de Firma Binaria (*Magic Bytes*):** Lee los bytes reales del archivo para confirmar que sea un contenedor de audio auténtico (`MP3` con cabecera `ID3` o sincronía de frame MPEG `0xFF 0xFB/0xF3/0xF2`, `WAV` con `RIFF`/`WAVE`, `OGG` con `OggS`, `FLAC` con `fLaC`, `M4A` con `ftyp`). Un `.exe` renombrado a `.mp3` empieza con `MZ` (`0x4D 0x5A`) y es detectado y destruido en memoria al instante.
   - **Escaneo profundo de cargas maliciosas incrustadas:** Recorre el binario buscando ejecutables Windows PE (`MZ` + cabecera `PE\0\0`) incrustados, scripts embebidos (`<script`, `powershell`, `cmd.exe`, `wscript`, `eval(`, URLs maliciosas en tags ID3) o tamaños anómalos.
   - **Limpieza desde la raíz (Sanitización cuando el audio es salvable):**
     - Si el archivo sí contiene frames de audio válidos, pero trae etiquetas ID3 con scripts/enlaces sospechosos o bloques binarios extraños pegados al final del archivo (*overlay data* no musical), el sanitizador **recorta y elimina desde la raíz** todos los bloques ajenos y reconstruye un archivo `Blob` nuevo únicamente con los frames de audio limpios, informando al usuario: *"Se limpiaron datos extraños del archivo y la canción quedó segura."*
   - **Decodificación de prueba en caja aislada:** Pasa el audio limpio por `AudioContext.decodeAudioData` (o verificación completa de frames) para confirmar que es audio reproducible real y no un archivo corrupto que trabe la computadora en pleno evento.
   - **Rechazo seguro:** Si el archivo no tiene audio válido o es un virus disfrazado que no puede limpiarse sin destruir el archivo, libera la memoria de inmediato sin guardarlo y muestra un mensaje grande en rojo: *"Bloqueado por seguridad: Este archivo no es una canción válida o contiene virus/código peligroso y fue descartado para proteger tu computadora."*

2. **Inspección Online (automática cuando hay conexión):**
   - Calcula la huella digital `SHA-256` del archivo con `Web Crypto API`.
   - Compara el hash contra una lista actualizada de firmas maliciosas (`./security/blocked-hashes.json` actualizable vía GitHub Pages) y valida cabeceras de servidor seguras (`Content-Type`) en descargas.
   - *Opcional en Ajustes Avanzados (para el sobrino):* Campo opcional para dejar guardada una API Key gratuita de consulta de hashes (como MalwareBazaar / VirusTotal proxy opcional) si en el futuro desea añadir verificación en nube adicional, sin que sea obligatoria para que todo el escudo funcione desde el día 1.

#### E. Almacenamiento Local e Importación / Exportación USB
- **Base de datos local (`IndexedDB`):**
  - Tabla `songs`: guarda el binario limpio (`Blob`), título, artista, género/carpeta, duración, tamaño, fecha, hash `SHA-256` (para evitar importar la misma canción repetida dos veces desde distintas USBs) y letra opcional de karaoke.
  - Tabla `playlists` / `settings`: listas personalizadas (ej. *"Para Comer"*, *"Tanda de Banda"*, *"Cumbias"*, *"Favoritas"*) y preferencias.
  - Solicita almacenamiento persistente (`navigator.storage.persist()`) al instalarse para que Windows/navegador nunca borre las canciones automáticamente.
- **Importar desde USB:**
  - Dos botones gigantes: **"Elegir Memoria o Carpeta Completa"** (`showDirectoryPicker`, escanea recursivamente todas las carpetas de la USB buscando archivos de audio y alerta si ve accesos directos `.lnk` o `.exe` típicos de virus de USB en cibercafés para que no los abra en Windows) y **"Elegir Canciones Sueltas"** (`showOpenFilePicker` / `<input type="file">`).
  - Pasa cada canción por el Escudo Antivirus con barra de progreso grande y reporte final claro.
- **Exportar a USB:**
  - Permite elegir *"Todas mis canciones"*, *"Una lista (ej. Banda)"* o marcar canciones con casillas grandes.
  - Al pulsar **"Guardar en Memoria USB"**, abre el selector de carpeta de Windows (`showDirectoryPicker`) y escribe los archivos MP3/WAV limpios con nombres ordenados directamente en la USB conectada. Si el navegador no soporta escritura directa de carpetas, ofrece descarga directa empaquetada automáticamente.

#### F. Cadena de Audio Web (`Web Audio API`): Reproductor, Karaoke, Ecualizador y Mezcladora
Toda la reproducción pasa por un grafo de audio estable y libre de clics:
`Fuente de Audio -> Ganancia/Crossfade -> Filtro Karaoke (Opcional) -> Ecualizador (Opcional) -> Normalizador/Limitador Suave -> Atenuador de Micrófono ("Hablar") -> Salida a Mezcladora`

1. **Modo Karaoke (Offline en tiempo real):**
   - **Cancelación Vocal Inteligente para Banda:** Resta el canal central (`Izquierdo - Derecho`) donde suele grabarse la voz principal, pero mezcla de vuelta las frecuencias graves por debajo de `160 Hz` mediante un filtro pasa-bajos (`BiquadFilterNode` lowpass). Esto es esencial en música de banda/regional: sin este refuerzo de graves, un karaoke tradicional borra la tuba y la tambora junto con la voz.
   - Selector sencillo de intensidad (*Suave*, *Normal*, *Máximo*) + botón para abrir **Pantalla de Letras Gigantes** (permite escribir/pegar la letra de una canción o leerla si ya viene guardada, con desplazamiento y tamaño grande).
2. **Ecualizador Extra (Desactivado por defecto):**
   - Botón principal claro: `Ecualizador Extra: APAGADO (Usando mezcladora externa)` / `ENCENDIDO`.
   - 6 bandas claras con nombres musicales en español: **Sub-Graves / Tuba (60 Hz)**, **Tambora / Golpe (170 Hz)**, **Cuerpo (400 Hz)**, **Voces (1 kHz)**, **Trompetas / Clarinetes (3 kHz)**, **Brillo (10 kHz)**.
   - Preajustes grandes de 1 clic: *Plano*, *Banda Potente*, *Cumbia / Baile*, *Realzar Voz*, *Menos Agudos (Anti-chillido)*.
3. **Mejoras Extra para el Trabajo de Sonidero (Propuestas incluidas):**
   - **Cola de Fiesta ("Sigue Después") y Transición Continua (Auto-Mezcla / Crossfade):** Mientras suena una canción, con un solo botón `+ Poner Siguiente` arma la lista que sigue y al terminar una canción entra suavemente la siguiente (crossfade configurable: Apagado, 3 seg, 6 seg) para que nunca se quede el baile en silencio.
   - **Botón "Hablar por Micrófono" (Atenuador / Ducking):** Un botón grande destacado que baja suavemente la música al 20% cuando el familiar necesita dar un aviso o saludo por su micrófono y la regresa suavemente al 100% con otro clic.
   - **Seguro Anti-Accidente ("Modo Fiesta Activo"):** Cuando hay música sonando, evita que un clic accidental cambie de golpe la canción sin confirmar (*"¿Cambiar la canción que está sonando ahorita? Sí, cambiar / No, ponerla después"*), evitando silencios o cortes por error.
   - **Nivelador Automático de Volumen (Anti-Saturación):** Compresor/limitador suave activable para que canciones bajadas de distintos sitios suenen a volumen parejo sin saturar su mezcladora.
   - **Botonera Rápida de Ambiente (Opcional, colapsable):** 4 botones de sonidos generados localmente sin internet (*Fanfarria/Ambiente*, *Sirena Suave*, *Redoble*, *Campana/Aviso*) por si quiere animar sin depender de archivos externos.

#### G. Diseño de Interfaz (UI/UX para Baja Experiencia Tecnológica)
- **Navegación por 5 pestañas gigantes con iconos y texto claro arriba:**
  1. **🎵 Mi Música (Tocar):** Buscador instantáneo grande, filtro por carpetas/géneros, lista de canciones con botones enormes de `▶ Tocar` y `➕ Poner Siguiente`, más la barra lateral/inferior de *"Cola que sigue"*.
  2. **⬇️ Descargar Música:** Buscador simple con botones rápidos (*Banda*, *Norteño*, *Cumbia*, *Enviadas por la Familia*) y botón `Descargar Seguro` con estado del escaneo antivirus.
  3. **🎤 Karaoke y Ecualizador:** Controles visuales grandes para encender Karaoke, ver/editar letra en grande y encender/ajustar el Ecualizador Extra o Efectos.
  4. **💾 Memoria USB (Importar / Exportar):** Solo dos tarjetas gigantes muy visuales: *"Traer canciones de una USB a mi computadora (con revisión de virus)"* y *"Pasar mis canciones a una USB"*.
  5. **⚙️ Ayuda y Estado:** Indicador claro de internet (*Conectado / Sin Internet*), espacio libre en disco, botón *"Instalar en Windows"* (aparece automáticamente si aún no está instalada), estado de versión/actualizaciones y guía visual de 3 pasos.
- **Reproductor Permanente Siempre Visible Abajo:** Controles enormes (`⏮`, `▶/⏸`, `⏭`), título grande legible a 2 metros de distancia de la mesa de sonido, barra de tiempo ancha, volumen, botón `🗣️ Hablar (Bajar Música)` y botón rápido `🎤 Karaoke`.

---

## 6. Lo que Queda a Criterio del Constructor

- Organización exacta de carpetas internas de código fuente, diseño visual detallado de colores/iconografía SVG (respetando estética oscura de consola de audio de alto contraste y botones de mínimo `48px` de alto).
- Selección exacta de parámetros DSP de `BiquadFilterNode` y `DynamicsCompressorNode` para que la transición de karaoke, ecualizador y limitador no introduzca distorsión ni latencia.
- Implementación del flujo de GitHub Actions (`.github/workflows/deploy.yml`) o configuración lista en la raíz/carpeta `dist` junto con instrucciones paso a paso para que el usuario lo publique en GitHub Pages en 2 minutos.
- Canciones de demostración sintéticas o ejemplos libres preconfigurados en `catalogo-familiar.json` para probar el flujo completo de inmediato.
