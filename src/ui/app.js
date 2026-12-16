/* Stream Widgets Connector — renderer logic (plain JS, no framework).
   The widget-first Designer consumes the tested read/write IPC
   (widgetList / widgetDetail / widgetSaveConfig / replaceWidgetDesign /
   resetWidgetDesign); this file only renders state and forwards input. */

"use strict";

const api = window.shellApi;

const state = {
  channels: [],
  account: null,
  baseUrl: "http://localhost:8710",
  widgets: [],
  detail: null,
  dirty: false,
  previewMode: "demo",
  previewFit: true,
  previewBg: "dark",
  onboarding: { dismissed: false, copied: false },
  capture: null,
  /** Last widget-list load failed: the list shows a plain error + Reintentar. */
  widgetsError: false,
  /** Visible screen (channels | designer | settings); drives the poll pause. */
  screen: null,
  /** Last widget opened this session: the Designer entry auto-selects it (S32). */
  lastSelected: null,
};

/* ── tiny DOM helpers ─────────────────────────────────────────── */

const $ = (id) => document.getElementById(id);
const el = (tag, cls, html) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html !== undefined) node.innerHTML = html;
  return node;
};

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderRich(text) {
  let html = escapeHtml(text);
  html = html.replace(/\{\{[^}]*\}\}/g, (match) => `<span class="token">${match}</span>`);
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  return html;
}

function show(element, visible) {
  setHidden(element, !visible);
}

/* In-place render helpers: a poll must never rewrite what did not change, so a
   focused button inside the checklist or the capture panel keeps its node. */

function setText(node, value) {
  if (node && node.textContent !== value) node.textContent = value;
}

function setHidden(node, hidden) {
  if (node && node.hidden !== hidden) node.hidden = hidden;
}

function setClass(node, value) {
  if (node && node.className !== value) node.className = value;
}

function setData(node, key, value) {
  if (node && node.dataset[key] !== value) node.dataset[key] = value;
}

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

let toastTimer;
function toast(message) {
  const node = $("toast");
  $("toast-text").textContent = message;
  node.hidden = false;
  requestAnimationFrame(() => node.classList.add("show"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.classList.remove("show");
    setTimeout(() => {
      node.hidden = true;
    }, 280);
  }, 1900);
}

/** Selects a node's text: the fallback when the clipboard is not available. */
function selectNodeText(node) {
  if (!node) return;
  try {
    if (typeof node.select === "function") {
      node.select();
      return;
    }
    const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (!selection || typeof document.createRange !== "function") return;
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // Selection is a best-effort fallback; the toast already explained it.
  }
}

/** Copy failed: select the URL so it can be copied by hand, and say so. */
function failCopy(urlNode) {
  selectNodeText(urlNode);
  toast("No se pudo copiar — seleccioná la URL");
}

/** Topbar local-server status: plain wording, the port stays as a tooltip. */
function setServerStatus(text, info) {
  const node = $("topbar-status");
  if (!node) return;
  setText(node, text);
  node.title = `Servidor local en http://localhost:${info.port}`;
}

function formatSize(size) {
  return size ? `${size.width}×${size.height}` : "—";
}

/* ── motion (cosmetic; safe to skip) ─────────────────────────── */

function reduceMotion() {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function animateIn(nodes, options = {}) {
  const Motion = window.Motion;
  const list = Array.isArray(nodes) ? nodes.filter(Boolean) : nodes ? [nodes] : [];
  if (!Motion || typeof Motion.animate !== "function" || list.length === 0 || reduceMotion()) {
    return;
  }
  try {
    Motion.animate(
      list,
      { opacity: [0, 1], y: [8, 0] },
      { duration: 0.32, delay: Motion.stagger ? Motion.stagger(0.03) : 0, ...options },
    );
  } catch {
    /* animation is decorative */
  }
}

/* ── navigation ───────────────────────────────────────────────── */

function switchScreen(name) {
  const previous = state.screen;
  state.screen = name;
  for (const item of document.querySelectorAll(".rail-item")) {
    if (item.dataset.screen === name) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  for (const screen of document.querySelectorAll(".screen")) {
    screen.hidden = screen.id !== `screen-${name}`;
  }
  const titles = {
    channels: ["Canales", "Tu cuenta de Kick y la captura en vivo."],
    designer: ["Diseñador", "Elegí un widget, copiá su URL de OBS y ajustalo."],
    settings: ["Ajustes", "Reglas del chat que valen para todos los widgets."],
  };
  const title = titles[name];
  if (title) {
    $("top-title").textContent = title[0];
    $("top-sub").textContent = title[1];
  }
  if (name === "designer") {
    if (state.widgets.length === 0) void loadWidgetList();
    else autoSelectWidget();
  }
  // Canales owns the capture and channel polls: refresh right away on return
  // instead of waiting out an interval tick that was skipped while hidden.
  if (name === "channels" && previous !== null && previous !== "channels") {
    void Promise.resolve(refreshChannels()).catch(() => {});
  }
}

/* ── channels ─────────────────────────────────────────────────── */

async function refreshChannels() {
  const info = await api.getState();
  state.channels = info.channels;
  state.account = info.account;
  state.onboarding = info.onboarding ?? state.onboarding;
  state.baseUrl = `http://localhost:${info.port}`;
  renderIdentity(info);
  renderOnboarding();
  renderLoginGate(info);

  const list = $("channel-list");
  list.innerHTML = "";
  for (const channel of info.channels) {
    const li = document.createElement("li");
    const slug = document.createElement("span");
    slug.className = "slug";
    slug.textContent = channel.slug;
    const meta = document.createElement("span");
    meta.className = "meta";
    const bits = [];
    // The raw channel id is technical detail: keep it in a tooltip, not the row.
    if (!channel.channelId) bits.push("resolviendo…");
    else if (channel.live === true) bits.push("en vivo");
    else bits.push("sin transmisión");
    meta.textContent = bits.join(" · ");
    if (channel.channelId) li.title = `id ${channel.channelId}`;
    li.append(slug, meta);
    list.append(li);
  }
  show($("channel-empty"), info.channels.length === 0);
  void refreshCapture();
}

/** First two meaningful letters of a name, for the avatar fallback. */
function initialsOf(name) {
  const parts = String(name ?? "").trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return "—";
  const letters =
    parts.length === 1 ? parts[0].slice(0, 2) : `${parts[0][0]}${parts[parts.length - 1][0]}`;
  return letters.toUpperCase();
}

/** Renders one avatar box (image when available, initials otherwise). */
function setAvatar(prefix, name, url) {
  const initials = $(`${prefix}-initials`);
  const image = $(`${prefix}-avatar-img`);
  if (!initials || !image) return;
  if (typeof url === "string" && url !== "") {
    image.src = url;
    image.hidden = false;
    initials.hidden = true;
  } else {
    image.hidden = true;
    initials.hidden = false;
    initials.textContent = initialsOf(name);
  }
}

function platformName(platform) {
  if (platform === "twitch") return "Twitch";
  if (platform === "youtube") return "YouTube";
  return "Kick";
}

/** Platform glyphs drawn inside the small colored square (icon only). */
const PLATFORM_ICONS = {
  kick: '<path d="M1.333 0h8v5.333H12V2.667h2.667V0h8v8H20v2.667h-2.667v2.666H20V16h2.667v8h-8v-2.667H12v-2.666H9.333V24h-8Z" fill="currentColor"/>',
  twitch: '<path d="M4 3h16v11l-5 5h-4l-3 3v-3H4z" fill="currentColor"/>',
  youtube: '<path d="M9.5 8.2 16 12l-6.5 3.8z" fill="currentColor"/>',
};

function renderPlatformBadge(element, platform) {
  if (!element) return;
  const id = platform === "twitch" || platform === "youtube" ? platform : "kick";
  element.dataset.platform = id;
  element.title = platformName(id);
  element.setAttribute("aria-label", platformName(id));
  element.innerHTML = `<svg class="platform-mark" viewBox="0 0 24 24" aria-hidden="true">${PLATFORM_ICONS[id]}</svg>`;
}

/** Topbar identity: avatar, name, platform and live state. */
function renderIdentity(info) {
  const account = info.account ?? {};
  const channel = info.channels[0];
  const profile = account.user ?? {};
  const name = profile.name || channel?.displayName || channel?.slug || "Sin canal";
  const live = channel?.live === true;
  const platform = account.platform || channel?.platform || "kick";

  // Logged out: hide the identity (the channel stays stored, but the gate owns
  // the screen and the topbar must not look like the account is still linked).
  if (account.connected !== true) {
    $("topbar-identity").hidden = true;
    setServerStatus("Servidor local activo", info);
    $("lamp").dataset.state = "live";
    renderAccount(account);
    return;
  }

  $("topbar-identity").hidden = channel === undefined && account.connected !== true;
  $("top-name").textContent = name;
  setAvatar("top", name, profile.avatarUrl || channel?.avatarUrl);

  renderPlatformBadge($("top-platform"), platform);

  const livePill = $("top-live");
  const viewers = live && typeof channel?.viewers === "number" ? String(channel.viewers) : "";
  livePill.dataset.live = live ? "live" : "offline";
  livePill.textContent = live ? (viewers === "" ? "en vivo" : `en vivo · ${viewers}`) : "offline";

  // The identity already carries the name and live state; this pill only
  // reports the local server, so the same data is not repeated twice.
  setServerStatus(channel ? "Servidor local activo" : "Sin canal", info);
  $("lamp").dataset.state = "live";

  renderAccount(account);
}

function initChannels() {
  // Account-first: the gate, the card and the reconnect action share one flow.
  $("account-btn").addEventListener("click", () => void connectAccount());
  $("account-reconnect").addEventListener("click", () => void connectAccount());
  $("gate-connect").addEventListener("click", () => void connectAccount());
  $("empty-reconnect").addEventListener("click", () => void connectAccount());
  // Capture load retry: the error row offers a second attempt.
  $("capture-retry")?.addEventListener("click", () => void refreshCapture());

  $("account-disconnect").addEventListener("click", async () => {
    const proceed = await confirmDialog({
      title: "Desconectar cuenta",
      message:
        "Vas a cerrar la sesión de Kick. El canal y los widgets quedan guardados, pero la app te va a pedir la cuenta de nuevo.",
      confirmLabel: "Desconectar",
      cancelLabel: "Cancelar",
      danger: true,
    });
    if (!proceed) return;
    const result = await api.disconnectAccount();
    if (result.ok) {
      toast("Cuenta desconectada");
      await refreshChannels();
    } else {
      toast(result.message || "No se pudo desconectar");
    }
  });

  // Confirm modal: one instance, wired once.
  $("confirm-ok").addEventListener("click", () => settleConfirm(true));
  $("confirm-cancel").addEventListener("click", () => settleConfirm(false));
  $("confirm-modal").addEventListener("click", (event) => {
    if (event.target === $("confirm-modal")) settleConfirm(false);
  });
  document.addEventListener("keydown", (event) => {
    if (confirmResolve === null) return;
    if (event.key === "Escape") settleConfirm(false);
    else trapTab(event, $("confirm-modal"));
  });

  // First-run checklist: dismiss/reopen and step actions.
  $("onboarding-dismiss").addEventListener("click", async () => {
    state.onboarding = { ...(state.onboarding ?? { copied: false }), dismissed: true };
    try {
      await api.setOnboarding?.({ dismissed: true });
    } catch {
      // The card still hides for this session.
    }
    renderOnboarding();
  });
  $("onboarding-show").addEventListener("click", async () => {
    state.onboarding = { ...(state.onboarding ?? { copied: false }), dismissed: false };
    try {
      await api.setOnboarding?.({ dismissed: false });
    } catch {
      // The card still shows for this session.
    }
    renderOnboarding();
  });
  $("onboarding-steps").addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest("button[data-step]");
    if (!button) return;
    const step = button.dataset.step;
    if (step === "channel") {
      void connectAccount();
    } else if (step === "capture") {
      $("capture-card").scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (step === "obs") {
      switchScreen("designer");
    }
  });

  // The main process nudges the renderer after the account attaches a channel.
  api.onStateChanged?.(() => {
    void refreshChannels();
    void loadWidgetList();
  });

  // Live state drifts while the app is open; refresh the identity cheaply, but
  // only while the Canales screen is the visible one (a hidden screen's poll
  // would only burn IPC and churn the DOM).
  setInterval(async () => {
    if (state.screen !== "channels") return;
    try {
      await api.refreshAccount();
    } catch {
      // Offline: the cached identity stays.
    }
    if (state.screen !== "channels") return;
    await refreshChannels();
  }, 60_000);

  // Capture health is local and cheap; keep the panel current while visible.
  setInterval(() => {
    if (state.screen !== "channels") return;
    void refreshCapture();
  }, 5_000);
}

/* ── capture panel ────────────────────────────────────────────── */

const CAPTURE_GROUPS = [
  ["follow", "Seguidores"],
  ["subscription", "Suscriptores"],
  ["gift", "Regalos"],
  ["donation", "Donaciones"],
  ["redeem", "Canjes"],
  ["host", "Hosts"],
  ["chat", "Chat"],
  ["pin", "Fijados"],
  ["poll", "Encuestas"],
];

const EVENT_LABELS = {
  follow: "Seguidor",
  subscription: "Suscripción",
  gift: "Regalo",
  donation: "Donación",
  redeem: "Canje",
  host: "Host",
  chat: "Chat",
  pin: "Fijado",
  poll: "Encuesta",
  milestone: "Meta",
  keyword: "Palabra clave",
  stream_up: "En vivo",
  stream_down: "Sin conexión",
};

const SOCKET_LABEL = {
  idle: "Iniciando…",
  connecting: "Conectando…",
  connected: "Recibiendo eventos en vivo",
  disconnected: "Reconectando…",
  stopped: "Detenido",
};

/** Short, human "time ago" for the capture panel (no dependency). */
function relativeTime(iso) {
  if (typeof iso !== "string" || iso === "") return "";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 5) return "ahora";
  if (seconds < 60) return `hace ${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${Math.round(hours / 24)} d`;
}

