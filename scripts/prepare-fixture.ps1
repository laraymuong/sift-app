$ErrorActionPreference = 'Stop'
$base = Join-Path $PSScriptRoot '..\.qa'
$sample = Join-Path $base 'Specimen'
$outside = Join-Path $base 'Outside'
if ((Test-Path -LiteralPath $sample) -or (Test-Path -LiteralPath $outside)) {
    Write-Output 'Fixture paths already exist. No files changed.'
    return
}
$child = Join-Path $sample 'Samples'
New-Item -ItemType Directory -Path $child,$outside -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\src\api.ts'),(Join-Path $PSScriptRoot '..\src\style.css'),(Join-Path $PSScriptRoot '..\public\drives.png'),(Join-Path $PSScriptRoot '..\public\sift.svg') -Destination $child
'Sift' | Set-Content -LiteralPath (Join-Path $sample 'Sift.txt')
'Out of scope' | Set-Content -LiteralPath (Join-Path $outside 'Outside.txt')
New-Item -ItemType Junction -Path (Join-Path $sample 'Linked') -Target (Resolve-Path -LiteralPath $outside).Path | Out-Null
Write-Output 'Sift fixtures are ready.'
