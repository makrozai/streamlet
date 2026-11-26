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
  $("design-status").textContent =
    `Loaded “${result.name}” — ${result.files.manifest ? "widget.json" : "no manifest"}, ` +
    `index.html, ${result.files.css ? "style.css" : "no css"}, ${result.files.js ? "widget.js" : "no js"}.`;
  $("widget-id").value = defaultWidgetId();
  show($("compile-ok"), false);
  show($("url-strip"), false);
  show($("preview-wrap"), false);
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

  $("import-builtin-btn").addEventListener("click", async () => {
    if (state.builtIns.length === 0) {
      state.builtIns = await api.listBuiltIns();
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
      select.addEventListener("change", async () => {
        const result = await api.importBuiltIn(select.value);
        await onDesignLoaded(result, "design-error");
      });
      $("import-builtin-btn").before(select);
    }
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
  });

  $("copy-url-btn").addEventListener("click", async () => {
    const url = $("widget-url").textContent;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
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
