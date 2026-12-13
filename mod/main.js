import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState, Input, InputState } from "gpui-base";
import { checking, closeOverlay, focused, machines, notify, openOverlay, panes, pickFolder, props, run, spaces, theme } from "herdr";
import { fileAction } from "./helper.js";
import { fileTitle, isImagePath, linkInfo, resolvePath, sourceFolder } from "./paths.js";

function button(id, label, activate, primary = false) {
  const t = theme();
  return h_flex().id(id).h(28).flex_none().px(8).items_center().rounded(5)
    .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
    .text_size(12).cursor_pointer().hover(s => s.opacity(0.8))
    .on_click((_e, cx) => activate(cx)).child(label);
}

function caption(text) { return div().text_size(12).text_color(theme().muted).child(text); }
function formatSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MiB";
}
function leaf(path) { return path.split(/[\\/]/).pop() || path; }
function parent(path) {
  const stripped = path.replace(/[\\/]+$/, "");
  if (!stripped || /^[A-Za-z]:$/.test(stripped)) return path;
  const i = Math.max(stripped.lastIndexOf("/"), stripped.lastIndexOf("\\"));
  if (i < 0) return path;
  return i <= 0 || /^[A-Za-z]:$/.test(stripped.slice(0, i)) ? stripped.slice(0, i + 1) : stripped.slice(0, i);
}

export default class RemoteDownload extends View {
  init(_props, cx) {
    if (checking()) return;
    const p = props() || {};
    this.mode = p.mode || "dialog";
    this.request = 0;
    this.paths = p.paths;
    this.presentation = p.presentation;
    this.literalPath = p.literalPath;
    if (this.mode === "transfer") {
      this.action = p.action;
      cx.spawn(async cx => {
        try {
          if (p.action === "copy") {
            const resolved = await fileAction("resolve", p.machine, p.paths).catch(() => null);
            const path = resolved?.path || p.literalPath || p.paths[0];
            cx.write_to_clipboard(path);
            notify({ title: "Copied remote path", body: path, level: "info", timeout: 2500 });
            return;
          }
          const folder = p.action === "save" ? await pickFolder({ prompt: "Save file to folder" }) : undefined;
          if (p.action === "save" && !folder) return;
          const result = await fileAction(p.action, p.machine, p.paths, { folder });
          const title = p.action === "save" ? "File saved" : result.revealed ? "Shown in folder" : "Opened locally";
          notify({ title, body: result.path, level: "success" });
        } catch (error) {
          const titles = { save: "Could not save file", open: "Could not open file", copy: "Could not copy remote path" };
          notify({ title: titles[p.action], body: String(error), level: "error" });
        } finally { closeOverlay(p.overlay); }
      });
      return;
    }
    const space = spaces().find(s => s.active);
    const focus = focused(), allPanes = panes();
    const origin = sourceFolder(focus, space, allPanes, p.beside === true);
    this.error = p.error;
    this.machine = p.machine === undefined ? origin.machine : p.machine;
    this.cwd = p.cwd || origin.cwd;
    this.origin = origin;
    this.sourcePane = p.sourcePane;
    this.sourceCwd = this.cwd;
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.rows = [];
    if (this.mode === "image") {
      this.show(this.paths, cx);
    } else if (this.mode === "browser") {
      this.browseFileParent = p.browseFileParent;
      if (p.paths?.length) this.sourcePane = null;
      else if (!p.cwd) this.sourcePane = origin.pane;
      this.list(p.paths?.length ? p.paths : [this.cwd], cx);
    } else if (this.mode === "dialog") {
      this.input = InputState.new({ placeholder: "File path" });
      this.input.on("change", (_event, cx) => cx.notify());
      this.input.on("submit", (_event, cx) => this.transfer("open", null, cx));
      this.input.focus();
      if (!this.machine) this.machine = this.connected()[0]?.name || null;
      if (this.machine !== this.origin.machine) this.cwd = "~";
    }
  }

  connected() { return machines().filter(m => m.name && m.layout === "ready"); }

