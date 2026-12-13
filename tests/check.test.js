import { expect, test } from "bun:test";
import { gridRow } from "./terminal-rows.js";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { runtime } from "./mod-host.js";
import { pathKey } from "./env.js";

const checker = process.env.HERDR_CHECK_BIN;
test.skipIf(!checker)("native checker renders all modes without starting file or core helpers", () => {
  const root = mkdtempSync(join(tmpdir(), "rd-views-"));
  const dir = join(root, "mods", "remote-download"), bin = join(root, "bin"), marker = join(root, "called");
  mkdirSync(bin); mkdirSync(join(root, "mods"));
  const env = { ...process.env, HERDR_APP_HOME: root, [pathKey]: bin + delimiter + process.env.PATH, RD_MARKER: marker };
  try {
    for (const name of ["python", "python3", "py", "hc"]) {
      if (process.platform === "win32") {
        writeFileSync(join(bin, name + ".cmd"), '@echo off\r\ntype nul > "%RD_MARKER%"\r\nexit /b 9\r\n');
      } else {
        writeFileSync(join(bin, name), '#!/bin/sh\ntouch "$RD_MARKER"\nexit 9\n', { mode: 0o755 });
      }
    }
    cpSync(fileURLToPath(new URL("../mod/", import.meta.url)), dir, { recursive: true });
    const check = (expected, absent = []) => {
      const r = Bun.spawnSync([checker, "check", "--print-spec", dir], { env, timeout: 50000 });
      if (r.exitCode !== 0) throw Error(r.stderr.toString() + r.stdout.toString());
      const spec = r.stdout.toString();
      for (const text of [expected].flat()) expect(spec).toContain(text);
      for (const text of absent) expect(spec).not.toContain(text);
      expect(existsSync(marker)).toBe(false);
    };
    const assets = join(root, "data", "remote-download");
    mkdirSync(assets, { recursive: true });
    writeFileSync(join(assets, "chart.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
    check("Download a remote file");
    renameSync(join(dir, "main.js"), join(dir, "view.js"));
    // Feed terminal cells through the real link handler before rendering its popup props.
    writeFileSync(join(dir, "click-fixture.js"), readFileSync(join(dir, "link.js"), "utf8")
      .replace('from "herdr"', 'from "./screen.js"'));
    writeFileSync(join(dir, "screen.js"), `
      export let popup;
      export function openOverlay(spec) { popup = spec; }
      export function panes() { return [{pane:"source", scroll:{offset:48,len:20}}]; }
      export function terminalRows(id, from, count) {
        if (id !== "build/t1" || from !== 44 || count !== 28) throw Error("wrong viewport");
        return {total:100, rows:${JSON.stringify([gridRow("  • Open the production hardware build artifacts produced by the CI job in /out/"), gridRow("    fab/top.gbr")])}};
      }`);
    const viewer = 'this.mode="image"; this.paths=["/work/chart.png"]; this.machine="build"; ';
    const loaded = 'this.preview={kind:"image",path:"/work/chart.png",assetPath:"data/remote-download/chart.png",width:1,height:1,size:68}';
    const fixtures = [
      [viewer, ["Loading preview…", "chart.png", "Refresh", "Open locally", "Save to folder", "×"]],
      [viewer + loaded, ["data/remote-download/chart.png", "build · 1 × 1 · 68 B", "image-save"]],
      [viewer + 'this.preview={kind:"large",size:20000000,limit:16777216}', ["16 MiB", "19.1 MiB", "image-open"]],
      [viewer + 'this.preview={kind:"binary",size:9}', ["Unable to display this image", "9 B"]],
      [viewer + 'this.preview={kind:"binary",reason:"dimensions",size:68}', ["Image dimensions exceed the in-app preview limit", "image-save"]],
      [viewer + 'this.error="The remote file is missing"', ["The remote file is missing", "Refresh"], ["Loading preview"]],
      ['this.mode="link"; this.paths=resolvePath("/work/chart.png에")', ["Preview in Herdr", "Open locally", "Copy remote path"]],
      ['this.mode="dialog"; this.input=InputState.new({value:"chart.png"})', ["Preview", "Save to folder"]],
      ['this.mode="browser"; this.file="/work/chart.png"; ' + loaded,
        ["data/remote-download/chart.png", "Pop out", "preview-open", "preview-save"], ["Binary file"]],
      ['this.mode="browser"; this.file="/work/chart.png"; this.preview={kind:"large",size:20000000,limit:16777216}',
        ["16 MiB", "preview-open", "preview-save"], ["Pop out"]],
      ['handleLink({link:{kind:"file",raw:"/out/"},source:{pane:"source",terminal:"build/t1",machine:"build"}}); Object.assign(this,popup.props)',
        ["top.gbr", "Open locally", "Save to folder", "Browse folder", "Copy remote path"]],
      ['this.mode="link"; this.paths=["/report.pdf"]', "Copy remote path"],
      ['this.mode="link"; this.paths=["/"+"q".repeat(75)+".pdf.command"]', "qqqqqqqqqqqqq…qqqqqq.pdf.command"],
      ['this.mode="link"; this.paths=["/work/hardware/out/fab/에","/work/hardware/out/fab/"]',
        ["fab/", "Browse folder", "Copy remote path"], ["Open locally", "Save to folder"]],
      ['this.mode="link"; this.paths=["/work/prototype-plan.md에","/work/prototype-plan.md"]',
        ["prototype-plan.md", "Open locally", "Save to folder"], ["Browse folder", "prototype-plan.md에"]],
      ['this.mode="link"; this.paths=resolvePath("/work/hardware/out/fab/에 저장했고 확인이 필요합니다")',
        ["fab/", "Browse folder", "Copy remote path"], ["Open locally", "Save to folder", "저장했고"]],
      ['this.mode="link"; this.paths=resolvePath("/work/hardware/out/fab/.")',
        ["fab/", "Browse folder"], ["Open locally", "Save to folder"]],
      ['this.mode="link"; this.paths=resolvePath("/work/docs/design/prototype-plan.md에 정리했습니다.")',
        ["prototype-plan.md", "Open locally", "Save to folder"], ["Browse folder", "정리했습니다"]],
      ['const target={mode:"browser",machine:"work",paths:["/work/fab/에","/work/fab/"]}; Object.assign(this,target); this.list(target.paths,{notify(){},spawn(){}})',
        ["/work/fab/", "Refresh", "Loading files"]],
      ['this.mode="dialog"; this.input=InputState.new({value:"notes"}); this.machine="work"', "Save to folder"],
      ['this.mode="dialog"; this.input=InputState.new({value:"q".repeat(75)+".pdf.command"})', "qqqqqqqqqqqqq…qqqqqq.pdf.command"],
      ['this.mode="transfer"; this.action="copy"; this.paths=["/report.pdf"]', ["Copying path…", "report.pdf"], ["Opening locally…"]],
      ['this.mode="transfer"; this.action="save"; this.paths=["/report.pdf"]', "Saving to folder"],
      ['this.mode="browser"; this.rows=[]; this.skipped=1', "Skipped filenames outside UTF-8"],
      ['this.mode="browser"; this.rows=[{name:"photo.png",dir:false},{name:"src",dir:true}]', "photo.png"],
      ['this.mode="browser"; this.file="/a.pdf"; this.preview={kind:"binary",size:19}', "Binary file"],
      ['this.mode="browser"; this.file="/big"; this.preview={kind:"large",size:400000}', "256 KiB"],
      ['this.mode="browser"; this.file="/a.txt"; this.editor=EditorState.new({value:"sample",readonly:true})', "preview-save"]
    ];
    for (const [setup, expected, absent] of fixtures) {
      writeFileSync(join(dir, "main.js"), 'import View from "./view.js"; import {handleLink} from "./click-fixture.js"; import {popup} from "./screen.js"; import {resolvePath} from "./paths.js"; import {InputState,EditorState} from "gpui-base";\n' +
        'export default class Fixture extends View { init(p,cx) { super.init(p,cx); this.focus=cx.focus_handle(); this.cwd="/work"; ' + setup + '; } }');
      check(expected, absent);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 360000);

test("the transfer window owns slow copies, writes the resolved or fallback path and posts a toast", async () => {
  const { default: View } = await import("../mod/main.js");
  const paths = ["/joined/file.pdf", "/literal/"];
  for (const [resolved, literalPath, expected] of [
    ["/actual/file.pdf", "/literal/", "/actual/file.pdf"],
    [null, "/literal/", "/literal/"],
    [null, undefined, paths[0]],
  ]) {
    let current = { overlay: "popup" }, transfer, finish, complete, request;
    const events = [];
    const handlers = new Map();
    runtime.element = () => new Proxy({
      id(value) { this.key = value; return this; },
      on_click(fn) { handlers.set(this.key, fn); return this; },
      when(condition, build) { return condition ? build(this) : this; },
    }, { get(target, prop, element) { return target[prop] ?? (() => element); } });
    runtime.host = {
      theme: () => ({}),
      checking: () => false, props: () => current, openOverlay: spec => { transfer = spec; },
      closeOverlay: id => events.push(["closed", id]), notify: n => events.push(["toast", n]),
      window: () => ({ platform: "macos" }), appHome: () => "/test",
      exec: (_cmd, args) => new Promise(resolve => { request = JSON.parse(args[1]); complete = resolve; }),
    };
    const popup = Object.assign(new View(), { mode: "link", machine: "work", paths, literalPath });
    popup.linkView({});
    handlers.get("copy")({}, {});
    expect(transfer).toMatchObject({ kind: "window", props: { mode: "transfer", action: "copy", paths, machine: "work" } });
    expect(events).toEqual([["closed", "popup"]]);
    popup.close();
    current = { ...transfer.props, overlay: "owner" };
    new View().init(null, { spawn(fn) { finish = fn({ write_to_clipboard: text => events.push(["clipboard", text]) }); } });
    expect(request).toMatchObject({ action: "resolve", paths, machine: "work" });
    expect(events).toEqual([["closed", "popup"]]);
    complete(resolved ? { code: 0, stdout: JSON.stringify({ path: resolved }) } : { code: 1, stderr: "offline" });
    await finish;
    expect(events).toEqual([
      ["closed", "popup"], ["clipboard", expected],
      ["toast", { title: "Copied remote path", body: expected, level: "info", timeout: 2500 }],
      ["closed", "owner"]
    ]);
  }
});

test("Browse folder consumes browseFileParent on the first successful listing", async () => {
  const { default: View } = await import("../mod/main.js");
  const requests = [];
  runtime.host = {
    window: () => ({ platform: "macos" }), appHome: () => "/test",
    exec: async (_cmd, args) => {
      requests.push(JSON.parse(args[1]));
      if (requests.length === 1) return { code: 1, stderr: "offline" };
      return { code: 0, stdout: JSON.stringify({ path: "/out", entries: [] }) };
    },
  };
  const browser = Object.assign(new View(), { request: 0, machine: "work", browseFileParent: true });
  let finished;
  const cx = { notify() {}, spawn(fn) { finished = fn(cx); } };
  for (const path of ["/out/top.gbr", "/out/top.gbr", "/out/fab/"]) {
    browser.list([path], cx);
    await finished;
  }
  expect(requests.map(r => r.browseFileParent)).toEqual([true, true, false]);
});

test("Preview in Herdr opens a focused viewer, refreshes the asset and isolates button presses from drag", async () => {
  const { default: View } = await import("../mod/main.js");
  const paths = ["/work/plot.png에", "/work/plot.png"];
  const clicks = new Map(), presses = new Map(), closed = [], opened = [], pending = [], children = [];
  let current = { overlay: "popup" }, focused = false, keyDown;
  runtime.element = () => new Proxy({
    id(key) { this.key = key; return this; },
    child(value) { if (typeof value === "string") children.push(value); return this; },
    when(condition, build) { return condition ? build(this) : this; },
    on_click(fn) { clicks.set(this.key, fn); return this; },
    on_mouse_down(which, fn) { if (which === "left") presses.set(this.key, fn); return this; },
    on_key_down(fn) { keyDown = fn; return this; },
  }, { get(target, prop, element) { return target[prop] ?? (() => element); } });
  runtime.host = {
    theme: () => ({}), checking: () => false, props: () => current, spaces: () => [], focused: () => null, panes: () => [],
    window: () => ({ platform: "linux" }), appHome: () => "/client", openOverlay: spec => opened.push(spec),
    closeOverlay: id => closed.push(id),
    exec: (_command, args) => new Promise(resolve => pending.push({ request: JSON.parse(args[1]), resolve }))
  };
  const tasks = [];
  const cx = { notify() {}, focus_handle: () => ({ focus() { focused = true; } }), spawn(fn) { tasks.push(fn(cx)); } };
  const presentation = { title: "plot.png", folder: false, image: true };
  const link = Object.assign(new View(), { mode: "link", machine: "peer", paths, literalPath: paths[0], presentation });
  link.linkView(cx);
  expect([...clicks.keys()]).toEqual(["image", "open", "save", "copy"]);
  expect(presses.size).toBe(0);
  clicks.get("image")({}, cx);
  expect(closed).toEqual(["popup"]);
  expect(opened[0]).toMatchObject({ kind: "window", width: 760, height: 560,
    props: { mode: "image", paths, presentation, literalPath: paths[0], machine: "peer" } });
  current = { ...opened[0].props, overlay: "viewer" };
  const viewer = new View();
  viewer.init(null, cx);
  viewer.render(cx);
  expect(focused).toBe(true);
  expect(pending[0].request).toMatchObject({ appHome: "/client", action: "preview", machine: "peer", paths });
  for (const id of ["refresh", "image-open", "image-save", "close"]) {
    focused = false; // The user went back to the terminal.
    let stopped = false;
    presses.get(id)({}, { stop_propagation() { stopped = true; } });
    expect(stopped).toBe(true);
    expect(focused).toBe(true);
  }
  clicks.get("refresh")({}, cx);
  expect(pending[1].request).toEqual(pending[0].request);
  const finish = async index => {
    const preview = { kind: "image", path: paths[1], size: 68, assetPath: "data/remote-download/chart-" + index + ".png" };
    pending[index].resolve({ code: 0, stdout: JSON.stringify(preview) });
    await tasks[index];
  };
  await finish(1);
  await finish(0);
  viewer.render(cx);
  expect(children).toContain("data/remote-download/chart-1.png");
  expect(children).not.toContain("data/remote-download/chart-0.png");
  clicks.get("image-open")({}, cx);
  expect(opened.at(-1).props).toMatchObject({ mode: "transfer", action: "open", paths: [paths[1]] });
  expect(closed).toEqual(["popup"]);
  keyDown({ key: "escape" }, { stop_propagation() {} });
  expect(closed).toEqual(["popup", "viewer"]);

  current = {};
  presses.clear();
  clicks.clear();
  const browser = Object.assign(new View(), { mode: "browser", machine: "peer", cwd: "/work",
    rows: [{ name: "plot.png", dir: false }] });
  browser.browserView();
  browser.file = paths[1];
  browser.preview = viewer.preview;
  browser.browserView();
  for (const id of ["reload", "file-0-open", "file-0-save", "pop-out", "preview-open", "preview-save"]) {
    expect(clicks.has(id)).toBe(true);
  }
  expect(presses.size).toBe(0);
  clicks.get("pop-out")({}, cx);
  expect(opened.at(-1).props).toMatchObject({ mode: "image", paths: [paths[1]], machine: "peer" });
  expect(closed).toEqual(["popup", "viewer"]);
});
