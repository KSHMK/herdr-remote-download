# Herdr Remote Download

Cmd-click a file path in a remote Herdr terminal (Ctrl-click on Linux or Windows) to open the file on this computer or save a copy. Local terminal links continue to use Herdr’s native opener.

![Remote file click popup in Herdr showing Open locally, Save to folder, and Copy remote path](preview.png)

## Install with an AI agent

Use [AGENTS.md](AGENTS.md) to install and verify the mod on the computer running the Herdr desktop window. [RECIPE.md](RECIPE.md) describes the popup, browser and transfer behavior. From this checkout, use the command for your client.

Windows PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

macOS or Linux:

```sh
./install.sh --copy
```

## Install

From this checkout, run one of the following.

```sh
./install.sh             # link the mod to this checkout
./install.sh --copy      # install an independent copy
./install.sh --uninstall
```

Both installers use `$HERDR_APP_HOME/mods/remote-download`, falling back to `$XDG_CONFIG_HOME/herdr-app` or `~/.config/herdr-app` for the app home. PowerShell installs a copy by default and accepts `-AppHome <path>` and `-Uninstall`. The execution policy in the example applies to that PowerShell process. Both installers run `herdr-app check` before replacing an installation when the CLI is available. PowerShell also checks the standard LocalAppData installation. For a symlink, the POSIX installer checks a temporary copy so the macOS background checker can read a checkout under Desktop.

An invalid flag fails before installation (exit 2 on POSIX). Exit 3 means the files are installed and the runtime needs attention. Check for Python 3.8+ and, on PowerShell, a readable, valid `settings.json` if present. Both installers report Python, core discovery and layout enrollment. Core discovery checks `settings.json`'s `core`, PATH and standard install locations in the selected environment, including the configured WSL distro. If the core search is inconclusive, verify a transfer in the running desktop app before installing another core.

The host needs Python 3.8+ and `hc` (or `herdr-core`) on Herdr’s PATH. On Windows install Python with the `py -3` launcher or the `python` command. When Herdr uses WSL, install Python and the core CLI in the selected distro. Remote machines need a POSIX shell, `dd`, and GNU or BSD `stat`. The remote machine needs no mod or Python installation.

### Enable terminal clicks

Open a personal layout. Herdr auto-enrolls a new handler the first time it sees the mod there. For a shipped layout, choose **Duplicate layout** in the palette once, then use that copy. Check the root `link_handlers` array in `layouts/<your-layout>.json`; it should include `"remote-download"`. Earlier matching handlers get first refusal. The installer reports recorded enrollment and leaves layouts under your control.

## Platform Support and Limitations

| Role | Platform | Support |
| --- | --- | --- |
| Client (`herdr-app`) | macOS, Linux, Windows (native or with WSL) | Supported |
| Remote (`herdr-core`) | macOS (BSD or Homebrew GNU `stat`), Linux, Windows via WSL | Supported |
| Remote (`herdr-core`) | Native Windows without WSL or the POSIX tools `sh`, `dd` and `stat` | Unsupported |

- Each transfer times out after about 9.5 minutes, within Herdr’s 10-minute `exec` limit. The transfer window has no byte-progress bar.
- Switching Herdr layouts closes active floating transfer windows.
- Downloads require a registered remote listed by `hc machine ls`. An SSH session started inside a local terminal is out of reach of `hc exec --on`.
- **Open locally** opens only allowlisted formats in the OS viewer. It reveals scripts, executables and unrecognized formats in the file manager.

## Use

When a TUI wraps a path across lines, Herdr may underline only the first line. Clicking checks the adjacent terminal rows for the full path and falls back to the clicked text.

