import { expect, test } from "bun:test";
import { runtime } from "./mod-host.js";
import { gridRow } from "./terminal-rows.js";
import { fileTitle, isImagePath, linkInfo, resolveClick, resolvePath, sourceFolder, terminalRow } from "../mod/paths.js";

test("resolve absolute, relative and home paths on the source machine", () => {
  expect(resolvePath("/a/../b", "/work")).toEqual(["/a/../b"]);
  expect(resolvePath("a b", "/work/")).toEqual(["/work/a b", "/work/a"]);
  expect(resolvePath("~/notes.txt", "/work")).toEqual(["~/notes.txt"]);
  expect(resolvePath("-rf", null)).toEqual(["~/-rf"]);
  expect(resolvePath("file://localhost/a%20b%23x", "~")).toEqual(["/a b#x"]);
  expect(resolvePath("file://build/a%3A12", "/", "build")).toEqual(["/a:12"]);
  expect(resolvePath("file:///C:/Work/a%20b", "~")).toEqual(["C:/Work/a b"]);
  expect(resolvePath("file://build.example.test/file", "/")).toEqual(["/file"]);
  expect(() => resolvePath("file:///bad%00name", "/")).toThrow();
});

test("prefer literal names and only offer a coordinate fallback for valid suffixes", () => {
  for (const s of [":8", ":8:3", ":5-12", "#L5", "#L5-12", "#L5-L12"]) {
    expect(resolvePath("dir/a" + s, "/src")).toEqual(["/src/dir/a" + s, "/src/dir/a"]);
  }
  for (const s of ["draft:a", ":0", "#L0", "#anchor"]) {
    expect(resolvePath("a" + s, "/src")).toEqual(["/src/a" + s]);
  }
});

test("try the literal link, then remove one sentence period before line coordinates", () => {
  expect(resolvePath("./out/report.pdf.", "/app")).toEqual(["/app/./out/report.pdf.", "/app/./out/report.pdf"]);
  for (const suffix of [":12:5", "#L5-12", "#L5-L12"]) {
    const base = "/srv/main.rs";
    expect(resolvePath(base + suffix + ".", null)).toEqual([base + suffix + ".", base + suffix, base]);
  }
  expect(resolvePath("a..", "/work")).toEqual(["/work/a..", "/work/a."]);
  expect(resolvePath("file:///literal%2E", "/work")).toEqual(["/literal."]);
});

test("Korean prose preserves the literal spelling before punctuation, endings and coordinates", () => {
  const cases = [
    ["docs/design/prototype-plan.md에", "docs/design/prototype-plan.md"],
    ["docs/design/prototype-plan.md에서", "docs/design/prototype-plan.md"],
    ["docs/design/prototype-plan.md입니다.", "docs/design/prototype-plan.md입니다", "docs/design/prototype-plan.md"],
    ["src/main.rs:12:5에", "src/main.rs:12:5", "src/main.rs"],
    ["src/main.rs:5-12에서", "src/main.rs:5-12", "src/main.rs"],
    ["src/main.rs#L5-12에서", "src/main.rs#L5-12", "src/main.rs"],
    ["report.pdf.에서", "report.pdf.", "report.pdf"],
    ["hardware/out/fab/에", "hardware/out/fab/"],
    ["hardware/out/fab에", "hardware/out/fab"],
    ["Makefile은", "Makefile"], ["docs/foo에", "docs/foo"],
    ["data-붙임말", "data-"], ["release9첨부", "release9"],
    ["docs/계획서.md"], ["docs/.."], ["docs/.", "docs/"],
  ];
  for (const spellings of cases) {
    expect(resolvePath(spellings[0], "/work")).toEqual(spellings.map(p => "/work/" + p));
  }
  expect(resolvePath("file:///doc.md%EC%97%90", "/work")).toEqual(["/doc.md에"]);
});

test("Korean basename stems stay in the filename and longer particle matches win", () => {
  const examples = [["계획서", "에"], ["보고서", "를"], ["결과물", "로"], ["안내문", "에서"], ["문서", "입니다"]];
  const endings = ["에서부터", "에서는", "에서도", "으로는", "으로도", "에서", "으로", "까지", "부터", "입니다",
    "이라서", "에", "은", "는", "이", "가", "을", "를", "로", "의", "와", "과", "도", "만"];
  const shorterMatches = { "에서부터": "에서", "에서는": "에서", "에서도": "에서",
    "으로는": "으로", "으로도": "으로", "으로": "으" };
  for (const [stem, ending] of [...examples, ...endings.map(e => ["문서", e])]) {
    const raw = "docs/" + stem + ending;
    const candidates = resolvePath(raw, "/work");
    const expected = ["/work/" + raw, "/work/docs/" + stem];
    if (shorterMatches[ending]) expected.push("/work/docs/" + stem + shorterMatches[ending]);
    expect(candidates).toEqual(expected);
    expect(fileTitle(raw)).toBe(stem);
  }
  expect(resolvePath("안내문에서부터", "/work")).toEqual(["/work/안내문에서부터", "/work/안내문", "/work/안내문에서"]);
  expect(resolvePath("문서입니다.", "/work")).toEqual(["/work/문서입니다.", "/work/문서입니다", "/work/문서"]);
  expect(resolvePath("에", "/work")).toEqual(["/work/에"]);
});