/** Capture panel nodes: built once per channel, then patched in place. */
let captureGroupRows = null;
let captureEventRows = new Map();

function buildCaptureGroupRow(label) {
  const item = document.createElement("div");
  item.className = "capture-group";
  // Rows without data stay out of the panel (S25): hidden until a counter lands.
  item.hidden = true;
  const labelEl = document.createElement("span");
  labelEl.className = "label";
  labelEl.textContent = label;
  const valueEl = document.createElement("span");
  valueEl.className = "value";
  item.append(labelEl, valueEl);
  return { item, labelEl, valueEl };
}

/** The 9 counter rows, created on first use and reused while they are attached. */
function captureGroupRowsFor(groups) {
  const intact =
    captureGroupRows !== null &&
    captureGroupRows.length === CAPTURE_GROUPS.length &&
    captureGroupRows.every((row) => row.item.parentElement === groups);
  if (intact) return captureGroupRows;
  const rows = CAPTURE_GROUPS.map(([, label]) => buildCaptureGroupRow(label));
  groups.replaceChildren(...rows.map((row) => row.item));
  captureGroupRows = rows;
  return rows;
}

function buildCaptureEventRow() {
  const li = document.createElement("li");
  li.className = "capture-event";
  const type = document.createElement("span");
  type.className = "type";
  const actor = document.createElement("span");
  actor.className = "actor";
  const snippet = document.createElement("span");
  snippet.className = "snippet";
  snippet.hidden = true;
  const time = document.createElement("span");
  time.className = "time";
  li.append(type, actor, snippet, time);
  return { li, type, actor, snippet, time };
}

/** Events older than this read as stale instead of live (S25). */
const STALE_EVENT_MS = 3_600_000;

/** Age of an ISO timestamp in ms, or NaN when it cannot be read. */
function eventAgeMs(at) {
  if (typeof at !== "string" || at === "") return NaN;
  const ms = Date.now() - Date.parse(at);
  return Number.isFinite(ms) ? Math.max(0, ms) : NaN;
}

/**
 * The capture API projects stored events down to type/at/actor today, so a chat
 * text has to be read defensively from whichever field carries it. Returns ""
 * when the payload has no message: the row then shows no snippet at all.
 */
function eventSnippet(event) {
  const raw = event?.message ?? event?.text ?? event?.snippet ?? event?.payload?.message ?? "";
  const text = String(raw).replace(/\s+/g, " ").trim();
  if (text === "") return "";
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

/** "hace 14 d" must not read as live: old data gets an explicit stale suffix. */
function eventTimeLabel(event) {
  const label = relativeTime(event.at);
  const age = eventAgeMs(event.at);
  if (!Number.isFinite(age) || age <= STALE_EVENT_MS) return label;
  return `${label} · sin actividad reciente`;
}

/** Patches the event log in place, reusing each row that is still in the window. */
function renderCaptureEvents(events, recent) {
  const seen = new Map();
  const next = [];
  for (const event of recent) {
    const base = `${event.at ?? ""}|${event.type ?? ""}|${event.actor ?? ""}`;
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    const key = `${base}#${occurrence}`;
    const row = captureEventRows.get(key) ?? buildCaptureEventRow();
    setText(row.type, EVENT_LABELS[event.type] ?? event.type);
    setText(row.actor, event.actor || "—");
    const snippet = eventSnippet(event);
    setText(row.snippet, snippet);
    setHidden(row.snippet, snippet === "");
    setText(row.time, eventTimeLabel(event));
    const age = eventAgeMs(event.at);
    setClass(
      row.li,
      `capture-event${Number.isFinite(age) && age > STALE_EVENT_MS ? " is-stale" : ""}`,
    );
    next.push({ key, row });
  }
  captureEventRows = new Map(next.map((entry) => [entry.key, entry.row]));
  const wanted = next.map((entry) => entry.row.li);
  const current = Array.from(events.children);
  if (current.length !== wanted.length || wanted.some((node, index) => current[index] !== node)) {
    events.replaceChildren(...wanted);
  }
}

function renderCapture(data) {
  state.capture = data;
  const channel = data?.channels?.[0];
  const socketEl = $("capture-socket");
  const lamp = $("capture-lamp");
  const updated = $("capture-updated");
  const groups = $("capture-groups");
  const groupsEmpty = $("capture-groups-empty");
  const events = $("capture-events");
  const empty = $("capture-empty");
  const errorBox = $("capture-error");

  if (!channel) {
    setText(socketEl, "Sin canal");
    setData(lamp, "state", "idle");
    setText(updated, "Agregá un canal para empezar.");
    if (groups.childElementCount !== 0) groups.innerHTML = "";
    if (events.childElementCount !== 0) events.innerHTML = "";
    captureGroupRows = null;
    captureEventRows = new Map();
    setHidden(groupsEmpty, true);
    setHidden(empty, false);
    setText(empty, "Todavía no hay un canal conectado.");
    setHidden(errorBox, true);
    setText($("capture-error-text"), "");
    syncReadyChip();
    return;
  }

  setText(socketEl, SOCKET_LABEL[channel.socket] ?? "Estado desconocido");
  setData(lamp, "state", channel.socket === "connected" ? "live" : "idle");
  setText(
    updated,
    channel.lastCounterAt
      ? `Actualizado ${relativeTime(channel.lastCounterAt)}`
      : "Sin datos todavía",
  );

  const rows = captureGroupRowsFor(groups);
  let withData = 0;
  CAPTURE_GROUPS.forEach(([type], index) => {
    const row = rows[index];
    const at = channel.groups?.[type];
    if (at) withData += 1;
    // S25: a counter with no data is noise (the old "—" tiles): hide the row
    // instead of showing a placeholder. The row node stays in the pool so
    // polls still patch in place.
    setHidden(row.item, !at);
    setText(row.valueEl, at ? relativeTime(at) : "");
  });
  setHidden(groupsEmpty, withData > 0);

  const recent = data.recent ?? [];
  renderCaptureEvents(events, recent);
  setHidden(empty, recent.length > 0);
  setText(empty, "Todavía no se capturó ningún evento en este canal.");

  const error = data.errors?.[0] ?? channel.lastError;
  setHidden(errorBox, error === undefined);
  // Plain cause in the panel; the raw technical message stays on hover.
  setText(
    $("capture-error-text"),
    error ? `No se pudo leer la captura (${relativeTime(error.at)}).` : "",
  );
  errorBox.title = error ? String(error.message ?? "") : "";
  renderOnboarding();
  syncReadyChip();
}

async function refreshCapture() {
  if (!api.capture) return;
  try {
    renderCapture(await api.capture());
  } catch {
    // A failed refresh keeps the previous panel.
  }
}

function renderAccount(account) {
  const connected = account?.connected === true;
  const user = account?.user;
  const channel = account?.channel;
  const loading = connected && user === undefined;
  const card = $("account-card");
  const nameEl = $("account-name");
  const metaEl = $("account-meta");
  const avatar = $("account-avatar");
  const platform = $("account-platform");
  const live = $("account-live");
  const btn = $("account-btn");
  const reconnect = $("account-reconnect");
  const disconnect = $("account-disconnect");
  const tokenLine = $("account-token");
  const initials = $("account-initials");
  const image = $("account-avatar-img");

  card.classList.toggle("is-loading", loading);

  // The token exists but the profile has not landed yet: skeleton, never the
  // misleading "Sin cuenta vinculada" flash.
  if (loading) {
    nameEl.classList.add("skeleton");
    metaEl.classList.add("skeleton");
    avatar.classList.add("skeleton");
    nameEl.textContent = "Cargando cuenta";
    metaEl.textContent = "Leyendo tu perfil de Kick";
    initials.hidden = true;
    image.hidden = true;
    platform.hidden = true;
    live.hidden = true;
    btn.hidden = true;
    reconnect.hidden = true;
    disconnect.hidden = true;
    tokenLine.hidden = true;
    $("account-hint").textContent = "Estamos leyendo la cuenta vinculada.";
    return;
  }

  nameEl.classList.remove("skeleton");
  metaEl.classList.remove("skeleton");
  avatar.classList.remove("skeleton");

  const name = user?.name || "Sin cuenta vinculada";
  nameEl.textContent = name;
  setAvatar("account", name, user?.avatarUrl);

  renderPlatformBadge(platform, account?.platform || "kick");
  platform.hidden = !connected;

  live.hidden = !connected || channel === undefined;
  live.dataset.live = channel?.live === true ? "live" : "offline";
  live.textContent = channel?.live === true ? "en vivo" : "offline";

  metaEl.textContent = connected
    ? channel !== undefined
      ? `Canal ${channel.slug} · ${channel.live === true ? "en vivo" : "offline"}`
      : "Cuenta vinculada; Kick no expone un canal para esta cuenta."
    : "Conectá tu cuenta de Kick para leer tu canal.";

  btn.hidden = connected;
  btn.disabled = account?.enabled === false;
  btn.textContent = account?.label || "Conectar cuenta";
  reconnect.hidden = !connected;
  reconnect.disabled = account?.enabled === false;
  disconnect.hidden = !connected;
  $("account-hint").textContent = account?.hint || "";

  tokenLine.hidden = !connected;
  tokenLine.classList.toggle("warn", connected && account?.tokenValid === false);
  if (connected) {
    if (account?.tokenValid === false) {
      tokenLine.textContent = "El token venció: reconectá la cuenta para renovarlo.";
    } else if (typeof account?.tokenExpiresAt === "string") {
      const when = new Date(account.tokenExpiresAt);
      if (Number.isNaN(when.getTime())) {
        tokenLine.textContent = "Token vinculado.";
      } else {
        // The localized time already ends in "p. m.": never append a second period.
        const whenText = when.toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
        tokenLine.textContent = `Token vence el ${whenText}`;
      }
    } else {
      tokenLine.textContent = "Token vinculado.";
    }
  }

  // The linked account already provides the channel: the manual form is gone.
}

/** First-run checklist: derived from live state, dismissible. */
function onboardingSteps() {
  const channelDone = state.channels.length > 0;
  const socket = state.capture?.channels?.[0]?.socket;
  const captureDone = socket === "connected";
  const obsDone = state.onboarding?.copied === true;
  return [
    {
      key: "channel",
      title: "Conectar tu cuenta de Kick",
      hint: channelDone
        ? "Canal listo."
        : state.account?.connected === true
          ? "La cuenta está vinculada pero el canal no se pudo leer: reconectá."
          : "Iniciá sesión para que la app lea tu canal.",
      done: channelDone,
      action: state.account?.connected === true ? "Reconectar" : "Conectar",
    },
    {
      key: "capture",
      title: "Captura activa",
      hint: captureDone
        ? "Recibiendo eventos en vivo."
        : channelDone
          ? "Esperando eventos en vivo…"
          : "Primero conectá un canal.",
      done: captureDone,
      action: "Ver captura",
    },
    {
      key: "obs",
      title: "Copiar una URL para OBS",
      hint: obsDone
        ? "URL copiada. Pegala en una Browser Source."
        : "Elegí un widget y copiá su URL de OBS.",
      done: obsDone,
      action: "Ir al Diseñador",
    },
  ];
}

/** Onboarding checklist nodes: built once, patched in place afterwards. */
let onboardingRows = null;
let onboardingSignature = null;

function buildOnboardingRow(step, index) {
  const item = document.createElement("li");
  item.className = `onboarding-step${step.done ? " done" : ""}`;
  const mark = document.createElement("span");
  mark.className = "step-mark";
  mark.textContent = step.done ? "✓" : String(index + 1);
  const copy = document.createElement("div");
  copy.className = "step-copy";
  const title = document.createElement("div");
  title.className = "step-title";
  title.textContent = step.title;
  const hint = document.createElement("div");
  hint.className = "step-hint";
  hint.textContent = step.hint;
  copy.append(title, hint);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-sm";
  button.dataset.step = step.key;
  button.textContent = step.action;
  item.append(mark, copy, button);
  return { key: step.key, item, mark, title, hint, button };
}

function renderOnboarding() {
  const section = $("onboarding");
  if (!section) return;
  const dismissed = state.onboarding?.dismissed === true;
  show($("onboarding-show"), dismissed);
  show(section, !dismissed);
  if (dismissed) return;

  const steps = onboardingSteps();
  const doneCount = steps.filter((step) => step.done).length;
  // S24: a finished checklist is a one-line success bar, not ~300px of
  // completed rows. The class only hides them in CSS: the rows stay mounted so
  // a regressed step re-expands the full list in place.
  const complete = doneCount === steps.length;
  setClass(section, `onboarding${complete ? " is-complete" : ""}`);
  const titleText = complete ? "Todo listo para OBS ✓" : "Dejá tu primer widget listo";
  const list = $("onboarding-steps");

  // Unchanged state: touch nothing, so the button the user is focused on (or
  // the screen reader's virtual cursor) stays exactly where it was.
  const signature = JSON.stringify([steps, doneCount, titleText]);
  if (signature === onboardingSignature) return;
  onboardingSignature = signature;

  setText($("onboarding-count"), `${doneCount}/${steps.length}`);
  const progress = $("onboarding-progress");
  if (progress) {
    const width = `${Math.round((doneCount / steps.length) * 100)}%`;
    if (progress.style.width !== width) progress.style.width = width;
  }
  setText($("onboarding-title"), titleText);
  setText($("onboarding-dismiss"), complete ? "Listo" : "Ocultar");

  const intact =
    onboardingRows !== null &&
    onboardingRows.length === steps.length &&
    onboardingRows.every(
      (row, index) => row.item.parentElement === list && row.key === steps[index].key,
    );
  if (!intact) {
    onboardingRows = steps.map((step, index) => buildOnboardingRow(step, index));
    list.replaceChildren(...onboardingRows.map((row) => row.item));
    return;
  }
  steps.forEach((step, index) => {
    const row = onboardingRows[index];
    setClass(row.item, `onboarding-step${step.done ? " done" : ""}`);
    setText(row.mark, step.done ? "✓" : String(index + 1));
    setText(row.title, step.title);
    setText(row.hint, step.hint);
    setText(row.button, step.action);
  });
}

/** Called when a widget URL is copied/opened: the OBS step is now done. */
function markOnboardingCopied() {
  if (state.onboarding?.copied === true) return;
  state.onboarding = { ...(state.onboarding ?? { dismissed: false }), copied: true };
  void api.setOnboarding?.({ copied: true }).catch(() => {});
  renderOnboarding();
}

/** Starts the Kick OAuth flow (gate, account card and reconnect all use it). */
async function connectAccount() {
  const result = await api.beginConnect();
  const hint = $("account-hint");
  const gateHint = $("gate-hint");
  if (!result.ok) {
    if (hint) hint.textContent = result.message;
    if (gateHint) gateHint.textContent = result.message;
    return;
  }
  if (hint) hint.textContent = "Terminá el inicio de sesión en la ventana que se abrió.";
  if (gateHint) gateHint.textContent = "Terminá el inicio de sesión en el navegador.";
  watchAccountAfterConnect();
}

/** Account-first gate: the shell stays covered until the account is linked. */
function renderLoginGate(info) {
  const gate = $("login-gate");
  if (!gate) return;
  const connected = info.account?.connected === true;
  gate.hidden = connected;
  if (connected) return;

  renderPlatformBadge($("gate-platform"), info.account?.platform || "kick");
  const enabled = info.account?.enabled !== false;
  const button = $("gate-connect");
  button.disabled = !enabled;
  $("gate-hint").textContent = enabled
    ? "La app necesita tu cuenta para leer tu canal y capturar eventos en vivo."
    : info.account?.hint ||
      "Faltan las credenciales de la app de Kick (config/kick-app.local.json).";
}

/** Promise-based confirm modal in the app's own visual language. */
let confirmResolve = null;
let confirmReturnFocus = null;

/* ── dialog focus management (WCAG 2.4.3 / ARIA APG dialog) ───── */

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/** Focusable descendants of a dialog, in DOM order, skipping hidden subtrees. */
function focusableIn(root) {
  return Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (node) => node.closest("[hidden]") === null,
  );
}

