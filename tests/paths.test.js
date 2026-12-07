import { expect, test, mock } from "bun:test";
import { fileTitle, linkInfo, resolvePath, sourceFolder } from "../mod/paths.js";

let host;
const names = ["checking", "props", "openOverlay", "closeOverlay", "pickFolder", "notify", "window", "appHome",
  "exec", "spaces", "focused", "panes", "machines", "run", "settings", "theme"];
mock.module("herdr", () => Object.fromEntries(names.map(name => [name, (...args) => host[name](...args)])));

mock.module("gpui-kit", () => ({ View: class {}, div() {} }));
mock.module("gpui-base", () => ({ h_flex() {}, v_flex() {}, Editor: {}, EditorState: {}, Input: {}, InputState: {} }));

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
    expect(linkInfo(paths[0], paths)).toEqual({ title, folder });
  }
  expect(linkInfo(root + "fab/.", [root + "fab/."])).toEqual({ title: "fab/", folder: true });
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
    expect(linkInfo(paths[0], paths)).toEqual({ title, folder: isFolder });
  }
  for (const [prefix, anchored] of [["./", "/work/./"], ["~/", "~/"], ["$HOME/", "~/"], ["$PWD/", "/work/"]]) {
    const paths = resolvePath(prefix + "fab/에 저장했습니다", "/work");
    expect(paths).toEqual(["fab/에 저장했습니다", "fab/에", "fab/"].map(p => anchored + p));
    expect(linkInfo(paths[0], paths)).toEqual({ title: "fab/", folder: true });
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
  host = { openOverlay: spec => overlays.push(spec) };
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
  host = {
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
  host = {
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
