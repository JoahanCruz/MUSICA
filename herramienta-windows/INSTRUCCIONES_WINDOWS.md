# 💻 Auxiliar Local para Windows (Audio MP3, Video Karaoke MP4 y Letras)

Esta carpeta te permite que, en la laptop con Windows de tu familiar, la app **Junior Sound** pueda **buscar directamente en YouTube con miniaturas** (sin copiar ni pegar links), descargar el audio (`.mp3`) con **letra sincronizada** o el **video completo (`.mp4` hasta 720p)** para Karaoke, pasar cada archivo por el **Escudo Antivirus** y guardarlo en *Mi Música* (y pasarlo completo a memoria USB).

> **Auto-actualización automática (`Auxiliar v1.3.0`):** A partir de esta versión, **el Auxiliar (`auxiliar_musica_tio.py`) y `yt-dlp.exe` se actualizan solos por internet** (a los 15 segundos de encender Windows y cada 30 minutos) desde GitHub Pages, con validación de seguridad y respaldo `.bak` antes de reemplazarse. **Ya no tendrás que volver a copiar archivos ni reinstalar nada.**

> **Primera vez actualizando desde una versión anterior:** Solo reemplaza `auxiliar_musica_tio.py`, `Instalar_Inicio_Automatico.bat` e `iniciar_auxiliar.bat` (no necesitas volver a copiar la carpeta `portable\`) y haz doble clic una sola vez en `Instalar_Inicio_Automatico.bat`.

> **Actualización sin WinGet (Compatible con Windows 10 1909+):** Ahora **`INSTALAR_TODO_AQUI.bat` NO necesita `winget` ni Microsoft Store ni reiniciar la computadora**. Usa una versión **100% portátil** de **Python 3.11.9**, **yt-dlp** y **FFmpeg** guardada dentro de `herramienta-windows\portable\`.

---

## 1. Instalación automática en 1 clic *(Recomendado para Windows 10 1909 / 10 / 11)*

### Opción A: Llevarlo YA TODO listo en tu memoria USB *(la más rápida)*
1. En una computadora con buen internet, abre `herramienta-windows` y haz doble clic en **`PREPARAR_PARA_USB.bat`**.
   - Descarga Python 3.11.9 portátil, `yt-dlp.exe` y `FFmpeg` dentro de `herramienta-windows\portable\`.
2. Copia **toda la carpeta `herramienta-windows`** (con `portable\` incluida) a tu memoria USB.
3. En la computadora nueva, pégala en un lugar fijo (por ejemplo `C:\JuniorSound\herramienta-windows\`).
4. Haz doble clic en **`INSTALAR_TODO_AQUI.bat`**. Termina en pocos segundos, **no usa WinGet ni pide reiniciar**.

### Opción B: Descargarlo directo en la computadora nueva
1. Copia la carpeta `herramienta-windows` a un lugar fijo (por ejemplo `C:\JuniorSound\herramienta-windows\`).
2. Con internet conectado, haz doble clic en **`INSTALAR_TODO_AQUI.bat`**.
   - Descarga automáticamente **Python 3.11.9 portátil**, **yt-dlp** y **FFmpeg** sin usar Microsoft Store ni `winget`.
   - Activa el **inicio automático oculto con Windows** para que funcione solo cada vez que prenda la laptop.
3. **No hace falta reiniciar.** ¡Listo!

> Si ya tenías instalado el Auxiliar anterior (`v1.0.0`), cierra la ventana del Auxiliar (o reinicia la laptop) y copia la carpeta `herramienta-windows` actualizada para volver a abrir `iniciar_auxiliar.bat` y activar la descarga de videos completos `.mp4`.

---

## 2. Cómo correrlo (y que se inicie solo)

Por seguridad, un navegador web **no puede ejecutar programas `.py` o `.bat` por sí solo** al abrir una página. Por eso tienes **3 formas muy sencillas**:

1. **Automático al encender la computadora *(Recomendado)*:**
   - Ya queda activado al ejecutar `INSTALAR_TODO_AQUI.bat` (o manualmente con `Instalar_Inicio_Automatico.bat`).
   - El auxiliar correrá silenciosamente en segundo plano (sin ventana negra) cada vez que encienda Windows.
   - Si alguna vez quieres quitarlo, usa `Desinstalar_Inicio_Automatico.bat`.

2. **Icono único para abrir la app + auxiliar juntos:**
   - `Abrir_Musica_Tio_Con_Auxiliar.bat` abre el auxiliar en segundo plano y lanza `https://joahancruz.github.io/MUSICA/` en modo aplicación.

3. **Manual (para pruebas rápidas):**
   - Haz doble clic en `iniciar_auxiliar.bat` y deja esa ventana minimizada mientras usas la app.

---

## 3. Cómo confirmar que está funcionando

1. Abre **Junior Sound** y entra a la pestaña **⬇️ Descargar Música**.
2. Arriba del cuadro de **Descargar Video Completo (Karaoke) o Solo Audio + Letra** verás un indicador verde:
   **`🟢 Auxiliar de Windows conectado (Audio MP3 y Video MP4)`**
3. La primera vez que Edge o Chrome se conecten desde GitHub Pages a `127.0.0.1:47821`, es posible que el navegador muestre un aviso preguntando si permites conectarte a un servicio local en tu dispositivo; pulsa **Permitir**.

> **Nota sobre seguridad:** El auxiliar escucha únicamente en `127.0.0.1` (la propia computadora, nadie desde internet puede entrar), borra los archivos temporales apenas termina y nunca desactiva el Escudo Antivirus de la app.
