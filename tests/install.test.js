import { expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

test("install, reinstall, switch to copy, roll back failed checks and uninstall in isolated homes", () => {
  const root = mkdtempSync(join(tmpdir(), "rd installer "));
  const repo = fileURLToPath(new URL("../", import.meta.url));
  const app = join(root, "app"), bin = join(root, "bin"), log = join(root, "checks");
  mkdirSync(bin);
  writeFileSync(join(bin, "herdr-app"), '#!/bin/sh\n[ "$1" = check ] && [ -f "$2/link.js" ] || exit 8\nprintf "%s\\n" "$2" >> "$CHECK_LOG"\nexit "${CHECK_CODE:-0}"\n', { mode: 0o755 });
  const env = { ...process.env, PATH: bin + ":" + process.env.PATH, HERDR_APP_HOME: app,
    XDG_CONFIG_HOME: join(root, "xdg"), HOME: join(root, "home"), CHECK_LOG: log };
  const install = (args, options = {}) => Bun.spawnSync(["sh", join(repo, "install.sh"), ...args], { env: { ...env, ...options } });
  const dest = join(app, "mods", "remote-download");
  try {
    for (let i = 0; i < 2; i++) {
      expect(install([]).exitCode).toBe(0);
      expect(lstatSync(dest).isSymbolicLink()).toBe(true);
      expect(realpathSync(dest)).toBe(realpathSync(join(repo, "mod")));
    }
    expect(install(["--copy"], { CHECK_CODE: "1" }).exitCode).not.toBe(0);
    expect(lstatSync(dest).isSymbolicLink()).toBe(true);
    expect(install(["--copy"]).exitCode).toBe(0);
    expect(lstatSync(dest).isDirectory()).toBe(true);
    expect(readFileSync(join(dest, "files.py"))).toEqual(readFileSync(join(repo, "mod", "files.py")));
    expect(install(["--copy"]).exitCode).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(5);
    expect(install(["--uninstall"]).exitCode).toBe(0);
    expect(install(["--uninstall"]).exitCode).toBe(0);
    expect(existsSync(dest)).toBe(false);
    mkdirSync(dest);
    writeFileSync(join(dest, "personal"), "keep");
    expect(install(["--uninstall"]).exitCode).not.toBe(0);
    expect(install([]).exitCode).not.toBe(0);
    expect(readFileSync(join(dest, "personal"), "utf8")).toBe("keep");
    expect(install([], { HERDR_APP_HOME: "" }).exitCode).toBe(0);
    expect(lstatSync(join(env.XDG_CONFIG_HOME, "herdr-app", "mods", "remote-download")).isSymbolicLink()).toBe(true);
    expect(install([], { HERDR_APP_HOME: "", XDG_CONFIG_HOME: "" }).exitCode).toBe(0);
    expect(lstatSync(join(env.HOME, ".config", "herdr-app", "mods", "remote-download")).isSymbolicLink()).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
