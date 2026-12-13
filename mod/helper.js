import { appHome, exec, settings, window } from "herdr";

export async function fileAction(action, machine, paths, { folder, browseFileParent } = {}) {
  const windows = window()?.platform === "windows";
  const wsl = windows && Boolean(settings()?.wsl);
  const home = appHome();
  const script = home + "/mods/remote-download/files.py";
  const data = JSON.stringify({ action, machine, paths, folder, browseFileParent, wsl, appHome: home });
  const options = { timeout: action === "resolve" ? 15000 : 600000 };
  let result;
  if (wsl) {
    result = await exec("sh", ["-c", 'p=$(wslpath -u "$1") || exit 1; exec python3 "$p" "$2"', "remote-download", script, data], options);
  } else if (windows) {
    // The Windows launcher probe and the file helper share the Copy timeout.
    const deadline = Date.now() + options.timeout;
    function runPython(command, args) {
      if (action !== "resolve") return exec(command, args, options);
      const timeout = deadline - Date.now();
      if (timeout <= 0) throw Error("Path resolution timed out");
      return exec(command, args, { timeout });
    }
    try {
      const probe = await exec("py", ["-3", "--version"], action === "resolve" ? options : {});
      const version = /^Python 3\.(\d+)/.exec((probe.stdout || probe.stderr || "").trim());
      if (probe.code === 0 && version && Number(version[1]) >= 8) {
        result = await runPython("py", ["-3", script, data]);
      }
    } catch (error) {
      if (!String(error).includes("cannot run py:")) throw error;
    }
    if (!result) result = await runPython("python", [script, data]);
  } else {
    result = await exec("python3", [script, data], options);
  }
  if (result.code !== 0) throw Error(result.stderr.trim() || "File operation failed");
  return JSON.parse(result.stdout);
}
