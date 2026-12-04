import { expect, test, mock } from "bun:test";
import { fileTitle, resolvePath, sourceFolder } from "../mod/paths.js";

let host;
const names = ["checking", "props", "openOverlay", "closeOverlay", "pickFolder", "notify", "window", "appHome",
  "exec", "spaces", "focused", "panes", "machines", "run", "settings", "theme"];
mock.module("herdr", () => Object.fromEntries(names.map(name => [name, (...args) => host[name](...args)])));

test("resolve absolute, relative and home paths on the source machine", () => {
  expect(resolvePath("/a/../b", "/work")).toEqual(["/a/../b"]);
  expect(resolvePath("a b", "/work/")).toEqual(["/work/a b"]);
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
  mock.module("gpui-kit", () => ({ View: class {}, div() {} }));
  mock.module("gpui-base", () => ({ h_flex() {}, v_flex() {}, Editor: {}, EditorState: {}, Input: {}, InputState: {} }));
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