/** Keeps Tab / Shift+Tab inside `root` while its dialog is open. */
function trapTab(event, root) {
  if (event.key !== "Tab") return;
  const items = focusableIn(root);
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const inside = root.contains(active);
  if (event.shiftKey) {
    if (!inside || active === first) {
      event.preventDefault();
      last.focus();
    }
    return;
  }
  if (!inside || active === last) {
    event.preventDefault();
    first.focus();
  }
}

/** Returns focus to the element that opened a dialog; `fallback` when it is gone. */
function restoreFocus(target, fallback = null) {
  const node = target && target.isConnected === true ? target : fallback;
  if (node && typeof node.focus === "function") node.focus();
}

function confirmDialog({ title, message, confirmLabel = "Confirmar", cancelLabel = "Cancelar", danger = false }) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    confirmReturnFocus = document.activeElement;
    $("confirm-title").textContent = title;
    $("confirm-message").textContent = message;
    $("confirm-ok").textContent = confirmLabel;
    $("confirm-cancel").textContent = cancelLabel;
    $("confirm-ok").classList.toggle("danger", danger);
    show($("confirm-modal"), true);
    // A destructive confirm must not be a stray Enter away: focus Cancel.
    (danger ? $("confirm-cancel") : $("confirm-ok")).focus();
  });
}

function settleConfirm(value) {
  const modal = $("confirm-modal");
  const wasOpen = !modal.hidden;
  show(modal, false);
  const resolve = confirmResolve;
  confirmResolve = null;
  if (wasOpen) {
    const target = confirmReturnFocus;
    confirmReturnFocus = null;
    restoreFocus(target);
  }
  if (resolve) resolve(value);
}

/** Polls the account right after the OAuth flow, until it lands. */
function watchAccountAfterConnect() {
  let tries = 0;
  const timer = setInterval(async () => {
    tries += 1;
    try {
      const result = await api.refreshAccount();
      if (result?.account?.connected === true) {
        clearInterval(timer);
        await refreshChannels();
        await loadWidgetList();
        return;
      }
    } catch {
      // Keep polling; the flow reports its own failure in the browser.
    }
    if (tries >= 80) clearInterval(timer);
  }, 1500);
}

function initWindowControls() {
  if (!$("win-min") || !api.windowMinimize) return;
  $("win-min").addEventListener("click", () => void api.windowMinimize());
  $("win-max").addEventListener("click", () => void api.windowToggleMaximize());
  $("win-close").addEventListener("click", () => void api.windowClose());

  const glyph = (maximized) => {
    $("win-max").innerHTML = maximized
      ? '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4 3.4h5.3v5.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><rect x="2.2" y="2.2" width="6.6" height="6.6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'
      : '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.5" y="2.5" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
    $("win-max").title = maximized ? "Restaurar" : "Maximizar";
    $("win-max").setAttribute("aria-label", maximized ? "Restaurar" : "Maximizar");
  };
  api.onWindowState?.(glyph);
  void Promise.resolve(api.windowState?.())
    .then((value) => glyph(Boolean(value?.maximized)))
    .catch(() => {});
}

/* ── designer: widget list ────────────────────────────────────── */

/** The grouping the Designer shows (top to bottom). */
const GROUP_ORDER = [
  "Píldoras",
  "Metas",
  "Alertas",
  "Listas y rankings",
  "Estadísticas",
  "Chat e interacción",
  "Moderación y fijados",
  "Personalizado",
];

const TYPE_GROUP = {
  "pill-last-follower": "Píldoras",
  "pill-last-subscriber": "Píldoras",
  "pill-last-donor": "Píldoras",
  "goal-followers": "Metas",
  "goal-subs": "Metas",
  "goal-stream-kicks": "Metas",
  "alert-follow": "Alertas",
  "alert-sub": "Alertas",
  "alert-gift": "Alertas",
  "alert-donation": "Alertas",
  "alert-redeem": "Alertas",
  "alert-host": "Alertas",
  // S34: the grouped alerts page is its own list entry in the Alertas group.
  "alerts-group": "Alertas",
  "last-n-lists": "Listas y rankings",
  "top-donors": "Listas y rankings",
  "session-counters": "Estadísticas",
  "viewers-uptime": "Estadísticas",
  "chat-overlay": "Chat e interacción",
  "poll-overlay": "Chat e interacción",
  "redeem-moderation": "Moderación y fijados",
  "pin-banner": "Moderación y fijados",
  custom: "Personalizado",
};

function groupOf(type) {
  return TYPE_GROUP[type] ?? "Otros";
}

/** Designer list: remembered collapsed groups (first run = all collapsed). */
const COLLAPSED_GROUPS_KEY = "swc.designer.collapsed";

function collapsedGroups() {
  try {
    const raw = localStorage.getItem(COLLAPSED_GROUPS_KEY);
    if (raw === null) return new Set(GROUP_ORDER);
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((name) => typeof name === "string") : []);
  } catch {
    return new Set(GROUP_ORDER);
  }
}

function saveCollapsedGroups(groups) {
  try {
    localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify([...groups]));
  } catch {
    // Private/denied storage: the list still works, it just forgets.
  }
}

const TYPE_ICON = {
  "pill-last-follower": "paw",
  "pill-last-subscriber": "moon",
  "pill-last-donor": "star",
  "goal-followers": "paw",
  "goal-subs": "moon",
  "goal-stream-kicks": "bolt",
  "alert-follow": "paw",
  "alert-sub": "moon",
  "alert-gift": "gift",
  "alert-donation": "star",
  "alert-redeem": "ticket",
  "alert-host": "megaphone",
  "alerts-group": "megaphone",
  "last-n-lists": "gift",
  "top-donors": "medal",
  "session-counters": "bolt",
  "viewers-uptime": "eye",
  "chat-overlay": "chat",
  "poll-overlay": "poll",
  "redeem-moderation": "ticket",
  "pin-banner": "pin",
  custom: "sparkle",
};

function iconOf(type) {
  return TYPE_ICON[type] ?? "sparkle";
}

/** Event-driven widgets where the test alert makes sense (alerts/chat/poll/pin/redeem). */
const TESTABLE = new Set([
  "alert-follow",
  "alert-sub",
  "alert-gift",
  "alert-donation",
  "alert-redeem",
  "alert-host",
  "chat-overlay",
  "poll-overlay",
  "pin-banner",
  "redeem-moderation",
]);

/** Spanish display names from the approved design (list + detail title). */
const TYPE_NAME = {
  "pill-last-follower": "Último seguidor",
  "pill-last-subscriber": "Último suscriptor",
  "pill-last-donor": "Último donador (Kicks)",
  "goal-followers": "Meta de seguidores",
  "goal-subs": "Meta de suscriptores",
  "goal-stream-kicks": "Meta de Kicks del stream",
  "alert-follow": "Alerta: nuevo seguidor",
  "alert-sub": "Alerta: nuevo suscriptor",
  "alert-gift": "Alerta: subs regalados",
  "alert-donation": "Alerta: donación (Kicks)",
  "alert-redeem": "Alerta: canje de recompensa",
  "alert-host": "Alerta: host / raid",
  // S34: one list entry and one detail page for the six queued alerts.
  "alerts-group": "Todas las alertas (en cola)",
  "last-n-lists": "Listas recientes",
  "top-donors": "Top donadores y gifters",
  "session-counters": "Contadores de sesión",
  "viewers-uptime": "Viewers y uptime",
  "chat-overlay": "Chat en vivo",
  "poll-overlay": "Encuesta en vivo",
  "redeem-moderation": "Canjes y moderación",
  "pin-banner": "Mensaje fijado",
  custom: "Personalizado",
};

function nameOf(type, fallback) {
  return TYPE_NAME[type] ?? fallback;
}

/* ── designer: the grouped alerts page (S34) ──────────────────── */

/**
 * The six alert widgets share one OBS source: /alerts queues whichever alert
 * fires. It used to be a pinned sidebar panel (~260px of the list, plus a
 * duplicated 'Alertas' heading and a cut-off URL); it is now a widget-list
 * entry with its own detail page, modeled as a synthetic widget id so the
 * selection flow and the #wd-* structure are reused as-is.
 */
const ALERTS_GROUP_ID = "alerts-group";
const ALERTS_GROUP_TYPE = "alerts-group";
const ALERTS_GROUP_DESCRIPTION = "Un solo enlace para las seis alertas, en cola.";
/** The /alerts stage box served by the widget server. */
const ALERTS_GROUP_SIZE = { width: 480, height: 160 };
/** Per-alert test buttons: the label and the widget id each one fires. */
const ALERTS_GROUP_TESTS = [
  ["seguidor", "alert-follow"],
  ["suscripción", "alert-sub"],
  ["regalo", "alert-gift"],
  ["donación", "alert-donation"],
  ["canje", "alert-redeem"],
  ["host", "alert-host"],
];

/** The grouped OBS link: the /alerts endpoint, unchanged. */
function alertsGroupUrl() {
  return String(state.baseUrl || "").replace(/\/$/, "") + "/alerts";
}

function isAlertsGroup(detail) {
  return detail !== null && detail !== undefined && detail.type === ALERTS_GROUP_TYPE;
}

/** The synthetic list entry for the grouped alerts page. */
function alertsGroupEntry() {
  return {
    id: ALERTS_GROUP_ID,
    type: ALERTS_GROUP_TYPE,
    name: nameOf(ALERTS_GROUP_TYPE, "Todas las alertas (en cola)"),
    description: ALERTS_GROUP_DESCRIPTION,
    hasOverride: false,
  };
}

/** Synthetic detail: the group page renders through the regular detail view. */
function alertsGroupDetail() {
  return {
    type: ALERTS_GROUP_TYPE,
    id: ALERTS_GROUP_ID,
    name: nameOf(ALERTS_GROUP_TYPE, "Todas las alertas (en cola)"),
    description: ALERTS_GROUP_DESCRIPTION,
    size: ALERTS_GROUP_SIZE,
    url: alertsGroupUrl(),
    source: "builtin",
    designSystem: false,
    textSlots: [],
    options: [],
    config: {},
  };
}

