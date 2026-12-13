# Herdr Remote Download

When a remote command prints the path to a report, Cmd-click it in Herdr (Ctrl-click on Windows or Linux) to open the report on your desktop or save a local copy.

![Remote file click popup in Herdr showing Open locally, Save to folder, and Copy remote path](preview.png)

## What you see

A compact popup opens at the pointer. The filename appears in muted text above **Open locally**, **Save to folder…** and **Copy remote path**. Long names shorten in the middle so the extension stays visible. A directory link such as `/srv/project/out/fab/에` offers **Browse folder** and **Copy remote path**.

For an image, **Preview in Herdr** opens a draggable viewer. Choose **Refresh** to see a regenerated plot. The palette’s path dialog offers **Preview** for pasted image paths.

The **Remote Files Browser** opens beside the focused terminal and follows its folder. File rows and the preview header both offer Open and Save. UTF-8 text up to 256 KiB opens in a read-only preview. Images appear inline with a **Pop out** button. Other files show a size card.

## How it behaves

Herdr may underline only the first line of a wrapped path. Clicking joins nearby path fragments, including indented lines in Codex. If the first line names a folder and the continuation names a file, **Browse folder** shows the folder containing the resolved file. Open, Save and Copy use the file itself.

Open locally fetches a fresh copy into a cache keyed by machine and path. A PDF opens in the desktop viewer. Executables and unknown formats are revealed in the file manager. Save to folder opens the native folder picker and adds a number if the filename is taken. Copy remote path puts the resolved path on the clipboard. A literal `계획서에` wins if it exists. Otherwise the mod tries `계획서`. Escape or a click outside dismisses the popup.

Each download gets a small floating window showing the action and filename. You can return to the terminal while it runs. A notification gives the local path on success or the error on failure. To paste a path instead of clicking one, choose **Download or open a remote file…** in the palette.

## Built from

`mod.json` registers the terminal link handler and palette entries. `link.js` passes local links to Herdr and opens the remote popup with `openOverlay`. `main.js` renders the popup, path dialog, browser, image viewer and transfer window. The transfer uses `pickFolder` for saves and `notify` for the result.

The mod calls a Python helper through `herdr.exec`. The helper reads the remote file through `hc exec` in chunks of up to 2 MiB, writes a temporary file in the destination folder, then publishes the completed copy.

Herdr’s `image()` displays PNG, JPEG, WebP, GIF, BMP, TIFF, ICO and SVG files up to 16 MiB. The helper caches up to 20 previews in `data/remote-download/` under the app home and prunes older files automatically.

## Watch out

Herdr’s `LinkClick` gives no row or column, so when the same path appears more than once, the mod tries the bottom-most match first.

Install on the computer running the Herdr window. Use `install.ps1` on Windows or `./install.sh --copy` on macOS and Linux. The client needs Python 3.8+ and `hc` or `herdr-core` in the selected runtime, including the selected distro when using WSL. The remote core machine needs a POSIX shell, `dd` and GNU or BSD `stat`. [Installation commands](AGENTS.md)

Herdr auto-enrolls new link handlers on personal layouts. For a shipped layout, choose **Duplicate layout** once and check that the copy’s root `link_handlers` array contains `"remote-download"`. An SSH session started inside a local pane still uses local link handling. Switching layouts closes floating transfer windows.

## Done when

- Clicking a PDF path in a remote pane opens the popup, and **Open locally** displays the PDF on the client.
- Saving `report.pdf` twice to an empty folder leaves the first copy intact and creates `report (1).pdf`. Each notification names the copy just saved.
- A plot opens inline, pops out and updates on **Refresh** after regeneration.
- In the browser, a small text file shows its contents and an archive shows its size. Both can be saved from the preview.