test("Hangul and mixed basenames keep filename fallbacks in order", () => {
  const root = "/srv/reports/";
  for (const [name, alternatives, title, folder] of [
    ["보고서", [], "보고서", false],
    ["보고서를", ["보고서"], "보고서", false],
    ["API문서를", ["API문서", "API"], "API문서", false],
    ["2024년보고서를", ["2024년보고서", "2024"], "2024년보고서", false],
    ["fab/에", ["fab/"], "fab/", true],
    ["fab/에서는", ["fab/"], "fab/", true],
    ["fab/.", ["fab/"], "fab/", true],
    ["main.rs:12에", ["main.rs:12", "main.rs"], "main.rs", false],
  ]) {
    const raw = root + name;
    const paths = resolvePath(raw, null);
    expect(paths).toEqual([raw, ...alternatives.map(p => root + p)]);
    expect(linkInfo(paths[0], paths)).toEqual({ image: false, title, folder });
  }
  expect(linkInfo(root + "fab/.", [root + "fab/."])).toEqual({ image: false, title: "fab/", folder: true });
  for (const raw of [".", "/.", "..", "/.."]) {
    expect(resolvePath(raw, "/work")).toEqual([raw.startsWith("/") ? raw : "/work/" + raw]);
    expect(fileTitle(raw)).toBe(raw.split("/").pop());
  }
});

test("rooted link spans try whole spellings before successively shorter whitespace prefixes", () => {
  const file = "/work/docs/design/prototype-plan.md", folder = "/work/hardware/out/fab/";
  const spaced = "/work/my report.pdf", coord = "/work/my file.rs:12:5";
  for (const [expected, title, isFolder] of [
    [[file + "에 정리했습니다.", file + "에 정리했습니다", file + "에", file], "prototype-plan.md", false],
    [[folder + "에 저장했고 확인이 필요합니다", folder + "에 저장했고 확인이", folder + "에 저장했고 확인",
      folder + "에 저장했고", folder + "에", folder], "fab/", true],
    [[spaced, "/work/my"], "my report.pdf", false],
    [["/work/draft에 setup.exe", "/work/draft에", "/work/draft"], "draft에 setup.exe", false],
    [[spaced + "에 정리했습니다.", spaced + "에 정리했습니다", spaced + "에", spaced, "/work/my"], "my report.pdf", false],
    [[coord + "에\t정리했습니다.", coord + "에\t정리했습니다", coord + "에", coord, "/work/my file.rs", "/work/my"], "my file.rs", false],
    [["/work/a  b", "/work/a ", "/work/a"], "a  b", false],
  ]) {
    const paths = resolvePath(expected[0], null);
    expect(paths).toEqual(expected);
    expect(linkInfo(paths[0], paths)).toEqual({ image: false, title, folder: isFolder });
  }
  for (const [prefix, anchored] of [["./", "/work/./"], ["~/", "~/"], ["$HOME/", "~/"], ["$PWD/", "/work/"]]) {
    const paths = resolvePath(prefix + "fab/에 저장했습니다", "/work");
    expect(paths).toEqual(["fab/에 저장했습니다", "fab/에", "fab/"].map(p => anchored + p));
    expect(linkInfo(paths[0], paths)).toEqual({ image: false, title: "fab/", folder: true });
  }
  const exact = resolvePath("file:///work/my%20report.pdf%EC%97%90", null);
  expect(exact).toEqual([spaced + "에"]);
  expect(fileTitle(exact[0], exact)).toBe("my report.pdf에");
});

test("popup titles keep a folder slash, clean suffixes and preserve exact URI names", () => {
  for (const [raw, title] of [
    ["docs/design/prototype-plan.md에", "prototype-plan.md"], ["hardware/out/fab/에", "fab/"],
    ["hardware/out/fab/", "fab/"], ["/", "/"], ["DESIGN.md.", "DESIGN.md"], ["src/main.rs:12:5에", "main.rs"],
    ["docs/계획서.md", "계획서.md"], ["docs/계획서", "계획서"], ["docs/보고서를", "보고서"],
    ["chart\u202e.txt에서", "chart.txt"],
  ]) expect(fileTitle(raw)).toBe(title);
  const exact = resolvePath("file:///dir/%EC%97%90", "/work");
  expect(fileTitle(exact[0], exact)).toBe("에");
  expect(fileTitle("q".repeat(50) + ".pdf에서")).toBe("q".repeat(13) + "…" + "q".repeat(14) + ".pdf");
});

