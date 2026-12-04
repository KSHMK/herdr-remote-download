#!/bin/sh
set -eu
usage() { echo 'Usage: ./install.sh [--link | --copy | --uninstall]' >&2; exit 2; }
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
elif [ -d "$dest" ] && [ -f "$dest/.remote-download-install" ] && [ ! -L "$dest/.remote-download-install" ]; then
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
    HERDR_APP_HOME="$app_home" herdr-app check "$check_dir" || exit 1
else
    echo "herdr-app is not on PATH. Run herdr-app check \"$dest\" when available."
fi
if [ "$owned" = true ]; then mv -- "$dest" "$stage/old"; fi
mv -- "$next" "$dest"
echo "Installed $dest"
ready=0
python_ok=false
run_python() {
    if [ "$python_cmd" = py ]; then py -3 "$@"; else "$python_cmd" "$@"; fi
}
case "$(uname -s 2>/dev/null || :)" in
    MINGW*|MSYS*|CYGWIN*) set -- py python python3; python_choices='py -3, python or python3' ;;
    *) set -- python3; python_choices=python3 ;;
esac
for python_cmd do
    command -v "$python_cmd" >/dev/null 2>&1 || continue
    if version=$(run_python -c 'import sys
if not (3, 8) <= sys.version_info[:2] < (4, 0):
    sys.exit(1)
sys.stdout.write(sys.version.split()[0])'); then
        python_ok=true
        label=$python_cmd
        if [ "$python_cmd" = py ]; then label='py -3'; fi
        echo "OK $label (Python $version)"
        break
    fi
done
if [ "$python_ok" = false ]; then
    echo "MISSING working $python_choices (Python 3.8+ required)"
    ready=3
fi
find_host_core() {
    if [ -f "$app_home/settings.json" ]; then
        if [ "$python_ok" = true ]; then
            configured=$(run_python - "$app_home/settings.json" <<'PY'
import json
import sys
try:
    with open(sys.argv[1], encoding="utf-8-sig") as f:
        settings = json.load(f)
    core = settings.get("core") if isinstance(settings, dict) else None
    if isinstance(core, str) and "\0" not in core:
        sys.stdout.write(core)
except (ValueError, OSError) as err:
    print("Cannot read core setting: " + str(err), file=sys.stderr)
PY
            )
            case "$configured" in '~/'*) configured=$HOME/${configured#\~/} ;; esac
            if [ -f "$configured" ] && [ -x "$configured" ]; then
                printf '%s\n' "$configured"
                return 0
            fi
        else
            echo 'Cannot check settings.json core without Python.' >&2
        fi
    fi
    command -v herdr-core && return 0
    command -v hc && return 0
    if [ "${OS:-}" = Windows_NT ]; then
        set -- "${LOCALAPPDATA:-$HOME/AppData/Local}/Programs/herdr-core" "$HOME/.cargo/bin"
        suffix=.exe
    else
        set -- "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin "$HOME/.local/share/mise/shims" \
            "$HOME/.nix-profile/bin" /run/current-system/sw/bin "$HOME/.cargo/bin" \
            "$HOME/.local/share/herdr-core/current/Contents/MacOS" "$HOME/.local/share/herdr-core/Herdr Core.app/Contents/MacOS"
        suffix=
    fi
    for dir do
        for name in herdr-core hc; do
            candidate=$dir/$name$suffix
            if [ -f "$candidate" ] && [ -x "$candidate" ]; then
                printf '%s\n' "$candidate"
                return 0
            fi
        done
    done
    return 1
}
if core=$(find_host_core); then
    echo "OK hc / herdr-core ($core)"
else
    echo 'Core not located in settings.json, standard install locations, or the current PATH. Verify the core used by the running Herdr client.'
fi
echo 'Personal layouts auto-enroll new link handlers. For a shipped layout, use Duplicate layout once.'
echo 'In the active personal layout, check that the root link_handlers list contains "remote-download".'

if [ ! -d "$app_home/layouts" ]; then
    echo 'Currently enrolled layouts: none recorded yet'
elif [ "$python_ok" = true ]; then
    run_python - "$app_home/layouts" <<'PY'
import json
import sys
from pathlib import Path
enrolled = []
for layout in sorted(Path(sys.argv[1]).glob("*.json")):
    try:
        document = json.loads(layout.read_text(encoding="utf-8"))
        handlers = document.get("link_handlers") if isinstance(document, dict) else None
        if isinstance(handlers, list) and "remote-download" in handlers:
            enrolled.append(layout.stem)
    except (OSError, ValueError):
        print("Could not read layout " + str(layout), file=sys.stderr)
print("Currently enrolled layouts: " + (", ".join(enrolled) or "none recorded yet"))
PY
else
    echo 'Currently enrolled layouts: unknown (Python is required to read layout JSON)'
fi
exit "$ready"
