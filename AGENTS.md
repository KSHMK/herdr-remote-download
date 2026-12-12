# Installing Remote Download on a Herdr client

Install this checkout on the computer that runs the **herdr-app desktop window**. A Windows desktop connected to a Mac core needs the mod on Windows. The remote Mac supplies files through its existing core and needs a POSIX shell, `dd`, and GNU or BSD `stat`. A working `hc` or an SSH connection alone does not identify the client.

## 1. Identify the window and its app home

Run the following from the checkout. The expected default directory is `%USERPROFILE%\.config\herdr-app` on Windows and `~/.config/herdr-app` on macOS/Linux. Honor the running client's `HERDR_APP_HOME` or `XDG_CONFIG_HOME` override. Verify that the directory already exists **and** that `herdr-app status` returns a layout for this home. If either check fails, locate the client or its actual home before installing. Keep any pre-existing entries in `status.errors` for comparison.

**Windows PowerShell** (also used by the Git Bash and WSL routes below):

```powershell
$appDir = $env:HERDR_APP_HOME
if (!$appDir -and $env:XDG_CONFIG_HOME) { $appDir = Join-Path $env:XDG_CONFIG_HOME 'herdr-app' }
if (!$appDir) { $appDir = Join-Path $env:USERPROFILE '.config/herdr-app' }
if (!(Test-Path -LiteralPath $appDir -PathType Container)) { throw "Unknown app home: $appDir" }
$env:HERDR_APP_HOME = $appDir
$app = (Get-Command herdr-app -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (!$app) { $app = Join-Path $env:LOCALAPPDATA 'Programs/herdr-app/herdr-app.exe' }
$state = & $app status | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$state.layout) { throw 'Could not reach this Herdr window' }
$state
```

**macOS or Linux** (including a Linux GUI client running inside WSL):

```sh
export HERDR_APP_HOME="${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}"
test -d "$HERDR_APP_HOME" && herdr-app status
```

Proceed only after seeing the window's status. Use the CLI subcommands throughout. Starting a second window or restarting the user's app or core is unnecessary.

## 2. Install on that client

- **Windows PowerShell** — run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -AppHome $appDir`. It copies the runtime files. For a later uninstall use `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall -AppHome $appDir`.
- **Windows Git Bash** — run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -aw ./install.ps1)"`. This uses the Windows host's settings and runtime checks. Git Bash also supports `./install.sh --copy` when its PATH supplies the POSIX tools. For the native setup, run the PowerShell preflight and verification blocks in Windows PowerShell. From Bash an agent can pass a block on stdin with `powershell.exe -NoProfile -NonInteractive -Command -` and a single-quoted heredoc.
- **WSL shell with a Windows desktop client** — run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(wslpath -w "$PWD/install.ps1")"` after the Windows preflight. Use a path readable by Windows. For a custom app home, append `-AppHome` and the verified **Windows** path. Check status and enrollment with the Windows CLI.
- **macOS or Linux desktop client** — run `./install.sh --copy`. Use `./install.sh --uninstall` to remove that installation. `./install.sh --link` is for a checkout that will stay in place.

Both installers validate the staged mod when the app CLI is available. The final output reports runtime prerequisites and enrolled layouts. An invalid flag fails before installation (exit 2 on POSIX). Exit 3 means the files are installed and the runtime needs attention. Check for Python 3.8+ and, on PowerShell, a readable, valid `settings.json` if present. In Git Bash, the shell installer checks `py -3`, `python`, then `python3`. In WSL, check that the named distro starts and provides `python3`.

The installer checks the `core` path in `settings.json`, the shell PATH and Herdr's standard install locations. With WSL selected, it checks those paths inside the named distro, including local, Cargo, Linuxbrew, Nix and mise directories. An inconclusive core search is advisory. Verify the desktop app's existing connection with the remote-link test before installing another core.

## 3. Verify the runtime and installed mod

**Windows** — inspect the top-level `wsl` string in the client's `settings.json`. Missing, null or blank selects native Windows. A nonempty name selects that exact distribution.

