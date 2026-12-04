// Keep the literal spelling first. A file named report:12 takes precedence over line 12 of report.
function anchored(path, cwd) {
  if (path === "$HOME" || path.startsWith("$HOME/")) return "~" + path.slice(5);
  if (path === "$PWD" || path.startsWith("$PWD/")) {
    if (!cwd) throw Error("The terminal did not report a working directory.");
    return path === "$PWD" ? cwd : cwd.replace(/[\\/]$/, "") + path.slice(4);
  }
  if (/^(?:\/|~(?:\/|$)|[A-Za-z]:[\\/]|\\\\)/.test(path)) return path;
  const base = cwd || "~";
  return base.replace(/[\\/]$/, "") + "/" + path;
}

export function resolvePath(raw, cwd) {
  if (typeof raw !== "string" || !raw.length || raw.includes("\0")) throw Error("Enter a file path.");
  if (/^file:/i.test(raw)) {
    const uri = /^file:(?:\/\/([^/]*))?(\/[^?#]*)(?:[?#].*)?$/i.exec(raw);
    // OSC 8 commonly spells out the host's DNS name, which can differ from the hc alias.
    // The caller always routes the file through the clicked or explicitly selected machine.
    if (!uri) throw Error("Invalid file URI.");
    let path = decodeURIComponent(uri[2]);
    if (path.includes("\0")) throw Error("Invalid file URI.");
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
    return [path];
  }
  const candidates = [raw];
  const bare = raw.endsWith(".") && !raw.endsWith("/.") && raw !== "." && raw !== ".." ? raw.slice(0, -1) : raw;
  if (bare !== raw) candidates.push(bare);
  const suffix = /(?::[1-9]\d*(?::[1-9]\d*|-L?[1-9]\d*)?|#L[1-9]\d*(?:-L?[1-9]\d*)?)$/.exec(bare);
  if (suffix?.index) candidates.push(bare.slice(0, suffix.index));
  return candidates.map(path => anchored(path, cwd));
}

export function fileTitle(path) {
  const name = (path.split(/[\\/]/).pop() || path).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");
  const chars = Array.from(name);
  return chars.length <= 32 ? name : chars.slice(0, 13).join("") + "…" + chars.slice(-18).join("");
}

export function sourceFolder(focus, space, panes, beside = false) {
  let address = focus?.shown || focus?.terminal;
  let pane = panes.find(p => p.pane === focus?.pane);
  let cwd = focus?.cwd || pane?.cwd;
  if (beside && pane?.mod === "remote-download") {
    // A right split inserts the new block immediately after its source in the pane tree.
    const previous = panes[panes.indexOf(pane) - 1];
    if (previous?.tab === pane.tab && previous.terminal) {
      pane = previous;
      address = pane.terminal;
      cwd = pane.cwd;
    }
  }
  const slash = address?.indexOf("/") ?? -1;
  const machine = address ? (slash < 0 ? null : address.slice(0, slash)) : space?.machine || null;
  return { machine, cwd: cwd || space?.folder || "~", pane: address ? (pane?.pane || focus?.pane) : null };
}