test("HOME stays remote and PWD uses the clicked terminal's directory", () => {
  expect(resolvePath("$HOME/x", "/srv")).toEqual(["~/x"]);
  expect(resolvePath("$PWD/a.", "/srv/")).toEqual(["/srv/a.", "/srv/a"]);
  expect(resolvePath("$PWD", "/srv")).toEqual(["/srv"]);
  expect(resolvePath("$HOMES/x", "/srv")).toEqual(["/srv/$HOMES/x"]);
  expect(() => resolvePath("$PWD/x", null)).toThrow("working directory");
});

test("middle truncation keeps the end of the filename and removes directional overrides", () => {
  expect(fileTitle("/srv/notes..txt")).toBe("notes..txt");
  const name = "📄".repeat(42) + ".report.pdf.exe";
  expect(fileTitle("C:\\work\\" + name)).toBe("📄".repeat(13) + "…" + "📄".repeat(3) + ".report.pdf.exe");
  expect(fileTitle("chart\u202e.pdf.exe")).toBe("chart.pdf.exe");
});

test("a browser split follows the originating pane, including multi-pane remote tabs", () => {
  const space = { machine: "work", folder: "/space" };
  const panes = [{ tab: "t", pane: "first", terminal: "work/t1", cwd: "/wrong" },
    { tab: "t", pane: "source", terminal: "work/t2", cwd: "/focused" },
    { tab: "t", pane: "new", mod: "remote-download" }, { tab: "t", pane: "last", cwd: "/other" }];
  expect(sourceFolder({ pane: "new" }, space, panes, true)).toEqual({ machine: "work", cwd: "/focused", pane: "source" });
  expect(sourceFolder({ pane: "source", terminal: "t2", cwd: "/local" }, space, panes)).toEqual({ machine: null, cwd: "/local", pane: "source" });
  expect(sourceFolder({ pane: null, terminal: "other/t3", cwd: "/else" }, space, panes)).toEqual({ machine: "other", cwd: "/else", pane: null });
});

test("a remote click synchronously opens one pointer popup; local clicks pass", async () => {
  const overlays = [];
  runtime.host = { openOverlay: spec => overlays.push(spec) };
  const { handleLink } = await import("../mod/link.js");
  const link = { kind: "file", raw: "./photo.png:7", path: null };
  expect(handleLink({ link, source: { machine: null } })).toBe("pass");
  expect(overlays).toHaveLength(0);
  expect(handleLink({ link, source: { machine: "work", cwd: "/repo" } })).toBe("handled");
  expect(overlays[0]).toMatchObject({ kind: "popup", at: "pointer", mod: "remote-download",
    props: { machine: "work", paths: ["/repo/./photo.png:7", "/repo/./photo.png"] } });
});

