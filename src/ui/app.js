/* Stream Widgets Connector — renderer logic (plain JS, no framework).
   All design/wizard/settings rules live in the tested pure functions behind
   `window.shellApi` (see src/ui/designer.ts, wizard.ts, settings.ts); this
   file only renders state and forwards user input. */

"use strict";

const api = window.shellApi;

const state = {
  types: [],
  guide: [],
  design: null, // { name, files: { html, css?, js?, manifest } }
  builtIns: [],
  baseUrl: "http://localhost:8710",
  channels: [],
  compileCount: 0,
};

/* ── tiny DOM helpers ─────────────────────────────────────────── */

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Renders guidance text: `code` spans and {{swc:…}} tokens as signal chips. */
function renderRich(text) {
  let html = escapeHtml(text);
  html = html.replace(/\{\{[^}]*\}\}/g, (match) => `<span class="token">${match}</span>`);
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  return html;
}

function show(element, visible) {
  element.hidden = !visible;
}

/**
 * Copies text to the clipboard. The renderer runs on `file://`, which is not a
 * secure context, so `navigator.clipboard` is unavailable there - fall back to
 * a hidden textarea + `document.execCommand("copy")`.
 */
async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "-1000px";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("copy command failed");
}

/* ── navigation ───────────────────────────────────────────────── */

function switchScreen(name) {
  for (const item of document.querySelectorAll(".rail-item")) {
    if (item.dataset.screen === name) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  for (const screen of document.querySelectorAll(".screen")) {
    screen.hidden = screen.id !== `screen-${name}`;
  }
}

/* ── channels (connection wizard) ─────────────────────────────── */

async function refreshChannels() {
  const info = await api.getState();
  state.channels = info.channels;
  state.baseUrl = `http://localhost:${info.port}`;
  renderAccount(info.account);

  const list = $("channel-list");
  list.innerHTML = "";
  for (const channel of info.channels) {
    const li = document.createElement("li");
    const slug = document.createElement("span");
    slug.className = "slug";
    slug.textContent = channel.slug;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = channel.channelId ? `id ${channel.channelId}` : "resolving…";
    li.append(slug, meta);
    list.append(li);
  }
  show($("channel-empty"), info.channels.length === 0);

  const lamp = $("lamp");
  lamp.dataset.state = info.channels.length > 0 ? "live" : "idle";
  $("topbar-status").textContent =
    info.channels.length > 0
      ? `${info.channels.map((c) => c.slug).join(", ")} · serving :${info.port}`
      : `no channels · serving :${info.port}`;

  const select = $("widget-channel");
  select.innerHTML = "";
  for (const channel of info.channels) {
    const option = document.createElement("option");
    option.value = channel.channelId ?? "";
    option.textContent = channel.channelId
      ? `${channel.slug} (id ${channel.channelId})`
      : `${channel.slug} (resolving…)`;
    select.append(option);
  }
  if (info.channels.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "add a channel first";
    select.append(option);
    $("compile-btn").disabled = true;
  } else {
    $("compile-btn").disabled = false;
  }
}

function initChannels() {
  $("add-channel-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("slug-input");
    const error = $("slug-error");
    error.textContent = "";
    const result = await api.addChannel(input.value);
    if (!result.ok) {
      error.textContent = result.message;
      input.focus();
      return;
    }
    input.value = "";
    await refreshChannels();
    await refreshWidgetsNote();
  });

  const account = $("account-btn");
  account.addEventListener("click", async () => {
    const hint = $("account-hint");
    const result = await api.beginConnect();
    if (!result.ok) {
      hint.textContent = result.message;
      return;
    }
    hint.textContent = "Finish the sign-in in the browser window that just opened.";
    await refreshChannels();
  });
}

/** Renders the account action from the wizard's pure state builder. */
function renderAccount(account) {
  if (!account) return;
  const btn = $("account-btn");
  btn.disabled = !account.enabled;
  btn.textContent = account.label;
  $("account-hint").textContent = account.hint;
}

/* ── designer ─────────────────────────────────────────────────── */

function renderTypes() {
  const select = $("type-select");
  select.innerHTML = "";
  for (const type of state.types) {
    const option = document.createElement("option");
    option.value = type.id;
    option.textContent = type.label;
    select.append(option);
  }
  select.value = "pill-last-follower";
  renderGuide();
}

async function renderGuide() {
  const typeId = $("type-select").value;
  const type = state.types.find((entry) => entry.id === typeId);
  $("type-description").textContent = type ? type.description : "";
  state.guide = await api.guide(typeId);

  const list = $("guide-list");
  list.innerHTML = "";
  for (const entry of state.guide) {
    const li = document.createElement("li");

    const left = document.createElement("div");
    const token = document.createElement("span");
    token.className = "token";
    token.textContent = `{{${entry.variableId}}}`;
    const label = document.createElement("div");
    label.className = "var-label";
    label.textContent = entry.label;
    left.append(token, label);

    const right = document.createElement("div");
    right.className = "guidance";
    right.innerHTML = renderRich(entry.guidance);

    li.append(left, right);
    list.append(li);
  }
}

