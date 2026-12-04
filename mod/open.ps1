param(
    [Parameter(Mandatory=$true, Position=0)][ValidateSet('Open','Reveal','Mark')][string]$Action,
    [Parameter(Mandatory=$true, Position=1)][string]$Target
)
$ErrorActionPreference = 'Stop'
switch ($Action) {
    'Mark' {
        if ($Target -notmatch '^\\\\(?:wsl\$|wsl\.localhost)\\') {
            Set-Content -LiteralPath $Target -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3" -Encoding Ascii
        }
    }
    'Reveal' { Start-Process -FilePath ([System.IO.Path]::GetDirectoryName($Target)) }
    'Open' { Start-Process -FilePath $Target }
}
