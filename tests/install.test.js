import { expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { pathKey } from "./env.js";

const repo = fileURLToPath(new URL("../", import.meta.url));
const powershell = Bun.which("pwsh") || Bun.which("powershell.exe");

function linkPythonInterpreter(bin, name = "python3") {
  const result = Bun.spawnSync(["python3", "-c", "import os, sys; print(os.path.realpath(sys.executable))"]);
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
  symlinkSync(result.stdout.toString().trimEnd(), join(bin, name));
}

test.skipIf(process.platform === "win32")("POSIX install, reinstall, switch to copy, roll back failed checks and uninstall in isolated homes", () => {
  const root = mkdtempSync(join(tmpdir(), "rd installer "));
  const app = join(root, "app"), bin = join(root, "bin"), log = join(root, "checks");
  mkdirSync(bin);
  linkPythonInterpreter(bin);
  writeFileSync(join(bin, "hc"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  mkdirSync(join(app, "layouts"), { recursive: true });
  writeFileSync(join(app, "layouts", "personal.json"), '{"link_handlers":["remote-download"]}');
  writeFileSync(join(bin, "herdr-app"), '#!/bin/sh\n[ "$1" = check ] && [ -f "$2/link.js" ] || exit 8\nprintf "%s\\n" "$2" >> "$CHECK_LOG"\nexit "${CHECK_CODE:-0}"\n', { mode: 0o755 });
  const env = { ...process.env, PATH: bin + ":" + process.env.PATH, HERDR_APP_HOME: app,
    XDG_CONFIG_HOME: join(root, "xdg"), HOME: join(root, "home"), CHECK_LOG: log };
  const install = (args, options = {}) => Bun.spawnSync(["sh", join(repo, "install.sh"), ...args], { env: { ...env, ...options } });
  const dest = join(app, "mods", "remote-download");
  try {
    for (let i = 0; i < 2; i++) {
      const result = install([]);
      expect(result.exitCode).toBe(0);
      expect(result.stdout.toString()).toMatch(/OK (py -3|python3?) \(Python 3\./);
      expect(result.stdout.toString()).toContain("OK hc / herdr-core");
      expect(result.stdout.toString()).toContain("Currently enrolled layouts: personal");
      expect(lstatSync(dest).isSymbolicLink()).toBe(true);
      expect(realpathSync(dest)).toBe(realpathSync(join(repo, "mod")));
    }
    expect(install(["--copy"], { CHECK_CODE: "3" }).exitCode).toBe(1);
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

test.skipIf(process.platform === "win32")("POSIX installer distinguishes bad flags, missing Python and inconclusive core discovery", () => {
  const root = mkdtempSync(join(tmpdir(), "rd missing "));
  const bin = join(root, "bin"), app = join(root, "app");
  try {
    mkdirSync(bin);
    for (const name of ["dirname", "mkdir", "mktemp", "cp", "mv", "rm", "cat"]) symlinkSync(Bun.which(name), join(bin, name));
    mkdirSync(join(app, "layouts"), { recursive: true });
    // Isolate the Git Bash search roots, even on machines with a system-wide hc.
    const env = { ...process.env, HERDR_APP_HOME: app, PATH: bin, HOME: root, LOCALAPPDATA: root, OS: "Windows_NT" };
    const run = flag => Bun.spawnSync(["/bin/sh", join(repo, "install.sh"), flag], { env });
    expect(run("--bad-option").exitCode).toBe(2);
    expect(existsSync(join(app, "mods"))).toBe(false);
    const result = run("--copy");
    expect(result.exitCode).toBe(3);
    const out = result.stdout.toString();
    expect(out).toContain("MISSING working python3");
    expect(out).toContain("Core not located in settings.json, standard install locations, or the current PATH");
    expect(out).toContain("Currently enrolled layouts: unknown");
    expect(existsSync(join(app, "mods", "remote-download", "mod.json"))).toBe(true);
    linkPythonInterpreter(bin);
    const advisory = run("--copy");
    expect(advisory.exitCode).toBe(0);
    expect(advisory.stdout.toString()).toContain("Verify the core used by the running Herdr client");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test.skipIf(process.platform === "win32")("POSIX installer discovers a configured or standard core outside PATH", () => {
  const root = mkdtempSync(join(tmpdir(), "rd core "));
  const bin = join(root, "bin"), app = join(root, "app"), settings = join(app, "settings.json");
  const configured = join(root, "custom &[1]", "herdr-core");
  const standard = join(root, ".local", "bin", "hc");
  try {
    for (const dir of [bin, app, join(root, "custom &[1]"), join(root, ".local", "bin")]) mkdirSync(dir, { recursive: true });
    for (const name of ["dirname", "mkdir", "mktemp", "cp", "mv", "rm", "cat"]) symlinkSync(Bun.which(name), join(bin, name));
    linkPythonInterpreter(bin);
    for (const path of [configured, standard]) writeFileSync(path, "#!/bin/sh\necho 'hc 0.1.23'\n", { mode: 0o755 });
    const env = { ...process.env, HERDR_APP_HOME: app, PATH: bin, HOME: root, OS: "" };
    for (const [setting, expected] of [["~/custom &[1]/herdr-core", configured], ["/absent/configured/core", standard]]) {
      writeFileSync(settings, JSON.stringify({ core: setting }));
      const result = Bun.spawnSync(["/bin/sh", join(repo, "install.sh"), "--copy"], { env });
      expect(result.exitCode).toBe(0);
      expect(result.stdout.toString()).toContain("OK hc / herdr-core (" + expected + ")");
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test.skipIf(process.platform === "win32")("Git Bash checks py -3, python and python3 and uses the selected interpreter for JSON", () => {
  const root = mkdtempSync(join(tmpdir(), "rd py launcher "));
  const bin = join(root, "bin"), app = join(root, "app"), layouts = join(app, "layouts");
  try {
    mkdirSync(bin); mkdirSync(layouts, { recursive: true });
    for (const name of ["dirname", "mkdir", "mktemp", "cp", "mv", "rm", "cat"]) symlinkSync(Bun.which(name), join(bin, name));
    linkPythonInterpreter(bin, "test-interpreter");
    writeFileSync(join(bin, "uname"), '#!/bin/sh\necho "$TEST_UNAME"\n', { mode: 0o755 });
    const configured = join(root, "herdr-core");
    writeFileSync(configured, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(app, "settings.json"), JSON.stringify({ core: configured }));
    writeFileSync(join(layouts, "personal.json"), '{"link_handlers":["remote-download"]}');
    const env = { ...process.env, HOME: root, HERDR_APP_HOME: app, PATH: bin, OS: "Windows_NT" };
    for (const [kernel, launcher, label] of [["MINGW64_NT", "py", "py -3"], ["MSYS_NT", "python", "python"], ["CYGWIN_NT", "python3", "python3"]]) {
      if (launcher === "py") {
        writeFileSync(join(bin, launcher), '#!/bin/sh\n[ "$1" = -3 ] || exit 1\nshift\nexec test-interpreter "$@"\n', { mode: 0o755 });
      } else { symlinkSync(join(bin, "test-interpreter"), join(bin, launcher)); }
      const result = Bun.spawnSync(["/bin/sh", join(repo, "install.sh"), "--copy"], { env: { ...env, TEST_UNAME: kernel } });
      expect(result.exitCode).toBe(0);
      expect(result.stdout.toString()).toContain("OK " + label + " (Python 3.");
      expect(result.stdout.toString()).toContain("OK hc / herdr-core (" + configured + ")");
      expect(result.stdout.toString()).toContain("Currently enrolled layouts: personal");
      rmSync(join(bin, launcher));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("Windows guide commands set a process policy and wait for GUI CLI results", () => {
  const guide = readFileSync(join(repo, "AGENTS.md"), "utf8");
  const readme = readFileSync(join(repo, "README.md"), "utf8");
  for (const doc of [guide, readme]) {
    const commands = doc.match(/powershell\.exe [^`\n]*?-File /g) || [];
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) expect(command).toContain("-ExecutionPolicy Bypass");
  }
  expect(guide).toMatch(/& \$app check [^\n]+\| Out-Host\r?\nif \(\$LASTEXITCODE/);
  expect(guide).toMatch(/& \$app do layout\.clone [^\n]+\| Out-Host\r?\nif \(\$LASTEXITCODE/);
  expect(guide).not.toContain("Get-History");
});

test("PowerShell installer exposes the shared ownership and checker contract", () => {
  const script = readFileSync(join(repo, "install.ps1"), "utf8");
  for (const text of ["[switch]$Uninstall", "[string]$AppHome", "HERDR_APP_HOME", "XDG_CONFIG_HOME",
    ".remote-download-install", "herdr-remote-download copy v1", "Programs/herdr-app/herdr-app.exe", "ConvertFrom-Json"]) {
    expect(script).toContain(text);
  }
  expect(script.indexOf("& $checker check $next")).toBeLessThan(script.indexOf("[IO.Directory]::Move($next, $destination)"));
  expect(script).not.toMatch(/Invoke-Expression|EncodedCommand/i);
  if (powershell) {
    const parse = '$tokens=$null; $errors=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:INSTALL_SCRIPT,[ref]$tokens,[ref]$errors); if ($errors) { $errors; exit 1 }';
    const result = Bun.spawnSync([powershell, "-NoProfile", "-NonInteractive", "-Command", parse],
      { env: { ...process.env, INSTALL_SCRIPT: join(repo, "install.ps1") } });
    expect(result.exitCode).toBe(0);
  }
});

test.skipIf(!powershell)("PowerShell stages, verifies, rolls back and recognizes the POSIX ownership marker", () => {
  const root = mkdtempSync(join(tmpdir(), "rd ps "));
  const bin = join(root, "bin"), app = join(root, "client [1] & test"), mods = join(app, "mods");
  const dest = join(mods, "remote-download"), marker = join(dest, ".remote-download-install");
  const log = join(root, "validated"), windows = process.platform === "win32";
  const env = { ...process.env, HERDR_APP_HOME: join(root, "other"), LOCALAPPDATA: root, CHECK_LOG: log,
    [pathKey]: [bin, ...(windows ? [join(process.env.SystemRoot, "System32")] : [])].join(delimiter) };
  const run = (args, overrides = {}) => Bun.spawnSync([powershell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
    join(repo, "install.ps1"), ...args], { env: { ...env, ...overrides } });
  function command(name, sh, cmd) {
    writeFileSync(join(bin, name + (windows ? ".cmd" : "")), windows ? "@echo off\r\n" + cmd + "\r\n" : "#!/bin/sh\n" + sh + "\n", { mode: 0o755 });
  }
  try {
    mkdirSync(bin); mkdirSync(join(app, "layouts"), { recursive: true });
    writeFileSync(join(app, "layouts", "personal.json"), '{"link_handlers":["remote-download"]}');
    writeFileSync(join(app, "layouts", "wrong.json"), '{"child":{"link_handlers":["remote-download"]}}');
    command("py", '[ "$1" = -3 ] && [ "$2" = --version ] || exit 9; echo "Python 3.12.0"', 'if not "%~1"=="-3" exit /b 9\r\necho Python 3.12.0');
    command("herdr-core", "exit 0", "exit /b 0");
    command("herdr-app", 'test "$1" = check && test -f "$2/main.js" || exit 9\nprintf "%s\\n%s\\n" "$HERDR_APP_HOME" "$2" > "$CHECK_LOG"\n[ "$CHECK_MODE" != reject ] || exit 7\nif [ "$CHECK_MODE" = rollback ]; then /bin/mv "$2" "$2.hidden"; fi',
      'if not "%~1"=="check" exit /b 9\r\nif not exist "%~2\\main.js" exit /b 9\r\n> "%CHECK_LOG%" echo staged\r\nif "%CHECK_MODE%"=="reject" exit /b 7\r\nif "%CHECK_MODE%"=="rollback" move "%~2" "%~2.hidden" >nul\r\nexit /b 0');
    const args = ["-AppHome", app];
    const bad = run(["-UnknownFlag", ...args]);
    expect(bad.exitCode).not.toBe(0);
    expect(bad.exitCode).not.toBe(3);
    expect(existsSync(dest)).toBe(false);
    const checked = run(args);
    if (checked.exitCode !== 0) throw Error(checked.stdout.toString() + checked.stderr.toString());
    expect(checked.stdout.toString()).toContain("OK py -3");
    expect(checked.stdout.toString()).toContain("Currently enrolled layouts: personal");
    expect(checked.stdout.toString()).not.toContain("wrong");
    expect(readFileSync(marker, "utf8")).toBe("herdr-remote-download copy v1\n");
    expect(existsSync(env.HERDR_APP_HOME)).toBe(false);
    const customDir = join(root, "configured [core] & tools");
    const standardDir = join(root, "Programs", "herdr-core");
    mkdirSync(customDir); mkdirSync(standardDir, { recursive: true });
    const configured = join(customDir, "herdr-core.exe"), standard = join(standardDir, "hc.exe");
    for (const file of [configured, standard]) writeFileSync(file, "core", { mode: 0o755 });
    const settings = join(app, "settings.json");
    writeFileSync(settings, "{broken");
    const unreadable = run(args);
    expect(unreadable.exitCode).toBe(3);
    expect(unreadable.stdout.toString()).toContain("Mod files are installed");
    expect(unreadable.stdout.toString()).toContain("settings.json");
    expect(existsSync(join(dest, "files.py"))).toBe(true);
    writeFileSync(settings, JSON.stringify({ core: configured }));
    const explicit = run(args);
    expect(explicit.exitCode).toBe(0);
    expect(explicit.stdout.toString()).toContain("OK hc / herdr-core (" + configured + ")");
    rmSync(join(bin, windows ? "herdr-core.cmd" : "herdr-core"));
    rmSync(configured);
    const fallback = run(args);
    expect(fallback.exitCode).toBe(0);
    expect(fallback.stdout.toString()).toContain("OK hc / herdr-core (" + standard + ")");
    if (!windows) {
      const [appPath, staged] = readFileSync(log, "utf8").split("\n");
      expect(appPath).toBe(app);
      expect(staged).toStartWith(join(mods, ".remote-download-install."));
    }
    writeFileSync(join(dest, "keep"), "original");
    for (const mode of ["reject", "rollback"]) {
      const failed = run(args, { CHECK_MODE: mode });
      expect(failed.exitCode).toBe(1);
      expect(readFileSync(join(dest, "keep"), "utf8")).toBe("original");
      expect(readdirSync(mods)).toEqual(["remote-download"]);
    }
    expect(run([], { HERDR_APP_HOME: app }).exitCode).toBe(0);
    expect(existsSync(join(dest, "keep"))).toBe(false);
    command("python", '[ "$1" = --version ] || exit 9; echo "Python 3.11.4"',
      'if not "%~1"=="--version" exit /b 9\r\necho Python 3.11.4');
    for (const [version, status] of [["Python 3.12.0", 1], ["Python 3.7.9", 0]]) {
      command("py", 'echo "' + version + '"; exit ' + status, 'echo ' + version + '\r\nexit /b ' + status);
      const fallback = run(args);
      expect(fallback.exitCode).toBe(0);
      expect(fallback.stdout.toString()).toContain("OK python (Python 3.11.4)");
    }
    rmSync(join(bin, windows ? "py.cmd" : "py"));
    expect(run(args).stdout.toString()).toContain("OK python (Python 3.11.4)");
    expect(run(["-Uninstall", ...args]).exitCode).toBe(0);
    mkdirSync(dest); writeFileSync(join(dest, "other"), "keep");
    expect(run(args).exitCode).toBe(1);
    expect(run(["-Uninstall", ...args]).exitCode).toBe(1);
    expect(readFileSync(join(dest, "other"), "utf8")).toBe("keep");
    rmSync(dest, { recursive: true });
    if (!windows) {
      const foreign = join(root, "somebody else");
      mkdirSync(foreign); writeFileSync(join(foreign, ".remote-download-install"), "herdr-remote-download copy v1\n");
      symlinkSync(foreign, dest);
      expect(run(["-Uninstall", ...args]).exitCode).toBe(1);
      expect(lstatSync(dest).isSymbolicLink()).toBe(true);
      rmSync(dest);
      symlinkSync(join(root, "missing"), dest);
      expect(run(args).exitCode).toBe(1);
      rmSync(dest);

      const shellEnv = { ...process.env, HERDR_APP_HOME: app, PATH: bin + ":" + process.env.PATH, CHECK_LOG: log };
      const sh = flags => Bun.spawnSync(["/bin/sh", join(repo, "install.sh"), ...flags], { env: shellEnv });
      expect(sh(["--link"]).exitCode).toBe(0);
      expect(run(args).exitCode).toBe(0);
      expect(lstatSync(dest).isDirectory()).toBe(true);
      expect(sh(["--uninstall"]).exitCode).toBe(0);
      expect(existsSync(dest)).toBe(false);
      expect(sh(["--copy"]).exitCode).toBe(0);
      expect(run(["-Uninstall", ...args]).exitCode).toBe(0);
      expect(existsSync(dest)).toBe(false);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 90000);

test.skipIf(!powershell || process.platform === "win32")("PowerShell selects the configured WSL distro and discovers an installed checker outside PATH", () => {
  const root = mkdtempSync(join(tmpdir(), "rd wsl "));
  const xdg = join(root, "xdg"), app = join(xdg, "herdr-app"), bin = join(root, "bin");
  const installed = join(root, "Programs", "herdr-app"), log = join(root, "distro");
  const guest = join(root, "guest"), guestBin = join(guest, "bin"), guestStandard = join(guest, ".local", "bin");
  const env = { ...process.env, HOME: root, HERDR_APP_HOME: "", XDG_CONFIG_HOME: xdg, LOCALAPPDATA: root, PATH: bin,
    WSL_LOG: log, TEST_GUEST_HOME: guest, TEST_GUEST_PATH: guestBin };
  const install = (overrides = {}) => Bun.spawnSync([powershell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(repo, "install.ps1")],
    { env: { ...env, ...overrides } });
  try {
    for (const dir of [app, bin, installed, guestBin, guestStandard]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(installed, "herdr-app.exe"), '#!/bin/sh\n[ "$1" = check ] && [ -f "$2/link.js" ] && printf "checked\\n" >> "$WSL_LOG"\n', { mode: 0o755 });
    const settings = join(app, "settings.json");
    const distro = "Test ' & $(not-a-command)";
    const name = "co ré [1] '\" & $(exit 9)";
    const configured = join(guest, name), onPath = join(guestBin, "hc"), standard = join(guestStandard, "herdr-core");
    for (const file of [configured, onPath, standard]) writeFileSync(file, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(settings, JSON.stringify({ wsl: distro, core: "~/" + name }));
    writeFileSync(join(guestBin, "python3"), '#!/bin/sh\necho "Python 3.11.0"\n', { mode: 0o755 });
    // Run the actual guest probe with the fixture's login HOME and PATH.
    writeFileSync(join(bin, "wsl.exe"), [
      "#!/bin/sh", '[ "$1" = -d ] && [ "$3" = -e ] && [ "$4" = sh ] || exit 4',
      'printf "%s\\n" "$2" >> "$WSL_LOG"', 'export HOME="$TEST_GUEST_HOME" PATH="$TEST_GUEST_PATH"',
      'case "$5" in', '  -lc) exec /bin/sh -c "$6" ;;',
      '  -ls) [ "$6" = -- ] && [ -z "$TEST_CORE_UNREACHABLE" ] || exit 1',
      '       shift 6; exec /bin/sh -s -- "$@" ;;', '  *) exit 4 ;;', "esac", ""
    ].join("\n"), { mode: 0o755 });
    const ok = install();
    expect(ok.exitCode).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["checked", distro, distro]);
    expect(ok.stdout.toString()).toContain("WSL distro " + distro);
    expect(ok.stdout.toString()).toContain("OK hc / herdr-core (" + configured + ")");
    rmSync(configured);
    expect(install().stdout.toString()).toContain("OK hc / herdr-core (" + onPath + ")");
    writeFileSync(settings, JSON.stringify({ wsl: distro }));
    writeFileSync(onPath, "MZ"); // A Windows binary exposed by WSL interop.
    expect(install().stdout.toString()).toContain("OK hc / herdr-core (" + standard + ")");
    const unresolved = install({ TEST_CORE_UNREACHABLE: "1" });
    expect(unresolved.exitCode).toBe(0);
    expect(unresolved.stdout.toString()).toContain("standard install locations in WSL distro");
    rmSync(join(guestBin, "python3"));
    const noPython = install();
    expect(noPython.exitCode).toBe(3);
    expect(noPython.stdout.toString()).toContain("MISSING working python3");
    expect(noPython.stdout.toString()).toContain("OK hc / herdr-core (" + standard + ")");
    rmSync(join(bin, "wsl.exe"));
    expect(install().exitCode).toBe(3);
    writeFileSync(settings, "{bad");
    expect(install().exitCode).toBe(3);
    writeFileSync(settings, "{}");
    writeFileSync(join(bin, "python"), '#!/bin/sh\necho "Python 3.7.9"\n', { mode: 0o755 });
    const missing = install();
    expect(missing.exitCode).toBe(3);
    expect(missing.stdout.toString()).toContain("MISSING working python");
    expect(missing.stdout.toString()).toContain("Core not located in settings.json, standard install locations, or the current PATH");
    writeFileSync(join(bin, "python"), '#!/bin/sh\necho "Python 3.11.0"\n', { mode: 0o755 });
    expect(install().exitCode).toBe(0);
    const cargo = join(root, ".cargo", "bin");
    mkdirSync(cargo, { recursive: true });
    writeFileSync(join(cargo, "herdr-core.exe"), "core", { mode: 0o755 });
    expect(install().stdout.toString()).toContain("OK hc / herdr-core (" + join(cargo, "herdr-core.exe") + ")");
    writeFileSync(join(bin, "hc"), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    expect(install().exitCode).toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 60000);
