# Clean Windows install check for TOTN Desk.
# Run this on a clean Windows VM or a fresh Windows user profile.
# Example:
#   powershell -ExecutionPolicy Bypass -File verify-windows-install.ps1 -InstallerPath C:\path\TOTN-Desk-Setup-1.0.0.exe
# Add -AllowExisting to test an upgrade on a PC that already has TOTN Desk.

param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [switch]$AllowExisting,
  [int]$Port = 4317
)

$ErrorActionPreference = 'Stop'

$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{8F3A2B1C-4D5E-6F7A-8B9C-0D1E2F3A4B5C}}_is1'
$defaultDir = Join-Path $env:LOCALAPPDATA 'TOTN Desk'

function Fail([string]$Message) {
  Write-Host "FAIL: $Message" -ForegroundColor Red
  exit 1
}

function Pass([string]$Message) {
  Write-Host "PASS: $Message" -ForegroundColor Green
}

if (-not (Test-Path -LiteralPath $InstallerPath)) {
  Fail "Installer not found: $InstallerPath"
}

if (-not (Test-Path $uninstallKey) -and -not (Test-Path -LiteralPath $defaultDir)) {
  Pass 'No previous TOTN Desk install found.'
} elseif (-not $AllowExisting) {
  Fail 'This PC already has TOTN Desk. Use a clean Windows VM or fresh user profile, or pass -AllowExisting.'
}

$portInUse = $false
try {
  $client = New-Object Net.Sockets.TcpClient
  $client.Connect('127.0.0.1', $Port)
  $portInUse = $true
  $client.Close()
} catch {}

if ($portInUse) {
  Fail "Port $Port is already in use. Close the running app first."
}

$installLog = Join-Path $env:TEMP 'totn-clean-install.log'
$installArgs = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', "/LOG=`"$installLog`"")
$installer = Start-Process -FilePath $InstallerPath -ArgumentList $installArgs -Wait -PassThru
if ($installer.ExitCode -ne 0) {
  Fail "Installer exit code $($installer.ExitCode). See $installLog"
}
Pass 'Installer completed.'

$installDir = $defaultDir
if (Test-Path $uninstallKey) {
  $props = Get-ItemProperty $uninstallKey
  if ($props.InstallLocation) {
    $installDir = $props.InstallLocation.TrimEnd('\')
  }
}

if (-not (Test-Path -LiteralPath $installDir)) {
  Fail "Install folder not found: $installDir"
}
Pass "Install folder: $installDir"

$runtimePaths = @(
  @{ Name = 'Node'; Path = Join-Path $installDir 'node\node.exe' },
  @{ Name = 'llama.cpp CPU server'; Path = Join-Path $installDir 'llama.cpp\llama-server.exe' },
  @{ Name = 'llama.cpp Vulkan server'; Path = Join-Path $installDir 'llama.cpp-vulkan\llama-server.exe' },
  @{ Name = 'sd-cli'; Path = Join-Path $installDir 'image-tool\sd-cli.exe' }
)

foreach ($item in $runtimePaths) {
  if (Test-Path -LiteralPath $item.Path) {
    Pass "$($item.Name): $($item.Path)"
  } else {
    Fail "$($item.Name) missing: $($item.Path)"
  }
}

$node = Join-Path $installDir 'node\node.exe'
$outLog = Join-Path $env:TEMP 'totn-clean-app.out.log'
$errLog = Join-Path $env:TEMP 'totn-clean-app.err.log'
$app = Start-Process -FilePath $node -ArgumentList 'server.mjs' -WorkingDirectory $installDir -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru

try {
  $healthy = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    try {
      $response = Invoke-WebRequest "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 2
      if ($response.StatusCode -eq 200) {
        $healthy = $true
        break
      }
    } catch {}
    if ($app.HasExited) {
      break
    }
  }

  if (-not $healthy) {
    Fail "The app did not answer on port $Port. See $outLog and $errLog."
  }
  Pass 'App health endpoint returned 200.'

  $study = Invoke-WebRequest "http://127.0.0.1:$Port/study" -UseBasicParsing -TimeoutSec 5
  if ($study.StatusCode -ne 200) {
    Fail "/study returned $($study.StatusCode)"
  }
  Pass '/study returned 200.'

  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($app.Id)"
  if (-not $process -or $process.ExecutablePath -ne $node) {
    Fail "The running Node is not the bundled one: $($process.ExecutablePath)"
  }
  Pass "Bundled Node is serving the app: $node"
} finally {
  if (-not $app.HasExited) {
    Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue
  }
  Get-Process llama-server -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -like "$installDir*" } |
    Stop-Process -Force -ErrorAction SilentlyContinue
}

Pass 'Clean install verification passed.'
