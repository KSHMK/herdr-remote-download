# Herdr Remote Download

Cmd-click a file path in a remote Herdr terminal (Ctrl-click on Linux or Windows) to open the file on this computer or save a copy. Local terminal links continue to use Herdr’s native opener.

## Install

From this checkout, run one of the following.

```sh
./install.sh             # link the mod to this checkout
./install.sh --copy      # install an independent copy
./install.sh --uninstall
```

The installer uses `$HERDR_APP_HOME/mods/remote-download`, falling back to `$XDG_CONFIG_HOME/herdr-app` or `~/.config/herdr-app` for the app home. It runs `herdr-app check` when the CLI is on PATH. For a symlink, it checks a temporary copy of the linked files so the macOS background checker can read a checkout under Desktop. Use a POSIX shell for installation. On native Windows, Git Bash with `--copy` avoids the need for symlink privileges.

The host needs Python 3.8+ and `hc` (or `herdr-core`) on Herdr’s PATH. On Windows install Python with the `py -3` launcher or the `python` command. When Herdr uses WSL, install Python and the core CLI in the selected distro. Remote machines need a POSIX shell, `dd`, and GNU or BSD `stat`. The remote machine needs no mod or Python installation.

### Enable terminal clicks

Open a personal layout. Herdr auto-enrolls a new handler the first time it sees the mod there. For a shipped layout, choose **Duplicate layout** in the palette once, then use that copy. Check the root `link_handlers` array in `layouts/<your-layout>.json`; it should include `"remote-download"`. Earlier matching handlers get first refusal. The installer reports recorded enrollment and leaves layouts under your control.

## Use

- **Open locally** fetches a fresh copy into a cache keyed by machine and remote path. Documents, common source formats, images, media and archives open in the OS viewer. Scripts, installers, executable content and unrecognized formats are shown in the file manager. The notification includes the cached path. Remote copies receive a macOS quarantine attribute or Windows Internet Zone marker when the filesystem supports it.
- **Save to folder…** opens the native folder picker. If a name exists, the new file gets a suffix such as `report (1).pdf`. The toast includes its actual path. **Copy remote path** copies the remote spelling. Escape or clicking outside dismisses the popup.
- **Download or open a remote file…** in the palette accepts absolute paths, relative paths, `~/`, `$HOME/`, `$PWD/` and `file://` URIs. From a local pane, select a connected machine. A URI uses the selected machine even when its hostname differs from the core alias. An existing literal filename takes precedence over a trailing sentence period or line reference such as `:12:5` or `#L5-12`.
- **Remote Files Browser** opens beside the focused terminal and follows its working directory. Navigate directories, preview UTF-8 text up to 256 KiB, or use the Open and Save buttons on a row or in its preview. Binary and larger files display a file card. For a full-width browser or a terminal embedded in a layout, choose **Browse terminal folder** in the path dialog to open a tab.

## Transfer behavior

Each transfer runs in its own floating Herdr window. You can return to the terminal while it runs. The window closes after reporting success or failure. Herdr closes floating windows when you switch layouts.

The Python helper streams `hc exec` output to a temporary file in the destination folder in reads of up to 2 MiB. A growing log copies up to its size at the start of the transfer. The helper checks the file identity and byte counts and rejects a replaced or shortened source. After syncing the copy it reserves an unused destination name and atomically replaces that reservation. On Unix the published file uses the user's umask. Filenames that cannot be represented in Herdr's UTF-8 browser are skipped and counted.

Cache files live under `herdr-remote-download` in `~/Library/Caches` on macOS, `$XDG_CACHE_HOME` or `~/.cache` on Linux/WSL, and `%LOCALAPPDATA%` on native Windows. Uninstalling the mod leaves saved files and the cache in place. Remove that cache directory to reclaim space.

## Troubleshooting

- **Nothing happens on click.** Check enrollment and use a path Herdr recognizes, such as `./output.pdf`. Use the palette for bare filenames, or when a local terminal runs an inner SSH session.
- **The helper or machine is unavailable.** Verify `python3 --version` (on Windows, `py -3 --version`) and `hc machine ls` in the environment used by Herdr. Temporary core machines are omitted from Herdr’s picker. A native Windows remote needs a POSIX-compatible core environment such as WSL.
- **A transfer fails.** Check remote read permissions, free disk space, and whether the source was replaced or truncated. The helper reserves time for cleanup inside Herdr’s ten-minute exec limit.
- **Herdr cannot read a symlinked checkout.** Try `./install.sh --copy`. To run the check explicitly, use `herdr-app check "$HERDR_APP_HOME/mods/remote-download"` with the appropriate app home.

## Tests

```sh
bun test
HERDR_CHECK_BIN="$(command -v herdr-app)" bun test
python3 -B tests/volume_test.py -v  # macOS scratch exFAT and FAT32 images
```

The relay test starts two uniquely named scratch core sessions, verifies a binary payload larger than 8 MiB by SHA-256, and stops both sessions. It runs on Unix when `hc` is available. Set `HERDR_CHECK_BIN` to also render the popup, path dialog, directory rows, editor and binary/large-file cards in the native checker. Installer tests use temporary app homes.