- **Preview in Herdr** opens a draggable image viewer. Choose **Refresh** after regenerating a plot, or press Esc to close the viewer. For a pasted image path, choose **Preview** in the palette’s path dialog.
- **Open locally** fetches a fresh copy into a cache keyed by machine and remote path. The notification includes the cached path. Remote copies receive a macOS quarantine attribute or Windows Internet Zone marker when the filesystem supports it.
- **Save to folder…** opens the native folder picker. If a name exists, the new file gets a suffix such as `report (1).pdf`. The toast includes its actual path. **Copy remote path** copies the resolved file or folder path. Escape or clicking outside dismisses the popup.
- **Download or open a remote file…** in the palette accepts absolute paths, relative paths, `~/`, `$HOME/`, `$PWD/` and `file://` URIs. From a local pane, select a connected machine. A URI uses the selected machine even when its hostname differs from the core alias. Herdr tries the literal filename first, then checks spellings without a sentence period, Korean prose ending, or line reference such as `:12:5` or `#L5-12`. For example, `prototype-plan.md에` can open `prototype-plan.md`.
- **Browse folder** opens a clicked directory such as `./hardware/out/fab/` or `/srv/project/out/fab/에` in the Remote Files Browser on that machine.
- **Remote Files Browser** opens beside the focused terminal and follows its working directory. Click an image to preview it inline and choose **Pop out** to keep it beside your terminal. The browser also previews UTF-8 text up to 256 KiB. Other files show a size card. Open and Save are available on rows and in previews. For a full-width browser or a terminal embedded in a layout, choose **Browse terminal folder** in the path dialog to open a tab.

Image previews support PNG, JPEG, WebP, GIF, BMP, TIFF, ICO and SVG up to 16 MiB. Herdr keeps up to 20 previews under `data/remote-download/` in the app home and automatically prunes older versions.

## Transfer behavior

Each transfer runs in its own floating Herdr window. You can return to the terminal while it runs. The window closes after reporting success or failure.

The Python helper streams `hc exec` output to a temporary file in the destination folder in reads of up to 2 MiB. A growing log copies up to its size at the start of the transfer. The helper checks the file identity and byte counts and rejects a replaced or shortened source. After syncing the copy it reserves an unused destination name and atomically replaces that reservation. On Unix the published file uses the user's umask. Filenames that cannot be represented in Herdr's UTF-8 browser are skipped and counted.

The **Open locally** cache lives under `herdr-remote-download` in `~/Library/Caches` on macOS, `$XDG_CACHE_HOME` or `~/.cache` on Linux/WSL, and `%LOCALAPPDATA%` on native Windows. Uninstalling preserves saved files and both caches. To reclaim space, delete the **Open locally** cache and the preview images under `<appHome>/data/remote-download/`.

## Troubleshooting

- **Nothing happens on click.** Check enrollment and use a path Herdr recognizes, such as `./output.pdf`. Use the palette for bare filenames.
- **The helper or machine is unavailable.** Verify `python3 --version` (on Windows, `py -3 --version`) and `hc machine ls` in the environment used by Herdr. Temporary core machines are omitted from Herdr’s picker.
- **A transfer fails.** Check remote read permissions, free disk space, and whether the source was replaced or truncated.
- **Herdr cannot read a symlinked checkout.** Try `./install.sh --copy`. To run the check explicitly, use `herdr-app check "$HERDR_APP_HOME/mods/remote-download"` with the appropriate app home.

## Tests

```sh
bun test
HERDR_CHECK_BIN="$(command -v herdr-app)" bun test
python3 -B tests/volume_test.py -v  # macOS scratch exFAT and FAT32 images
```

The relay test starts two uniquely named scratch core sessions, verifies a binary payload larger than 8 MiB by SHA-256, and stops both sessions. It runs on Unix when `hc` is available. Set `HERDR_CHECK_BIN` to also render the popup, path dialog, directory rows, editor and binary/large-file cards in the native checker. Installer tests use temporary app homes.

For pull requests and releases, see [CONTRIBUTING.md](https://github.com/KSHMK/herdr-remote-download/blob/main/CONTRIBUTING.md).

## License

[MIT License](LICENSE)