test("dismissed launchers leave independently owned transfers to report success, failure, or picker cancellation", async () => {
  let current, folder;
  const open = [], closed = [], notices = [], reads = [];
  runtime.host = {
    checking: () => false, props: () => current, openOverlay: spec => open.push(spec),
    closeOverlay: id => closed.push(id), pickFolder: async () => folder, notify: n => notices.push(n),
    window: () => ({ platform: "macos" }), appHome: () => "/test",
    exec: (_cmd, args) => new Promise((resolve, reject) => reads.push({ req: JSON.parse(args[1]), resolve, reject })),
    spaces: () => [], focused: () => null, panes: () => [], machines: () => [], run() {}, settings() {}
  };
  const { default: View } = await import("../mod/main.js");
  function begin(mode, action, name) {
    current = { overlay: mode + name };
    const origin = new View();
    origin.mode = mode; origin.machine = "work"; origin.cwd = "/work";
    origin.input = { value: () => name, release() {} };
    origin.transfer(action, mode === "dialog" ? null : ["/work/" + name], {}); // The origin has no spawn context.
    const spec = open.at(-1), id = "transfer-" + open.length;
    expect(spec).toMatchObject({ kind: "window", props: { mode: "transfer", action, machine: "work", paths: ["/work/" + name] } });
    expect(spec.key).toBeUndefined();
    if (mode !== "browser") expect(closed).toContain(current.overlay);
    else expect(closed).not.toContain(current.overlay);
    origin.close();
    current = { ...spec.props, overlay: id };
    const owner = new View();
    let finished;
    owner.init(null, { spawn: fn => { finished = fn(); } });
    return { id, finished };
  }
  folder = "/dest";
  const a = begin("link", "save", "a.pdf");
  const b = begin("dialog", "open", "b.sh");
  await Promise.resolve();
  expect(closed).not.toContain(a.id);
  expect(closed).not.toContain(b.id);
  const save = reads.find(r => r.req.action === "save");
  expect(save.req.folder).toBe(folder);
  reads.find(r => r.req.action === "open").resolve({ code: 0, stdout: JSON.stringify({ path: "/cache/b.sh", revealed: true }) });
  await b.finished;
  expect(notices.at(-1)).toMatchObject({ title: "Shown in folder", body: "/cache/b.sh", level: "success" });
  expect(closed.at(-1)).toBe(b.id);
  save.resolve({ code: 0, stdout: JSON.stringify({ path: "/dest/a (1).pdf" }) });
  await a.finished;
  expect(notices.at(-1)).toMatchObject({ title: "File saved", body: "/dest/a (1).pdf" });
  expect(closed.at(-1)).toBe(a.id);
  const c = begin("browser", "open", "missing");
  reads.at(-1).reject(Error("Missing file"));
  await c.finished;
  expect(notices.at(-1)).toMatchObject({ title: "Could not open file", body: "Error: Missing file", level: "error" });
  expect(closed.at(-1)).toBe(c.id);
  folder = null;
  const d = begin("link", "save", "cancelled.txt");
  await d.finished;
  expect(closed.at(-1)).toBe(d.id);
  expect(reads.length).toBe(3);
  expect(notices.length).toBe(3);
});

test("Browse folder splits the clicked pane or opens a tab and pins the explicit remote target", async () => {
  const { default: View } = await import("../mod/main.js");
  const { handleLink } = await import("../mod/link.js");
  let current, command, listing, finished;
  const closed = [], visible = [{ pane: "clicked" }, { pane: "focused", cwd: "/other" }];
  const paths = ["/project/hardware/out/fab/에", "/project/hardware/out/fab/"];
  runtime.host = {
    checking: () => false, props: () => current,
    openOverlay: spec => { current = { ...spec.props, overlay: "popup" }; },
    closeOverlay: id => closed.push(id), run: (name, args) => { command = { name, args }; },
    spaces: () => [], focused: () => ({ pane: "focused", cwd: "/other", terminal: "other/t" }), panes: () => visible,
    window: () => ({ platform: "macos" }), appHome: () => "/test",
    exec: async (_cmd, args) => {
      listing = JSON.parse(args[1]);
      return { code: 0, stdout: JSON.stringify({ path: paths[1], entries: [{ name: "board.pdf", dir: false }] }) };
    },
  };
  const cx = { focus_handle: () => ({ focus() {} }), notify() {}, spawn(fn) { finished = fn(cx); } };
  for (const pane of ["clicked", "gone", null]) {
    handleLink({ link: { kind: "file", raw: "hardware/out/fab/에" }, source: { pane, machine: "work", cwd: "/project" } });
    const popup = new View();
    popup.init(null, cx);
    popup.browseFolder();
    expect(command.name).toBe(pane === "clicked" ? "pane.split" : "tab.new");
    if (pane === "clicked") expect(command.args).toMatchObject({ pane, direction: "right" });
    expect(command.args.props).toMatchObject({ mode: "browser", machine: "work", paths });
    expect(closed.at(-1)).toBe("popup");
    current = command.args.props;
    const browser = new View();
    browser.init(null, cx);
    await finished;
    expect(listing).toMatchObject({ action: "list", machine: "work", paths });
    expect(browser.cwd).toBe(paths[1]);
    expect(browser.rows).toEqual([{ name: "board.pdf", dir: false }]);
    expect(browser.sourcePane).toBeFalsy();
  }
});

function clickRows(raw, ...rows) {
  return resolveClick(raw, "/work", rows.map(row => terminalRow(typeof row === "string" ? gridRow(row) : row)));
}

test("indented hard wraps resolve from either line and keep the clicked spelling last", () => {
  const head = "/Users/alpega/Desktop/etc/herdr-remote-", tail = "download/mod/paths.js";
  const rows = ["  • Updated the generated handler in " + head, "    " + tail + " and ran tests."];
  for (const [raw, fallback] of [[head, head], [tail, "/work/" + tail]]) {
    const click = clickRows(raw, ...rows);
    expect(click.paths).toEqual([head + tail, fallback]);
    expect(click.presentation).toMatchObject({ title: "paths.js", folder: false });
  }
  const korean = clickRows(head, rows[0], "    download/mod/paths.js에 있습니다.");
  expect(korean.paths).toEqual([head + tail + "에", head + tail, head]);
  expect(korean.presentation.title).toBe("paths.js");
});

