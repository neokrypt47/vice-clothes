# Makes out\Vice Clothes.exe. The folder names of this PC do not get into it.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Invoke-Step([string]$Name, [scriptblock]$Step) {
    & $Step
    if ($LASTEXITCODE -ne 0) { throw "$Name failed" }
}
if (-not (Test-Path node_modules)) { Invoke-Step 'npm ci' { npm ci --no-audit --no-fund } }
Invoke-Step 'The type check' { node node_modules/typescript/bin/tsc --noEmit }
Invoke-Step 'The page' { node node_modules/vite/bin/vite.js build }

$cargo = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { "$HOME\.cargo" }
$rustup = if ($env:RUSTUP_HOME) { $env:RUSTUP_HOME } else { "$HOME\.rustup" }
$from = @{ $PSScriptRoot = 'src'; ([IO.Path]::GetFullPath($rustup)) = 'rust'; ([IO.Path]::GetFullPath($cargo)) = 'crates' }
$flags = @($from.GetEnumerator() | ForEach-Object { "--remap-path-prefix=$($_.Key)=$($_.Value)" }) + '-Clink-arg=/PDBALTPATH:%_PDB%'
$env:CARGO_ENCODED_RUSTFLAGS = $flags -join [char]0x1f
$env:CFLAGS = $env:CXXFLAGS = "/d1trimfile:$([IO.Path]::GetFullPath($cargo))\"
# A program for trying out updates is no release.
$env:VICE_CLOTHES_TRIAL = $env:VICE_CLOTHES_TRIAL_KEY = $null
$env:CARGO_TARGET_DIR = "$PSScriptRoot\src-tauri\target"
Push-Location src-tauri
try { Invoke-Step 'The program' { cargo build --release --locked } } finally { Pop-Location }
New-Item -ItemType Directory -Force out | Out-Null
Copy-Item src-tauri\target\release\vice-clothes.exe 'out\Vice Clothes.exe' -Force
Copy-Item package\README.txt, THIRD-PARTY-LICENSES.txt out -Force
Copy-Item LICENSE out\LICENSE.txt -Force
Write-Output 'Done: out\Vice Clothes.exe'
