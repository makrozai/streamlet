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
  element.hidden = !visible;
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
  for (const item of document.querySelectorAll(".rail-item")) {
    if (item.dataset.screen === name) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  for (const screen of document.querySelectorAll(".screen")) {
    screen.hidden = screen.id !== `screen-${name}`;
  }
  const titles = {
    channels: ["Canales", "Conectá tu canal de Kick y, si querés, tu cuenta."],
    designer: ["Diseñador", "Elegí un widget, copiá su URL de OBS y ajustalo."],
    settings: ["Ajustes", "Reglas del chat que valen para todos los widgets."],
  };
  const title = titles[name];
  if (title) {
    $("top-title").textContent = title[0];
    $("top-sub").textContent = title[1];
  }
  if (name === "designer" && state.widgets.length === 0) void loadWidgetList();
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
    if (channel.channelId) bits.push(`id ${channel.channelId}`);
    else bits.push("resolviendo…");
    if (channel.live === true) bits.push("en vivo");
    meta.textContent = bits.join(" · ");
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
    $("topbar-status").textContent = `sirviendo :${info.port}`;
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
  $("topbar-status").textContent = channel
    ? `sirviendo :${info.port}`
    : `sin canal · sirviendo :${info.port}`;
  $("lamp").dataset.state = "live";

  renderAccount(account);
}

