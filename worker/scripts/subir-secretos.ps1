# Sube los permisos de Alice y Bob y las claves de la app a Cloudflare, sin mostrarlos en pantalla.
# Ejecútalo dentro de la carpeta apply-worker, después de "npx wrangler login".
$ErrorActionPreference = "Stop"
$dir = Join-Path $HOME ".config\apply-mcp"

$cred = Get-Content (Join-Path $dir "credentials.json") -Raw | ConvertFrom-Json
$c = if ($cred.installed) { $cred.installed } else { $cred.web }

function Put($name, $value) {
  $value | npx wrangler secret put $name | Out-Null
  Write-Host "OK $name"
}

Put "GOOGLE_CLIENT_ID" $c.client_id
Put "GOOGLE_CLIENT_SECRET" $c.client_secret

foreach ($acc in @("Alice", "Bob")) {
  $f = Join-Path $dir "tokens\$acc.json"
  if (-not (Test-Path $f)) { Write-Host "Falta el permiso de $acc ($f)"; continue }
  $t = Get-Content $f -Raw | ConvertFrom-Json
  Put ("REFRESH_TOKEN_" + $acc.ToUpper()) $t.refresh_token
}

# Ruta secreta del conector: 40 caracteres al azar.
$bytes = New-Object byte[] 30
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$secret = ([Convert]::ToBase64String($bytes)).Replace("+", "a").Replace("/", "b").Replace("=", "")
Put "URL_SECRET" $secret
Set-Content -Path (Join-Path $dir "conector-ruta.txt") -Value $secret -NoNewline
Write-Host "Ruta secreta guardada en $dir\conector-ruta.txt"
