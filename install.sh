#!/bin/sh
set -eu
usage() { echo 'Usage: ./install.sh [--copy | --uninstall]' >&2; exit 2; }
[ "$#" -le 1 ] || usage
mode=${1:---link}
case "$mode" in --link|--copy|--uninstall) ;; *) usage ;; esac
repo=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
app_home=${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-"$HOME/.config"}/herdr-app}
mods=$app_home/mods
dest=$mods/remote-download
owned=false
if [ -L "$dest" ]; then
    [ "$(readlink "$dest")" = "$repo/mod" ] && owned=true
elif [ -d "$dest" ] && [ -f "$dest/.remote-download-install" ]; then
    [ "$(cat "$dest/.remote-download-install")" = "herdr-remote-download copy v1" ] && owned=true
fi
if [ -e "$dest" ] || [ -L "$dest" ]; then
    if [ "$owned" != true ]; then
        echo "Another installation occupies $dest. Move it aside first." >&2
        exit 1
    fi
fi
if [ "$mode" = --uninstall ]; then
    if [ "$owned" = true ]; then rm -rf -- "$dest"; fi
    echo "Uninstalled $dest"
    exit
fi
mkdir -p -- "$mods"
stage=$(mktemp -d "$mods/.remote-download-install.XXXXXXXX")
cleanup() {
    if [ -e "$stage/old" ] || [ -L "$stage/old" ]; then
        if [ ! -e "$dest" ] && [ ! -L "$dest" ]; then mv -- "$stage/old" "$dest"; fi
    fi
    rm -rf -- "$stage"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
copy_mod() {
    mkdir -p -- "$2"
    cp "$1/"*.js "$1/mod.json" "$1/files.py" "$1/open.ps1" "$2/"
}
next=$stage/remote-download
if [ "$mode" = --copy ]; then
    copy_mod "$repo/mod" "$next"
    echo "herdr-remote-download copy v1" > "$next/.remote-download-install"
else
    ln -s "$repo/mod" "$next"
fi
if command -v herdr-app >/dev/null 2>&1; then
    check_dir=$next
    if [ "$mode" = --link ]; then
        # The macOS background checker may not have Desktop access. Check the linked
        # files in a real directory; generated editor declarations stay out of Git.
        check_dir=$stage/check/remote-download
        copy_mod "$next" "$check_dir"
    fi
    HERDR_APP_HOME="$app_home" herdr-app check "$check_dir"
else
    echo "herdr-app is not on PATH. Run herdr-app check \"$dest\" when available."
fi
if [ "$owned" = true ]; then mv -- "$dest" "$stage/old"; fi
mv -- "$next" "$dest"
echo "Installed $dest"
echo 'Personal layouts auto-enroll new link handlers. For a shipped layout, use Duplicate layout once.'
echo 'In the active personal layout, check that the root link_handlers list contains "remote-download".'

if [ -d "$app_home/layouts" ] && command -v python3 >/dev/null 2>&1; then
    python3 - "$app_home/layouts" <<'PY'
import json
import sys
from pathlib import Path
enrolled = []
for layout in sorted(Path(sys.argv[1]).glob("*.json")):
    try:
        document = json.loads(layout.read_text(encoding="utf-8"))
        if isinstance(document, dict) and "remote-download" in (document.get("link_handlers") or []):
            enrolled.append(layout.stem)
    except (OSError, ValueError):
        pass
print("Currently enrolled layouts: " + (", ".join(enrolled) or "none recorded yet"))
PY
fi