/** One test button per alert type; the same live-confirm gate as #wd-test. */
function renderAlertTests() {
  const row = $("wd-alert-tests");
  if (!row || row.childElementCount > 0) return;
  for (const [label, id] of ALERTS_GROUP_TESTS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = "Lanzar prueba: " + label;
    button.addEventListener("click", async () => {
      try {
        if (!(await confirmTestAlert())) return;
        const result = await api.simulateWidget(id);
        toast(
          result.ok
            ? "Alerta de prueba lanzada: " + label
            : "No se pudo lanzar la prueba",
        );
      } catch {
        toast("No se pudo lanzar la prueba");
      }
    });
    row.append(button);
  }
}

async function loadWidgetList() {
  try {
    state.widgets = await api.widgetList();
    state.widgetsError = false;
  } catch {
    // Plain message: the raw IPC error is not user copy. The list offers Reintentar.
    state.widgets = [];
    state.widgetsError = true;
    toast("No se pudo cargar la lista de widgets");
  }
  renderWidgetGroups();
  // The Designer may be the visible screen (list loaded lazily): open a widget
  // instead of leaving the blank empty state (S32).
  if (state.screen === "designer") autoSelectWidget();
}

/** Debounce for the widget search: typing must not rebuild the list per key. */
const SEARCH_DEBOUNCE_MS = 120;
let searchTimer;

/** The failed-list state: plain cause plus a retry button. */
function widgetListErrorBox() {
  const box = el("div", "empty");
  const text = document.createElement("span");
  text.textContent = "No se pudo cargar la lista de widgets.";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "btn btn-sm";
  retry.textContent = "Reintentar";
  retry.addEventListener("click", () => void loadWidgetList());
  box.append(text, retry);
  return box;
}

function renderWidgetGroups(options = {}) {
  const container = $("widget-groups");
  container.innerHTML = "";
  if (state.widgetsError === true && state.widgets.length === 0) {
    setText($("widget-count"), "0");
    show($("widget-no-results"), false);
    container.append(widgetListErrorBox());
    return;
  }
  const query = ($("widget-search")?.value ?? "").trim().toLowerCase();
  const matches = (widget) =>
    query === "" ||
    `${nameOf(widget.type, widget.name)} ${widget.description ?? ""} ${widget.type}`
      .toLowerCase()
      .includes(query);
  // S34: the grouped alerts page is a list entry of its own (only when there is
  // a list to show, so the empty/error states stay empty).
  const entries =
    state.widgets.length > 0 ? [...state.widgets, alertsGroupEntry()] : [];
  const visible = entries.filter(matches);
  $("widget-count").textContent =
    query === "" ? String(state.widgets.length) : `${visible.length}/${state.widgets.length}`;
  show($("widget-no-results"), visible.length === 0);

  const byGroup = new Map();
  for (const widget of visible) {
    const group = groupOf(widget.type);
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push(widget);
  }
  // The group page leads the Alertas group it summarizes.
  const alertsGroup = byGroup.get("Alertas");
  if (alertsGroup !== undefined) {
    const at = alertsGroup.findIndex((widget) => widget.id === ALERTS_GROUP_ID);
    if (at > 0) alertsGroup.unshift(...alertsGroup.splice(at, 1));
  }
  const groups = GROUP_ORDER.filter((name) => byGroup.has(name)).concat(
    [...byGroup.keys()].filter((name) => !GROUP_ORDER.includes(name)),
  );

  const collapsed = collapsedGroups();
  for (const name of groups) {
    const items = byGroup.get(name);
    // A search always opens the matching groups; otherwise the stored state
    // decides (all collapsed on the first run).
    const isCollapsed = query === "" && collapsed.has(name);
    const wrap = el("div", `group${isCollapsed ? " collapsed" : ""}`);
    const head = el("button", "group-head");
    head.type = "button";
    head.setAttribute("aria-expanded", String(!isCollapsed));
    head.innerHTML = `<svg class="chev"><use href="#ic-chevron"/></svg><span>${escapeHtml(name)}</span><span class="gcount">${items.length}</span>`;
    head.addEventListener("click", () => {
      wrap.classList.toggle("collapsed");
      head.setAttribute("aria-expanded", String(!wrap.classList.contains("collapsed")));
      if (query === "") {
        const next = collapsedGroups();
        if (wrap.classList.contains("collapsed")) next.add(name);
        else next.delete(name);
        saveCollapsedGroups(next);
      }
    });
    const body = el("div", "group-body");
    for (const widget of items) {
      const tile = el("button", "tile");
      tile.type = "button";
      tile.dataset.id = widget.id;
      // S33: the size chip made the list harder to scan; the size lives in the
      // detail view (#wd-size / #wd-preview-size) only.
      tile.innerHTML = `<span class="tico"><svg class="ic"><use href="#mk-i-${escapeHtml(iconOf(widget.type))}"/></svg></span><span class="tname">${escapeHtml(nameOf(widget.type, widget.name))}</span><span class="tmeta">${widget.hasOverride ? '<span class="tchip own">propio</span>' : ""}</span>`;
      tile.addEventListener("click", () => void selectWidget(widget.id));
      body.append(tile);
    }
    wrap.append(head, body);
    container.append(wrap);
  }
  // The entry animation plays when the list first renders, never on a filter
  // keystroke: rebuilding while typing must not replay the tiles' entrance.
  if (options.animate !== false && query === "") {
    animateIn([...container.querySelectorAll(".tile")]);
  }
}

function markSelected(id) {
  let selected = null;
  for (const tile of document.querySelectorAll(".tile")) {
    if (tile.dataset.id === id) {
      tile.setAttribute("aria-current", "true");
      selected = tile;
    } else tile.removeAttribute("aria-current");
  }
  const group = selected && selected.closest(".group");
  if (group) {
    group.classList.remove("collapsed");
    const head = group.querySelector(".group-head");
    if (head) head.setAttribute("aria-expanded", "true");
  }
}

/* ── designer: detail ─────────────────────────────────────────── */

/**
 * S32: entering the Designer with nothing open used to leave ~1500px of blank
 * space. Open the last widget used this session (memory only, no new persisted
 * key) or the first one when there is no history yet.
 */
function autoSelectWidget() {
  if (state.detail !== null) return;
  const widgets = state.widgets;
  if (widgets.length === 0) return;
  const preferred = widgets.find((widget) => widget.id === state.lastSelected) ?? widgets[0];
  if (!preferred) return;
  void selectWidget(preferred.id);
}

async function selectWidget(id, options = {}) {
  const force = options.force === true;
  // Clicking the already-open widget keeps the in-progress edits: reloading it
  // would discard unsaved changes without asking.
  if (!force && state.detail?.id === id) return;
  if (!force && state.dirty && state.detail !== null && state.detail.id !== id) {
    const proceed = await confirmDialog({
      title: "Cambios sin guardar",
      message: "Vas a descartar los ajustes que no guardaste en este widget.",
      confirmLabel: "Descartar",
      cancelLabel: "Seguir editando",
      danger: true,
    });
    if (!proceed) return;
  }
  let detail;
  if (id === ALERTS_GROUP_ID) {
    // S34: the grouped alerts page is synthetic — no widget detail to fetch.
    detail = alertsGroupDetail();
  } else {
    const result = await api.widgetDetail(id);
    if (!result.ok) {
      toast("No se pudo abrir el widget.");
      return;
    }
    detail = result.detail;
  }
  state.detail = detail;
  state.dirty = false;
  state.lastSelected = id;
  markSelected(id);
  show($("wd-empty"), false);
  show($("wd-body"), true);
  renderDetail();
  animateIn([$("wd-body")], { y: [6, 0], duration: 0.28 });
}

function renderDetail() {
  const d = state.detail;
  if (!d) return;
  const group = isAlertsGroup(d);
  const needsTemplate = d.source === "empty";
  $("wd-title").textContent = nameOf(d.type, d.name);
  $("wd-desc").textContent = d.description;
  // The fixed id slug is all the user needs to recognise the widget; the raw
  // /w/... path is already in the OBS URL box.
  $("wd-id").textContent = d.id;
  $("wd-url").textContent = d.url;
  $("wd-size").textContent = formatSize(d.size);
  $("wd-source").textContent =
    d.source === "override"
      ? "Diseño propio"
      : d.source === "empty"
        ? "Sin template"
        : "Paquete incluido";
  $("wd-test").hidden = group || needsTemplate || !TESTABLE.has(d.type);
  $("wd-preview-size").textContent = formatSize(d.size);
  syncPreviewTools();
  // L14: the grouped alerts page previews the live /alerts queue page in the
  // same preview card (same base URL + `?demo=1` plumbing, same frame scaling);
  // only the widget settings pane, template block and test button are
  // widget-only. The note stays: the preview does use sample data for both.
  $("wd-split").classList.toggle("is-group", group);
  show($("wd-custom-empty"), needsTemplate);
  show($("wd-split"), !needsTemplate);
  show($("wd-settings-pane"), !group);
  show($("wd-template"), !group);
  show($("wd-alert-tests"), group);
  if (group) renderAlertTests();
  const channel = state.channels[0];
  const hint = $("wd-channel-hint");
  if (hint) {
    if (group) {
      hint.textContent =
        channel === undefined
          ? "No hay un canal conectado: la página de alertas usaría el canal de datos de ejemplo."
          : `Canal ${channel.slug}: la URL muestra las seis alertas de este canal, en cola.`;
    } else {
      hint.textContent =
        channel === undefined
          ? "No hay un canal conectado: esta URL muestra el canal de datos de ejemplo. Conectá tu canal para ver el último seguidor/suscriptor/donador real."
          : `Canal ${channel.slug}: esta URL muestra los datos reales que captura la app (el último evento de cada tipo, no solo la sesión actual).`;
    }
  }
  $("wd-issues").hidden = true;
  $("wd-issues").textContent = "";
  if (!needsTemplate) refreshPreview();
  renderSettings();
  syncReadyChip();
}

/**
 * The ready chip reports real, knowable state only: a design that failed to
 * resolve never reaches the detail view (widgetDetail rejects), so "ready" here
 * means the design resolved AND the app is receiving live events.
 */
function syncReadyChip() {
  const text = $("wd-ready-text");
  const lamp = $("wd-ready-lamp");
  if (!text || !lamp) return;
  const socket = state.capture?.channels?.[0]?.socket;
  const ready =
    state.detail !== null && state.detail.source !== "empty" && socket === "connected";
  setText(text, ready ? "listo para OBS" : "sin captura en vivo");
  setData(lamp, "state", ready ? "live" : "idle");
  const chip = $("wd-ready");
  if (chip) {
    chip.title = ready
      ? "El diseño está listo y la app está recibiendo eventos en vivo."
      : "La app no está recibiendo eventos en vivo: el overlay puede quedar sin datos.";
  }
}

let previewTimer;

/** Builds the preview iframe URL; `config` carries unsaved form values. */
function previewSrc(d, config) {
  const params = new URLSearchParams();
  if (state.previewMode === "demo") params.set("demo", "1");
  params.set("t", String(Date.now()));
  if (config !== null && config !== undefined) params.set("preview", JSON.stringify(config));
  return `${d.url}?${params.toString()}`;
}

function refreshPreview() {
  const d = state.detail;
  const frame = $("wd-preview");
  const loader = $("wd-preview-loading");
  if (!d) return;
  clearTimeout(previewTimer);
  if (loader) loader.hidden = false;
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    if (loader) loader.hidden = true;
  };
  frame.onload = () => {
    settle();
    scheduleSeed();
  };
  // A broken/slow preview must not leave the spinner up forever.
  setTimeout(settle, 3500);
  // Re-selecting a widget with unsaved edits (or switching Datos de ejemplo/Real) keeps
  // previewing the unsaved form; a freshly loaded detail is not dirty.
  frame.src = previewSrc(d, state.dirty ? previewConfigPayload(d) : null);
  fitPreview();
}

/** Debounce for pushing unsaved form values into the preview iframe. */
const PREVIEW_CONFIG_DELAY_MS = 300;

/**
 * The unsaved config as the preview applies it. Text slots resolve an emptied
 * field to the design's default (the same "no override" the compile step
 * uses); the display options and the goal target ride along as typed. Nothing
 * here is persisted — that is what "Guardar" is for.
 */
function previewConfigPayload(d) {
  const config = collectConfig();
  const payload = {};
  const defaults = new Map(d.textSlots.map((slot) => [slot.key, slot.default]));
  const texts = {};
  for (const input of document.querySelectorAll("#wd-settings [data-text-key]")) {
    const key = input.dataset.textKey;
    texts[key] = input.value !== "" ? input.value : (defaults.get(key) ?? "");
  }
  if (Object.keys(texts).length > 0) payload.texts = texts;
  if (config.options !== undefined) payload.options = config.options;
  if (d.goal !== undefined && config.goal !== undefined) {
    payload.goal = { key: d.goal, target: config.goal.target };
  }
  return payload;
}

/** Reloads the preview iframe with the unsaved config (never saves). */
function applyPreviewConfig() {
  clearTimeout(previewTimer);
  const d = state.detail;
  const frame = $("wd-preview");
  if (!d || !frame) return;
  // The widget server applies the config to the served document only; the
  // stored widget OBS reads stays untouched until the user saves.
  frame.src = previewSrc(d, previewConfigPayload(d));
  fitPreview();
}

/** Coalesces keystrokes into one live-preview reload. */
function schedulePreviewConfig() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(applyPreviewConfig, PREVIEW_CONFIG_DELAY_MS);
}

