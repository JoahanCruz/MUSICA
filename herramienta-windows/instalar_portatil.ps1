param(
    [switch]$SoloPreparar
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PortableDir = Join-Path $ScriptDir 'portable'
$PortablePythonDir = Join-Path $PortableDir 'python'
$PortableBinDir = Join-Path $PortableDir 'bin'
$TempDir = Join-Path $PortableDir '_tmp'

New-Item -ItemType Directory -Force -Path $PortablePythonDir | Out-Null
New-Item -ItemType Directory -Force -Path $PortableBinDir | Out-Null
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

if ($SoloPreparar) {
    $is64 = $true
} else {
    $is64 = [Environment]::Is64BitOperatingSystem
}

function Test-SystemPython {
    $cmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $cmd) { return $false }
    try {
        $ver = & python --version 2>&1
        return ($LASTEXITCODE -eq 0 -and $ver -match 'Python 3\.')
    } catch {
        return $false
    }
}

function Find-LocalWingetExe {
    param([string]$ExeName)
    $localApp = $env:LOCALAPPDATA
    if (-not $localApp) { return $null }
    $linkPath = Join-Path $localApp ("Microsoft\WinGet\Links\" + $ExeName)
    if (Test-Path -LiteralPath $linkPath) { return $linkPath }
    $pkgRoot = Join-Path $localApp 'Microsoft\WinGet\Packages'
    if (Test-Path -LiteralPath $pkgRoot) {
        $hit = Get-ChildItem -Path $pkgRoot -Recurse -Filter $ExeName -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($hit) { return $hit.FullName }
    }
    return $null
}

function Download-FileWithFallback {
    param(
        [string[]]$Urls,
        [string]$Destination
    )
    $lastErr = $null
    foreach ($u in $Urls) {
        try {
            Write-Host "    Descargando desde: $u"
            Invoke-WebRequest -Uri $u -OutFile $Destination -UseBasicParsing -TimeoutSec 180
            if ((Test-Path -LiteralPath $Destination) -and ((Get-Item -LiteralPath $Destination).Length -gt 1024)) {
                return $true
            }
        } catch {
            $lastErr = $_
            Write-Host "    Aviso: no respondio este enlace, probando respaldo..." -ForegroundColor Yellow
        }
    }
    if ($lastErr) {
        Write-Host "    Error de descarga: $($lastErr.Exception.Message)" -ForegroundColor Red
    }
    return $false
}

Write-Host ''
Write-Host '=== Preparando Auxiliar Portatil de Junior Sound (Sin WinGet) ===' -ForegroundColor Cyan
Write-Host "Arquitectura objetivo: $(if ($is64) { '64 bits (x64)' } else { '32 bits (x86)' })"
Write-Host ''

$exitCode = 0

# [1/3] Python 3.11.9 Embeddable (compatible con Windows 10 1909+, sin instalador)
Write-Host '[1/3] Revisando Python portatil...'
$portablePythonExe = Join-Path $PortablePythonDir 'python.exe'
if (Test-Path -LiteralPath $portablePythonExe) {
    Write-Host '  [OK] Python portatil ya esta listo.' -ForegroundColor Green
} elseif ((-not $SoloPreparar) -and (Test-SystemPython)) {
    Write-Host '  [OK] Python del sistema ya esta listo.' -ForegroundColor Green
} else {
    $pyZipUrl = if ($is64) {
        'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip'
    } else {
        'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-win32.zip'
    }
    $pyZipPath = Join-Path $TempDir 'python-embed.zip'
    Write-Host '  Descargando Python 3.11.9 portatil (no requiere instalacion ni reinicio)...'
    if (Download-FileWithFallback -Urls @($pyZipUrl) -Destination $pyZipPath) {
        Write-Host '  Descomprimiendo Python portatil...'
        Expand-Archive -LiteralPath $pyZipPath -DestinationPath $PortablePythonDir -Force
        Remove-Item -LiteralPath $pyZipPath -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $portablePythonExe) {
            Write-Host '  [OK] Python 3.11.9 portatil listo.' -ForegroundColor Green
        } else {
            Write-Host '  [ERROR] No se encontro python.exe despues de descomprimir.' -ForegroundColor Red
            $exitCode = 1
        }
    } else {
        Write-Host '  [ERROR] No se pudo descargar Python portatil. Revisa tu conexion a internet.' -ForegroundColor Red
        $exitCode = 1
    }
}

