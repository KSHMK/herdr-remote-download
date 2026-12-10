import { expect, test } from "bun:test";
import { gridRow } from "./terminal-rows.js";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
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
    const fixtures = [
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