let seedTimer;
/** Best-effort: populate the preview with sample data after it loads. */
function scheduleSeed() {
  clearTimeout(seedTimer);
  seedTimer = setTimeout(async () => {
    const d = state.detail;
    // The grouped alerts page has no widget of its own to seed.
    if (!d || isAlertsGroup(d)) return;
    try {
      // Demo-only: the auto seed must never fire a phantom alert on a live OBS
      // overlay. The test alert button is what reaches the real channel too.
      await api.simulateWidget(d.id, { demoOnly: true });
    } catch {
      /* preview seeding is best-effort */
    }
  }, 800);
}

/** Scales the native-size widget iframe to fit the preview stage. */
function fitPreview() {
  const d = state.detail;
  const frame = $("wd-preview");
  const wrap = $("wd-frame");
  const stage = wrap ? wrap.parentElement : null;
  if (!d || !d.size || !frame || !wrap || !stage) return;
  frame.style.width = `${d.size.width}px`;
  frame.style.height = `${d.size.height}px`;
  frame.style.transformOrigin = "top left";
  const native = state.previewFit === false;
  stage.classList.toggle("is-native", native);
  if (native) {
    frame.style.transform = "none";
    wrap.style.width = `${d.size.width}px`;
    wrap.style.height = `${d.size.height}px`;
    return;
  }
  const pad = 44;
  const availW = Math.max(120, stage.clientWidth - pad);
  const availH = Math.max(120, stage.clientHeight - pad);
  // Never magnify: a 213x74 pill previewed at 2x made its 24px icons look
  // huge. Small widgets stay at their real size; large ones scale down.
  const scale = Math.max(0.15, Math.min(1, availW / d.size.width, availH / d.size.height));
  frame.style.transform = `scale(${scale})`;
  wrap.style.width = `${Math.round(d.size.width * scale)}px`;
  wrap.style.height = `${Math.round(d.size.height * scale)}px`;
}

/** Preview mode/fit come from localStorage; the UI shows the current state. */
const PREVIEW_MODE_KEY = "swc.preview.mode";
const PREVIEW_FIT_KEY = "swc.preview.fit";

function previewMode() {
  try {
    return localStorage.getItem(PREVIEW_MODE_KEY) === "real" ? "real" : "demo";
  } catch {
    return "demo";
  }
}

function previewFit() {
  try {
    return localStorage.getItem(PREVIEW_FIT_KEY) !== "false";
  } catch {
    return true;
  }
}

const PREVIEW_BG_KEY = "swc.preview.bg";

function previewBg() {
  try {
    const value = localStorage.getItem(PREVIEW_BG_KEY);
    return value === "checker" || value === "light" ? value : "dark";
  } catch {
    return "dark";
  }
}

/** The preview surface is the app's canvas, not the widget's style. */
function applyPreviewBackground() {
  const stage = $("wd-preview")?.closest(".stage");
  if (!stage) return;
  stage.classList.remove("bg-checker", "bg-light");
  if (state.previewBg !== "dark") stage.classList.add(`bg-${state.previewBg}`);
}

