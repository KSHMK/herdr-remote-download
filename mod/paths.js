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

function withoutPunctuation(path) {
  if (path === "." || path === "/." || path === "\\." || /(?:^|[\\/])\.\.$/.test(path)) return path;
  return /[.;]$/.test(path) && path.length > 1 ? path.slice(0, -1) : path;
}

function addSpellings(path, candidates) {
  function add(stem) {
    const bare = withoutPunctuation(stem);
    const clean = bare.replace(coordinate, "") || bare;
    candidates.add(stem);
    candidates.add(bare);
    candidates.add(clean);
    return clean;
  }

  const cleanPath = add(path);
  const bare = withoutPunctuation(path);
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
  const image = !folder && /\.(?:png|jpe?g|webp|gif|bmp|tiff?|ico|svg)$/i.test(display);
  return { title, folder, image };
}

export function isImagePath(path) {
  if (!path) return false;
  if (!/^file:/i.test(path)) return linkInfo(path).image;
  try {
    const paths = resolvePath(path);
    return linkInfo(paths[0], paths).image;
  } catch { return false; }
}

const maxCandidates = 24;
const wrapDepth = 3;
const rightMargin = 4;
const leftGutter = /^[\s│┃>|]+/;

// Blank cells have empty text. A TUI can also print real spaces and a frame at the margin.
function rowEnd(text) {
  return text.trimEnd().replace(/[│┃|]$/, "").trimEnd().replace(/[)\]},"'`”’]+$/, "").trimEnd();
}

function rowBody(text) {
  return rowEnd(text.replace(leftGutter, ""));
}

function continuation(body) {
  if (/^(?:[•*›❯▸-]|\d+[.)])(?:\s|$)|^[─━]{3}/.test(body)) return "";
  return rowEnd(body.match(/^\S+/)?.[0] || "").replace(/[:;]+$/, "");
}

export function terminalRow({ cells, wrapped }) {
  // Herdr omits wide spacers and gives unprinted cells empty text.
  const text = cells.map(cell => cell.text || " ").join("");
  const visible = text.trimEnd();
  const border = /[│┃|]$/.test(visible) ? visible.length - 1 : -1;
  const contentEnd = border < 0 ? visible.length : visible.slice(0, border).trimEnd().length;
  const tokenStart = text.match(leftGutter)?.[0].length || 0;
  const token = continuation(rowBody(text));
  const firstPart = token.match(/^-?[^-]*-?/)[0];
  let width = 0, endColumn = 0, borderColumn = null, breakWidth = 0, offset = 0;
  for (const cell of cells) {
    const columns = cell.wide ? 2 : 1;
    if (offset === border) borderColumn = width;
    if (offset < contentEnd) endColumn += columns;
    if (offset >= tokenStart && offset < tokenStart + firstPart.length) breakWidth += columns;
    width += columns;
    offset += cell.text.length || 1;
  }
  return { text, wrapped, width, endColumn, borderColumn, breakWidth };
}

function wrapsBetween(upper, lower) {
  if (!lower.breakWidth) return false;
  if (upper.wrapped) return !/\s$/.test(upper.text) && !leftGutter.test(lower.text);
  const available = upper.borderColumn ?? upper.width - rightMargin;
  return upper.endColumn + lower.breakWidth + 1 > available;
}

function clearJoin(prefix, token, wrapped) {
  return wrapped || /[/_-]$/.test(prefix) || token.includes("/")
    || (!/\.[^./]+$/.test(prefix.split("/").pop()) && /\.[\w-]+/.test((prefix + token).split("/").pop()));
}

