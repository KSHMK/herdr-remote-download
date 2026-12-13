import * as herdr from "herdr";
import { linkInfo, resolveClick, terminalRow } from "./paths.js";

function viewport(source) {
  if (!source.terminal || typeof herdr.terminalRows !== "function") return [];
  try {
    const pane = typeof herdr.panes === "function" && herdr.panes().find(p =>
      (source.pane && p.pane === source.pane) || p.terminal === source.terminal);
    let from, count;
    if (pane?.scroll) {
      const { offset, len } = pane.scroll;
      if (len > 120) {
        const bottom = offset + len;
        from = Math.max(0, bottom - 128);
        count = bottom - from;
      } else {
        from = Math.max(0, offset - 4);
        count = len + 8;
      }
    } else {
      const total = herdr.terminalRows(source.terminal, 0, 1)?.total;
      if (!total) return [];
      count = Math.min(128, total);
      from = total - count;
    }
    const page = herdr.terminalRows(source.terminal, from, count);
    return (page?.rows || []).map(terminalRow);
  } catch { return []; }
}

export function handleLink({ link, source }) {
  if (!source.machine || link.kind !== "file") return "pass";
  let result = { paths: [] }, error;
  try {
    result = link.path ? { paths: [link.path], presentation: linkInfo(link.path, [link.path]) } : resolveClick(link.raw, source.cwd, /^file:/i.test(link.raw) ? [] : viewport(source));
  } catch (cause) { error = String(cause); }
  const info = result.presentation;
  const rows = (info?.ambiguous ? 4 : info?.folder ? 2 : 3) + (info?.image ? 1 : 0);
  herdr.openOverlay({ mod: "remote-download", kind: "popup", at: "pointer", width: 300,
    height: { 2: 124, 3: 152, 4: 184, 5: 216 }[rows],
    props: { mode: "link", machine: source.machine, sourcePane: source.pane, ...result, error: error || null } });
  return "handled";
}