test("a slash-separated continuation wraps as one word in a 68-column Codex pane", () => {
  const head = "/Users/alpega/Desktop/etc/herdr-remote-", tail = "download/mod/paths.js";
  const rows = [gridRow("  • Updated " + head, 68), gridRow("    " + tail + " and ran tests.", 68)];
  for (const [raw, fallback] of [[head, head], [tail, "/work/" + tail]]) {
    const click = clickRows(raw, ...rows);
    expect(click.paths).toEqual([head + tail, fallback]);
    expect(click.presentation.title).toBe("paths.js");
  }
});

test("semicolon fallback keeps literal names and coordinates in order", () => {
  expect(resolvePath("mod/paths.js;", "/src")).toEqual(["/src/mod/paths.js;", "/src/mod/paths.js"]);
  expect(resolvePath("/main.rs:12;", "/src")).toEqual(["/main.rs:12;", "/main.rs:12", "/main.rs"]);
  expect(resolvePath("file:///literal%3B", "/src")).toEqual(["/literal;"]);
});

test("a leading hyphen belongs to the wrapped continuation on an 80-column pane", () => {
  const head = "/srv/project/hardware/out/fab/gerber", tail = "-rev2/top.gbr";
  const rows = [gridRow("  • Build output for this revision: " + head), gridRow("    " + tail)];
  expect(terminalRow(rows[0]).endColumn).toBe(72);
  expect(terminalRow(rows[1]).breakWidth).toBe(tail.length);
  expect(clickRows(head, ...rows).paths).toEqual([head + tail, head]);
  const clicked = "rev2/top.gbr";
  expect(clickRows(clicked, ...rows).paths).toEqual([head + tail, "/work/" + clicked]);
  expect(clickRows(clicked, rows[0], "    --" + clicked).paths).toEqual(["/work/" + clicked]);
  expect(clickRows(clicked, rows[0], "    -" + clicked + "x").paths).toEqual(["/work/" + clicked]);
});

test("both click directions handle the punctuation Herdr includes or omits", () => {
  const head = "/Users/alpega/Desktop/etc/herdr-remote-", tail = "download/mod/paths.js";
  const top = gridRow("  • Updated the generated handler in " + head);
  const joined = head + tail, local = "/work/" + tail;
  for (const delimiter of [":", "”", "’"]) {
    const bottom = gridRow("    " + tail + delimiter + " 설명");
    expect(clickRows(tail, top, bottom).paths).toEqual([joined, local]);
    expect(clickRows(head, top, bottom).paths).toEqual([joined, head]);
  }
  const semicolon = gridRow("    " + tail + "; 설명");
  expect(clickRows(tail + ";", top, semicolon).paths).toEqual([joined + ";", joined, local + ";", local]);
  expect(clickRows(head, top, semicolon).paths).toEqual([joined, head]);
  const diagnostic = gridRow("    " + tail + ":12: error");
  expect(clickRows(head, top, diagnostic).paths).toEqual([joined + ":12", joined, head]);
  expect(clickRows(tail + ":12", top, diagnostic).paths).toEqual([joined + ":12", joined, local + ":12", local]);
  expect(clickRows(tail, top, "    " + tail + "x").paths).toEqual(["/work/" + tail]);
});

test("folder prefixes and incomplete fragments offer actions for their plausible targets", () => {
  const dir = "/srv/project/hardware/out/";
  for (const [raw, tail, title, folder, ambiguous, width] of [
    [dir, "fab/gerber-rev2/", "gerber-rev2/", true, false, 80],
    [dir, "fab/top.gbr", "top.gbr", false, true, 80],
    [dir + "fab-", "rev2/", "fab-rev2/", true, false, 84],
    [dir + "report.pdf", "s/", "report.pdfs/", true, true, 90],
  ]) {
    const click = clickRows(raw, gridRow("  • The build wrote the production Gerber files into " + raw, width), gridRow("    " + tail, width));
    expect(click.paths).toEqual([raw + tail, raw]);
    expect(click.presentation).toEqual({ image: false, title, folder, ambiguous });
  }
});