  close() {
    this.request++;
    this.editor?.release();
    this.input?.release();
  }

  selectMachine(machine, cx) {
    this.machine = machine;
    this.cwd = machine === this.origin.machine ? this.origin.cwd : "~";
    this.chooseMachine = false;
    this.input.focus();
    cx.notify();
  }

  transfer(action, paths, cx) {
    try {
      if (!paths) {
        if (!this.machine) throw Error("Choose a connected remote machine.");
        paths = resolvePath(this.input.value(), this.cwd);
      }
    } catch (error) { this.error = error.message; cx.notify(); return; }
    const overlay = props()?.overlay;
    const target = { machine: this.machine, paths, literalPath: this.literalPath, presentation: this.presentation };
    if (action === "image") {
      openOverlay({ mod: "remote-download", kind: "window", width: 760, height: 560,
        props: { ...target, mode: "image" } });
    } else {
      // The popup loses its tasks on dismissal, so the transfer owns its result.
      openOverlay({ mod: "remote-download", kind: "window", width: 320, height: 58,
        props: { ...target, mode: "transfer", action } });
    }
    if (overlay && (this.mode === "link" || this.mode === "dialog")) closeOverlay(overlay);
  }

  browseFolder() {
    const popup = props();
    const target = { mod: "remote-download", props: { mode: "browser", machine: this.machine, paths: this.paths,
      browseFileParent: this.presentation?.ambiguous === true } };
    if (this.sourcePane && panes().some(p => p.pane === this.sourcePane)) {
      run("pane.split", { ...target, direction: "right", pane: this.sourcePane });
    } else {
      run("tab.new", { ...target, name: "Remote Files" });
    }
    closeOverlay(popup.overlay);
  }