function defaultWidgetId() {
  const typeId = $("type-select").value || "widget";
  const name = state.design ? state.design.name : "design";
  const slug = `${typeId}-${name}`.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return slug.slice(0, 48) || "widget";
}

async function onDesignLoaded(result, errorTarget) {
  if (!result.ok) {
    $(errorTarget).textContent = result.message;
    return;
  }
  $(errorTarget).textContent = "";
  state.design = { name: result.name, files: result.files };
  $("design-system-toggle").checked = result.designSystem !== false;
  $("design-status").textContent =
    `Loaded “${result.name}” — ${result.files.manifest ? "widget.json" : "no manifest"}, ` +
    `index.html, ${result.files.css ? "style.css" : "no css"}, ${result.files.js ? "widget.js" : "no js"}.`;
  $("widget-id").value = defaultWidgetId();
  show($("compile-ok"), false);
  show($("url-strip"), false);
  show($("preview-wrap"), false);
  show($("config-panel"), false);
  $("compile-issues").innerHTML = "";
}

function initDesigner() {
  $("type-select").addEventListener("change", () => {
    void renderGuide();
  });

  $("import-folder-btn").addEventListener("click", async () => {
    const result = await api.pickDesignFolder();
    if (result.canceled) return;
    await onDesignLoaded(result, "design-error");
  });

  /** Loads one built-in package into the designer (sets state.design). */
  async function loadBuiltIn(name) {
    if (!name) return;
    const result = await api.importBuiltIn(name);
    await onDesignLoaded(result, "design-error");
  }

  $("import-builtin-btn").addEventListener("click", async () => {
    if (state.builtIns.length === 0) {
      try {
        state.builtIns = await api.listBuiltIns();
      } catch (error) {
        $("design-error").textContent = `Could not list built-in designs: ${
          error && error.message ? error.message : error
        }`;
        return;
      }
    }
    if (state.builtIns.length === 0) {
      $("design-error").textContent = "No built-in designs found.";
      return;
    }
    let select = $("builtin-select");
    if (!select) {
      select = document.createElement("select");
      select.id = "builtin-select";
      select.setAttribute("aria-label", "Built-in design");
      for (const name of state.builtIns) {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        select.append(option);
      }
      select.addEventListener("change", () => {
        if (select.value) void loadBuiltIn(select.value);
      });
      $("import-builtin-btn").before(select);
    }
    // A bare click must load a design. Previously only a *change* did, so the
    // first (pre-selected) option never loaded and Compile then complained
    // "import a design first" with no URL to copy.
    await loadBuiltIn(select.value || state.builtIns[0]);
    select.focus();
  });

  $("compile-btn").addEventListener("click", async () => {
    const issues = $("compile-issues");
    issues.innerHTML = "";
    show($("compile-ok"), false);
    if (!state.design) {
      $("design-error").textContent = "Import a design folder or pick a built-in first.";
      return;
    }
    const result = await api.compileDesign({
      widgetId: $("widget-id").value.trim(),
      channelId: $("widget-channel").value,
      files: state.design.files,
      designSystem: $("design-system-toggle").checked,
    });
    if (!result.ok) {
      for (const issue of result.issues) {
        const li = document.createElement("li");
        li.innerHTML = renderRich(issue.message);
        issues.append(li);
      }
      show($("url-strip"), false);
      show($("preview-wrap"), false);
      return;
    }
    show($("compile-ok"), true);
    state.compileCount += 1;
    $("widget-url").textContent = result.url;
    show($("url-strip"), true);
    const frame = $("preview-frame");
    frame.src = `${result.url}?preview=${state.compileCount}`;
    show($("preview-wrap"), true);
    await renderConfigPanel(result);
  });

  $("copy-url-btn").addEventListener("click", async () => {
    const url = $("widget-url").textContent.trim();
    if (!url) {
      $("design-error").textContent = "Compile a widget first — there is no URL to copy yet.";
      return;
    }
    try {
      await copyText(url);
      $("copy-url-btn").textContent = "Copied";
      setTimeout(() => {
        $("copy-url-btn").textContent = "Copy OBS URL";
      }, 1200);
    } catch {
      $("design-error").textContent = "Copy failed — select the URL and copy it manually.";
    }
  });
}

async function refreshWidgetsNote() {
  const widgets = await api.listWidgets();
  if (widgets.length > 0 && !state.design) {
    $("design-status").textContent =
      `Serving ${widgets.length} compiled widget(s): ${widgets.map((w) => w.id).join(", ")}.`;
  }
}

/* ── widget configuration (goal + texts, T17b) ────────────────── */

const configPanel = {
  slots: [],
  goal: null,
};

function slotInputId(key) {
  return `slot-${key.replace(/[^A-Za-z0-9_-]+/g, "-")}`;
}