test("three-line paths support clicks above, below and in the middle", () => {
  const head = "/srv/workspace/fabrication/project-", mid = "release/hardware/export/gerber/out/", tail = "top.gbr";
  const rows = ["  • " + head, "    " + mid, "    " + tail].map(line => gridRow(line, 40));
  expect(clickRows(head, ...rows).paths).toEqual([head + mid + tail, head + mid, head]);
  expect(clickRows(mid, ...rows).paths).toEqual([head + mid + tail, head + mid, "/work/" + mid + tail, "/work/" + mid]);
  expect(clickRows(tail, ...rows).paths).toEqual([head + mid + tail, "/work/" + mid + tail, "/work/" + tail]);
  expect(clickRows(head, ...rows).presentation).toEqual({ image: false, title: "top.gbr", folder: false, ambiguous: true });
  const bare = "release-candidate-board-production-";
  const bareRows = [rows[0], gridRow("    " + bare, 40), gridRow("    version.gbr", 40)];
  expect(clickRows("version.gbr", ...bareRows).paths).toEqual([head + bare + "version.gbr", "/work/version.gbr"]);
  const depth = [rows[0], rows[1], rows[1], rows[1], rows[2]];
  expect(clickRows(head, ...depth).paths).toEqual([head + mid.repeat(3), head + mid.repeat(2), head + mid, head]);
});

test("soft wraps join only contiguous text, in both click directions", () => {
  const raw = "docs/plan.md";
  const top = gridRow("See ".padEnd(80 - raw.length) + raw, 80, true);
  for (const prefix of [" ", "  ", "│ "]) {
    const next = gridRow(prefix + "x and more");
    expect(clickRows(raw, top, next).paths).toEqual(["/work/" + raw]);
    expect(clickRows("x", top, next).paths).toEqual(["/work/x"]);
  }
  for (const clicked of [raw, "x"]) {
    const soft = clickRows(clicked, top, "x and more");
    expect(soft.paths).toEqual(["/work/docs/plan.mdx", "/work/" + clicked]);
    expect(soft.presentation.title).toBe("plan.mdx");
  }
  const spaceAtEnd = gridRow("See ".padEnd(79 - raw.length) + raw + " ", 80, true);
  expect(clickRows(raw, spaceAtEnd, "x and more").paths).toEqual(["/work/" + raw]);
});

test("the inner frame edge, punctuation and spaced rooted names survive row matching", () => {
  const framed = ["│ See `/srv/my report-  │", "┃   file.txt:12:5`),  ┃"];
  expect(clickRows("/srv/my report-  ", ...framed).paths.slice(0, 2))
    .toEqual(["/srv/my report-file.txt:12:5", "/srv/my report-file.txt"]);
  expect(clickRows("/srv/my report-", "    report-  │", "  file.txt").paths)
    .toEqual(["/srv/my report-file.txt", "/srv/my report-", "/srv/my"]);
  expect(clickRows("/srv/my report-", ...framed).presentation.title).toBe("my report-file.txt");
  expect(clickRows("/srv/long", "See /srv/long)  |", "  > name.txt], in this folder").paths)
    .toEqual(["/srv/longname.txt", "/srv/long"]);
  expect(clickRows("/srv/file.", "Please look at /srv/file. │", "  js").presentation.title).toBe("file.js");
  expect(clickRows("/srv/path-", "│ /srv/path- │", "│ file.txt │").presentation.title).toBe("path-file.txt");
});

test("blank rows, lists, dividers and non-boundary matches do not produce joins", () => {
  for (const line of ["   ", "│    │", " • next", " - next", "* next", "› next", "❯ next", "▸ next",
    " 1. next", " 20) next", "│ ───── │", "━━━"]) {
    expect(clickRows("docs/file", "│ See docs/file │", line, "  next.txt").paths).toEqual(["/work/docs/file"]);
  }
  expect(clickRows("docs/file", "│ /other/docs/file │", " next.txt").paths).toEqual(["/work/docs/file"]);
  expect(clickRows("docs/file", "│ See docs/file in this directory │", " next.txt").paths).toEqual(["/work/docs/file"]);
  expect(clickRows("next.txt", "/srv/dir/", "", "   next.txt").paths).toEqual(["/work/next.txt"]);
  expect(clickRows("file:///literal-", "file:///literal-", "name.md").paths).toEqual(["/literal-"]);
});

test("a prose continuation does not replace a complete filename in the popup", () => {
  for (const line of ["next sentence", "설명입니다"]) {
    const click = clickRows("docs/plan.md", "  • See docs/plan.md", "    " + line);
    expect(click.paths).toEqual(["/work/docs/plan.md"]);
    expect(click.presentation).toEqual({ image: false, title: "plan.md", folder: false });
  }
  const click = clickRows("/work/part-", "│ /work/part- │", "  report.md", "  next sentence");
  expect(click.presentation.title).toBe("part-report.md");
});

