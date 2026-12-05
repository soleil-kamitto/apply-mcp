# Hace todo en orden: instala, entra a Cloudflare, publica y sube los permisos.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

Write-Host "1/4 Instalando..." -ForegroundColor Cyan
npm install --no-fund --no-audit

Write-Host "2/4 Entrando a Cloudflare (se abre el navegador, acepta)..." -ForegroundColor Cyan
npx wrangler login

Write-Host "3/4 Publicando..." -ForegroundColor Cyan
npx wrangler deploy

Write-Host "4/4 Subiendo permisos de Alice y Bob..." -ForegroundColor Cyan
& (Join-Path $PSScriptRoot "subir-secretos.ps1")

$ruta = Get-Content (Join-Path $HOME ".config\apply-mcp\conector-ruta.txt") -Raw
Write-Host ""
Write-Host "LISTO. Copia la direccion workspaces.dev que salio arriba en el paso 3 y agregale:" -ForegroundColor Green
Write-Host "/mcp/$ruta" -ForegroundColor Yellow