// Return prefixes nearest first. A bare middle fragment is usable only once we reach a path.
function preceding(rows, index) {
  const heads = [""];
  let head = "";
  for (let i = index - 1; i >= Math.max(0, index - wrapDepth); i--) {
    if (!wrapsBetween(rows[i], rows[i + 1])) break;
    const body = rowBody(rows[i].text);
    const word = (body.match(/\S+$/)?.[0] || "").replace(/^[(\[{"'`]+/, "");
    if (!word || /^[─━]+$/.test(word)) break;
    head = word + head;
    if (word.includes("/")) heads.push(head);
    if (continuation(body) !== body || body !== word) break;
  }
  return heads;
}

function following(rows, index, fragment) {
  const tails = [{ suffix: "", clear: true }];
  let suffix = "", clear = true;
  for (let i = index + 1; i < rows.length && i <= index + wrapDepth; i++) {
    if (!wrapsBetween(rows[i - 1], rows[i])) break;
    const body = rowBody(rows[i].text);
    const token = continuation(body);
    clear = clear && clearJoin(fragment + suffix, token, rows[i - 1].wrapped);
    suffix += token;
    tails.push({ suffix, clear });
    if (token !== body) break;
  }
  return tails;
}

function wrapsAt(rows, i, fragment, lastWord) {
  const end = rowEnd(rows[i].text);
  const start = rowBody(rows[i].text);
  const before = end.length - fragment.length;
  // A rooted link can include spaces. Its last word may occupy a whole indented row.
  const atEnd = start === lastWord || (end.endsWith(fragment) && (before === 0 || !/[\w./~-]/.test(end[before - 1])));
  // Herdr can start the second link just after a leading hyphen.
  const first = start.startsWith("-" + fragment) ? "-" + fragment : fragment;
  const atStart = start.startsWith(first) && (!start[first.length] || /[\s)\]},:;"'`”’]/.test(start[first.length]));
  if (!atEnd && !atStart) return [];
  const heads = atStart ? preceding(rows, i) : [""];
  const tails = atEnd ? following(rows, i, fragment) : [{ suffix: "", clear: true }];
  const options = [];
  for (const head of heads) {
    for (const { suffix, clear } of tails) {
      if (!head && !suffix) continue;
      const part = head ? first : fragment;
      options.push({ spelling: head + part + suffix,
        clear: clear && (!head || clearJoin(head, part, rows[i - 1].wrapped)) });
    }
  }
  return options.sort((a, b) => b.spelling.length - a.spelling.length);
}

export function resolveClick(raw, cwd, rows = []) {
  const plain = resolvePath(raw, cwd);
  const original = linkInfo(plain[0], plain);
  let preferred;
  let hasFolder = original.folder, hasFile = !original.folder && !/[-_]$/.test(raw);
  const joined = new Set();
  const literal = new Set(plain);
  const limit = maxCandidates - Math.min(plain.length, maxCandidates - 1);
  const fragment = rowEnd(raw);
  const rooted = /^(?:\/|\.{1,2}\/|~\/|\$[A-Za-z_]\w*\/)/.test(fragment);
  const lastWord = rooted ? /\s+(\S+)$/.exec(fragment)?.[1] : undefined;
  if (fragment && !/^file:/i.test(raw)) {
    for (let i = rows.length - 1; i >= 0 && joined.size < limit; i--) {
      for (const { spelling, clear } of wrapsAt(rows, i, fragment, lastWord)) {
        let paths;
        try { paths = resolvePath(spelling, cwd); }
        catch { continue; } // An invalid guess must not discard the clicked path.
        if (clear) {
          const info = linkInfo(paths[0], paths);
          if (!preferred) preferred = info;
          if (info.folder) hasFolder = true;
          else if (!/[-_]$/.test(spelling)) hasFile = true;
        }
        for (const path of paths) {
          if (!literal.has(path) && joined.size < limit) joined.add(path);
        }
        if (joined.size === limit) break;
      }
    }
  }
  const presentation = preferred ? { ...preferred, ambiguous: hasFile && hasFolder } : original;
  const remaining = maxCandidates - joined.size;
  // Long prose can fill the entire budget. Keep the literal and the shortest path fallbacks.
  const fallback = plain.length <= remaining ? plain : [plain[0], ...plain.slice(1 - remaining)];
  return { paths: [...joined, ...fallback], presentation, literalPath: plain[0] };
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