test("repeated matches prefer the bottom of the viewport and leave room for the original", () => {
  const head = "/out/";
  const rows = n => Array.from({ length: n }, (_, i) => ["  • Open the production hardware build artifacts produced by the CI job in " + head, "    rev" + i + ".pdf found", ""]).flat();
  expect(clickRows(head, ...rows(2), ...rows(1)).paths).toEqual([head + "rev0.pdf", head + "rev1.pdf", head]);
  const click = clickRows(head, ...rows(40));
  expect(click.paths).toEqual([...Array.from({ length: 23 }, (_, i) => head + "rev" + (39 - i) + ".pdf"), head]);
  expect(click.presentation.title).toBe("rev39.pdf");
  const prose = "/out/file.md에" + " word".repeat(40);
  const long = clickRows(prose, gridRow(prose, 220), gridRow("  more words", 220)).paths;
  expect(long).toHaveLength(24);
  expect(long).toContain(prose);
  expect(long.at(-1)).toBe("/out/file.md");
});

test("the link handler reads the clicked viewport, the alternate screen tail, or just the literal", async () => {
  const { handleLink } = await import("../mod/link.js");
  const source = { pane: "clicked", terminal: "remote/t4", machine: "remote", cwd: "/srv" };
  const link = { kind: "file", raw: "/srv/경로/" };
  const page = { total: 300, rows: [
    gridRow("The production build wrote the generated hardware design and reports to /srv/경로/", 84),
    gridRow("  top.gbr", 84)
  ] };
  let popup;
  for (const [pane, expected] of [
    [{ pane: "clicked", scroll: { offset: 91, len: 200 } }, [[163, 128]]],
    [{ pane: "clicked", scroll: { offset: 1, len: 121 } }, [[0, 122]]],
    [{ pane: "clicked", scroll: { offset: 91, len: 120 } }, [[87, 128]]],
    [{ terminal: source.terminal, scroll: { offset: 2, len: 5 } }, [[0, 13]]],
    [{ pane: "clicked", scroll: null }, [[0, 1], [172, 128]]],
    [null, [[0, 1], [172, 128]]],
  ]) {
    const reads = [];
    runtime.host = { panes: () => [{ pane: "other", scroll: { offset: 999, len: 28 } }, ...(pane ? [pane] : [])],
      terminalRows: (terminal, from, count) => { expect(terminal).toBe(source.terminal); reads.push([from, count]); return page; },
      openOverlay: spec => { popup = spec; } };
    expect(handleLink({ source, link })).toBe("handled");
    expect(reads).toEqual(expected);
    expect(popup.props.paths).toEqual(["/srv/경로/top.gbr", "/srv/경로/"]);
    expect(popup.height).toBeGreaterThan(152);
    expect(popup.props.presentation).toEqual({ image: false, title: "top.gbr", folder: false, ambiguous: true });
  }
  const commands = [];
  runtime.host.props = () => ({ overlay: "link" });
  runtime.host.panes = () => [{ pane: source.pane }];
  runtime.host.run = (name, args) => commands.push({ name, args });
  runtime.host.closeOverlay = () => {};
  const { default: View } = await import("../mod/main.js");
  const view = Object.assign(new View(), popup.props);
  view.browseFolder();
  expect(commands[0].args.props).toMatchObject({ paths: popup.props.paths, browseFileParent: true });
  for (const unavailable of [() => null, () => { throw Error("no attached view"); }]) {
    runtime.host.terminalRows = unavailable;
    expect(handleLink({ source, link })).toBe("handled");
    expect(popup.props.paths).toEqual([link.raw]);
  }
});

test("short 80-column shell commands and prose leave both clicked spellings alone", () => {
  const folder = "/srv/project/out/";
  for (const [first, raw, second, word] of [
    ["$ ls " + folder, folder, "board.pdf  fab", "board.pdf"],
    ["Outputs are in " + folder, folder, "Next steps: ...", "Next"],
    ["$ cd " + folder, folder, "$ make all", "$"],
    ["See docs/plan.md", "docs/plan.md", "x is the variable", "x"],
  ]) {
    const original = raw === folder ? folder : "/work/docs/plan.md";
    const click = clickRows(raw, first, second);
    expect(click.paths).toEqual([original]);
    expect(click.presentation).toEqual(raw === folder ? { image: false, title: "out/", folder: true } : { image: false, title: "plan.md", folder: false });
    expect(clickRows(word, first, second).paths).toEqual(["/work/" + word]);
  }
});