/** Builds the panel for the compiled instance and seeds it from settings. */
async function renderConfigPanel(compileResult) {
  configPanel.slots = compileResult.textSlots ?? [];
  configPanel.goal = compileResult.goal ?? null;
  show($("config-goal"), Boolean(configPanel.goal));

  const wrap = $("config-texts");
  wrap.innerHTML = "";
  for (const slot of configPanel.slots) {
    const field = document.createElement("div");
    field.className = "field";
    const label = document.createElement("label");
    label.textContent = slot.label;
    label.htmlFor = slotInputId(slot.key);
    const input = document.createElement("input");
    input.type = "text";
    input.id = slotInputId(slot.key);
    input.dataset.slotKey = slot.key;
    input.value = slot.default;
    input.placeholder = slot.default;
    field.append(label, input);
    wrap.append(field);
  }
  show(wrap, configPanel.slots.length > 0);

  $("config-error").textContent = "";
  $("goal-config-error").textContent = "";
  show($("config-ok"), false);
  show($("config-panel"), true);

  const saved = await api.widgetConfig($("widget-id").value.trim());
  if (saved && saved.ok) {
    const goal = saved.config && saved.config.goal;
    $("config-goal-target").value = goal ? goal.target : "";
    $("config-goal-mode").value = goal && goal.mode ? goal.mode : "total";
    for (const input of wrap.querySelectorAll("input")) {
      const value = saved.config && saved.config.texts && saved.config.texts[input.dataset.slotKey];
      input.value = value !== undefined ? value : "";
    }
    if (configPanel.goal) $("goal-readout").textContent = saved.readout.label;
  }
}

/** Live readout: recompute against the target currently typed in. */
async function refreshReadout() {
  if ($("config-panel").hidden || !configPanel.goal) return;
  const result = await api.widgetConfig(
    $("widget-id").value.trim(),
    $("config-goal-target").value,
  );
  if (result && result.ok) $("goal-readout").textContent = result.readout.label;
}

function initConfig() {
  $("config-goal-target").addEventListener("input", () => void refreshReadout());

  $("save-config-btn").addEventListener("click", async () => {
    $("config-error").textContent = "";
    $("goal-config-error").textContent = "";
    show($("config-ok"), false);
    if (!state.design) {
      $("config-error").textContent = "Import a design folder or pick a built-in first.";
      return;
    }

    const texts = {};
    for (const input of document.querySelectorAll("#config-texts input")) {
      texts[input.dataset.slotKey] = input.value;
    }
    const result = await api.saveWidgetConfig({
      widgetId: $("widget-id").value.trim(),
      files: state.design.files,
      designSystem: $("design-system-toggle").checked,
      config: {
        goalTarget: $("config-goal-target").value,
        goalMode: $("config-goal-mode").value,
        texts,
      },
    });

    if (!result.ok) {
      for (const issue of result.issues || []) {
        const target =
          issue.field === "goalTarget" || issue.field === "goalMode"
            ? "goal-config-error"
            : "config-error";
        $(target).textContent = issue.message;
      }
      return;
    }

    show($("config-ok"), true);
    if (configPanel.goal) $("goal-readout").textContent = result.readout.label;
    // The instance recompiled in place: the preview refreshes at the same URL.
    state.compileCount += 1;
    $("preview-frame").src = `${result.url}?preview=${state.compileCount}`;
  });

  // Keep the readout live while the panel sits open (in-process snapshot).
  setInterval(() => void refreshReadout(), 5000);
}

/* ── settings ─────────────────────────────────────────────────── */

function settingsFieldId(field) {
  return field === "followersEvery" ? "goal-every-error" : `goal-${field}-error`;
}

async function loadSettings() {
  const info = await api.getState();
  const goals = info.settings.goals;
  $("goal-followers").value = goals.followers ?? "";
  $("goal-kicks").value = goals.kicks ?? "";
  $("goal-subs").value = goals.subs ?? "";
  $("goal-every").value = goals.followersEvery ?? "";
  $("keyword-rules").value = info.settings.keywordRules ?? "";
}

function initSettings() {
  $("save-settings-btn").addEventListener("click", async () => {
    $("settings-ok").hidden = true;
    for (const id of [
      "goal-followers-error",
      "goal-kicks-error",
      "goal-subs-error",
      "goal-every-error",
      "keyword-rules-error",
    ]) {
      $(id).textContent = "";
    }

    const result = await api.saveSettings({
      goals: {
        followers: $("goal-followers").value,
        kicks: $("goal-kicks").value,
        subs: $("goal-subs").value,
        followersEvery: $("goal-every").value,
      },
      keywordRules: $("keyword-rules").value,
    });

    if (result.issues.length > 0) {
      for (const issue of result.issues) {
        const target = issue.field === "keywordRules" ? "keyword-rules-error" : settingsFieldId(issue.field);
        $(target).textContent = issue.message;
      }
      return;
    }
    $("settings-ok").hidden = false;
  });
}

/* ── boot ─────────────────────────────────────────────────────── */

async function boot() {
  initChannels();
  initDesigner();
  initConfig();
  initSettings();

  for (const item of document.querySelectorAll(".rail-item")) {
    item.addEventListener("click", () => switchScreen(item.dataset.screen));
  }

  try {
    state.types = await api.widgetTypes();
    renderTypes();
    await loadSettings();
    await refreshChannels();
    await refreshWidgetsNote();
  } catch (error) {
    $("topbar-status").textContent = `failed to load: ${error.message}`;
    $("lamp").dataset.state = "error";
  }
}

void boot();
