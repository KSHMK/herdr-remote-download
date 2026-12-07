import { openOverlay } from "herdr";
import { resolvePath } from "./paths.js";

export function handleLink({ link, source }) {
  if (!source.machine || link.kind !== "file") return "pass";
  let paths, error;
  try { paths = link.path ? [link.path] : resolvePath(link.raw, source.cwd); }
  catch (cause) { error = String(cause); }
  openOverlay({ mod: "remote-download", kind: "popup", at: "pointer", width: 300, height: 152,
    props: { mode: "link", machine: source.machine, sourcePane: source.pane, paths: paths || [], error: error || null } });
  return "handled";
}
