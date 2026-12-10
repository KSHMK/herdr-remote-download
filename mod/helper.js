import { appHome, exec, settings, window } from "herdr";

export async function fileAction(action, machine, paths, { folder, browseFileParent } = {}) {
  const windows = window()?.platform === "windows";
  const wsl = windows && Boolean(settings()?.wsl);
  const script = appHome() + "/mods/remote-download/files.py";
  const data = JSON.stringify({ action, machine, paths, folder, browseFileParent, wsl });
  const options = { timeout: 600000 };
  let result;
  if (wsl) {
    result = await exec("sh", ["-c", 'p=$(wslpath -u "$1") || exit 1; exec python3 "$p" "$2"', "remote-download", script, data], options);
  } else if (windows) {
    try { result = await exec("py", ["-3", script, data], options); }
    catch (error) {
      if (!String(error).includes("cannot run py:")) throw error;
      result = await exec("python", [script, data], options);
    }
  } else {
    result = await exec("python3", [script, data], options);
  }
  if (result.code !== 0) throw Error(result.stderr.trim() || "File operation failed");
  return JSON.parse(result.stdout);
}