```powershell
$distro = ''
$settings = Join-Path $appDir 'settings.json'
if (Test-Path -LiteralPath $settings) { $distro = ([string]((Get-Content -Raw -LiteralPath $settings | ConvertFrom-Json).wsl)).Trim() }
if ($distro) {
    wsl.exe -d $distro -e sh -lc 'python3 --version'
    wsl.exe -d $distro -e sh -lc 'command -v hc || command -v herdr-core'
    if ($LASTEXITCODE -ne 0) { Write-Host 'Use the guest core path reported by the installer or verify a remote link.' }
} else {
    if (Get-Command py -CommandType Application -ErrorAction SilentlyContinue) { py -3 --version } else { python --version }
    Get-Command hc,herdr-core -CommandType Application -ErrorAction SilentlyContinue | Select-Object Name,Source
}
& $app check (Join-Path $appDir 'mods/remote-download') | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Installed mod check failed' }
$state = & $app status | ConvertFrom-Json
$state | Select-Object layout,errors
```

**macOS/Linux**:

```sh
python3 --version
command -v hc || command -v herdr-core || echo 'Use the core path reported by the installer.'
herdr-app check "$HERDR_APP_HOME/mods/remote-download"
herdr-app status
```

Expect Python 3.8 or later in the 3.x series, a core accessible to Herdr, a passing check, and no new mod or layout errors in status. In PowerShell, use `Get-Command -CommandType Application` for a PATH lookup or use the executable path reported by the installer.

## 4. Enable terminal links on the active personal layout

Use the **active** name from `status.layout`. Enrollment on a different layout does not enable clicks here. Current shipped names are `main`, `terminals`, and `win98`. The installed guide in the app home lists shipped layouts for that release. On current releases, the read-only `installed.json` record has a `layout:<name>` property for a shipped layout. Personal duplicates include a root `cloned_from` field. If ownership is unclear, clone before editing.

For an active shipped layout, run **one** of these commands, then read status again. The app chooses a free name and switches to the personal copy. If an appropriate personal copy already exists, use `layout.switch --name <copy>` instead.

```powershell
& $app do layout.clone --name $state.layout | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Layout clone failed' }
$state = & $app status | ConvertFrom-Json
```

```sh
layout_name=$(herdr-app status | python3 -c 'import json,sys; print(json.load(sys.stdin)["layout"])')
herdr-app do layout.clone --name "$layout_name"
herdr-app status
```

Herdr auto-enrolls a newly discovered handler on a personal layout. Verify its **root** array:

```powershell
$layoutFile = Join-Path (Join-Path $appDir 'layouts') ($state.layout + '.json')
@( (Get-Content -Raw -LiteralPath $layoutFile | ConvertFrom-Json).link_handlers ) -ccontains 'remote-download'
```

```sh
layout_name=$(herdr-app status | python3 -c 'import json,sys; print(json.load(sys.stdin)["layout"])')
python3 -c 'import json,sys; a=json.load(open(sys.argv[1],encoding="utf-8")).get("link_handlers",[]); sys.exit(0 if isinstance(a,list) and "remote-download" in a else 1)' "$HERDR_APP_HOME/layouts/$layout_name.json"
```

If a confirmed personal layout still lacks the entry, append `"remote-download"` once to its root `link_handlers` array, creating the array if absent. Preserve other handlers, their order, and every other layout field. Recheck the saved array and `herdr-app status`. Leave shipped layouts and bookkeeping files intact.

## 5. Exercise a real remote link

1. In a Herdr pane attached to a connected **remote machine**, print an absolute path to an existing readable PDF or text file. For a disposable probe on the remote POSIX host, run `probe=$(mktemp -d) && printf 'Herdr remote download\n' > "$probe/report.txt" && printf '%s\n' "$probe/report.txt"`.
2. Cmd-click the printed path on macOS or Ctrl-click on Windows/Linux. Confirm the popup shows the expected filename. An inner SSH shell in a local Herdr pane uses the local link handler.
3. Choose **Save to folder…** and select an empty local scratch folder. Verify the path in the success toast and the saved contents. A second save should create `report (1).txt` for the probe.
4. Click the link again and choose **Open locally**. Confirm the OS viewer opens the downloaded document. Executables and unknown formats are revealed in their folder instead. If running without access to the UI, report the click and picker steps as unverified.
5. Clean up only the scratch files you created. Report the client OS, app home, transfer runtime/distro, active layout, checker result and click-test result.