function initChannels() {
  // Account-first: the gate, the card and the reconnect action share one flow.
  $("account-btn").addEventListener("click", () => void connectAccount());
  $("account-reconnect").addEventListener("click", () => void connectAccount());
  $("gate-connect").addEventListener("click", () => void connectAccount());
  $("empty-reconnect").addEventListener("click", () => void connectAccount());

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
    if (event.key === "Escape" && confirmResolve !== null) settleConfirm(false);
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

  // Live state drifts while the app is open; refresh the identity cheaply.
  setInterval(async () => {
    try {
      await api.refreshAccount();
    } catch {
      // Offline: the cached identity stays.
    }
    await refreshChannels();
  }, 60_000);

  // Capture health is local and cheap; keep the panel current.
  setInterval(() => {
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
  follow: "Follow",
  subscription: "Sub",
  gift: "Gift",
  donation: "Donación",
  redeem: "Canje",
  host: "Host",
  chat: "Chat",
  pin: "Pin",
  poll: "Encuesta",
  milestone: "Meta",
  keyword: "Keyword",
  stream_up: "En vivo",
  stream_down: "Offline",
};

const SOCKET_LABEL = {
  idle: "Iniciando…",
  connecting: "Conectando…",
  connected: "Socket conectado",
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

function renderCapture(data) {
  state.capture = data;
  const channel = data?.channels?.[0];
  const socketEl = $("capture-socket");
  const lamp = $("capture-lamp");
  const updated = $("capture-updated");
  const groups = $("capture-groups");
  const events = $("capture-events");
  const empty = $("capture-empty");
  const errorBox = $("capture-error");

  if (!channel) {
    socketEl.textContent = "Sin canal";
    lamp.dataset.state = "idle";
    updated.textContent = "Agregá un canal para empezar.";
    groups.innerHTML = "";
    events.innerHTML = "";
    empty.hidden = false;
    empty.textContent = "Todavía no hay un canal conectado.";
    errorBox.hidden = true;
    return;
  }

  socketEl.textContent = SOCKET_LABEL[channel.socket] ?? "Estado desconocido";
  lamp.dataset.state = channel.socket === "connected" ? "live" : "idle";
  updated.textContent = channel.lastCounterAt
    ? `Poller: ${relativeTime(channel.lastCounterAt)}`
    : "Poller: sin datos";

  groups.innerHTML = "";
  for (const [type, label] of CAPTURE_GROUPS) {
    const at = channel.groups?.[type];
    const item = document.createElement("div");
    item.className = `capture-group${at ? "" : " is-empty"}`;
    const labelEl = document.createElement("span");
    labelEl.className = "label";
    labelEl.textContent = label;
    const valueEl = document.createElement("span");
    valueEl.className = "value";
    valueEl.textContent = at ? relativeTime(at) : "—";
    item.append(labelEl, valueEl);
    groups.append(item);
  }

  events.innerHTML = "";
  for (const event of data.recent ?? []) {
    const li = document.createElement("li");
    const type = document.createElement("span");
    type.className = "type";
    type.textContent = EVENT_LABELS[event.type] ?? event.type;
    const actor = document.createElement("span");
    actor.className = "actor";
    actor.textContent = event.actor || "—";
    const time = document.createElement("span");
    time.className = "time";
    time.textContent = relativeTime(event.at);
    li.append(type, actor, time);
    events.append(li);
  }
  empty.hidden = (data.recent ?? []).length > 0;
  empty.textContent = "Todavía no se capturó ningún evento en este canal.";

  const error = data.errors?.[0] ?? channel.lastError;
  errorBox.hidden = error === undefined;
  errorBox.textContent = error
    ? `Último error: ${error.message} (${relativeTime(error.at)})`
    : "";
  renderOnboarding();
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
    : "Los datos públicos del canal ya funcionan sin login.";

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
      tokenLine.textContent = Number.isNaN(when.getTime())
        ? "Token vinculado."
        : `Token vence el ${when.toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}.`;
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
        ? "Socket conectado: los eventos entran en vivo."
        : channelDone
          ? "Esperando la conexión del socket…"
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

function renderOnboarding() {
  const section = $("onboarding");
  if (!section) return;
  const dismissed = state.onboarding?.dismissed === true;
  $("onboarding-show").hidden = !dismissed;
  section.hidden = dismissed;
  if (dismissed) return;

  const steps = onboardingSteps();
  const doneCount = steps.filter((step) => step.done).length;
  $("onboarding-count").textContent = `${doneCount}/${steps.length}`;
  $("onboarding-progress").style.width = `${Math.round((doneCount / steps.length) * 100)}%`;
  $("onboarding-title").textContent =
    doneCount === steps.length ? "Todo listo para OBS" : "Dejá tu primer widget listo";
  $("onboarding-dismiss").textContent = doneCount === steps.length ? "Listo" : "Ocultar";

  const list = $("onboarding-steps");
  list.innerHTML = "";
  steps.forEach((step, index) => {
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
    list.append(item);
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

function confirmDialog({ title, message, confirmLabel = "Confirmar", cancelLabel = "Cancelar", danger = false }) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    $("confirm-title").textContent = title;
    $("confirm-message").textContent = message;
    $("confirm-ok").textContent = confirmLabel;
    $("confirm-cancel").textContent = cancelLabel;
    $("confirm-ok").classList.toggle("danger", danger);
    show($("confirm-modal"), true);
    $("confirm-ok").focus();
  });
}

function settleConfirm(value) {
  show($("confirm-modal"), false);
  const resolve = confirmResolve;
  confirmResolve = null;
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
const GROUP_ORDER = [  "Pills",
  "Metas",
  "Alertas",
  "Listas y rankings",
  "Estadísticas",
  "Chat e interacción",
  "Moderación y fijados",
];

const TYPE_GROUP = {
  "pill-last-follower": "Pills",
  "pill-last-subscriber": "Pills",
  "pill-last-donor": "Pills",
  "goal-followers": "Metas",
  "goal-subs": "Metas",
  "goal-stream-kicks": "Metas",
  "alert-follow": "Alertas",
  "alert-sub": "Alertas",
  "alert-gift": "Alertas",
  "alert-donation": "Alertas",
  "alert-redeem": "Alertas",
  "alert-host": "Alertas",
  "alert-follow": "Alertas",
  "alert-sub": "Alertas",
  "alert-gift": "Alertas",
  "alert-donation": "Alertas",
  "alert-redeem": "Alertas",
  "alert-host": "Alertas",
  "last-n-lists": "Listas y rankings",
  "top-donors": "Listas y rankings",
  "session-counters": "Estadísticas",
  "viewers-uptime": "Estadísticas",
  "chat-overlay": "Chat e interacción",
  "poll-overlay": "Chat e interacción",
  "redeem-moderation": "Moderación y fijados",
  "pin-banner": "Moderación y fijados",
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
  "last-n-lists": "gift",
  "top-donors": "medal",
  "session-counters": "bolt",
  "viewers-uptime": "eye",
  "chat-overlay": "chat",
  "poll-overlay": "poll",
  "redeem-moderation": "ticket",
  "pin-banner": "pin",
};

function iconOf(type) {
  return TYPE_ICON[type] ?? "sparkle";
}

/** Event-driven widgets where "Probar" makes sense (alerts/chat/poll/pin/redeem). */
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
  "last-n-lists": "Listas recientes",
  "top-donors": "Top donadores y gifters",
  "session-counters": "Contadores de sesión",
  "viewers-uptime": "Viewers y uptime",
  "chat-overlay": "Chat en vivo",
  "poll-overlay": "Encuesta en vivo",
  "redeem-moderation": "Canjes y moderación",
  "pin-banner": "Mensaje fijado",
};

function nameOf(type, fallback) {
  return TYPE_NAME[type] ?? fallback;
}

async function loadWidgetList() {
  try {
    state.widgets = await api.widgetList();
  } catch (error) {
    state.widgets = [];
    toast(`No se pudo cargar la lista: ${error && error.message ? error.message : error}`);
  }
  renderWidgetGroups();
}

function renderWidgetGroups() {
  const container = $("widget-groups");
  container.innerHTML = "";
  const query = ($("widget-search")?.value ?? "").trim().toLowerCase();
  const matches = (widget) =>
    query === "" ||
    `${nameOf(widget.type, widget.name)} ${widget.description ?? ""} ${widget.type}`
      .toLowerCase()
      .includes(query);
  const visible = state.widgets.filter(matches);
  $("widget-count").textContent =
    query === "" ? String(state.widgets.length) : `${visible.length}/${state.widgets.length}`;
  show($("widget-no-results"), visible.length === 0);

  const byGroup = new Map();
  for (const widget of visible) {
    const group = groupOf(widget.type);
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push(widget);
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
    head.innerHTML = `<svg class="chev"><use href="#ic-chevron"/></svg><span>${name}</span><span class="gcount">${items.length}</span>`;
    head.addEventListener("click", () => {
      wrap.classList.toggle("collapsed");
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
      const size = widget.size ? `${widget.size.width}×${widget.size.height}` : "";
      tile.innerHTML = `<span class="tico"><svg class="ic"><use href="#mk-i-${iconOf(widget.type)}"/></svg></span><span class="tname">${escapeHtml(nameOf(widget.type, widget.name))}</span><span class="tmeta">${size ? `<span class="tchip">${size}</span>` : ""}${widget.hasOverride ? '<span class="tchip own">propio</span>' : ""}</span>`;
      tile.addEventListener("click", () => void selectWidget(widget.id));
      body.append(tile);
    }
    wrap.append(head, body);
    container.append(wrap);
  }
  animateIn([...container.querySelectorAll(".tile")]);
}

function markSelected(id) {
  for (const tile of document.querySelectorAll(".tile")) {
    if (tile.dataset.id === id) tile.setAttribute("aria-selected", "true");
    else tile.removeAttribute("aria-selected");
  }
  const tile = document.querySelector(`.tile[data-id="${id}"]`);
  const group = tile && tile.closest(".group");
  if (group) group.classList.remove("collapsed");
}

/* ── designer: detail ─────────────────────────────────────────── */

async function selectWidget(id, options = {}) {
  const force = options.force === true;
  // Clicking the already-open widget keeps the in-progress edits.
  if (!force && state.detail?.id === id && state.dirty === false) return;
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
  const result = await api.widgetDetail(id);
  if (!result.ok) {
    toast(result.message ?? "No se pudo abrir el widget.");
    return;
  }
  state.detail = result.detail;
  state.dirty = false;
  markSelected(id);
  show($("wd-empty"), false);
  show($("wd-body"), true);
  renderDetail();
  animateIn([$("wd-body")], { y: [6, 0], duration: 0.28 });
}

function renderDetail() {
  const d = state.detail;
  if (!d) return;
  $("wd-title").textContent = nameOf(d.type, d.name);
  $("wd-desc").textContent = d.description;
  $("wd-id").textContent = `/w/${d.id}`;
  $("wd-url").textContent = d.url;
  $("wd-size").textContent = formatSize(d.size);
  $("wd-source").textContent = d.source === "override" ? "Template propio (override)" : "Paquete incluido";
  $("wd-test").hidden = !TESTABLE.has(d.type);
  $("wd-preview-size").textContent = formatSize(d.size);
  syncPreviewTools();
  const channel = state.channels[0];
  const hint = $("wd-channel-hint");
  if (hint) {
    hint.textContent =
      channel === undefined
        ? "No hay un canal conectado: esta URL muestra el canal de datos de ejemplo. Conectá tu canal para ver el último seguidor/suscriptor/donador real."
        : `Canal ${channel.slug}: esta URL muestra los datos reales que captura la app (el último evento de cada tipo, no solo la sesión actual).`;
  }
  $("wd-issues").hidden = true;
  $("wd-issues").textContent = "";
  refreshPreview();
  renderSettings();
}

function refreshPreview() {
  const d = state.detail;
  const frame = $("wd-preview");
  const loader = $("wd-preview-loading");
  if (!d) return;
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
  const demo = state.previewMode === "demo";
  frame.src = `${d.url}${demo ? "?demo=1&" : "?"}t=${Date.now()}`;
  fitPreview();
}

let seedTimer;
/** Best-effort: populate the preview with sample data after it loads. */
function scheduleSeed() {
  clearTimeout(seedTimer);
  seedTimer = setTimeout(async () => {
    const d = state.detail;
    if (!d) return;
    try {
      // Demo-only: the auto seed must never fire a phantom alert on a live OBS
      // overlay. "Probar" (the button) is what reaches the real channel too.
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
  if (!d || !frame || !wrap || !stage) return;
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
const PREVIEW_BG_LABEL = { dark: "Oscuro", checker: "Damero", light: "Claro" };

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
    button.classList.toggle("is-active", button.dataset.mode === mode);
  }
  const bg = $("wd-preview-bg");
  if (bg) bg.textContent = `Fondo: ${PREVIEW_BG_LABEL[state.previewBg] ?? "Oscuro"}`;
  const fit = state.previewFit !== false;
  const button = $("wd-preview-fit");
  if (button) {
    button.textContent = fit ? "Ajustar" : "100%";
    button.setAttribute("aria-pressed", String(fit));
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

  const markDirty = () => {
    state.dirty = true;
    saveBtn.hidden = false;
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
        const label = el("label", "field", option.label);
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
  if (d.goal && target && target.value !== "" && Number(target.value) > 0) {
    config.goal = { target: Number(target.value), mode: mode ? mode.value : "total" };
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
  const result = await api.widgetSaveConfig({ id: d.id, config: collectConfig() });
  if (!result.ok) {
    showIssues(result);
    return;
  }
  $("wd-issues").hidden = true;
  state.dirty = false;
  $("wd-save").hidden = true;
  toast("Guardado - recompilado en vivo");
  await selectWidget(d.id, { force: true });
}

function showIssues(result) {
  const box = $("wd-issues");
  const messages = [];
  if (result.message) messages.push(result.message);
  for (const issue of result.issues ?? []) {
    if (issue && issue.message) messages.push(issue.message);
  }
  if (messages.length === 0) messages.push("No se pudo aplicar el cambio.");
  box.innerHTML = `<b>No se pudo aplicar el cambio.</b><br>${messages.map(renderRich).join("<br>")}`;
  box.hidden = false;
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
  toast("Template reemplazado — recompilado");
  await selectWidget(d.id, { force: true });
}

async function resetTemplate() {
  const d = state.detail;
  if (!d) return;
  const result = await api.resetWidgetDesign(d.id);
  if (!result.ok) {
    showIssues(result);
    return;
  }
  $("wd-issues").hidden = true;
  toast("Volviste al diseño incluido");
  await selectWidget(d.id, { force: true });
}

/* ── designer: docs ───────────────────────────────────────────── */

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
  const firstToken = tokens[0] ?? "swc:…";
  const example = `<!doctype html>
<html>
<head><meta charset="utf-8"><link rel="stylesheet" href="style.css"></head>
<body>
  <div class="mk-pill">
    <span class="mk-badge" data-mk-text="badgeText">${escapeHtml(nameOf(d.type, d.name))}</span>
    <span class="mk-pill-text">{{${firstToken}}}</span>
  </div>
</body>
</html>`;

  body.innerHTML = `
    <p>${escapeHtml(d.description)} Qué subir para que tu diseño funcione con este widget.</p>
    <h4>Archivos a subir (una carpeta)</h4>
    <div class="files">
      <div class="row"><code>index.html</code><span class="req">requerido</span><span class="muted">tu marcado</span></div>
      <div class="row"><code>style.css</code><span class="opt">opcional</span><span class="muted">tus estilos</span></div>
      <div class="row"><code>widget.js</code><span class="opt">opcional</span><span class="muted">hooks / lógica</span></div>
    </div>
    <p class="note">No necesitás <code>widget.json</code>: el tipo lo da este widget; el tamaño se mide de tu diseño (o lo fijás con <code>--widget-width</code>/<code>--widget-height</code>) y los textos se detectan con <code>data-mk-text</code>.</p>
    <h4>Tokens a colocar</h4>
    <div class="tokens">${tokens.length ? tokens.map((t) => `<code>{{${t}}}</code>`).join("") : "<span class='muted'>—</span>"}</div>
    <h4>Ejemplo de index.html</h4>
    <pre>${escapeHtml(example)}</pre>
    <h4>Cómo funciona</h4>
    <p>Poné cada <code>{{swc:…}}</code> donde debe aparecer su valor; el runtime lo resuelve en vivo. Para texto editable usá <code>data-mk-text="clave"</code>. Los datos de Kick (nombres, montos, viewers, opciones) son en vivo y se ven en el preview.</p>
  `;
  show($("docs-modal"), true);
  animateIn([document.querySelector("#docs-modal .sheet")], {
    opacity: [0, 1],
    y: [0, 0],
    scale: [0.96, 1],
    duration: 0.26,
  });
}

/* ── designer: init ───────────────────────────────────────────── */

function initWidgetDesigner() {
  // Search filters the 20 widgets and opens the matching groups.
  $("widget-search")?.addEventListener("input", () => renderWidgetGroups());

  // Preview controls: sample vs real channel, and fit vs 100%.
  for (const button of document.querySelectorAll("#wd-preview-mode button")) {
    button.addEventListener("click", () => {
      state.previewMode = button.dataset.mode === "real" ? "real" : "demo";
      try {
        localStorage.setItem(PREVIEW_MODE_KEY, state.previewMode);
      } catch {
        // Storage denied: the choice lives for this session only.
      }
      syncPreviewTools();
      refreshPreview();
    });
  }
  $("wd-preview-fit").addEventListener("click", () => {
    state.previewFit = state.previewFit === false;
    try {
      localStorage.setItem(PREVIEW_FIT_KEY, state.previewFit ? "true" : "false");
    } catch {
      // Storage denied: the choice lives for this session only.
    }
    syncPreviewTools();
    fitPreview();
  });
  $("wd-preview-bg").addEventListener("click", () => {
    state.previewBg =
      state.previewBg === "dark" ? "checker" : state.previewBg === "checker" ? "light" : "dark";
    try {
      localStorage.setItem(PREVIEW_BG_KEY, state.previewBg);
    } catch {
      // Storage denied: the choice lives for this session only.
    }
    syncPreviewTools();
  });

  // Keyboard: Ctrl+S saves the dirty widget, Ctrl+Shift+C copies its URL.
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
      const url = $("wd-url").textContent.trim();
      if (url !== "") {
        event.preventDefault();
        void copyText(url)
          .then(() => toast("URL copiada"))
          .catch(() => toast("No se pudo copiar"));
      }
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
      toast("No se pudo copiar");
    }
  });
  const ALERT_LINKS = [
    ["follow", "alert-follow"],
    ["sub", "alert-sub"],
    ["gift", "alert-gift"],
    ["donation", "alert-donation"],
    ["redeem", "alert-redeem"],
    ["host", "alert-host"],
  ];

  function renderAlertsGroup(d) {
    const box = $("wd-alerts-group");
    if (!box) return;
    const isAlert = typeof d.id === "string" && d.id.startsWith("alert-");
    box.hidden = !isAlert;
    if (!isAlert) return;
    let origin = "";
    try {
      origin = new URL(d.url).origin;
    } catch {
      origin = "";
    }
    $("wd-alerts-url").textContent = origin ? origin + "/alerts" : "";
    const row = $("wd-alerts-buttons");
    if (row.childElementCount === 0) {
      for (const [label, id] of ALERT_LINKS) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn";
        button.textContent = "Probar " + label;
        button.addEventListener("click", async () => {
          const result = await api.simulateWidget(id);
          toast(result.ok ? "Prueba de " + label + " lanzada" : result.message || "No se pudo probar");
        });
        row.appendChild(button);
      }
    }
  }

  $("wd-alerts-copy").addEventListener("click", async () => {
    const url = $("wd-alerts-url").textContent.trim();
    if (!url) return;
    try {
      await copyText(url);
      toast("URL grupal copiada");
    } catch {
      toast("No se pudo copiar");
    }
  });

  $("wd-test").addEventListener("click", async () => {
    const d = state.detail;
    if (!d) return;
    const result = await api.simulateWidget(d.id);
    toast(result.ok ? "Prueba lanzada - mirá el preview" : result.message || "No se pudo probar");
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
  $("wd-replace").addEventListener("click", () => void replaceTemplate());
  $("wd-reset").addEventListener("click", () => void resetTemplate());
  $("wd-docs").addEventListener("click", () => void openDocs());
  $("docs-close").addEventListener("click", () => show($("docs-modal"), false));
  $("docs-modal").addEventListener("click", (event) => {
    if (event.target === $("docs-modal")) show($("docs-modal"), false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") show($("docs-modal"), false);
  });
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(fitPreview, 120);
  });
}
/* ── settings ─────────────────────────────────────────────────── */

async function loadSettings() {
  const info = await api.getState();
  $("keyword-rules").value = info.settings.keywordRules ?? "";
}

function initSettings() {
  $("save-settings-btn").addEventListener("click", async () => {
    $("settings-ok").hidden = true;
    $("keyword-rules-error").textContent = "";

    const result = await api.saveSettings({ keywordRules: $("keyword-rules").value });

    if (result.issues.length > 0) {
      for (const issue of result.issues) {
        $("keyword-rules-error").textContent = issue.message;
      }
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
  } catch (error) {
    $("topbar-status").textContent = `error al cargar: ${error.message}`;
    $("lamp").dataset.state = "error";
  } finally {
    hideBoot();
  }
}

void boot();


/* Alerts group: link for OBS plus one test button per alert.
   Appended last and fully guarded so it can never break the shell boot. */
function initAlertsGroup() {
  try {
    const box = document.getElementById("wd-alerts-group");
    if (!box) return;
    const code = document.getElementById("wd-alerts-url");
    const row = document.getElementById("wd-alerts-buttons");
    const copy = document.getElementById("wd-alerts-copy");
    const links = [
      ["follow", "alert-follow"],
      ["sub", "alert-sub"],
      ["gift", "alert-gift"],
      ["donation", "alert-donation"],
      ["redeem", "alert-redeem"],
      ["host", "alert-host"],
    ];

    function url() {
      return String(state.baseUrl || "").replace(/\/$/, "") + "/alerts";
    }

    function isAlert() {
      const detail = state.detail;
      return Boolean(detail && typeof detail.id === "string" && detail.id.startsWith("alert-"));
    }

    function fill() {
      box.hidden = !isAlert();
      if (code) code.textContent = url();
      if (row && row.childElementCount === 0) {
        for (const [label, id] of links) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "btn";
          button.textContent = "Probar " + label;
          button.addEventListener("click", async () => {
            try {
              await selectWidget(id);
            } catch (error) {
              /* keep testing anyway */
            }
            try {
              const result = await api.simulateWidget(id);
              toast(result.ok ? "Prueba de " + label + " lanzada" : result.message || "No se pudo probar");
            } catch (error) {
              toast("No se pudo probar");
            }
          });
          row.appendChild(button);
        }
      }
    }

    if (copy) {
      copy.addEventListener("click", async () => {
        try {
          await copyText(url());
          toast("URL grupal copiada");
        } catch (error) {
          toast("No se pudo copiar");
        }
      });
    }

    const title = document.getElementById("wd-title");
    if (title && typeof MutationObserver === "function") {
      new MutationObserver(fill).observe(title, { childList: true, characterData: true, subtree: true });
    }
    fill();
    window.setTimeout(fill, 1500);
    window.setTimeout(fill, 4000);
  } catch (error) {
    /* never take the shell down */
  }
}

try {
  initAlertsGroup();
} catch (error) {
  /* ignore */
}
