import { afterAll, expect, test } from "bun:test";
import { gridRow } from "./terminal-rows.js";
import { statSync, truncateSync, utimesSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolveClick, resolvePath, terminalRow } from "../mod/paths.js";
import { runtime } from "./mod-host.js";
import { pathKey } from "./env.js";

const helper = fileURLToPath(new URL("../mod/files.py", import.meta.url));
const root = mkdtempSync(join(process.platform === "win32" ? tmpdir() : "/tmp", "rd-"));
const dest = join(root, "save here (local) $test"), src = join(root, "source"), bin = join(root, "bin");
for (const dir of [dest, src, bin, join(root, "home")]) mkdirSync(dir);
const env = { ...process.env, HOME: join(root, "home"), XDG_STATE_HOME: join(root, "state"),
  XDG_CONFIG_HOME: join(root, "config"), XDG_CACHE_HOME: join(root, "cache"), XDG_RUNTIME_DIR: root,
  HERDR_APP_HOME: join(root, "app"), [pathKey]: bin + delimiter + process.env.PATH };
for (const key of ["HC_SOCKET", "HC_TERMINAL_ID", "HC_SESSION"]) delete env[key];
const python = process.platform === "win32" ? (Bun.which("python") || "python3") : "python3";
const call = (action, paths, options = {}, extraEnv = {}) => Bun.spawnSync([python, helper, JSON.stringify({ action, paths, appHome: env.HERDR_APP_HOME, ...options })],
  { env: { ...env, ...extraEnv }, cwd: root });
