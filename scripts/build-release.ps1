# Build with a neutral home directory in Rust diagnostic paths.
$ErrorActionPreference = 'Stop'
$oldFlags = $env:CARGO_ENCODED_RUSTFLAGS
$flags = @()
if ($oldFlags) {
    $flags += $oldFlags
} elseif ($env:RUSTFLAGS) {
    $flags += $env:RUSTFLAGS.Split(' ',[System.StringSplitOptions]::RemoveEmptyEntries)
}
$flags += "--remap-path-prefix=$env:USERPROFILE=/builder"
Push-Location -LiteralPath (Join-Path $PSScriptRoot '..')
try {
    $env:CARGO_ENCODED_RUSTFLAGS = $flags -join [char]31
    npm.cmd run installer
    if ($LASTEXITCODE -ne 0) {throw 'Sift build failed'}
    $file = 'src-tauri/target/release/sift.exe'
    $data = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $file).Path))
    if ($data.Contains($env:USERPROFILE) -or $data.Contains('vn.sift.inspector.test')) {
        throw 'Unexpected local path or test identifier in binary'
    }
} finally {
    $env:CARGO_ENCODED_RUSTFLAGS = $oldFlags
    Pop-Location
}
