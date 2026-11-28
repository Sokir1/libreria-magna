#Requires -Version 5.1
<#
.SYNOPSIS
    Operaciones de Docker para Librería Magna.

.DESCRIPTION
    Envuelve docker compose para arrancar, detener, inspeccionar y sembrar
    el entorno local definido en docker-compose.yml.

.EXAMPLE
    .\scripts\docker.ps1 up

.EXAMPLE
    .\scripts\docker.ps1 logs app

.EXAMPLE
    .\scripts\docker.ps1 psql -c "\dt"

.EXAMPLE
    .\scripts\docker.ps1 reset -Force
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('up', 'down', 'logs', 'psql', 'seed', 'reset', 'help')]
    [string]$Modo = 'help',

    # Nombre sin prefijos que colisionen con las opciones de psql (-c, -d, ...).
    [Parameter(Position = 1, ValueFromRemainingArguments = $true)]
    [string[]]$Modificadores = @()
)

$ErrorActionPreference = 'Stop'
$script:RepoRoot = Split-Path -Parent $PSScriptRoot
$script:EnvFile = Join-Path $script:RepoRoot '.env'

function Show-Help {
    @'
Uso: .\scripts\docker.ps1 <comando> [argumentos]

Comandos:
  up       Construye la imagen, arranca db y app, y espera el healthcheck.
  down     Detiene y elimina los contenedores; conserva el volumen de datos.
  logs     Muestra los logs en vivo. Ejemplo: .\scripts\docker.ps1 logs app
  psql     Abre psql en el contenedor db. Acepta argumentos de psql.
  seed     Crea el administrador demo con SEED_ADMIN_EMAIL y SEED_ADMIN_PASSWORD.
  reset    Elimina contenedores y volumen de PostgreSQL (pide confirmación;
           usa -Force para omitirla). El próximo up recrea el esquema.
  help     Muestra esta ayuda.

Requisitos: Docker con el plugin Compose v2 y un archivo .env en la raíz.
Guía completa: docs/DOCKER.md
'@ | Write-Host
}

function Assert-DockerAvailable {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Write-Host 'ERROR: Docker no está instalado o no está en PATH.' -ForegroundColor Red
        exit 1
    }

    & docker compose version *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'ERROR: Docker Compose v2 no está disponible. Actualiza Docker Desktop o instala el plugin compose.' -ForegroundColor Red
        exit 1
    }
}

function Assert-EnvFile {
    if (-not (Test-Path -LiteralPath $script:EnvFile)) {
        Write-Host 'ERROR: falta el archivo .env en la raíz del repositorio.' -ForegroundColor Red
        Write-Host 'Créalo con: Copy-Item .env.example .env' -ForegroundColor Yellow
        exit 1
    }
}

function Get-EnvValue {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$DefaultValue
    )

    if (-not (Test-Path -LiteralPath $script:EnvFile)) {
        return $DefaultValue
    }

    $pattern = '^\s*' + [regex]::Escape($Name) + '\s*='
    $line = Get-Content -LiteralPath $script:EnvFile |
        Where-Object { $_ -match $pattern } |
        Select-Object -Last 1

    if (-not $line) {
        return $DefaultValue
    }

    $value = ($line -replace $pattern, '').Trim()
    if ($value.Length -ge 2 -and (
            ($value.StartsWith('"') -and $value.EndsWith('"')) -or
            ($value.StartsWith("'") -and $value.EndsWith("'")))) {
        $value = $value.Substring(1, $value.Length - 2)
    }

    if ([string]::IsNullOrWhiteSpace($value)) {
        return $DefaultValue
    }

    return $value
}

function Invoke-Compose {
    param([Parameter(Mandatory = $true)][string[]]$ComposeArgs)

    & docker compose @ComposeArgs
    if ($LASTEXITCODE -ne 0) {
        Write-Host "ERROR: 'docker compose $($ComposeArgs -join ' ')' terminó con código $LASTEXITCODE." -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

Push-Location $script:RepoRoot
try {
    if ($Modo -eq 'help') {
        Show-Help
        return
    }

    Assert-DockerAvailable

    switch ($Modo) {
        'up' {
            Assert-EnvFile
            Invoke-Compose @('up', '--detach', '--build', '--wait')
            $port = Get-EnvValue -Name 'APP_PORT' -DefaultValue '3000'
            Write-Host ''
            Write-Host "Entorno listo en http://localhost:$port" -ForegroundColor Green
            Write-Host 'Estado de los servicios:' -ForegroundColor Cyan
            Invoke-Compose @('ps')
        }

        'down' {
            Assert-EnvFile
            Invoke-Compose @('down')
            Write-Host 'Contenedores detenidos. El volumen de PostgreSQL se conserva.' -ForegroundColor Green
        }

        'logs' {
            Assert-EnvFile
            $composeArgs = @('logs', '--follow', '--tail=200') + $Modificadores
            Invoke-Compose -ComposeArgs $composeArgs
        }

        'psql' {
            Assert-EnvFile
            $dbUser = Get-EnvValue -Name 'POSTGRES_USER' -DefaultValue 'postgres'
            $dbName = Get-EnvValue -Name 'POSTGRES_DB' -DefaultValue 'libreria_pablito'
            $composeArgs = @('exec', 'db', 'psql', '-U', $dbUser, '-d', $dbName) + $Modificadores
            Invoke-Compose -ComposeArgs $composeArgs
        }

        'seed' {
            Assert-EnvFile
            $running = & docker compose ps --status running --services
            if ($LASTEXITCODE -ne 0) {
                Write-Host "ERROR: no se pudo consultar el estado de los servicios (código $LASTEXITCODE)." -ForegroundColor Red
                exit $LASTEXITCODE
            }
            if ($running -notcontains 'app') {
                Write-Host 'ERROR: el servicio app no está en ejecución. Ejecuta primero .\scripts\docker.ps1 up.' -ForegroundColor Red
                exit 1
            }

            # WORKDIR de la imagen: /app/backend, donde vive database/seed.js.
            Invoke-Compose @('exec', '-T', 'app', 'node', 'database/seed.js')
            Write-Host 'Semilla ejecutada. Revisa el mensaje anterior para confirmar el resultado.' -ForegroundColor Green
        }

        'reset' {
            Assert-EnvFile
            $force = $Modificadores -contains '--force' -or $Modificadores -contains '-Force'
            if (-not $force) {
                $answer = Read-Host 'Se eliminarán los contenedores y el volumen de PostgreSQL. ¿Continuar? (s/N)'
                if ($answer -notmatch '^(s|si|sí)$') {
                    Write-Host 'Operación cancelada.'
                    return
                }
            }

            Invoke-Compose @('down', '--volumes', '--remove-orphans')
            Write-Host 'Contenedores y volumen eliminados. El próximo "up" vuelve a crear el esquema.' -ForegroundColor Green
        }
    }
}
finally {
    Pop-Location
}