function syncPreviewTools() {
  const mode = state.previewMode;
  for (const button of document.querySelectorAll("#wd-preview-mode button")) {
    const active = button.dataset.mode === mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  // S27: the background is a swatch group (three options) and the fit control a
  // segmented Ajustar | 100% group; both keep aria-pressed in lockstep.
  for (const button of document.querySelectorAll("#wd-preview-bg button")) {
    const active = button.dataset.bg === state.previewBg;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  const fit = state.previewFit !== false;
  for (const button of document.querySelectorAll("#wd-preview-fit button")) {
    const active = (button.dataset.fit === "fit") === fit;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  applyPreviewBackground();
}

function renderSettings() {
  const d = state.detail;
  const form = $("wd-settings");
  form.innerHTML = "";
  const saveBtn = $("wd-save");
  saveBtn.hidden = true;
  state.dirty = false;

  // Live channels: say up front that saving reaches the overlay viewers see.
  const saveHint = $("wd-save-hint");
  if (saveHint) {
    const live = state.channels[0]?.live === true;
    setHidden(saveHint, !live);
    setText(
      saveHint,
      live ? "Estás en vivo: al guardar se actualiza el overlay que ven tus viewers." : "",
    );
  }

  const markDirty = () => {
    state.dirty = true;
    saveBtn.hidden = false;
    syncGoalValidation();
    // Live preview: apply the unsaved edit to the iframe without saving.
    schedulePreviewConfig();
  };

  const textInput = (labelText, value, dataset) => {
    const label = el("label", "field");
    label.textContent = labelText;
    const input = document.createElement("input");
    input.type = "text";
    input.value = value ?? "";
    Object.assign(input.dataset, dataset);
    input.addEventListener("input", markDirty);
    label.append(input);
    return label;
  };

  // Text slots (data-mk-text) — the design's overridable copy.
  for (const slot of d.textSlots) {
    const value = d.config?.texts?.[slot.key] ?? slot.default;
    form.append(textInput(slot.label, value, { textKey: slot.key }));
  }

  // Goal (per widget) when the design binds swc:goal.*.
  if (d.goal) {
    const sub = el("div", "subhead", "Meta");
    form.append(sub);
    const target = el("label", "field", "Objetivo");
    const targetInput = document.createElement("input");
    targetInput.type = "number";
    targetInput.min = "1";
    targetInput.value = d.config?.goal?.target ?? "";
    targetInput.placeholder = "ej. 100";
    targetInput.dataset.goalTarget = "1";
    targetInput.addEventListener("input", markDirty);
    target.append(targetInput);
    const targetError = el("p", "error");
    targetError.setAttribute("data-goal-error", "1");
    target.append(targetError);
    form.append(target);

    const mode = el("label", "field", "Modo de conteo");
    const select = document.createElement("select");
    select.dataset.goalMode = "1";
    select.innerHTML =
      '<option value="total">Total (absoluto)</option><option value="session">Este stream</option>';
    select.value = d.config?.goal?.mode ?? "total";
    select.addEventListener("change", markDirty);
    mode.append(select);
    form.append(mode);
  }

  // Display options.
  if (d.options.length > 0) {
    form.append(el("div", "subhead", "Opciones de pantalla"));
    for (const option of d.options) {
      if (option.type === "boolean") {
        const row = el("label", "switch-row");
        const text = document.createElement("span");
        text.textContent = option.label;
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.checked = Boolean(option.value);
        toggle.dataset.optionKey = option.key;
        toggle.dataset.optionType = "boolean";
        toggle.addEventListener("change", markDirty);
        row.append(text, toggle);
        form.append(row);
      } else {
        const label = el("label", "field");
        // Manifest option labels are data, never markup (S38 defence in depth).
        label.textContent = option.label;
        const input = document.createElement("input");
        input.type = option.type === "number" ? "number" : "text";
        input.value = option.value ?? "";
        input.dataset.optionKey = option.key;
        input.dataset.optionType = option.type;
        input.addEventListener("input", markDirty);
        label.append(input);
        form.append(label);
      }
    }
  }
  syncGoalValidation();
}

/** Inline goal validation: an empty or < 1 target is invalid, never dropped. */
function goalValidationMessage() {
  const d = state.detail;
  if (!d || d.goal === undefined) return "";
  const target = document.querySelector("#wd-settings [data-goal-target]");
  if (!target) return "";
  const raw = String(target.value ?? "").trim();
  if (raw === "") return "Ingresá un objetivo de 1 o más.";
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1) {
    return "El objetivo tiene que ser un número de 1 o más.";
  }
  return "";
}

/** Shows the inline goal error and disables Guardar while the value is invalid. */
function syncGoalValidation() {
  const message = goalValidationMessage();
  const box = document.querySelector("#wd-settings [data-goal-error]");
  if (box) setText(box, message);
  const target = document.querySelector("#wd-settings [data-goal-target]");
  if (target) {
    if (message === "") target.removeAttribute("aria-invalid");
    else target.setAttribute("aria-invalid", "true");
  }
  const save = $("wd-save");
  if (save) save.disabled = message !== "";
  return message;
}

function collectConfig() {
  const d = state.detail;
  const config = { texts: {}, options: {} };
  for (const input of document.querySelectorAll("#wd-settings [data-text-key]")) {
    const key = input.dataset.textKey;
    if (input.value !== "") config.texts[key] = input.value;
  }
  if (Object.keys(config.texts).length === 0) delete config.texts;

  const target = document.querySelector("#wd-settings [data-goal-target]");
  const mode = document.querySelector("#wd-settings [data-goal-mode]");
  if (d.goal && target) {
    // saveConfig() refuses an invalid/empty target before reaching here, so a
    // valid goal is never silently dropped from the payload.
    const value = Number(target.value);
    if (String(target.value).trim() !== "" && Number.isFinite(value) && value >= 1) {
      config.goal = { target: value, mode: mode ? mode.value : "total" };
    }
  }

  for (const input of document.querySelectorAll("#wd-settings [data-option-key]")) {
    const key = input.dataset.optionKey;
    if (input.dataset.optionType === "boolean") config.options[key] = input.checked;
    else if (input.dataset.optionType === "number") {
      if (input.value !== "" && Number.isFinite(Number(input.value))) {
        config.options[key] = Number(input.value);
      }
    } else config.options[key] = input.value;
  }
  if (Object.keys(config.options).length === 0) delete config.options;
  return config;
}

async function saveConfig() {
  const d = state.detail;
  if (!d) return;
  // Never save a widget whose goal is invalid: the inline error says why.
  if (syncGoalValidation() !== "") return;
  const result = await api.widgetSaveConfig({ id: d.id, config: collectConfig() });
  if (!result.ok) {
    showIssues(result);
    return;
  }
  $("wd-issues").hidden = true;
  state.dirty = false;
  $("wd-save").hidden = true;
  toast("Guardado · se actualiza en OBS");
  await selectWidget(d.id, { force: true });
}

function showIssues(result) {
  const box = $("wd-issues");
  const fromResult = result && typeof result === "object" ? result : {};
  const issues =
    Array.isArray(fromResult.issues) && fromResult.issues.length > 0
      ? fromResult.issues
      : [fromResult];
  box.innerHTML = `<b>No se pudo aplicar el cambio.</b><ul class="issues">${issues
    .map(renderIssue)
    .join("")}</ul>`;
  box.hidden = false;
}

/**
 * One validation failure: the plain-language why + fix lead (T15/S6) and the
 * machine code + raw technical message stay as a monospace secondary line.
 * Unmapped issues fall back to the raw message, never to a blank box.
 */
function renderIssue(issue) {
  const item = issue && typeof issue === "object" ? issue : {};
  const raw = item.message === undefined || item.message === null ? "" : String(item.message);
  const why = typeof item.why === "string" && item.why.trim() !== "" ? item.why : "";
  const fix = typeof item.fix === "string" && item.fix.trim() !== "" ? item.fix : "";
  const code = typeof item.code === "string" && item.code.trim() !== "" ? item.code : "";
  const mapped = why !== "";
  const primary = mapped ? why : raw !== "" ? raw : "No se pudo aplicar el cambio.";
  const parts = [`<p class="issue-why">${mapped ? escapeHtml(primary) : renderRich(primary)}</p>`];
  if (fix !== "") {
    parts.push(`<p class="issue-fix"><b>Cómo arreglarlo:</b> ${escapeHtml(fix)}</p>`);
  }
  const debug = [];
  if (code !== "") debug.push(code);
  if (mapped && raw !== "") debug.push(raw);
  if (debug.length > 0) {
    parts.push(`<p class="issue-debug"><code>${escapeHtml(debug.join(" · "))}</code></p>`);
  }
  return `<li class="issue">${parts.join("")}</li>`;
}

/* ── designer: template ───────────────────────────────────────── */

/**
 * Measures an uploaded design's natural size (S4/T10) without running its JS:
 * load the HTML + CSS in a sandboxed same-origin iframe (no allow-scripts) and
 * read the body box. Honors optional `--widget-width` / `--widget-height` CSS
 * vars for tricky designs. Resolves null when it cannot measure.
 */
function measureDesign(files) {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.style.cssText =
      "position:fixed;left:-99999px;top:0;width:1200px;height:900px;border:0;";
    let html = String(files.html ?? "");
    if (files.css) {
      const style = `<style>${files.css}</style>`;
      html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${style}</head>`) : style + html;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        const doc = frame.contentDocument;
        const body = doc && doc.body;
        if (!body) return resolve(null);
        let w = 0;
        let h = 0;
        const kids = [...body.children].filter(
          (node) => !["SCRIPT", "STYLE", "LINK", "META"].includes(node.tagName),
        );
        const rects = kids
          .map((node) => node.getBoundingClientRect())
          .filter((rect) => rect.width > 0 || rect.height > 0);
        if (rects.length > 0) {
          const left = Math.min(...rects.map((rect) => rect.left));
          const top = Math.min(...rects.map((rect) => rect.top));
          const right = Math.max(...rects.map((rect) => rect.right));
          const bottom = Math.max(...rects.map((rect) => rect.bottom));
          w = right - left;
          h = bottom - top;
        }
        if (!w || !h) {
          w = body.offsetWidth || body.scrollWidth;
          h = body.offsetHeight || body.scrollHeight;
        }
        const rootStyle = doc.documentElement
          ? frame.contentWindow.getComputedStyle(doc.documentElement)
          : null;
        const cw = rootStyle ? parseFloat(rootStyle.getPropertyValue("--widget-width")) : NaN;
        const ch = rootStyle ? parseFloat(rootStyle.getPropertyValue("--widget-height")) : NaN;
        if (Number.isFinite(cw) && cw > 0) w = cw;
        if (Number.isFinite(ch) && ch > 0) h = ch;
        resolve(w > 0 && h > 0 ? { width: Math.round(w), height: Math.round(h) } : null);
      } catch {
        resolve(null);
      } finally {
        frame.remove();
      }
    };
    frame.addEventListener("load", () => setTimeout(finish, 40));
    frame.srcdoc = html;
    document.body.append(frame);
    setTimeout(finish, 1500);
  });
}

async function replaceTemplate() {
  const d = state.detail;
  if (!d) return;
  const picked = await api.pickDesignFolder();
  if (picked.canceled) return;
  if (!picked.ok) {
    showIssues(picked);
    return;
  }
  let size;
  if (String(picked.files.manifest ?? "").trim() === "") {
    size = await measureDesign(picked.files);
  }
  const result = await api.replaceWidgetDesign({
    id: d.id,
    files: picked.files,
    ...(size ? { size } : {}),
  });
  if (!result.ok) {
    showIssues(result);
    return;
  }
  $("wd-issues").hidden = true;
  toast("Diseño reemplazado · se actualiza en OBS");
  await selectWidget(d.id, { force: true });
}

async function resetTemplate() {
  const d = state.detail;
  if (!d) return;
  // S29: a custom design is user work — confirm and name what is lost first.
  // Resetting an already built-in design loses nothing, so it fires directly.
  if (d.source === "override") {
    const proceed = await confirmDialog({
      title: "Volver al diseño incluido",
      message:
        "Vas a borrar el diseño propio de este widget y volver al incluido. El canal y los datos capturados no se pierden.",
      confirmLabel: "Volver al incluido",
      cancelLabel: "Cancelar",
      danger: true,
    });
    if (!proceed) return;
  }
  const result = await api.resetWidgetDesign(d.id);
  if (!result.ok) {
    showIssues(result);
    return;
  }
  $("wd-issues").hidden = true;
  toast(d.type === "custom" ? "Template eliminado" : "Volviste al diseño incluido");
  await selectWidget(d.id, { force: true });
}

/* ── designer: docs ───────────────────────────────────────────── */

let docsReturnFocus = null;

/** The alert family card: the same mk-glass-2/mk-alert shell the six alerts use. */
function docsAlertBody(mode, icon, headlineSlot, headline, titleHtml, detailHtml, atToken) {
  return `  <main class="stage" id="swc-alert">
    <article class="alert mk-glass mk-glass-2 mk-alert mk-pop" data-mode="${mode}" data-swc-anim="${mode}" data-at="{{swc:${atToken}}}">
      <span class="alert-badge mk-badge mk-badge-cream" data-mk-text="${headlineSlot}">${headline}</span>
      <div class="alert-row">
        <svg class="mk-icon alert-icon" aria-hidden="true"><use href="#mk-i-${icon}"/></svg>
        <div class="alert-text">
          <p class="mk-alert-title">${titleHtml}</p>
          <p class="mk-alert-sub detail">${detailHtml}</p>
        </div>
      </div>
    </article>
  </main>`;
}

/** The counter pill the three pill packages ship (189x50 mk-pill). */
function docsPillBody(icon, badge, token) {
  return `  <div class="mk-pill">
    <span class="mk-badge mk-badge-cream mk-badge-overhang" data-mk-text="badgeText">${badge}</span>
    <span class="mk-pill-icon"><svg class="mk-icon"><use href="#mk-i-${icon}"/></svg></span>
    <span class="mk-pill-text pill-name">{{swc:${token}}}</span>
  </div>`;
}

/** The goal packages: the same pill beside the vertical progress capsule. */
function docsGoalBody(icon, badge, current, target, percent) {
  return `  <div class="goal">
    <div class="mk-pill">
      <span class="mk-badge mk-badge-cream mk-badge-overhang" data-mk-text="badgeText">${badge}</span>
      <span class="mk-pill-icon"><svg class="mk-icon"><use href="#mk-i-${icon}"/></svg></span>
      <span class="mk-pill-text">{{swc:${current}}} / {{swc:${target}}}</span>
    </div>
    <div class="mk-progress mk-progress-v" style="--mk-progress-value: {{swc:${percent}}}">
      <div class="mk-progress-fill"></div>
    </div>
  </div>`;
}

/**
 * S35: the docs example used to be mk-pill markup for every widget. Each
 * built-in type now gets a snippet in its own package's shape, with the token
 * names that package really binds.
 */
const DOCS_EXAMPLES = {
  "pill-last-follower": () => docsPillBody("paw", "ÚLTIMO SEGUIDOR", "last_follow.name"),
  "pill-last-subscriber": () => docsPillBody("moon", "ÚLTIMO SUSCRIPTOR", "last_sub.name"),
  "pill-last-donor": () => docsPillBody("star", "ÚLTIMO DONADOR", "last_donor.name"),
  "goal-followers": () =>
    docsGoalBody(
      "paw",
      "META DE SEGUIDORES",
      "goal.followers.current",
      "goal.followers.target",
      "goal.followers.percent",
    ),
  "goal-subs": () =>
    docsGoalBody("moon", "META DE SUBS", "goal.subs.current", "goal.subs.target", "goal.subs.percent"),
  "goal-stream-kicks": () =>
    docsGoalBody(
      "bolt",
      "STREAM KICKS GOAL",
      "goal.kicks.current",
      "goal.kicks.target",
      "goal.kicks.percent",
    ),
  "alert-follow": () =>
    docsAlertBody(
      "follow",
      "paw",
      "followHeadline",
      "Nuevo seguidor",
      "{{swc:last_follow.name}}",
      "<span data-mk-text=\"followDetail\">se unió a la comunidad</span>",
      "last_follow.at",
    ),
  "alert-sub": () =>
    docsAlertBody(
      "sub",
      "moon",
      "subHeadline",
      "Nuevo suscriptor",
      "{{swc:last_sub.name}}",
      "<span class=\"num\">{{swc:last_sub.months}}</span> <span data-mk-text=\"subMonthsSuffix\">meses</span>",
      "last_sub.at",
    ),
  "alert-gift": () =>
    docsAlertBody(
      "gift",
      "gift",
      "giftHeadline",
      "Subs regalados",
      "{{swc:last_gift.gifter}}",
      "<span data-mk-text=\"giftCountPrefix\">regaló</span> {{swc:last_gift.count}}",
      "last_gift.at",
    ),
  "alert-donation": () =>
    docsAlertBody(
      "donation",
      "star",
      "donationHeadline",
      "Nueva donación",
      "{{swc:last_donor.name}}",
      "<span class=\"num\">{{swc:last_donor.amount}}</span> <span data-mk-text=\"unitKicks\">Kicks</span>",
      "last_donor.at",
    ),
  "alert-redeem": () =>
    docsAlertBody(
      "redeem",
      "ticket",
      "redeemHeadline",
      "Recompensa canjeada",
      "{{swc:last_redeem.user}}",
      "<span class=\"strong\">{{swc:last_redeem.reward}}</span>",
      "last_redeem.at",
    ),
  "alert-host": () =>
    docsAlertBody(
      "host",
      "megaphone",
      "hostHeadline",
      "Host entrante",
      "{{swc:last_host.host}}",
      "<span class=\"num\">{{swc:last_host.viewers}}</span> <span data-mk-text=\"hostViewersSuffix\">viewers</span>",
      "last_host.at",
    ),
  "chat-overlay": () =>
    `  <section class="wall mk-glass mk-glass-2">
    <span class="card-badge mk-badge mk-badge-cream">CHAT</span>
    <ol class="rows mk-glow" id="swc-chat-rows" aria-live="polite" data-swc-anim="keyword"
        data-user="{{swc:last_chat.user}}"
        data-content="{{swc:last_chat.content}}"
        data-at="{{swc:last_chat.at}}">
      <li class="hint">
        <svg class="mk-icon mk-icon-sm" aria-hidden="true"><use href="#mk-i-chat"/></svg>
        <span data-mk-text="hint">Chat messages will appear here</span>
      </li>
    </ol>
  </section>`,
  "poll-overlay": () =>
    `  <main class="stage">
    <section class="poll-card mk-glass mk-glass-2 mk-rise" data-title="{{swc:poll.title}}">
      <header class="poll-head">
        <span class="poll-badge mk-badge mk-badge-cream" data-mk-text="pollBadge">poll</span>
        <span class="countdown" data-swc-remaining="{{swc:poll.remaining}}"><span class="countdown-text">—</span></span>
      </header>
      <h1 class="poll-title">{{swc:poll.title}}</h1>
      <ol class="opts">
        <li class="opt" data-label="{{swc:poll.options[0].label}}" data-votes="{{swc:poll.options[0].votes}}">
          <span class="opt-label">{{swc:poll.options[0].label}}</span>
          <span class="opt-votes num">{{swc:poll.options[0].votes}}</span>
        </li>
      </ol>
    </section>
  </main>`,
  "pin-banner": () =>
    `  <main class="stage">
    <article class="pin mk-rise" data-swc-anim="pin" data-content="{{swc:last_pin.content}}">
      <div class="pin-card mk-glass mk-glass-2 mk-fade">
        <span class="pin-badge mk-badge mk-badge-cream" data-mk-text="pinBadge">pinned</span>
        <p class="pin-user">{{swc:last_pin.user}}</p>
        <p class="pin-content">{{swc:last_pin.content}}</p>
        <p class="pin-meta"><span data-swc-duration="{{swc:last_pin.duration}}"><span data-mk-text="durLabel">pinned for</span></span></p>
      </div>
    </article>
  </main>`,
  "last-n-lists": () =>
    `  <main class="board mk-glass mk-glass-2" id="swc-last-n-lists">
    <span class="card-badge mk-badge mk-badge-cream">RECENT</span>
    <section class="ledger" data-tint="follows">
      <header class="head"><h2 data-mk-text="followersTitle">Followers</h2></header>
      <ol class="rows">
        <li class="row mk-row" data-who="{{swc:list.followers[0].name}}">
          <span class="mk-row-label">{{swc:list.followers[0].name}}</span>
          <time class="ts">{{swc:list.followers[0].at}}</time>
        </li>
      </ol>
    </section>
  </main>`,
  "top-donors": () =>
    `  <main class="stage" id="swc-top-donors">
    <section class="card donors">
      <span class="mk-badge mk-badge-cream mk-badge-overhang" data-mk-text="donorsTitle">Top donors</span>
      <p class="when" data-mk-text="whenStream">this stream</p>
      <ol class="rows">
        <li class="row mk-row" data-name="{{swc:top.donors_stream[0].name}}">
          <span class="mk-row-label">{{swc:top.donors_stream[0].name}}</span>
          <span class="amt mk-row-value">{{swc:top.donors_stream[0].amount}}</span>
        </li>
      </ol>
    </section>
  </main>`,
  "session-counters": () =>
    `  <main class="strip mk-glass mk-glass-2" id="swc-session-counters">
    <span class="card-badge mk-badge mk-badge-cream">THIS STREAM</span>
    <article class="stat mk-stat mk-pop mk-glow" data-swc-anim="follow">
      <p class="num mk-stat-value">{{swc:count.follows_stream}}</p>
      <p class="label mk-stat-label" data-mk-text="followsLabel">Follows</p>
    </article>
    <article class="stat mk-stat mk-pop mk-glow" data-swc-anim="sub">
      <p class="num mk-stat-value">{{swc:count.subs_stream}}</p>
      <p class="label mk-stat-label" data-mk-text="subsLabel">Subs</p>
    </article>
  </main>`,
  "viewers-uptime": () =>
    `  <section class="live-panel mk-glass mk-glass-2">
    <span class="card-badge mk-badge mk-badge-cream">LIVE</span>
    <div class="panel-hero mk-stat">
      <div class="hero-value mk-stat-value">{{swc:count.viewers}}</div>
      <div class="hero-label mk-stat-label" data-mk-text="heroLabel">watching now</div>
    </div>
    <div class="panel-stats">
      <div class="stat-value mk-stat-value">{{swc:count.viewers_peak}}</div>
      <div class="stat-value mk-stat-value">{{swc:stream.uptime}}</div>
    </div>
  </section>`,
  "redeem-moderation": () =>
    `  <main class="stage">
    <article class="redeem mk-glass mk-glass-2">
      <span class="card-badge mk-badge mk-badge-cream" data-mk-text="redeemKicker">reward redeemed</span>
      <p class="redeem-user">{{swc:last_redeem.user}}</p>
      <p class="redeem-reward">{{swc:last_redeem.reward}}</p>
      <p class="redeem-cost">{{swc:last_redeem.cost}} <span data-mk-text="unitKicks">Kicks</span></p>
    </article>
    <article class="mod-log mk-glass mk-glass-2">
      <span class="card-badge" data-mk-text="modTitle">moderation log</span>
      <p class="mod-line">{{swc:last_ban.user}} · {{swc:last_ban.reason}}</p>
    </article>
  </main>`,
  custom: () =>
    `  <div class="widget">
    <span class="widget-label" data-mk-text="label">Personalizado</span>
    <span class="widget-value">{{swc:last_follow.name}}</span>
  </div>`,
};

/** The per-type index.html body, or a plain fallback for an unknown type. */
function docsExampleBody(type) {
  const build = DOCS_EXAMPLES[type];
  if (build !== undefined) return build();
  return `  <div class="widget" data-type="${escapeHtml(type)}">
    <span class="widget-label" data-mk-text="label">${escapeHtml(nameOf(type, type))}</span>
    <span class="widget-value">{{swc:…}}</span>
  </div>`;
}

/** The full example document the docs modal shows for one widget type. */
function docsExampleHtml(type) {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><link rel="stylesheet" href="style.css"></head>
<body>
${docsExampleBody(type)}
</body>
</html>`;
}

/** The minimal schema-correct widget.json example for the viewed widget. */
function docsWidgetManifest(d) {
  const size =
    d.size &&
    Number.isInteger(d.size.width) &&
    Number.isInteger(d.size.height) &&
    d.size.width > 0 &&
    d.size.height > 0
      ? { width: d.size.width, height: d.size.height }
      : { width: 320, height: 100 };
  const manifest = { type: d.type, size };
  const config = {};
  const texts = {};
  for (const slot of Array.isArray(d.textSlots) ? d.textSlots : []) {
    if (!slot || typeof slot.key !== "string" || slot.key.trim() === "") continue;
    texts[slot.key] = {
      label: typeof slot.label === "string" && slot.label.trim() !== "" ? slot.label : slot.key,
      default: typeof slot.default === "string" ? slot.default : "",
    };
  }
  if (Object.keys(texts).length > 0) config.texts = texts;
  if (typeof d.goal === "string" && d.goal !== "") {
    const saved =
      d.config && typeof d.config.goal === "object" && d.config.goal !== null
        ? d.config.goal
        : null;
    const target =
      saved && typeof saved.target === "number" && saved.target > 0 ? saved.target : 100;
    const mode =
      saved && (saved.mode === "total" || saved.mode === "session") ? saved.mode : "total";
    config.goal = { target, mode };
  }
  if (Object.keys(config).length > 0) manifest.config = config;
  return manifest;
}

/** The optional widget.json example section shown in the docs modal. */
function docsWidgetJsonSection(d) {
  const manifest = docsWidgetManifest(d);
  const sizeNote = d.size
    ? `Tamaño real de este widget: <b>${escapeHtml(String(d.size.width))}×${escapeHtml(String(d.size.height))}</b> px.`
    : "El tamaño del ejemplo es orientativo: la app mide tu diseño o podés fijarlo con <code>--widget-width</code>/<code>--widget-height</code>.";
  return `<h3>Ejemplo de widget.json (opcional)</h3>
    <p><code>widget.json</code> es opcional: declara el <code>type</code>, el <code>size</code> y los textos <code>config.texts</code> que este widget ya tiene. ${sizeNote}</p>
    <pre>${escapeHtml(JSON.stringify(manifest, null, 2))}</pre>`;
}

/** The concrete data-mk-text slots of the viewed widget. */
function docsTextSlotsHtml(d) {
  const slots = Array.isArray(d.textSlots) ? d.textSlots : [];
  if (slots.length === 0) {
    return `<p class="note">Este widget no declara textos editables <code>data-mk-text</code>. Si agregás un <code>data-mk-text="clave"</code> en tu <code>index.html</code>, aparece acá y en «Ajustes del widget».</p>`;
  }
  const rows = slots
    .map(
      (slot) =>
        `<li><code>${escapeHtml(slot.key)}</code> <span class="muted">(${escapeHtml(slot.label)})</span>: «${escapeHtml(slot.default)}» — declarado en <code>config.texts.${escapeHtml(slot.key)}</code></li>`,
    )
    .join("");
  return `<p>Poné <code>data-mk-text="clave"</code> en el elemento cuyo texto quieras poder cambiar desde «Ajustes del widget»; el valor por defecto es el texto que escribas ahí. Este widget tiene estos slots:</p>
    <ul class="docs-slots">${rows}</ul>`;
}

/** The concrete swc:goal.* tokens the viewed widget type binds. */
function docsGoalTokens(d, tokens) {
  const bound = tokens.filter(
    (token) => typeof token === "string" && token.startsWith("swc:goal."),
  );
  if (bound.length > 0) return bound;
  if (typeof d.goal === "string" && d.goal !== "") {
    return ["current", "target", "percent", "remaining"].map(
      (part) => `swc:goal.${d.goal}.${part}`,
    );
  }
  return [];
}

/** The goal section: config.goal + the concrete swc:goal.* tokens. */
function docsGoalSection(d, tokens) {
  const goalTokens = docsGoalTokens(d, tokens);
  if (goalTokens.length === 0) {
    return `<h3>Meta del widget (<code>swc:goal.*</code>)</h3>
      <p class="note">Este widget no usa tokens de meta (<code>swc:goal.*</code>).</p>`;
  }
  const chips = goalTokens
    .map((token) => `<code>${escapeHtml(`{{${token}}}`)}</code>`)
    .join("");
  const goal = typeof d.goal === "string" && d.goal !== "" ? d.goal : "";
  const goalHint = goal !== "" ? ` (meta <code>${escapeHtml(goal)}</code>)` : "";
  return `<h3>Meta del widget (<code>swc:goal.*</code>)</h3>
    <p>Este widget usa la meta${goalHint} con estos tokens; los valores salen de tu meta y se resuelven en vivo.</p>
    <div class="tokens">${chips}</div>
    <p class="note">Declaralos en <code>widget.json</code> con <code>config.goal = { "target": 100, "mode": "total" }</code>, y ajustá el objetivo y el modo de conteo desde «Ajustes del widget».</p>`;
}

/** Common-errors table rendered from src/ui/errors.ts (single source of truth). */
function docsErrorTableHtml() {
  const map = window.__SWC_ERROR_EXPLANATIONS;
  if (!map || typeof map !== "object") return "";
  const rows = Object.keys(map)
    .map((code) => {
      const entry = map[code];
      if (!entry || typeof entry !== "object") return "";
      return `<tr><td><code>${escapeHtml(code)}</code></td><td>${escapeHtml(entry.why)}</td><td>${escapeHtml(entry.fix)}</td></tr>`;
    })
    .filter((row) => row !== "")
    .join("");
  if (rows === "") return "";
  return `<h3>Errores comunes</h3>
    <p class="note">Estos son los avisos de validación que puede devolver la app al subir o guardar un diseño, con su causa y cómo arreglarlo.</p>
    <table class="docs-errors">
      <thead><tr><th>Código</th><th>Por qué pasa</th><th>Cómo arreglarlo</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/** S35: the streamer guide: Browser Source, real size, checkbox, fixed URL. */
function docsObsSteps(d) {
  const size = d.size;
  const sizeStep =
    size !== undefined && size !== null
      ? `En <b>Ancho</b> <b>${escapeHtml(String(size.width))}</b> px y en <b>Alto</b> <b>${escapeHtml(String(size.height))}</b> px (${escapeHtml(formatSize(size))}, el tamaño real de este widget).`
      : "Dejá el tamaño que propone OBS: la app mide tu diseño sola.";
  return `<h3>Cómo agregarlo en OBS</h3>
    <ol class="docs-steps">
      <li>Abrí OBS y andá a <b>Fuentes → + → Navegador</b> (Browser Source).</li>
      <li>Poné el nombre que quieras, por ejemplo «${escapeHtml(nameOf(d.type, d.name))}», y tocá <b>Aceptar</b>.</li>
      <li>En <b>URL</b> pegá la dirección fija de este widget: <code>${escapeHtml(d.url)}</code></li>
      <li>${sizeStep}</li>
      <li>Marcá <b>Desactivar cuando no esté visible</b>: OBS no carga el widget mientras está oculto.</li>
      <li>Dejá el resto de las opciones como están: el widget se actualiza solo con lo que captura la app.</li>
    </ol>
    <p class="note">Tamaño de este widget: <b>${escapeHtml(formatSize(size))}</b> (ancho × alto en píxeles).</p>`;
}

async function openDocs() {
  const d = state.detail;
  if (!d) return;
  $("docs-title").textContent = `${nameOf(d.type, d.name)} — documentación`;
  const body = $("docs-body");

  let tokens = [];
  try {
    const guide = await api.guide(d.type);
    if (guide.ok) tokens = guide.entries.map((entry) => entry.variableId);
  } catch {
    tokens = [];
  }
  const example = docsExampleHtml(d.type);
  const custom = d.type === "custom";
  const customGuide = custom
    ? `<h3>Guía para un widget personalizado</h3>
    <p>Personalizado no incluye un diseño propio: subí una carpeta con <code>index.html</code> (requerido) y, opcionalmente, <code>style.css</code>, <code>widget.js</code> y <code>widget.json</code>. El diseño queda compilado en la URL fija <code>${escapeHtml(d.url)}</code>.</p>`
    : "";
  const filesRows = custom
    ? `<div class="row"><code>index.html</code><span class="req">requerido</span><span class="muted">tu marcado</span></div>
      <div class="row"><code>style.css</code><span class="opt">opcional</span><span class="muted">tus estilos</span></div>
      <div class="row"><code>widget.js</code><span class="opt">opcional</span><span class="muted">hooks / lógica</span></div>
      <div class="row"><code>widget.json</code><span class="opt">opcional</span><span class="muted">tamaño, variables, textos y meta</span></div>`
    : `<div class="row"><code>index.html</code><span class="req">requerido</span><span class="muted">tu marcado</span></div>
      <div class="row"><code>style.css</code><span class="opt">opcional</span><span class="muted">tus estilos</span></div>
      <div class="row"><code>widget.js</code><span class="opt">opcional</span><span class="muted">hooks / lógica</span></div>`;
  const filesNote = custom
    ? `<p class="note">Para Personalizado, <code>widget.json</code> es opcional: podés declarar ahí el tamaño (<code>size</code>), las variables, los textos (<code>config.texts</code>) y la meta (<code>config.goal</code>). Si no lo subís, el tipo lo da este widget y el tamaño se mide de tu diseño (o lo fijás con <code>--widget-width</code>/<code>--widget-height</code>).</p>`
    : `<p class="note">No necesitás <code>widget.json</code>: el tipo lo da este widget; el tamaño se mide de tu diseño (o lo fijás con <code>--widget-width</code>/<code>--widget-height</code>) y los textos se detectan con <code>data-mk-text</code>.</p>`;
  const customVariables = custom
    ? `<h3>Cómo usar las variables y tokens</h3>
    <p>Escribí cada token <code>{{swc:…}}</code> donde debe aparecer su valor: el runtime lo resuelve en vivo con los datos de Kick. Podés usar cualquier variable del catálogo completo; para eventos marcá un elemento con <code>data-swc-anim="…"</code> o usá <code>window.swc.on("…", fn)</code> en <code>widget.js</code>.</p>`
    : "";
  const customHowTo = custom
    ? `<h3>Cómo hacer que tu diseño funcione</h3>
    <p>Subí la carpeta con «Reemplazar template (carpeta)…»; el widget valida el diseño, lo compila en la URL fija ${escapeHtml(d.url)} y lo muestra en la vista previa. En <code>index.html</code> enlazá <code>style.css</code> y <code>widget.js</code> si los usás, colocá los tokens del catálogo y los <code>data-mk-text</code> que quieras ajustar. Si tu diseño define <code>config.texts</code> o <code>config.goal</code> en <code>widget.json</code>, los campos aparecen en «Ajustes del widget» y se guardan con «Guardar · se actualiza en OBS».</p>`
    : "";

  // Streamer content first (OBS guide + per-type example), developer material
  // (files, tokens, data-mk-text) after it. Everything inserted is escaped.
  body.innerHTML = `
    <p>${escapeHtml(d.description)} Qué subir para que tu diseño funcione con este widget.</p>
    ${customGuide}
    ${docsObsSteps(d)}
    <h3>Archivos a subir (una carpeta)</h3>
    <div class="files">
      ${filesRows}
    </div>
    ${filesNote}
    <h3>Ejemplo de index.html para este widget</h3>
    <pre>${escapeHtml(example)}</pre>
    ${docsWidgetJsonSection(d)}
    ${customVariables}
    <h3>Tokens a colocar</h3>
    <div class="tokens">${tokens.length ? tokens.map((t) => `<code>${escapeHtml(`{{${t}}}`)}</code>`).join("") : "<span class='muted'>—</span>"}</div>
    <h3>Textos editables (<code>data-mk-text</code>)</h3>
    ${docsTextSlotsHtml(d)}
    ${docsGoalSection(d, tokens)}
    ${customHowTo}
    <h3>Cómo funciona</h3>
    <p>Poné cada <code>{{swc:…}}</code> donde debe aparecer su valor; el runtime lo resuelve en vivo. Para texto editable usá <code>data-mk-text="clave"</code>. Los datos de Kick (nombres, montos, viewers, opciones) son en vivo y se ven en el preview.</p>
    ${docsErrorTableHtml()}
  `;
  docsReturnFocus = document.activeElement;
  show($("docs-modal"), true);
  animateIn([document.querySelector("#docs-modal .sheet")], {
    opacity: [0, 1],
    y: [0, 0],
    scale: [0.96, 1],
    duration: 0.26,
  });
  $("docs-close").focus();
}

function closeDocs() {
  const modal = $("docs-modal");
  if (modal.hidden) return;
  show(modal, false);
  const target = docsReturnFocus;
  docsReturnFocus = null;
  restoreFocus(target, $("wd-docs"));
}

/** Where a sample alert would land: the real OBS overlay while live. */
function channelIsLive() {
  return state.channels[0]?.live === true;
}

/**
 * S30: viewers see a test alert on a live channel, so ask first; offline there
 * is nothing to warn about and the test fires directly.
 */
async function confirmTestAlert() {
  if (!channelIsLive()) return true;
  return confirmDialog({
    title: "Lanzar alerta de prueba",
    message: "Se verá en tu overlay de OBS — ¿lanzar la prueba?",
    confirmLabel: "Lanzar prueba",
    cancelLabel: "Cancelar",
    danger: false,
  });
}

/* ── designer: init ───────────────────────────────────────────── */

function initWidgetDesigner() {
  // Search filters the 20 widgets and opens the matching groups. The list is
  // rebuilt once typing pauses, and never replays the tile entrance animation.
  $("widget-search")?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderWidgetGroups({ animate: false }), SEARCH_DEBOUNCE_MS);
  });

  // Preview controls: sample vs real channel, background swatch and fit mode.
  // One delegated listener per group keeps every option button wired.
  const onGroupClick = (groupId, handler) => {
    const group = $(groupId);
    if (!group) return;
    group.addEventListener("click", (event) => {
      const target = event.target;
      const button = target && typeof target.closest === "function" ? target.closest("button") : null;
      if (button) handler(button);
    });
  };
  onGroupClick("wd-preview-mode", (button) => {
    state.previewMode = button.dataset.mode === "real" ? "real" : "demo";
    try {
      localStorage.setItem(PREVIEW_MODE_KEY, state.previewMode);
    } catch {
      // Storage denied: the choice lives for this session only.
    }
    syncPreviewTools();
    refreshPreview();
  });
  onGroupClick("wd-preview-bg", (button) => {
    const bg = button.dataset.bg;
    state.previewBg = bg === "checker" || bg === "light" ? bg : "dark";
    try {
      localStorage.setItem(PREVIEW_BG_KEY, state.previewBg);
    } catch {
      // Storage denied: the choice lives for this session only.
    }
    syncPreviewTools();
  });
  onGroupClick("wd-preview-fit", (button) => {
    state.previewFit = button.dataset.fit !== "native";
    try {
      localStorage.setItem(PREVIEW_FIT_KEY, state.previewFit ? "true" : "false");
    } catch {
      // Storage denied: the choice lives for this session only.
    }
    syncPreviewTools();
    fitPreview();
  });

  // Keyboard: Ctrl+S saves the dirty widget, Ctrl+Shift+C copies its URL.
  // Both belong to the Designer screen: Ctrl+Shift+C must not hijack a copy (or
  // Chromium's inspect shortcut) while another screen is showing.
  document.addEventListener("keydown", (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.shiftKey && event.key.toLowerCase() === "s") {
      if (state.dirty) {
        event.preventDefault();
        void saveConfig();
      }
      return;
    }
    if (mod && event.shiftKey && event.key.toLowerCase() === "c") {
      if (state.screen !== "designer") return;
      const url = $("wd-url").textContent.trim();
      if (url === "") return;
      event.preventDefault();
      void copyText(url)
        .then(() => {
          markOnboardingCopied();
          toast("URL copiada");
        })
        .catch(() => failCopy($("wd-url")));
    }
  });

  $("wd-copy").addEventListener("click", async () => {
    const url = $("wd-url").textContent.trim();
    if (!url) return;
    try {
      await copyText(url);
      markOnboardingCopied();
      toast("URL copiada");
    } catch {
      failCopy($("wd-url"));
    }
  });
  $("wd-test").addEventListener("click", async () => {
    const d = state.detail;
    if (!d) return;
    if (!(await confirmTestAlert())) return;
    const result = await api.simulateWidget(d.id);
    toast(
      result.ok
        ? "Alerta de prueba lanzada · mirá la vista previa"
        : "No se pudo lanzar la prueba",
    );
  });
  $("wd-open").addEventListener("click", async () => {
    const d = state.detail;
    if (!d) return;
    markOnboardingCopied();
    // Cache-buster: a browser may still hold the pre-fix document (stale
    // channel id). The OBS URL itself stays stable.
    await api.openUrl(`${d.url}?v=${Date.now()}`);
  });
  $("wd-demo").addEventListener("click", async () => {
    const d = state.detail;
    if (!d) return;
    await api.openUrl(`${d.url}?demo=1&v=${Date.now()}`);
  });
  $("wd-save").addEventListener("click", () => void saveConfig());
  $("wd-custom-upload")?.addEventListener("click", () => void replaceTemplate());
  $("wd-replace").addEventListener("click", () => void replaceTemplate());
  $("wd-reset").addEventListener("click", () => void resetTemplate());
  $("wd-docs").addEventListener("click", () => void openDocs());
  $("docs-close").addEventListener("click", () => closeDocs());
  $("docs-modal").addEventListener("click", (event) => {
    if (event.target === $("docs-modal")) closeDocs();
  });
  document.addEventListener("keydown", (event) => {
    const modal = $("docs-modal");
    if (modal.hidden) return;
    if (event.key === "Escape") closeDocs();
    else trapTab(event, modal);
  });
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(fitPreview, 120);
  });
}
/* ── settings ─────────────────────────────────────────────────── */

/* Keyword rules editor (S6). The saved format is unchanged: the settings
   value is the JSON string `[{ "pattern": "…", "label": "…" }]` the
   backend's KeywordMatcher parses (empty string = no rules). The rows are
   the primary editor; the raw JSON textarea is the "avanzado" view. */

/** Editor rows, kept in sync with the persisted `keyword.rules` value. */
const keywordRuleRows = [];

/** Parses a persisted `keyword.rules` value into rows. Tolerant: malformed
    input yields zero rows plus a message instead of throwing. */
function keywordRowsFromValue(raw) {
  const text = typeof raw === "string" ? raw : "";
  if (text.trim() === "") return { rows: [], error: "" };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { rows: [], error: "El JSON de reglas no es válido." };
  }
  if (!Array.isArray(parsed)) {
    return { rows: [], error: 'Las reglas deben ser una lista de { "pattern": "…", "label": "…" }.' };
  }
  const rows = [];
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { rows: [], error: 'Cada regla debe tener "pattern" y "label" de texto.' };
    }
    const pattern = entry.pattern;
    const label = entry.label;
    if (typeof pattern !== "string" || typeof label !== "string") {
      return { rows: [], error: 'Cada regla debe tener "pattern" y "label" de texto.' };
    }
    rows.push({ pattern, label });
  }
  return { rows, error: "" };
}

/** Serializes rows into the persisted JSON string (zero rows -> ""). Rows are
    kept verbatim; an empty keyword is rejected at save, never silently edited. */
function keywordRowsToValue(rows) {
  if (rows.length === 0) return "";
  return JSON.stringify(rows.map((row) => ({ pattern: row.pattern, label: row.label })));
}

/** Validates rows before saving: every rule needs a keyword. Returns the
    first problem (naming the row) or the empty string when the rows are valid. */
function keywordRowsError(rows) {
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const pattern = typeof row.pattern === "string" ? row.pattern : "";
    if (pattern.trim() === "") return `La regla ${index + 1} necesita una palabra clave.`;
    if (typeof row.label !== "string") {
      return `La regla ${index + 1} necesita una etiqueta.`;
    }
  }
  return "";
}

/** Rewrites the advanced JSON view from the rows (rows -> JSON, immediate). */
function syncKeywordJsonFromRows() {
  const value = keywordRowsToValue(keywordRuleRows);
  const area = $("keyword-rules");
  if (area && area.value !== value) area.value = value;
}

/** Builds one row node; typing updates the model and the JSON view only. */
function buildKeywordRow(row, index) {
  const wrap = el("div", "rule-row");
  wrap.dataset.index = String(index);

  const patternField = el("div", "field");
  const patternLabel = el("label");
  patternLabel.setAttribute("for", `keyword-pattern-${index}`);
  patternLabel.textContent = "Palabra";
  const patternInput = el("input");
  patternInput.id = `keyword-pattern-${index}`;
  patternInput.type = "text";
  patternInput.placeholder = "palabra clave";
  patternInput.autocomplete = "off";
  patternInput.value = row.pattern;
  patternInput.setAttribute("aria-describedby", "keyword-rules-hint");
  patternInput.addEventListener("input", () => {
    row.pattern = patternInput.value;
    syncKeywordJsonFromRows();
  });
  patternField.append(patternLabel, patternInput);

  const labelField = el("div", "field");
  const labelLabel = el("label");
  labelLabel.setAttribute("for", `keyword-label-${index}`);
  labelLabel.textContent = "Etiqueta";
  const labelInput = el("input");
  labelInput.id = `keyword-label-${index}`;
  labelInput.type = "text";
  labelInput.placeholder = "etiqueta";
  labelInput.autocomplete = "off";
  labelInput.value = row.label;
  labelInput.addEventListener("input", () => {
    row.label = labelInput.value;
    syncKeywordJsonFromRows();
  });
  labelField.append(labelLabel, labelInput);

  const removeButton = el("button", "btn ghost rule-remove");
  removeButton.type = "button";
  removeButton.textContent = "Quitar";
  removeButton.setAttribute("aria-label", `Quitar regla ${index + 1}`);
  removeButton.addEventListener("click", () => {
    const at = keywordRuleRows.indexOf(row);
    if (at === -1) return;
    keywordRuleRows.splice(at, 1);
    renderKeywordRows();
    syncKeywordJsonFromRows();
  });

  wrap.append(patternField, labelField, removeButton);
  return wrap;
}

/** Renders every row from the model (add/remove/load/apply only). */
function renderKeywordRows() {
  const host = $("keyword-rows");
  if (!host) return;
  host.replaceChildren(...keywordRuleRows.map((row, index) => buildKeywordRow(row, index)));
  setHidden($("keyword-rows-empty"), keywordRuleRows.length > 0);
}

/** Loads the saved value into rows plus the advanced JSON view. */
function loadKeywordRules(raw) {
  const text = typeof raw === "string" ? raw : "";
  $("keyword-rules").value = text;
  const parsed = keywordRowsFromValue(text);
  keywordRuleRows.length = 0;
  keywordRuleRows.push(...parsed.rows);
  renderKeywordRows();
  setText($("keyword-rules-error"), parsed.error);
  setText($("keyword-rules-json-error"), "");
}

/** Parses the advanced JSON textarea into rows (JSON -> rows, on apply).
    Returns false and shows the problem when the JSON is not usable. */
function applyKeywordJson() {
  const parsed = keywordRowsFromValue($("keyword-rules").value);
  if (parsed.error !== "") {
    setText($("keyword-rules-json-error"), parsed.error);
    return false;
  }
  setText($("keyword-rules-json-error"), "");
  keywordRuleRows.length = 0;
  keywordRuleRows.push(...parsed.rows);
  renderKeywordRows();
  return true;
}

async function loadSettings() {
  const info = await api.getState();
  loadKeywordRules(info.settings.keywordRules ?? "");
}

function initSettings() {
  $("keyword-add").addEventListener("click", () => {
    keywordRuleRows.push({ pattern: "", label: "" });
    renderKeywordRows();
    syncKeywordJsonFromRows();
    // Focus the new row's Palabra input (the field the user fills first), not
    // the last input in the row (which is Etiqueta).
    const rows = $("keyword-rows").querySelectorAll(".rule-row");
    const lastRow = rows[rows.length - 1];
    const first = lastRow ? lastRow.querySelector("input") : null;
    if (first && typeof first.focus === "function") first.focus();
  });
  $("keyword-apply-json").addEventListener("click", () => {
    if (applyKeywordJson()) setText($("keyword-rules-error"), "");
  });
  $("save-settings-btn").addEventListener("click", async () => {
    $("settings-ok").hidden = true;
    setText($("keyword-rules-error"), "");
    setText($("keyword-rules-json-error"), "");

    // The JSON view is the source the user is looking at: a pending edit is
    // applied first, so a save never ignores it or stores broken JSON.
    if ($("keyword-rules").value !== keywordRowsToValue(keywordRuleRows)) {
      if (!applyKeywordJson()) return;
    }

    const rowsError = keywordRowsError(keywordRuleRows);
    if (rowsError !== "") {
      setText($("keyword-rules-error"), rowsError);
      return;
    }

    const result = await api.saveSettings({
      keywordRules: keywordRowsToValue(keywordRuleRows),
    });

    if (result.issues.length > 0) {
      // Accumulate every issue: showing only the last one hid the rest.
      setText(
        $("keyword-rules-error"),
        result.issues
          .map((issue) => (issue ? issue.message : ""))
          .filter(Boolean)
          .join(" · "),
      );
      return;
    }
    $("settings-ok").hidden = false;
  });
}

/* ── boot ─────────────────────────────────────────────────────── */

/** Fades out the boot overlay once the first render is ready. */
function hideBoot() {
  const boot = $("boot");
  if (!boot) return;
  boot.classList.add("is-hidden");
  setTimeout(() => boot.remove(), 320);
}

async function boot() {
  state.previewMode = previewMode();
  state.previewFit = previewFit();
  state.previewBg = previewBg();
  initChannels();
  initWidgetDesigner();
  initSettings();
  initWindowControls();

  for (const item of document.querySelectorAll(".rail-item")) {
    item.addEventListener("click", () => switchScreen(item.dataset.screen));
  }
  switchScreen("channels");

  try {
    await loadSettings();
    await refreshChannels();
    await loadWidgetList();
    // The account profile resolves in the background (network); re-render the
    // identity once it lands without blocking the window.
    setTimeout(() => {
      void refreshChannels();
    }, 4000);
  } catch {
    // Plain message; the technical detail is not user copy.
    const status = $("topbar-status");
    if (status) {
      status.textContent = "No se pudo iniciar la app";
      status.title = "Revisá la conexión y volvé a abrir Streamlet.";
    }
    $("lamp").dataset.state = "error";
  } finally {
    hideBoot();
  }
}

void boot();