const value = result => {
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
  return JSON.parse(result.stdout);
};
const parts = () => readdirSync(dest).filter(p => p.endsWith(".part"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("portable basenames strip traversal, controls and devices, retaining extensions", () => {
  const names = ["../a", "C:\\dir\\ok.pdf", "a\u0000b\tc", "../../..", "NUL.txt", "Con .log",
    "COM¹.bin", "LPT2", "x..y", "notes..txt", "v1..2.tar.gz", ".", "..", "trail. ", "a:*?b.bin", "é".repeat(200) + ".pdf"];
  const code = "import runpy,sys,json; f=runpy.run_path(sys.argv[1])['basename']; print(json.dumps(list(map(f,json.loads(sys.argv[2])))))";
  const result = Bun.spawnSync([python, "-c", code, helper, JSON.stringify(names)], { env });
  const list = value(result);
  expect(list.slice(0, -1)).toEqual(["a", "ok.pdf", "abc", "download", "download", "download", "download", "download",
    "x..y", "notes..txt", "v1..2.tar.gz", "download", "download", "trail", "ab.bin"]);
  expect(Buffer.byteLength(list.at(-1))).toBeLessThanOrEqual(220);
  expect(list.at(-1).endsWith(".pdf")).toBe(true);
});

test("local browsing, UTF-8 previews, binary and large-file cards", () => {
  const text = join(src, "hello.txt");
  writeFileSync(text, "안녕\n");
  mkdirSync(join(src, "sub"));
  writeFileSync(join(src, "blob"), Buffer.from([0xff, 0, 5]));
  writeFileSync(join(src, "big"), Buffer.alloc(256 * 1024 + 1));
  expect(value(call("list", [src])).entries[0]).toEqual({ name: "sub", dir: true });
  expect(value(call("preview", [text]))).toMatchObject({ kind: "text", text: "안녕\n" });
  expect(value(call("preview", [join(src, "blob")])).kind).toBe("binary");
  expect(value(call("preview", [join(src, "big")])).kind).toBe("large");
  const missing = call("preview", [join(src, "absent")]);
  expect(missing.exitCode).not.toBe(0);
});

test("concurrent saves never overwrite or publish a partial file", async () => {
  const file = join(src, "report.tar.gz");
  writeFileSync(file, "new");
  writeFileSync(join(dest, "report.tar.gz"), "old");
  const children = Array.from({ length: 5 }, () => Bun.spawn([python, helper,
    JSON.stringify({ action: "save", paths: [file], folder: dest })], { env, stdout: "pipe", stderr: "pipe" }));
  for (const child of children) expect(await child.exited).toBe(0);
  expect(readFileSync(join(dest, "report.tar.gz"), "utf8")).toBe("old");
  for (let n = 1; n <= 5; n++) expect(readFileSync(join(dest, "report.tar (" + n + ").gz"), "utf8")).toBe("new");
  expect(parts()).toEqual([]);
});

function checkKoreanLinks(base, action) {
  const docs = join(base, "docs", "design"), folder = join(base, "hardware", "out", "fab");
  mkdirSync(docs, { recursive: true }); mkdirSync(folder, { recursive: true });
  writeFileSync(join(docs, "prototype-plan.md"), "plan");
  writeFileSync(join(folder, "board.pdf"), "board");

  const file = resolvePath("docs/design/prototype-plan.md에", base);
  expect(resolve(value(action("resolve", file)).path)).toBe(join(docs, "prototype-plan.md"));
  expect(value(action("preview", file)).text).toBe("plan");
  for (const [literal, fallback] of [["foo에", "foo"], ["계획서에", "계획서"]]) {
    const paths = resolvePath("docs/design/" + literal, base);
    writeFileSync(join(docs, fallback), "fallback");
    expect(value(action("preview", paths)).text).toBe("fallback");
    writeFileSync(join(docs, literal), "literal");
    expect(value(action("preview", paths)).text).toBe("literal");
    expect(resolve(value(action("resolve", paths)).path)).toBe(join(docs, literal));
  }

  for (const name of ["보고서", "보고서를"]) {
    expect(action("resolve", resolvePath(join(docs, name), base)).exitCode).not.toBe(0);
  }
  for (const [stem, ascii] of [["API문서", "API"], ["2024년보고서", "2024"]]) {
    writeFileSync(join(docs, ascii), "shorter");
    writeFileSync(join(docs, stem), "intended");
    const paths = resolvePath(join(docs, stem + "를"), base);
    expect(value(action("preview", paths)).text).toBe("intended");
  }

  const spaced = join(docs, "my report.pdf");
  writeFileSync(join(docs, "my"), "shorter");
  writeFileSync(spaced, "spaced filename");
  const sentence = spaced + "에 정리했습니다";
  expect(value(action("preview", resolvePath(sentence + ".", base))).text).toBe("spaced filename");
  writeFileSync(sentence, "full literal filename");
  expect(value(action("preview", resolvePath(sentence, base))).text).toBe("full literal filename");
  const report = join(docs, "prototype-plan.md");
  expect(resolve(value(action("resolve", resolvePath(report + "에 정리했습니다.", base))).path)).toBe(report);
  for (const suffix of ["/에 저장했고 확인이 필요합니다", "/."]) {
    const candidates = resolvePath(folder + suffix, base);
    expect(resolve(value(action("resolve", candidates)).path)).toBe(folder);
    expect(value(action("list", candidates)).entries).toEqual([{ name: "board.pdf", dir: false }]);
  }

  const paths = resolvePath("hardware/out/fab/에", base);
  expect(resolve(value(action("resolve", paths)).path)).toBe(folder);
  const listing = value(action("list", paths));
  expect(resolve(listing.path)).toBe(folder);
  expect(listing.entries).toEqual([{ name: "board.pdf", dir: false }]);
  for (const op of ["open", "save"]) {
    const result = action(op, resolvePath("hardware/out/fab에", base), { folder: dest });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain("Target is a directory. Open it in Remote Files Browser.");
  }
}

test("resolve, browse and download actions distinguish Korean file and folder links on disk", () => {
  checkKoreanLinks(join(root, "local links"), call);
}, 30000);

function checkWrappedLinks(base, action) {
  const head = "./hardware/out/", fab = join(base, head, "fab");
  mkdirSync(join(fab, "gerber-rev2"), { recursive: true });
  writeFileSync(join(fab, "top.gbr"), "G04 board top*");
  writeFileSync(join(fab, "gerber-rev2", "bot.gbr"), "G04 board bottom*");
  const click = (raw, next, lead) => resolveClick(raw, base, [gridRow(lead + raw), gridRow(next)].map(terminalRow)).paths;
  const lead = "  • The build wrote the generated Gerber files and drill data to ";

  const file = click(head, "    fab/top.gbr에 있습니다.", lead);
  expect(resolve(value(action("resolve", file)).path)).toBe(join(fab, "top.gbr"));
  const containing = value(action("list", file, { browseFileParent: true }));
  expect(resolve(containing.path)).toBe(fab);
  expect(containing.entries).toContainEqual({ name: "top.gbr", dir: false });
  const saved = value(action("save", file, { folder: dest }));
  expect(readFileSync(saved.path, "utf8")).toBe("G04 board top*");
  const folder = click(head, "    fab/gerber-rev2/", lead);
  expect(resolve(value(action("resolve", folder)).path)).toBe(join(fab, "gerber-rev2"));
  expect(value(action("list", folder)).entries).toEqual([{ name: "bot.gbr", dir: false }]);

  const plainFile = click(head + "fab/top.gbr", "next sentence", "See ");
  expect(value(action("preview", plainFile)).text).toBe("G04 board top*");
  mkdirSync(join(base, "docs"));
  writeFileSync(join(base, "docs", "plan.md"), "original plan");
  writeFileSync(join(base, "docs", "plan.mdx"), "different file");
  const plan = click("docs/plan.md", "x is the variable", "See ");
  expect(resolve(value(action("resolve", plan)).path)).toBe(join(base, "docs", "plan.md"));
  expect(value(action("preview", plan)).text).toBe("original plan");
  const plainFolder = click(head, "설명입니다", "See ");
  expect(resolve(value(action("list", plainFolder)).path)).toBe(resolve(base, head));
}

test("wrapped paths download and browse before trying the original file or directory", () => {
  checkWrappedLinks(join(root, "local wraps"), call);
}, 30000);

function checkImagePreview(base, action) {
  mkdirSync(base, { recursive: true });
  const path = join(base, "Plot.PNG");
  const black = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=", "base64");
  const white = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=", "base64");
  const preview = () => value(action("preview", [path + "에", path]));
  writeFileSync(path, black);
  utimesSync(path, 1700000000, 1700000000.125);
  const first = preview();
  expect(first).toMatchObject({ kind: "image", width: 1, height: 1, size: black.length, path });
  expect(first.assetPath).toMatch(/^data\/remote-download\/[a-f0-9]{32}-68-\d+\.png$/);
  const cached = join(env.HERDR_APP_HOME, first.assetPath);
  expect(readFileSync(cached)).toEqual(black);
  utimesSync(cached, 1700000000, 1700000000);
  expect(preview()).toEqual(first);
  expect(statSync(cached).mtimeMs).toBe(1700000000000);

  writeFileSync(path, white);
  utimesSync(path, 1700000000, 1700000000.875);
  const updated = preview();
  expect(updated.assetPath).not.toBe(first.assetPath);
  expect(readFileSync(join(env.HERDR_APP_HOME, updated.assetPath))).toEqual(white);
  writeFileSync(path, "a renamed text file");
  expect(preview().kind).toBe("binary");
  truncateSync(path, 16 * 1024 * 1024 + 1);
  expect(preview()).toMatchObject({ kind: "large", limit: 16777216, size: 16777217 });
  expect(readdirSync(dirname(cached)).some(name => name.endsWith(".part"))).toBe(false);
}

test("the preview helper publishes and refreshes image assets under the supplied app home", () => {
  checkImagePreview(join(root, "local images"), call);
}, 30000);

test.skipIf(process.platform === "win32" || !Bun.which("hc"))("real relayed hc transfers >8 MiB, resolves literal names, and cleans up failures", () => {
  const hc = Bun.which("hc"), local = "test-rd-" + process.pid, peer = "test-rp-" + process.pid;
  const core = (session, args) => {
    const proc = Bun.spawnSync([hc, ...args], { env: { ...env, HC_SESSION: session }, cwd: root });
    if (proc.exitCode !== 0) throw Error(proc.stderr.toString());
    return proc;
  };
  const started = [];
  const peerEnv = { HC_SESSION: local };
  const remote = (action, paths, more = {}) => call(action, paths, { machine: "peer", ...more }, peerEnv);
  try {
    for (const id of [local, peer]) { core(id, ["server", "start"]); started.push(id); }
    core(local, ["machine", "add", "--name", "peer", "--temp", "--session", peer, "--via", "sh -c"]);
    checkKoreanLinks(join(root, "remote links"), remote);
    checkWrappedLinks(join(root, "remote wraps"), remote);
    checkImagePreview(join(root, "remote images"), remote);
    const name = "-rf ' ; \u0060touch INJECTED\u0060 $(touch INJECTED) .bin";
    const payload = Buffer.alloc(9 * 1024 * 1024 + 317);
    for (let i = 0; i < payload.length; i++) payload[i] = i & 255;
    const path = join(src, name);
    writeFileSync(path, payload);
    const saved = value(remote("save", [path], { folder: dest })).path;
    const hash = bytes => createHash("sha256").update(bytes).digest("hex");
    expect(hash(readFileSync(saved))).toBe(hash(payload));
    console.log("hc relay", payload.length, "bytes, sha256", hash(payload));
    expect(value(remote("preview", [path])).kind).toBe("large");
    expect(value(remote("list", [src])).entries.some(e => e.name === name)).toBe(true);
    if (process.platform === "linux") { // APFS rejects non-UTF-8 path bytes at creation.
      const create = Bun.spawnSync([python, "-c", "import os,sys; open(os.fsencode(sys.argv[1])+b'/bad-\\xff','wb').close()", src]);
      expect(create.exitCode).toBe(0);
      const listing = value(remote("list", [src]));
      expect(listing.skipped).toBe(1);
      expect(listing.entries.some(e => e.name === name)).toBe(true);
    }
    for (const [raw, base] of [["./report.pdf.", "report.pdf"], ["$PWD/main.rs:12:5.", "main.rs"], ["./test.c#L5-12.", "test.c"]]) {
      writeFileSync(join(src, base), base);
      const result = value(remote("save", resolvePath(raw, src), { folder: dest }));
      expect(readFileSync(result.path, "utf8")).toBe(base);
    }
    const spellings = resolvePath("./main.rs:12:5.", src);
    writeFileSync(spellings[1], "coordinate filename");
    expect(value(remote("preview", spellings)).text).toBe("coordinate filename");
    writeFileSync(spellings[0], "period filename");
    expect(value(remote("preview", spellings)).text).toBe("period filename");
    const literal = join(src, "part:12"), plain = join(src, "part");
    writeFileSync(literal, "literal"); writeFileSync(plain, "base");
    expect(value(remote("preview", [literal, plain])).text).toBe("literal");
    expect(value(remote("preview", [plain + ":7", plain])).text).toBe("base");
    const peerHome = value(remote("list", ["~"])).path;
    const rel = relative(peerHome, path);
    expect(value(remote("resolve", ["~/" + rel])).path).toEndWith(rel);
    expect(value(remote("resolve", resolvePath("$HOME/" + rel, "/wrong"))).path).toEndWith(rel);
    for (const bad of [src, join(src, "missing")]) expect(remote("save", [bad], { folder: dest }).exitCode).not.toBe(0);
    expect(parts()).toEqual([]);
    for (const dir of [root, src, dest, env.HOME, homedir()]) expect(existsSync(join(dir, "INJECTED"))).toBe(false);
    // Replace just the desktop opener. The data still comes from the real relay.
    const opener = process.platform === "darwin" ? "open" : "xdg-open";
    writeFileSync(join(bin, opener), '#!/bin/sh\nprintf "%s" "$1" > "$OPEN_RECORD"\n', { mode: 0o755 });
    const cache = path => value(call("open", [path], { machine: "peer" }, { ...peerEnv, OPEN_RECORD: join(root, "opened") })).path;
    const a = cache(plain);
    const other = join(src, "sub", "part"); mkdirSync(dirname(other), { recursive: true }); writeFileSync(other, "different");
    const b = cache(other);
    expect(dirname(a)).not.toBe(dirname(b));
    expect(readFileSync(a, "utf8")).toBe("base");
    expect(readFileSync(b, "utf8")).toBe("different");
    expect(readFileSync(join(root, "opened"), "utf8")).toBe(b);
    const dangerous = join(src, "chart.pdf.command");
    writeFileSync(dangerous, "#!/bin/sh\nexit 0\n");
    const reveal = value(call("open", [dangerous], { machine: "peer" }, { ...peerEnv, OPEN_RECORD: join(root, "opened") }));
    expect(reveal.revealed).toBe(true);
    expect(readFileSync(join(root, "opened"), "utf8")).toBe(process.platform === "darwin" ? "-R" : dirname(reveal.path));
    if (process.platform === "darwin") {
      for (const file of [a, saved]) {
        const attr = Bun.spawnSync(["xattr", "-p", "com.apple.quarantine", file]);
        expect(attr.exitCode).toBe(0);
        expect(attr.stdout.toString()).toContain("Herdr Remote Download");
      }
    }
  } finally { for (const id of started.reverse()) core(id, ["server", "stop"]); }
}, 120000);

test.skipIf(process.platform === "win32")("failed and short hc reads after staging remove .part files", () => {
  const fake = join(root, "fake"); mkdirSync(fake);
  writeFileSync(join(fake, "hc"), '#!/bin/sh\ncase "$8" in *"exec 3<"*) for f in "$SAVE_DIR"/.remote-download-*.part; do [ -f "$f" ] && touch "$OBSERVED"; done; printf x; exit "$READ_STATUS";; *) printf "/source\\\\0004 1 2 3 4\\\\n";; esac\n', { mode: 0o755 });
  for (const status of ["0", "1"]) {
    const r = call("save", ["/source"], { machine: "peer", folder: dest }, { PATH: fake + ":" + env.PATH, READ_STATUS: status, SAVE_DIR: dest, OBSERVED: join(root, "stage-" + status) });
    expect(existsSync(join(root, "stage-" + status))).toBe(true);
    expect(r.exitCode).not.toBe(0); expect(parts()).toEqual([]); expect(existsSync(join(dest, "source"))).toBe(false);
  }
});

test("desktop openers receive a single literal filename on macOS, Linux and the Windows bridge", () => {
  const code = [
    'import json,runpy,sys',
    'from pathlib import Path',
    'from unittest.mock import patch',
    "f=runpy.run_path(sys.argv[1])['open_file']",
    'path=Path(sys.argv[2])',
    'out=[]',
    'cases = [(sys.platform,False)] if sys.platform=="win32" else [("darwin",False),("linux",False)]',
    'for platform,wsl in cases + [("linux",True)]:',
    '  with patch("sys.platform",platform), patch("subprocess.Popen") as popen, patch.dict(f.__globals__, {"wslpath": lambda flag, p: str(p)}):',
    '    popen.return_value.wait.return_value=0',
    '    f(path,wsl)',
    '    out.append(popen.call_args.args[0])',
    'print(json.dumps(out))'
  ].join("\n");
  const path = join(root, "-rf quotes ' & $(operand); report.pdf");
  writeFileSync(path, "%PDF-");
  const result = value(Bun.spawnSync([python, "-c", code, helper, path], { env }));
  const windowsOpen = ["-File", join(dirname(helper), "open.ps1"), "Open", path];
  if (process.platform === "win32") {
    expect(result[0][0]).toBe("powershell.exe");
    expect(result[0].slice(-4)).toEqual(windowsOpen);
  } else {
    expect(result[0]).toEqual(["open", path]);
    expect(result[1]).toEqual(["xdg-open", path]);
  }
  expect(result.at(-1)[0]).toBe("powershell.exe");
  expect(result.at(-1).slice(-4)).toEqual(windowsOpen);
});

test("disk helper regression suite", () => {
  const result = Bun.spawnSync([python, "-B", fileURLToPath(new URL("./disk_test.py", import.meta.url)), "-v"], { env });
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
});

test("Windows probes py -3 before a file operation and falls back only for an unusable launcher", async () => {
  const { fileAction } = await import("../mod/helper.js");
  const paths = ["/srv/one file.txt"];
  const script = "C:/Herdr/mods/remote-download/files.py";
  for (const [probe, command] of [
    [Error("cannot run py: missing executable"), "python"],
    [{ code: 1, stdout: "", stderr: "No suitable Python runtime found" }, "python"],
    [{ code: 0, stdout: "Python 3.7.9\r\n" }, "python"],
    [{ code: 0, stdout: "Python 3.8.0\r\n" }, "py"],
  ]) {
    const calls = [];
    runtime.host = {
      window: () => ({ platform: "windows" }), settings: () => ({}), appHome: () => "C:/Herdr",
      exec: async (name, args) => {
        calls.push([name, args]);
        if (args.includes("--version")) {
          if (probe instanceof Error) throw probe;
          return probe;
        }
        return { code: 0, stdout: JSON.stringify({ path: paths[0] }) };
      }
    };
    expect(await fileAction("resolve", "work", paths)).toEqual({ path: paths[0] });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(["py", ["-3", "--version"]]);
    expect(calls[1][0]).toBe(command);
    expect(calls[1][1].slice(0, -1)).toEqual(command === "py" ? ["-3", script] : [script]);
    expect(JSON.parse(calls[1][1].at(-1))).toMatchObject({ action: "resolve", machine: "work", paths });
  }
});

test("Windows reports a real files.py error without repeating the transfer under python", async () => {
  const { fileAction } = await import("../mod/helper.js");
  const calls = [];
  runtime.host = {
    window: () => ({ platform: "windows" }), settings: () => ({}), appHome: () => "C:/Herdr",
    exec: async (name, args) => {
      calls.push([name, ...args.slice(0, 2)]);
      if (args.includes("--version")) return { code: 0, stdout: "Python 3.12.1" };
      return { code: 1, stderr: "Remote read failed" };
    }
  };
  await expect(fileAction("save", "work", ["/report.pdf"], { folder: "C:/Downloads" })).rejects.toThrow("Remote read failed");
  expect(calls).toEqual([["py", "-3", "--version"], ["py", "-3", "C:/Herdr/mods/remote-download/files.py"]]);
});

test("Copy limits resolution to 15 seconds across hosts while downloads keep their full timeout", async () => {
  const { fileAction } = await import("../mod/helper.js");
  for (const [platform, wsl] of [["macos", false], ["windows", false], ["windows", true]]) {
    const calls = [];
    runtime.host = {
      window: () => ({ platform }), settings: () => ({ wsl }), appHome: () => "/test",
      exec: async (_name, args, options) => {
        calls.push(options?.timeout);
        if (args.includes("--version")) return { code: 0, stdout: "Python 3.12.0" };
        return { code: 0, stdout: '{"path":"/file.txt"}' };
      }
    };
    await fileAction("resolve", "work", ["/file.txt"]);
    expect(calls[0]).toBe(15000);
    expect(calls.at(-1)).toBeGreaterThan(0);
    expect(calls.at(-1)).toBeLessThanOrEqual(15000);
    await fileAction("save", "work", ["/file.txt"], { folder: "/download" });
    expect(calls.at(-1)).toBe(600000);
  }
});
