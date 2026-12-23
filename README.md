# 🎧 Junior Sound — Consola Musical (Offline + Online PWA)

Aplicación musical sencilla, segura y lista para eventos con bocinas y mezcladora en lugares con poco o nulo internet. Se instala como programa en Windows desde **GitHub Pages** y **se actualiza automáticamente** cuando subes mejoras al repositorio y la computadora detecta internet, sin cortar jamás una canción que esté sonando en vivo.

---

## ✨ Funciones Principales

- **100% Funcional Sin Internet (Modo Pueblo):** Toda la biblioteca musical guardada, cola de pedidos *"Sigue Después"*, transición suave (Crossfade), Karaoke, Ecualizador, Nivelador Anti-Saturación y Memorias USB funcionan sin señal.
- **Buscador y Descarga Gratuita Integrada:** Busca canciones dentro de la misma pantalla (sin abrir otros navegadores ni páginas con publicidad) en bibliotecas abiertas como *Internet Archive*, *Audius* y tu propio **Catálogo Familiar (`catalogo-familiar.json`)**, con reintentos automáticos para internet lento.
- **Extraer Audio y Letra desde Links de Video (YouTube / `.mp4` / Compu o USB):**
  - Incluye el **Auxiliar local de Windows** (`herramienta-windows/`) que usa `yt-dlp` (+ `ffmpeg`) en `127.0.0.1:47821` para extraer audio y subtítulos desde enlaces de YouTube sin depender de servidores en la nube. Consulta [INSTRUCCIONES_WINDOWS.md](./herramienta-windows/INSTRUCCIONES_WINDOWS.md).
  - Si un video no trae subtítulos (o para cualquier canción que ya tengas), el botón **🔎 Buscar Letra Automática** consulta **LRCLIB** sin servidor y guarda la letra lista para Karaoke.
  - También convierte videos directos (`.mp4`, `.webm`, `.mov`) o archivos de video de la computadora/USB a audio limpio pasando siempre por el Escudo Antivirus.
- **Escudo Antivirus (Offline y Online):**
  - Bloquea ejecutables Windows (`.exe`, `MZ`), accesos directos maliciosos de cibercafé (`.lnk`, `autorun.inf`), dobles extensiones y caracteres invisibles Unicode (`RTLO`).
  - **Limpieza desde la raíz:** Si un MP3 auténtico trae etiquetas contaminadas con scripts o basura binaria pegada al final, recorta todo lo ajeno y reconstruye únicamente los cuadros de audio limpios.
  - Prueba la decodificación de audio en caja aislada y verifica huellas digitales `SHA-256` contra listas de malware.
- **Karaoke Especial para Música de Banda:** Cancela la voz central en tiempo real protegiendo las frecuencias graves (`< 165 Hz`) para que **la Tuba y la Tambora no pierdan potencia**, más visor de letras gigantes sincronizadas (`.VTT` / `.LRC`) con ajuste de tiempo (**Atrasar / Adelantar letra**).
- **Ecualizador Extra de 6 Bandas (Apagado por defecto):** Respeta la mezcladora física externa y ofrece ajustes rápidos de 1 clic (*Banda Potente*, *Cumbia*, *Realzar Voz*, *Anti-Chillido*).
- **Herramientas de Evento:** Botón **🗣️ Hablar (Bajar Música al 20%)**, **🔒 Seguro de Fiesta** contra clics accidentales a mitad de baile y **4 sonidos rápidos de ambiente**.

---

## 🚀 Cómo Subirla a GitHub Pages (1 sola vez)

1. Crea un repositorio nuevo (público) en tu cuenta de GitHub, por ejemplo `musica-tio`.
2. Sube este proyecto desde la carpeta:
   ```powershell
   git remote add origin https://github.com/TU_USUARIO/musica-tio.git
   git push -u origin main
   ```
3. En GitHub entra a **Settings → Pages → Build and deployment** y en **Source** selecciona **GitHub Actions**.
4. En menos de 1 minuto tu enlace estará activo en:
   `https://TU_USUARIO.github.io/musica-tio/`

---

## 💻 Cómo Dejarla Instalada en la Computadora con Windows de tu Familiar

1. Abre el enlace `https://TU_USUARIO.github.io/musica-tio/` en **Microsoft Edge** o **Google Chrome** en su computadora.
2. Pulsa el botón **📲 Instalar en Windows** arriba a la derecha (o en el menú `⋯` del navegador elige **Aplicaciones → Instalar Junior Sound**).
3. Marca la casilla *"Crear acceso directo en el Escritorio"* y confirma. ¡Listo! Ya abrirá como cualquier programa de Windows aún cuando no haya nada de internet.

---

## 🔄 Cómo Mandarle Mejoras o Canciones Nuevas Cuando Ya No Estés de Visita

- **Para mandarle mejoras a la app:** Haz el cambio en el código, sube el número de versión en `version.json`, `APP_VERSION` en `src/ui/app.js` y `CACHE_NAME` en `sw.js`, y haz `git push`. La próxima vez que la laptop de tu familiar se conecte a internet, descargará la mejora sola y se actualizará sin pedirle reinstalar nada (esperando a que no haya música sonando).
- **Para mandarle canciones nuevas a distancia:** Agrega enlaces directos `.mp3` libres en `catalogo-familiar.json` y haz `git push`. Le aparecerán automáticamente dentro del botón **⭐ Enviadas por la Familia** listas para guardar con un clic.
