import { expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
    const check = needle => {
      const r = Bun.spawnSync([checker, "check", "--print-spec", dir], { env, timeout: 50000 });
      if (r.exitCode !== 0) throw Error(r.stderr.toString() + r.stdout.toString());
      expect(r.stdout.toString()).toContain(needle);
      expect(existsSync(marker)).toBe(false);
    };
    check("Download a remote file");
    renameSync(join(dir, "main.js"), join(dir, "view.js"));
    const fixtures = [
      ['this.mode="link"; this.paths=["/report.pdf"]', "Copy remote path"],
      ['this.mode="link"; this.paths=["/"+"q".repeat(75)+".pdf.command"]', "qqqqqqqqqqqqq…qqqqqq.pdf.command"],
      ['this.mode="dialog"; this.input=InputState.new({value:"notes"}); this.machine="work"', "Save to folder"],
      ['this.mode="dialog"; this.input=InputState.new({value:"q".repeat(75)+".pdf.command"})', "qqqqqqqqqqqqq…qqqqqq.pdf.command"],
      ['this.mode="transfer"; this.action="save"; this.paths=["/report.pdf"]', "Saving to folder"],
      ['this.mode="browser"; this.rows=[]; this.skipped=1', "Skipped filenames outside UTF-8"],
      ['this.mode="browser"; this.rows=[{name:"photo.png",dir:false},{name:"src",dir:true}]', "photo.png"],
      ['this.mode="browser"; this.file="/a.pdf"; this.preview={kind:"binary",size:19}', "Binary file"],
      ['this.mode="browser"; this.file="/big"; this.preview={kind:"large",size:400000}', "256 KiB"],
      ['this.mode="browser"; this.file="/a.txt"; this.editor=EditorState.new({value:"sample",readonly:true})', "preview-save"]
    ];
    for (const [setup, needle] of fixtures) {
      writeFileSync(join(dir, "main.js"), 'import View from "./view.js"; import {InputState,EditorState} from "gpui-base";\n' +
        'export default class Fixture extends View { init(p,cx) { super.init(p,cx); this.focus=cx.focus_handle(); this.cwd="/work"; ' + setup + '; } }');
      check(needle);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 360000);