  list(paths, cx) {
    const id = ++this.request;
    this.editor?.release(); this.editor = null;
    this.file = null; this.preview = null; this.error = null;
    this.listing = true; this.rows = []; this.limited = false; this.skipped = 0; this.cwd = paths[0];
    this.folderPaths = paths;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await fileAction("list", this.machine, paths, { browseFileParent: this.browseFileParent });
        if (id !== this.request) return;
        this.browseFileParent = false;
        this.folderPaths = [result.path];
        this.cwd = result.path; this.rows = result.entries; this.limited = result.limited; this.skipped = result.skipped;
      } catch (error) { if (id === this.request) this.error = String(error); }
      finally { if (id === this.request) { this.listing = false; cx.notify(); } }
    });
  }

  show(paths, cx) {
    const id = ++this.request;
    this.file = paths[0]; this.error = null; this.preview = null;
    this.editor?.release(); this.editor = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await fileAction("preview", this.machine, paths);
        if (id !== this.request) return;
        this.preview = result;
        if (this.mode === "browser" && result.kind === "text") {
          this.editor = EditorState.new({ value: result.text, readonly: true, language: leaf(result.path).split(".").pop() });
        }
      } catch (error) { if (id === this.request) this.error = String(error); }
      finally { if (id === this.request) cx.notify(); }
    });
  }

  actions(id, paths, makeButton = button) {
    return h_flex().flex_none().gap(5)
      .child(makeButton(id + "-open", "Open locally", cx => this.transfer("open", paths, cx)))
      .child(makeButton(id + "-save", "Save to folder…", cx => this.transfer("save", paths, cx)));
  }

  linkView(cx) {
    const paths = this.paths, t = theme();
    if (!paths.length) return v_flex().p(10).gap(8).child(caption(this.error)).child(button("dismiss", "Dismiss", () => closeOverlay(props().overlay)));
    const item = (id, text, action) => div().id(id).w_full().h(29).px(8).rounded(5).cursor_pointer()
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx)).child(text);
    const { title, folder, ambiguous, image: canPreview } = this.presentation || linkInfo(paths[0], paths);
    return v_flex().size_full().p(6).bg(t.popover).child(div().px(8).pb(5).truncate().text_ellipsis_middle().text_color(t.muted).child(title))
      .when(canPreview, el => el.child(item("image", "Preview in Herdr", cx => this.transfer("image", paths, cx))))
      .when(!folder || ambiguous, el => el.child(item("open", "Open locally", cx => this.transfer("open", paths, cx)))
        .child(item("save", "Save to folder…", cx => this.transfer("save", paths, cx))))
      .when(folder || ambiguous, el => el.child(item("browse", "Browse folder", () => this.browseFolder())))
      .child(item("copy", "Copy remote path", cx => this.transfer("copy", paths, cx)));
  }

  dialogView() {
    const t = theme(), connected = this.connected();
    const browse = () => {
      const id = props()?.overlay;
      run("tab.new", { name: "Remote Files", mod: "remote-download",
        props: { mode: "browser", machine: this.origin.machine, cwd: this.origin.cwd, sourcePane: this.origin.pane } });
      if (id) closeOverlay(id);
    };
    return v_flex().size_full().p(16).gap(10).bg(t.popover)
      .child(div().text_size(15).font_semibold().truncate().text_ellipsis_middle().child(fileTitle(this.input?.value() || "") || "Download a remote file"))
      .child(h_flex().gap(8).items_center().child(caption("Machine"))
        .child(button("machine", this.machine || "Choose a machine", cx => { this.chooseMachine = !this.chooseMachine; cx.notify(); })))
      .when(this.chooseMachine, el => el.child(v_flex().id("machines").max_h(84).overflow_y_scrollbar()
        .children(connected.map(m => button("host-" + m.name, m.name, cx => this.selectMachine(m.name, cx))))))
      .when(!connected.length && !this.machine, el => el.child(caption("Connect a remote machine in Herdr Settings.")))
      .child(caption("Folder · " + (this.cwd || "~")))
      .child(this.input ? Input.new(this.input).h(34).px(8).rounded(5).bg(t.background).border_1().border_color(t.input)
        : div().h(34).child(caption("File path")))
      .child(h_flex().gap(6).flex_wrap()
        .when(isImagePath(this.input?.value()), el => el.child(button("image", "Preview", cx => this.transfer("image", null, cx))))
        .child(button("open", "Open locally", cx => this.transfer("open", null, cx), true))
        .child(button("save", "Save to folder…", cx => this.transfer("save", null, cx)))
        .child(button("browse", "Browse terminal folder", browse)))
      .when(Boolean(this.error), el => el.child(caption(this.error)));
  }

  previewBody() {
    if (this.error) return div().p(14).child(caption(this.error));
    const preview = this.preview;
    if (!preview) return div().p(14).child(caption("Loading preview…"));
    if (preview.kind === "image") {
      return div().flex_1().min_h(0).min_w(0).p(12).overflow_hidden().flex().items_center().justify_center()
        .child(image(preview.assetPath).size_full());
    }
    let message = this.mode === "image" || isImagePath(this.file) ? "Unable to display this image" : "Binary file";
    if (preview.reason === "dimensions") {
      message = "Image dimensions exceed the in-app preview limit";
    } else if (preview.kind === "large") {
      message = preview.limit ? "Exceeds the 16 MiB image preview limit" : "Exceeds the 256 KiB text preview limit";
    }
    return v_flex().m(12).p(14).gap(6).rounded(7).border_1().border_color(theme().border)
      .when(this.mode === "browser", el => el.child(div().font_semibold().truncate().text_ellipsis_middle().child(leaf(this.file))))
      .child(caption(this.mode === "image" ? message : message + " · " + formatSize(preview.size)));
  }

  imageView() {
    const t = theme(), preview = this.preview;
    const title = preview?.path ? fileTitle(preview.path, [preview.path]) :
      this.presentation?.title || fileTitle(this.paths[0], this.paths);
    const metadata = [this.machine || "Local"];
    if (preview?.width && preview.height) metadata.push(preview.width + " × " + preview.height);
    if (preview) metadata.push(formatSize(preview.size));
    // Only the floating window drags on mouse-down. Its buttons must take focus themselves.
    const viewerButton = (id, label, activate) => button(id, label, activate)
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.focus.focus();
      });
    const header = h_flex().h(60).flex_none().items_center().gap(6).px(12).bg(t.popover).border_b(1).border_color(t.border)
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(div().font_semibold().truncate().text_ellipsis_middle().child(title))
        .child(caption(metadata.join(" · ")).truncate()))
      .child(viewerButton("refresh", "Refresh", cx => this.show(this.paths, cx)))
      .child(this.actions("image", preview?.path ? [preview.path] : this.paths, viewerButton))
      .child(viewerButton("close", "×", () => closeOverlay(props().overlay)));
    return v_flex().size_full().min_h(0).bg(t.background).child(header).child(this.previewBody());
  }

  browserView() {
    const t = theme();
    const header = h_flex().flex_none().h(40).px(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(button("back", this.file ? "Back" : "Up", cx => this.list([this.file ? this.cwd : parent(this.cwd)], cx)))
      .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().child(this.file || this.cwd))
      .when(this.preview?.kind === "image", el => el.child(button("pop-out", "Pop out", cx =>
        this.transfer("image", [this.preview.path], cx))))
      .child(this.file ? this.actions("preview", [this.file]) : button("reload", "Refresh", cx => this.list(this.folderPaths, cx)));
    const page = v_flex().size_full().min_h(0).bg(t.background).child(header);
    if (this.file) {
      return page.child(this.editor ? Editor.new(this.editor).flex_1().min_h(0) : this.previewBody());
    }
    if (this.error) page.child(div().px(10).py(5).child(caption(this.error)));
    const rows = this.rows.map((row, i) => {
      const path = this.cwd.replace(/[\\/]$/, "") + "/" + row.name;
      const name = h_flex().id("entry-" + i).flex_1().min_w(0).h(32).items_center().cursor_pointer()
        .on_click((_e, cx) => row.dir ? this.list([path], cx) : this.show([path], cx))
        .child(div().truncate().child(row.name + (row.dir ? "/" : "")));
      return h_flex().id("row-" + i).px(7).gap(6).items_center().rounded(5).hover(s => s.bg(t.hover))
        .child(name).when(!row.dir, el => el.child(this.actions("file-" + i, [path])));
    });
    return page.child(v_flex().id("entries").flex_1().min_h(0).overflow_y_scrollbar().p(5).children(rows)
      .when(!rows.length && !this.error && !this.skipped, el => el.child(div().p(8).child(caption(this.listing ? "Loading files…" : "Empty folder"))))
      .when(Boolean(this.skipped), el => el.child(caption("Skipped filenames outside UTF-8 · " + this.skipped)))
      .when(this.limited, el => el.child(caption("Showing the first 500 entries"))));
  }

  render(cx) {
    if (this.mode === "transfer") {
      const labels = { save: "Saving to folder…", open: "Opening locally…", copy: "Copying path…" };
      return v_flex().size_full().px(10).py(6).bg(theme().popover).text_color(theme().foreground)
        .child(caption(labels[this.action]))
        .child(div().truncate().text_ellipsis_middle().child(this.presentation?.title || fileTitle(this.paths[0], this.paths)));
    }
    if (this.mode === "browser" && this.sourcePane && !checking()) {
      const cwd = panes().find(p => p.pane === this.sourcePane)?.cwd;
      if (cwd && cwd !== this.sourceCwd) {
        this.sourceCwd = cwd;
        this.list([cwd], cx);
      }
    }
    const t = theme();
    return v_flex().id("remote-download").when(Boolean(this.focus), el => el.track_focus(this.focus)).size_full().min_h(0).text_size(13).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && props()?.overlay) { closeOverlay(props().overlay); cx.stop_propagation(); }
        else if (e.key === "escape" && this.file) { this.list([this.cwd], cx); cx.stop_propagation(); }
      })
      .child(this.mode === "image" ? this.imageView() :
        this.mode === "link" ? this.linkView(cx) : this.mode === "browser" ? this.browserView() : this.dialogView());
  }
}
