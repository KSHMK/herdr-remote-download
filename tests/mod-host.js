import { mock } from "bun:test";

export const runtime = {};
const names = ["checking", "props", "openOverlay", "closeOverlay", "pickFolder", "notify", "window", "appHome",
  "exec", "spaces", "focused", "panes", "terminalRows", "machines", "run", "settings", "theme"];
mock.module("herdr", () => Object.fromEntries(names.map(name => [name, (...args) => runtime.host[name](...args)])));

mock.module("gpui-kit", () => ({ View: class {}, image: path => runtime.element().child(path), div: () => runtime.element() }));
mock.module("gpui-base", () => ({ h_flex: () => runtime.element(), v_flex: () => runtime.element(), Editor: {}, EditorState: {}, Input: {}, InputState: {} }));
