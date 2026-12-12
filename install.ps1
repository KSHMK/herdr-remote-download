[CmdletBinding()]
param([switch]$Uninstall, [string]$AppHome)

$ErrorActionPreference = 'Stop'
$markerName = '.remote-download-install'
$markerText = 'herdr-remote-download copy v1'
$isWinHost = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT

function Find-Application([string]$Name) {
    $command = Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { return $command.Source }
}

function Find-HostCore([string]$Configured) {
    if ($Configured) {
        if ($Configured.StartsWith('~/') -or $Configured.StartsWith('~\')) {
            $Configured = Join-Path $HOME $Configured.Substring(2)
        }
        if ([IO.File]::Exists($Configured)) { return $Configured }
    }
    foreach ($name in @('herdr-core', 'hc')) {
        $path = Find-Application $name
        if ($path) { return $path }
    }
    $local = $env:LOCALAPPDATA
    if (!$local) { $local = Join-Path $HOME 'AppData/Local' }
    foreach ($dir in @((Join-Path $local 'Programs/herdr-core'), (Join-Path $HOME '.cargo/bin'))) {
        foreach ($name in @('herdr-core.exe', 'hc.exe')) {
            $path = Join-Path $dir $name
            if ([IO.File]::Exists($path)) { return $path }
        }
    }
}

function Find-WslCore([string]$Wsl, [string]$Distro, [string]$Configured) {
    # Windows PowerShell's legacy argv handling can strip quotes inside a guest filename.
    $pathArg = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Configured))
    $probe = @'