test("hard wrap fit uses physical cells, the first breakable segment and the exact frame edge", () => {
  const raw = "/out/";
  // 34 double-width syllables + a space + the path occupy 74 columns.
  const line = "가".repeat(34) + " " + raw;
  for (const [tail, joins] of [["x/rest.gbr", true], ["x-long-name.gbr", true], ["x", false], ["결", true]]) {
    const next = "    " + tail;
    const paths = clickRows(raw, line, next).paths;
    expect(paths).toEqual(joins ? [raw + tail, raw] : [raw]);
    expect(clickRows(tail, line, next).paths).toEqual(joins ? [raw + tail, "/work/" + tail] : ["/work/" + tail]);
  }
  // At column 71, "abc-" and a space fit exactly at the 76-column margin.
  const top = "x".repeat(65) + " " + raw;
  for (const [tail, joins] of [["abc/really-long-filename.pdf", true], ["abc-really-long-filename.pdf", false]]) {
    expect(clickRows(raw, top, "    " + tail).paths).toEqual(joins ? [raw + tail, raw] : [raw]);
    expect(clickRows(tail, top, "    " + tail).paths).toEqual(joins ? [raw + tail, "/work/" + tail] : ["/work/" + tail]);
  }
  for (const [padding, joins] of [[7, true], [8, false]]) {
    const top = "│ 일정 " + raw + " ".repeat(padding) + "┃";
    const rows = [top, "│ 결/next"]; // 결/next occupies seven cells.
    expect(clickRows(raw, ...rows).paths).toEqual(joins ? [raw + "결/next", raw] : [raw]);
  }
  const composed = terminalRow({ cells: [{ text: "e\u0301", wide: false }, { text: "한", wide: true },
    { text: "/", wide: false }, { text: " ", wide: false }, { text: "│", wide: false }, { text: "", wide: false }], wrapped: false });
  expect(composed).toMatchObject({ width: 7, endColumn: 4, borderColumn: 5, breakWidth: 4 });
});

test("a tall viewport includes the last visible wrap and excludes matching rows below it", async () => {
  const { handleLink } = await import("../mod/link.js");
  const source = { pane: "p1", terminal: "remote/t1", machine: "remote", cwd: "/srv" };
  const raw = "/out/", upper = gridRow("  • Open the production hardware build artifacts produced by the CI job in " + raw);
  const history = Array(300).fill(gridRow(""));
  history.splice(289, 4, upper, gridRow("    visible.gbr"), upper, gridRow("    offscreen.gbr"));
  let popup;
  runtime.host = {
    panes: () => [{ pane: "p1", scroll: { offset: 91, len: 200 } }],
    terminalRows: (_id, from, count) => ({ total: history.length, rows: history.slice(from, from + count) }),
    openOverlay: spec => { popup = spec; },
  };
  expect(handleLink({ source, link: { kind: "file", raw } })).toBe("handled");
  expect(popup.props.paths).toEqual(["/out/visible.gbr", "/out/"]);
});

test("image recognition follows the cleaned link, with exact URIs and folder boundaries", () => {
  for (const file of ["chart.PNG", "a.jpg", "a.JPEG", "a.WebP", "a.gif", "a.bmp", "a.TIF", "a.tiff", "a.ico", "a.SVG",
    "plot.png에", "plot.png.", "plot.png:12", "/build/plot.png에 저장했습니다.", "file:///photo%2Epng"]) {
    expect(isImagePath(file)).toBe(true);
    expect(resolveClick(file, "/srv").presentation.image).toBe(true);
  }
  for (const other of ["photo.heic", "photo.avif", "photo.png/", "/out.png/에", "plot.png.txt", "docs", "image.svgz"]) {
    expect(isImagePath(other)).toBe(false);
    expect(resolveClick(other, "/srv").presentation.image).toBe(false);
  }
  const raw = "/out/chart-";
  const wrapped = clickRows(raw, "│ Output " + raw + "  │", "│   final.png에 있습니다.");
  expect(wrapped.presentation).toEqual({ title: "chart-final.png", image: true, folder: false, ambiguous: false });
  expect(wrapped.paths).toEqual(["/out/chart-final.png에", "/out/chart-final.png", raw]);
});

test("popup caps cover folder, file, image and ambiguous image actions", async () => {
  const { handleLink } = await import("../mod/link.js");
  const source = { machine: "work", terminal: "work/t1" };
  for (const [raw, next, height, image] of [["/out/", "", 124, false], ["/one.txt", "", 152, false],
    ["/one.png에", "", 184, true], ["/out/", "top.png", 216, true]]) {
    let popup;
    runtime.host = {
      panes: () => [{ terminal: source.terminal, scroll: { offset: 0, len: 20 } }],
      terminalRows: () => ({ rows: [gridRow("│ " + raw + " │"), gridRow("│ " + next)] }),
      openOverlay: spec => { popup = spec; }
    };
    handleLink({ source, link: { kind: "file", raw } });
    expect(popup.height).toBe(height);
    expect(popup.props.presentation.image).toBe(image);
  }
});
