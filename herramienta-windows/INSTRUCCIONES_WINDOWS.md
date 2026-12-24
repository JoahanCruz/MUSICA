# 💻 Auxiliar Local para Windows (Extraer Audio y Letra de YouTube)

Esta carpeta te permite que, en la laptop con Windows de tu familiar, la app **Junior Sound** pueda **pegar enlaces de YouTube** (o de otros sitios compatibles), extraer el audio (`.mp3`) y la **letra sincronizada** para Karaoke — **o descargar el video completo (`.mp4` hasta 720p)** para canciones de Karaoke que traen la letra en pantalla — pasar el archivo por el **Escudo Antivirus** y guardarlo en *Mi Música* (y pasarlo completo a memoria USB).

> **Actualización v1.1.0 del Auxiliar (Video Completo MP4):** Si ya tenías instalado el Auxiliar anterior, cierra la ventana del Auxiliar (o reinicia la laptop) y copia la carpeta `herramienta-windows` actualizada para volver a abrir `iniciar_auxiliar.bat` y activar la descarga de videos completos `.mp4`.

---

## 1. Instalación automática en 1 clic *(Recomendado para su computadora)*

1. Copia la carpeta `herramienta-windows` a un lugar fijo donde nadie la vaya a mover ni borrar (por ejemplo `C:\MusicaTio\herramienta-windows\`).
2. Con internet conectado, haz doble clic en **`INSTALAR_TODO_AQUI.bat`**.
   - Instala automáticamente **Python 3**, **yt-dlp** y **FFmpeg** (solo lo que falte).
   - Activa el **inicio automático oculto con Windows** para que funcione solo cada vez que prenda la laptop.
3. Si instaló Python por primera vez, reinicia la computadora una sola vez. ¡Listo!

### Alternativa manual (si prefieres correr comandos)

Abre **PowerShell** en la computadora de tu familiar y ejecuta:

```powershell
winget install Python.Python.3.12
winget install yt-dlp.yt-dlp
winget install yt-dlp.FFmpeg
```

*(Cierra y vuelve a abrir PowerShell después de instalar para que Windows reconozca los comandos).*

Si algún día YouTube cambia algo y deja de descargar, solo hay que actualizar `yt-dlp`:
```powershell
yt-dlp -U
```

---

## 2. Cómo correrlo (y que se inicie solo)

Por seguridad, un navegador web **no puede ejecutar programas `.py` o `.bat` por sí solo** al abrir una página. Por eso tienes **3 formas muy sencillas**:

1. **Automático al encender la computadora *(Recomendado)*:**
   - Haz doble clic una sola vez en `Instalar_Inicio_Automatico.bat`.
   - Listo: el auxiliar correrá silenciosamente en segundo plano (sin ventana negra) cada vez que encienda Windows.
   - Si alguna vez quieres quitarlo, usa `Desinstalar_Inicio_Automatico.bat`.

2. **Icono único para abrir la app + auxiliar juntos:**
   - Edita la línea `APP_URL=` dentro de `Abrir_Musica_Tio_Con_Auxiliar.bat` con tu enlace real de GitHub Pages y pon un acceso directo en el Escritorio de tu familiar.

3. **Manual (para pruebas rápidas):**
   - Haz doble clic en `iniciar_auxiliar.bat` y deja esa ventana minimizada mientras usas la app.

---

## 3. Cómo confirmar que está funcionando

1. Abre **Junior Sound** y entra a la pestaña **⬇️ Descargar Música**.
2. Arriba del cuadro de **Extraer Audio y Letra desde Video** verás un indicador verde:
   **`🟢 Auxiliar de Windows conectado (Listo para YouTube + Letra)`**
3. La primera vez que Edge o Chrome se conecten desde GitHub Pages a `127.0.0.1:47821`, es posible que el navegador muestre un aviso preguntando si permites conectarte a un servicio local en tu dispositivo; pulsa **Permitir**.

> **Nota sobre seguridad:** El auxiliar escucha únicamente en `127.0.0.1` (la propia computadora, nadie desde internet puede entrar), borra los archivos temporales apenas termina y nunca desactiva el Escudo Antivirus de la app.