# [2/3] yt-dlp.exe portatil
Write-Host ''
Write-Host '[2/3] Revisando yt-dlp portatil...'
$portableYtDlpExe = Join-Path $PortableBinDir 'yt-dlp.exe'
if (Test-Path -LiteralPath $portableYtDlpExe) {
    Write-Host '  [OK] yt-dlp portatil ya esta listo.' -ForegroundColor Green
} elseif ((-not $SoloPreparar) -and (Get-Command yt-dlp -ErrorAction SilentlyContinue)) {
    Write-Host '  [OK] yt-dlp del sistema ya esta listo.' -ForegroundColor Green
} else {
    $localYt = if ($is64) { Find-LocalWingetExe -ExeName 'yt-dlp.exe' } else { $null }
    if ($localYt) {
        Write-Host '  Copiando yt-dlp.exe ya instalado en esta computadora...'
        Copy-Item -LiteralPath $localYt -Destination $portableYtDlpExe -Force
        Write-Host '  [OK] yt-dlp portatil copiado correctamente.' -ForegroundColor Green
    } else {
        $ytUrl = if ($is64) {
            'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
        } else {
            'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_x86.exe'
        }
        if (Download-FileWithFallback -Urls @($ytUrl) -Destination $portableYtDlpExe) {
            Write-Host '  [OK] yt-dlp portatil descargado correctamente.' -ForegroundColor Green
        } else {
            Write-Host '  [ERROR] No se pudo descargar yt-dlp.exe. Revisa tu conexion a internet.' -ForegroundColor Red
            $exitCode = 1
        }
    }
}

# [3/3] FFmpeg + FFprobe portatil
Write-Host ''
Write-Host '[3/3] Revisando FFmpeg portatil (MP3 y Video MP4)...'
$portableFfmpegExe = Join-Path $PortableBinDir 'ffmpeg.exe'
$portableFfprobeExe = Join-Path $PortableBinDir 'ffprobe.exe'
if (Test-Path -LiteralPath $portableFfmpegExe) {
    Write-Host '  [OK] FFmpeg portatil ya esta listo.' -ForegroundColor Green
} elseif ((-not $SoloPreparar) -and (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    Write-Host '  [OK] FFmpeg del sistema ya esta listo.' -ForegroundColor Green
} elseif (-not $is64) {
    Write-Host '  [AVISO] Windows de 32 bits detectado: el auxiliar funcionara en modo directo sin FFmpeg.' -ForegroundColor Yellow
} else {
    $ffZipPath = Join-Path $TempDir 'ffmpeg.zip'
    $ffExtractDir = Join-Path $TempDir 'ffmpeg_extract'
    $ffUrls = @(
        'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
        'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip'
    )
    Write-Host '  Descargando FFmpeg portatil ligero (aprox. 85 MB)...'
    if (Download-FileWithFallback -Urls $ffUrls -Destination $ffZipPath) {
        Write-Host '  Descomprimiendo FFmpeg...'
        if (Test-Path -LiteralPath $ffExtractDir) {
            Remove-Item -LiteralPath $ffExtractDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        Expand-Archive -LiteralPath $ffZipPath -DestinationPath $ffExtractDir -Force
        $foundFfmpeg = Get-ChildItem -Path $ffExtractDir -Recurse -Filter 'ffmpeg.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
        $foundFfprobe = Get-ChildItem -Path $ffExtractDir -Recurse -Filter 'ffprobe.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($foundFfmpeg) {
            Copy-Item -LiteralPath $foundFfmpeg.FullName -Destination $portableFfmpegExe -Force
            if ($foundFfprobe) {
                Copy-Item -LiteralPath $foundFfprobe.FullName -Destination $portableFfprobeExe -Force
            }
            Write-Host '  [OK] FFmpeg portatil listo.' -ForegroundColor Green
        } else {
            Write-Host '  [AVISO] No se encontro ffmpeg.exe dentro del archivo descargado.' -ForegroundColor Yellow
        }
        Remove-Item -LiteralPath $ffZipPath -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $ffExtractDir -Recurse -Force -ErrorAction SilentlyContinue
    } else {
        $localFf = Find-LocalWingetExe -ExeName 'ffmpeg.exe'
        $localFp = Find-LocalWingetExe -ExeName 'ffprobe.exe'
        if ($localFf) {
            Write-Host '  Usando FFmpeg ya instalado en esta computadora como respaldo...' -ForegroundColor Yellow
            Copy-Item -LiteralPath $localFf -Destination $portableFfmpegExe -Force
            if ($localFp) {
                Copy-Item -LiteralPath $localFp -Destination $portableFfprobeExe -Force
            }
            Write-Host '  [OK] FFmpeg portatil copiado correctamente.' -ForegroundColor Green
        } else {
            Write-Host '  [AVISO] No se pudo obtener FFmpeg ahora. El auxiliar igual funcionara en modo directo.' -ForegroundColor Yellow
        }
    }
}

# Limpiar carpeta temporal
if (Test-Path -LiteralPath $TempDir) {
    Remove-Item -LiteralPath $TempDir -Recurse -Force -ErrorAction SilentlyContinue
}

# Verificacion final minima
$hasPy = (Test-Path -LiteralPath $portablePythonExe) -or ((-not $SoloPreparar) -and (Test-SystemPython))
$hasYt = (Test-Path -LiteralPath $portableYtDlpExe) -or ((-not $SoloPreparar) -and [bool](Get-Command yt-dlp -ErrorAction SilentlyContinue))
if (-not ($hasPy -and $hasYt)) {
    $exitCode = 1
}

Write-Host ''
if ($exitCode -eq 0) {
    Write-Host '=== Todo quedo listo en la carpeta portable\ ===' -ForegroundColor Green
} else {
    Write-Host '=== Faltaron componentes. Revisa tu internet y vuelve a intentar ===' -ForegroundColor Red
}
exit $exitCode