found() {
    case "$1" in ''|*.[eE][xX][eE]) return ;; esac
    [ -f "$1" ] && [ -x "$1" ] || return
    # WSL interop also accepts renamed Windows executables.
    magic=$(LC_ALL=C command -p od -An -N2 -tx1 < "$1") || return
    case "$magic" in *4d*5a*) return ;; esac
    printf '%s\n' "$1"
    exit 0
}
if [ -n "${1:-}" ]; then
    path=$(printf '%s' "$1" | command -p base64 -d) || exit 1
    case "$path" in
        '~/'*) path=$HOME/${path#\~/} ;;
        [a-zA-Z]:*|\\\\*) path=$(wslpath -u "$path" 2>/dev/null) ;;
        */*) ;;
        *) path=$(command -v -- "$path") ;;
    esac
    found "$path"
fi
set -f
IFS=:
for dir in $PATH "$HOME/.local/bin" "$HOME/.cargo/bin" /usr/local/bin /usr/bin /home/linuxbrew/.linuxbrew/bin \
           "$HOME/.nix-profile/bin" /run/current-system/sw/bin "$HOME/.local/share/mise/shims"; do
    [ -n "$dir" ] || continue
    found "$dir/herdr-core"
    found "$dir/hc"
done
exit 1
'@
    # Send the fixed shell program on stdin with POSIX line endings, separately from the path argument.
    $result = ($probe.Replace("`r`n", "`n") + "`n") | & $Wsl -d $Distro -e sh -ls -- $pathArg 2>$null
    if ($LASTEXITCODE -eq 0) { return ($result | Select-Object -Last 1) }
}

function Get-OwnedInstallation {
    if (![IO.Directory]::Exists($mods)) { return }
    # Enumerate the entry itself so a dangling link also counts as occupied.
    if (!([IO.Directory]::GetFileSystemEntries($mods, 'remote-download'))) { return }
    $item = Get-Item -LiteralPath $destination -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        if ($item.LinkType -eq 'SymbolicLink' -and $item.Target) {
            $target = [string](@($item.Target)[0])
            $target = [IO.Path]::GetFullPath([IO.Path]::Combine($mods, $target))
            $comparison = [StringComparison]::Ordinal
            if ($isWinHost) { $comparison = [StringComparison]::OrdinalIgnoreCase }
            if ([string]::Equals($target, $source, $comparison)) { return $item }
        }
    } elseif ($item.PSIsContainer) {
        $marker = Join-Path $destination $markerName
        if ([IO.File]::Exists($marker) -and !([IO.File]::GetAttributes($marker) -band [IO.FileAttributes]::ReparsePoint)) {
            if ([IO.File]::ReadAllText($marker).TrimEnd([char[]]"`r`n") -ceq $markerText) { return $item }
        }
    }
    throw "Another installation occupies $destination. Move it aside first."
}

function Show-Enrollment {
    $names = @()
    $layouts = Join-Path $AppHome 'layouts'
    if ([IO.Directory]::Exists($layouts)) {
        foreach ($file in [IO.Directory]::GetFiles($layouts, '*.json')) {
            try {
                $layout = [IO.File]::ReadAllText($file) | ConvertFrom-Json
                if ($layout.link_handlers -is [array] -and $layout.link_handlers -ccontains 'remote-download') {
                    $names += [IO.Path]::GetFileNameWithoutExtension($file)
                }
            } catch { Write-Warning "Could not read layout $file" }
        }
    }
    if (!$names.Count) { $names = @('none recorded yet') }
    Write-Host "Currently enrolled layouts: $($names -join ', ')"
    Write-Host 'Use an enrolled personal layout. Clone a shipped layout once with layout.clone.'
}

function Test-PythonVersion([string]$Version) {
    return $Version -match '^Python 3\.(\d+)' -and [int]$Matches[1] -ge 8
}

function Test-Prerequisites {
    $settings = Join-Path $AppHome 'settings.json'
    $distro = ''
    $configuredCore = $null
    if ([IO.File]::Exists($settings)) {
        try {
            $config = [IO.File]::ReadAllText($settings) | ConvertFrom-Json
            if ($config -isnot [PSCustomObject]) { throw 'Expected a JSON object' }
            if ($config.core -is [string]) { $configuredCore = $config.core }
            if ($null -ne $config.wsl -and $config.wsl -isnot [string]) { throw 'wsl must be a distro name' }
            $distro = ([string]$config.wsl).Trim()
            if ($distro -match '["\x00-\x1f]') { throw 'Invalid WSL distro name' }
        } catch {
            Write-Warning "Mod files are installed, but the transfer runtime could not be read from $settings ($($_.Exception.Message))."
            return $false
        }
    }
    $version = $null
    $core = $null
    # A missing guest tool can write to stderr. Report both prerequisites from their exit status.
    $ErrorActionPreference = 'Continue'
    $PSNativeCommandUseErrorActionPreference = $false
    if ($distro) {
        Write-Host "Transfer prerequisites (WSL distro $distro)"
        $wsl = Find-Application 'wsl.exe'
        if ($wsl) {
            $version = & $wsl -d $distro -e sh -lc 'python3 --version' 2>$null
            if ($LASTEXITCODE -ne 0) { $version = $null }
            $core = Find-WslCore $wsl $distro $configuredCore
        } else { Write-Warning 'MISSING wsl.exe' }
        $pythonLabel = 'python3'
    } else {
        Write-Host 'Transfer prerequisites (native Windows)'
        $python = Find-Application 'py'
        $pythonLabel = 'py -3'
        if ($python) {
            $version = & $python -3 --version 2>$null
            if ($LASTEXITCODE -ne 0) { $version = $null }
        }
        if (!(Test-PythonVersion $version)) {
            $pythonLabel = 'python'
            $python = Find-Application 'python'
            if ($python) {
                $version = & $python --version 2>$null
                if ($LASTEXITCODE -ne 0) { $version = $null }
            }
        }
        $core = Find-HostCore $configuredCore
    }
    $pythonOK = Test-PythonVersion $version
    if ($pythonOK) { Write-Host "OK $pythonLabel ($version)" }
    else { Write-Warning "MISSING working $pythonLabel (Python 3.8+ required)" }
    if ($core) { Write-Host "OK hc / herdr-core ($core)" }
    elseif ($distro) { Write-Warning "Core not located in settings.json, the guest PATH, or standard install locations in WSL distro $distro. Verify the core used by the running Herdr client." }
    else { Write-Warning 'Core not located in settings.json, standard install locations, or the current PATH. Verify the core used by the running Herdr client.' }
    return $pythonOK
}

try {
    if (!$AppHome) { $AppHome = $env:HERDR_APP_HOME }
    if (!$AppHome -and $env:XDG_CONFIG_HOME) { $AppHome = Join-Path $env:XDG_CONFIG_HOME 'herdr-app' }
    if (!$AppHome) { $AppHome = Join-Path $HOME '.config/herdr-app' }
    $AppHome = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($AppHome)
    $mods = Join-Path $AppHome 'mods'
    $destination = Join-Path $mods 'remote-download'
    $source = Join-Path $PSScriptRoot 'mod'
    $existing = Get-OwnedInstallation
    if ($Uninstall) {
        if ($existing) {
            $isLink = [bool]($existing.Attributes -band [IO.FileAttributes]::ReparsePoint)
            [IO.Directory]::Delete($destination, !$isLink)
        }
        Write-Host "Uninstalled $destination"
        exit 0
    }

    $checker = Find-Application 'herdr-app'
    if (!$checker -and $env:LOCALAPPDATA) {
        $installed = Join-Path $env:LOCALAPPDATA 'Programs/herdr-app/herdr-app.exe'
        if ([IO.File]::Exists($installed)) { $checker = $installed }
    }
    $stage = Join-Path $mods ('.remote-download-install.' + [Guid]::NewGuid().ToString('N'))
    $next = Join-Path $stage 'remote-download'
    $old = Join-Path $stage 'old'
    $hasBackup = $false
    try {
        [void][IO.Directory]::CreateDirectory($next)
        if ($isWinHost) {
            [IO.File]::SetAttributes($stage, ([IO.File]::GetAttributes($stage) -bor [IO.FileAttributes]::Hidden))
        }
        $files = @([IO.Directory]::GetFiles($source, '*.js'))
        foreach ($name in @('mod.json', 'files.py', 'open.ps1')) { $files += Join-Path $source $name }
        foreach ($file in $files) { [IO.File]::Copy($file, (Join-Path $next ([IO.Path]::GetFileName($file)))) }
        [IO.File]::WriteAllText((Join-Path $next $markerName), ($markerText + [char]10), [Text.UTF8Encoding]::new($false))
        if ($checker) {
            $originalHome = $env:HERDR_APP_HOME
            try {
                $env:HERDR_APP_HOME = $AppHome
                & $checker check $next | Out-Host
                if ($LASTEXITCODE -ne 0) { throw "herdr-app check failed (exit $LASTEXITCODE)." }
            } finally { $env:HERDR_APP_HOME = $originalHome }
        } else { Write-Warning "herdr-app check skipped: herdr-app was not found. Verify $destination after installation." }

        $existing = Get-OwnedInstallation
        if ($existing) {
            $isLink = [bool]($existing.Attributes -band [IO.FileAttributes]::ReparsePoint)
            [IO.Directory]::Move($destination, $old)
            $hasBackup = $true
        }
        [IO.Directory]::Move($next, $destination)
        if ($hasBackup) {
            [IO.Directory]::Delete($old, !$isLink)
            $hasBackup = $false
        }
    } finally {
        if ($hasBackup -and !([IO.Directory]::GetFileSystemEntries($mods, 'remote-download'))) {
            [IO.Directory]::Move($old, $destination)
            $hasBackup = $false
        }
        if ($hasBackup) { Write-Warning "Previous installation retained at $old" }
        elseif ([IO.Directory]::Exists($stage)) { [IO.Directory]::Delete($stage, $true) }
    }
    Write-Host "Installed $destination"
    Show-Enrollment
    if (!(Test-Prerequisites)) { exit 3 }
} catch {
    [Console]::Error.WriteLine("Install failed: " + $_.Exception.Message)
    exit 1
}
exit 0
