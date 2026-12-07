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

const endings = ["에서부터", "에서는", "에서도", "으로는", "으로도", "입니다", "이라서",
  "에서", "으로", "까지", "부터", "에", "은", "는", "이", "가", "을", "를", "로", "의", "와", "과", "도", "만"];
const coordinate = /(?::[1-9]\d*(?::[1-9]\d*|-L?[1-9]\d*)?|#L[1-9]\d*(?:-L?[1-9]\d*)?)$/;

function withoutPeriod(path) {
  if (path === "." || path === "/." || path === "\\." || /(?:^|[\\/])\.\.$/.test(path)) return path;
  return path.endsWith(".") ? path.slice(0, -1) : path;
}

function addSpellings(path, candidates) {
  function add(stem) {
    const bare = withoutPeriod(stem);
    const clean = bare.replace(coordinate, "") || bare;
    candidates.add(stem);
    candidates.add(bare);
    candidates.add(clean);
    return clean;
  }

  const cleanPath = add(path);
  const bare = withoutPeriod(path);
  const run = /[가-힣]+$/.exec(bare);
  if (!run) return cleanPath;

  const word = run[0], head = bare.slice(0, run.index);
  if (head.endsWith("/") && endings.includes(word)) return add(head);

  const name = bare.split(/[\\/]/).pop();
  const stems = [];
  for (const ending of endings) {
    if (name.length > ending.length && word.endsWith(ending)) stems.push(bare.slice(0, -ending.length));
  }
  // API문서를 can name API문서 even when API also exists.
  if (/[A-Za-z0-9._:-]$/.test(head)) stems.push(head);
  const [preferred] = stems.map(add);
  return preferred ?? cleanPath;
}

function prosePaths(raw, allowed) {
  const candidates = new Set();
  let preferred = addSpellings(raw, candidates);
  const boundaries = Array.from(raw.matchAll(/\s/g), match => match.index);
  const lastSlash = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\"));
  for (const end of boundaries.reverse()) {
    if (!end) continue;
    const prefix = raw.slice(0, end);
    const clean = addSpellings(prefix, candidates);
    // A marker such as ".md에 " or "/에 " identifies where the prose begins.
    // Spaces inside a parent directory or an unmarked filename keep their spelling.
    if (end <= lastSlash || /(?:[\\/]|\.[A-Za-z0-9]+)$/.test(preferred)) continue;
    if ((clean !== prefix || /[\\/]$/.test(clean)) && (!allowed || allowed.has(clean))) {
      preferred = clean;
    }
  }
  return { candidates: [...candidates], preferred };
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
  return [...new Set(prosePaths(raw).candidates.map(path => anchored(path, cwd)))];
}

export function linkInfo(path, candidates) {
  const { preferred } = prosePaths(path, candidates && new Set(candidates));
  // An exact file URI or a path verified by Herdr has no prose alternatives.
  const folderDot = path.length > 2 && /[\\/]\.$/.test(path);
  const display = !candidates || candidates.includes(preferred) || folderDot ? preferred : path;
  const folder = /[\\/]$/.test(display);
  const leaf = display.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  const name = (leaf + (folder ? "/" : "")).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");
  const chars = Array.from(name);
  const title = chars.length <= 32 ? name : chars.slice(0, 13).join("") + "…" + chars.slice(-18).join("");
  return { title, folder };
}

export function fileTitle(path, candidates) {
  return linkInfo(path, candidates).title;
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
