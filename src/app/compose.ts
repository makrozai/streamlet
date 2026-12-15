/**
 * Application pipeline composition (T14 — the heart of the app).
 *
 * `createApp({ dbPath, kick, settings })` wires the approved architecture:
 *
 *   sources (KickConnector via its transport seam + resolveChannelIds,
 *   KickPoller with startup resync)
 *     → KeywordMatcher (chat annotation IN FRONT of the sink — annotate then
 *       pass through exactly once)
 *     → the shared sink (createEventSink semantics: persist via SessionTracker
 *       (the store's session helpers), THEN bus.publish) PLUS projector
 *       fan-in (ListProjector, GoalProjector per channel)
 *     → projector derived counters/milestones feed back into the SAME sink as
 *       `counter_update` / `milestone` inputs, so they are persisted (the
 *       snapshot authority) and published live. Loop safety: the projectors'
 *       emit-on-change gates plus their own-output-name filtering bound the
 *       feedback — proven by tests/app/compose.test.ts.
 *
 * SseBus + createWidgetServer serve widgets at `/w/<id>` with the frozen
 * bridge injection snippet (BRIDGE_SOURCE + swc.init({busUrl:"/live",channelId})).
 * `stop()` is the SSE-aware shutdown: sources first, then the server (which
 * drops open SSE connections via closeAllConnections), then the store.
 */

import { dirname, join } from "node:path";
import type { BusTimers } from "../bus/sse-bus.js";
import { SseBus } from "../bus/sse-bus.js";
import type { EventType, Platform, StreamEvent } from "../domain/events.js";
import type { FetchLike, HttpResponseLike, IdCache } from "../kick/chatroom-id.js";
import { KickConnector, type EventSink, type TransportFactory } from "../kick/connector.js";
import type { ConnectorState } from "../kick/connector.js";
import { KickPoller } from "../kick/polling.js";
import { SessionTracker } from "../kick/session-manager.js";
import { GoalProjector } from "../projection/goal-projector.js";
import { KeywordMatcher, type KeywordRulesInput } from "../projection/keyword-matcher.js";
import { ListProjector } from "../projection/list-projector.js";
import { BRIDGE_SOURCE } from "../runtime/bridge-source.js";
import {
  createEventSink,
  createWidgetServer,
  type WidgetServer,
} from "../server/widget-server.js";
import { EventStore, type AddEventInput } from "../store/event-store.js";
import { DEMO_CHANNEL } from "../domain/demo-channel.js";
import { seedDemoChannel } from "./demo-seed.js";
import {
  accountConnectionState,
  normalizeChannelSlug,
  type AccountConnectionState,
} from "../ui/wizard.js";
import { createGoalConfigResolver, parseWidgetInstanceConfig, widgetConfigSettingKey } from "../ui/widget-config.js";
import { widgetIdForType } from "../catalog/widget-ids.js";
import {
  DISCONNECTED_ACCOUNT,
  parseAccountProfile,
  type AccountProfile,
} from "./account-profile.js";
import type { KickAuthorizationFlow } from "../auth/kick-oauth.js";
import { createAccountAuth, type AccountAuth, type KickAccountOptions } from "./account-auth.js";
import { FileWidgetStore, bridgeInjector } from "./widget-store.js";

/** Default widget-server port (stable OBS URLs across restarts). */
export const DEFAULT_WIDGET_PORT = 8710;

/** Token source for the owner's Kick app (T13); absent works with no login. */
export interface KickCredentials {
  getToken?: () => string | undefined | Promise<string | undefined>;
}

/** Injectable timer hooks for the poller interval (tests). */
export interface PollTimers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface CreateAppOptions {
  /** SQLite database path (the store's; the widget registry sits beside it). */
  dbPath: string;
  kick: { slug: string; credentials?: KickCredentials };
  /** Initial settings (seeded only for keys the store does not have yet). */
  settings?: Record<string, string>;
  /** Widget-server port (default {@link DEFAULT_WIDGET_PORT}; 0 = ephemeral). */
  port?: number;
  /** Widget-server bind host (default 127.0.0.1, loopback only). */
  host?: string;
  /** Compiled-widget directory (default `<dbPath dir>/widgets`). */
  widgetsDir?: string;
  /** Widget-owned font files (`/fonts/<name>.woff2`); never the app shell font. */
  fontsDir?: string;
  /** Kick account-connect wiring (T13b). Omitted = no login, everything else works. */
  account?: KickAccountOptions;
  // Injectable seams (tests / transport evolution) — passed through unchanged.
  transportFactory?: TransportFactory;
  fetchImpl?: FetchLike;
  cache?: IdCache;
  pollIntervalMs?: number;
  pollTimers?: PollTimers;
  busTimers?: BusTimers;
  now?: () => Date;
  onError?: (error: Error) => void;
}

export interface AppChannelInfo {
  slug: string;
  /** Numeric Kick channel id once resolved. */
  channelId?: string;
  /** Public avatar URL (`user.profile_pic`) when the payload carried one. */
  avatarUrl?: string;
  /** Public display name (`user.username`) when the payload carried one. */
  displayName?: string;
  /** Platform the channel belongs to (Kick-only today). */
  platform?: "kick";
  /** Live state: poller counters win over the attach-time payload. */
  live?: boolean;
  /** Current viewers when known. */
  viewers?: number;
}

/** Identity of the linked account (and its channel) for the topbar. */
export type { AccountProfile } from "./account-profile.js";

/** One captured event as the capture panel lists it. */
export interface CaptureEvent {
  type: string;
  at: string;
  actor?: string;
  /** Event text for the panel snippet (chat `content`, else the payload `message`, incl. a pin's message object). */
  message?: string;
}

/**
 * The text a captured event shows in the panel snippet (S25). Chat events store
 * their text as `content` (src/kick/normalize.ts); donations and hosts store a
 * string `message`; pins keep the wire `message` OBJECT verbatim (normalizePin),
 * so its own text field is read out (L14). Anything else, or an empty string,
 * projects nothing at all.
 */
function captureText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text === "" ? undefined : text;
}

/** Text fields a pin's verbatim `message` object may carry (in preference order). */
const PIN_MESSAGE_TEXT_KEYS = ["content", "text", "user_message"] as const;

function captureMessageText(value: unknown): string | undefined {
  const direct = captureText(value);
  if (direct !== undefined) return direct;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  for (const key of PIN_MESSAGE_TEXT_KEYS) {
    const text = captureText(record[key]);
    if (text !== undefined) return text;
  }
  return undefined;
}

function captureMessage(payload: Record<string, unknown>): string | undefined {
  return captureMessageText(payload["message"]) ?? captureText(payload["content"]);
}

/** Per-channel capture health (socket + last event of each group). */
export interface CaptureChannelState {
  slug: string;
  channelId?: string;
  /** Transport state, straight from the connector (never inferred). */
  socket: ConnectorState;
  lastEventAt?: string;
  lastEventType?: string;
  /** Newest `counter_update` (the poller's heartbeat). */
  lastCounterAt?: string;
  /** Event type -> newest `at` for that group. */
  groups: Record<string, string | undefined>;
  lastError?: { at: string; message: string };
}

export interface CaptureState {
  channels: CaptureChannelState[];
  recent: CaptureEvent[];
  errors: Array<{ at: string; message: string }>;
}

export interface App {
  readonly store: EventStore;
  readonly bus: SseBus;
  readonly widgets: FileWidgetStore;
  readonly server: WidgetServer;
  /** Bound port once started. */
  port(): number | undefined;
  getSetting(key: string): string | undefined;
  setSetting(key: string, value: string): void;
  /** Latest `counter_update` value per name for one channel (live readouts). */
  counterSnapshot(channelId: string): Record<string, string | number | boolean>;
  /**
   * Rebuilds the Designer demo channel from the saved widget configs (goal
   * targets included). Returns the number of sample events written.
   */
  reseedDemo(): number;
  listChannels(): AppChannelInfo[];
  /** Wizard action: attach (and start, when running) a Kick channel by slug. */
  addChannel(slug: string, credentials?: KickCredentials): Promise<void>;
  /** Account action state for the wizard (credentials/connected aware). */
  accountState(): AccountConnectionState;
  /** Cached linked-account identity (refreshed by `refreshAccountProfile`). */
  accountProfile(): AccountProfile;
  /** Fetches the linked account's user + channel with its token. */
  refreshAccountProfile(): Promise<AccountProfile>;
  /** Capture health for the panel (socket, last event per group, errors). */
  captureState(): CaptureState;
  /** Starts the OAuth connect flow; returns the pending flow (authorize URL). */
  beginAccountFlow(): KickAuthorizationFlow;
  /** Revokes and clears the linked account (channel/ widgets stay). */
  disconnectAccount(): Promise<void>;
  /** Replaces the keyword rules (settings `keyword.rules` semantics). */
  setKeywordRules(rules: KeywordRulesInput): void;
  /** Starts the server and every channel (poller resync included); returns the port. */
  start(): Promise<number>;
  /** Clean shutdown: sources, then SSE connections, then the store. */
  stop(): Promise<void>;
}

/** One channel's sources. */
interface Wiring {
  slug: string;
  connector: KickConnector;
  poller: KickPoller;
}

/** Per-channel projectors (derived-counter emit is channel-bound by wiring). */
interface ProjectorSet {
  list: ListProjector;
  goals: GoalProjector;
}

export function createApp(options: CreateAppOptions): App {
  // 1. Persistence + seed of initial settings (never overwrite user values).
  const store = new EventStore(options.dbPath);
  for (const [key, value] of Object.entries(options.settings ?? {})) {
    if (store.getSetting(key) === undefined) store.setSetting(key, value);
  }

  // 2. Bus + widget serving with the frozen bridge injection.
  const bus = new SseBus({
    store,
    ...(options.busTimers !== undefined ? { timers: options.busTimers } : {}),
  });
  const widgets = new FileWidgetStore({
    dir: options.widgetsDir ?? join(dirname(options.dbPath), "widgets"),
  });
  const server = createWidgetServer({
    port: options.port ?? DEFAULT_WIDGET_PORT,
    ...(options.host !== undefined ? { host: options.host } : {}),
    ...(options.fontsDir !== undefined ? { fontsDir: options.fontsDir } : {}),
    bus,
    widgetStore: widgets,
    bridgeInjector,
    bridgeSource: BRIDGE_SOURCE,
  });

  const errorLog: Array<{ at: string; message: string }> = [];
  const report = (error: unknown): void => {
    const normalized = error instanceof Error ? error : new Error(String(error));
    errorLog.push({ at: new Date().toISOString(), message: normalized.message });
    if (errorLog.length > 20) errorLog.shift();
    options.onError?.(normalized);
  };

  // 2a. Per-instance goal config (T17b): widget instance configs collapsed
  //     per goal, fed to the GoalProjector beside the settings targets.
  const goalConfigResolver = createGoalConfigResolver({
    listWidgets: () => widgets.list(),
    getWidget: (id) => widgets.get(id),
    getSetting: (key) => store.getSetting(key),
  });

  // 2b. Account-connect wiring (T13b): OAuth + token storage on the shared
  //     server's callback route. Absent = no login, everything else works.
  let accountAuth: AccountAuth | undefined;
  if (options.account !== undefined) {
    accountAuth = createAccountAuth({
      ...options.account,
      ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
      onError: report,
    });
    accountAuth.mountCallback(server.server);
  }

  // 2c. Linked-account identity (S4/S5): the user token reads its own user and
  //     channel. Cached so `getState` stays synchronous; refreshed on demand
  //     (after connecting and on the UI's periodic tick).
  const ACCOUNT_USERS_URL = "https://api.kick.com/public/v1/users";
  const ACCOUNT_CHANNELS_URL = "https://api.kick.com/public/v1/channels";

  /** Adds the stored-token validity/expiry to any profile image. */
  const withTokenState = (profile: AccountProfile): AccountProfile => {
    if (accountAuth === undefined) return profile;
    const expires = accountAuth.tokenExpiresAt();
    if (expires === undefined) {
      return { ...profile, tokenValid: profile.connected };
    }
    return {
      ...profile,
      tokenExpiresAt: new Date(expires).toISOString(),
      tokenValid: expires > Date.now(),
    };
  };

  let accountProfileCache: AccountProfile = withTokenState({
    ...DISCONNECTED_ACCOUNT,
    connected: accountAuth?.isConnected() ?? false,
  });

  const fetchJson = async (url: string, token: string): Promise<unknown> => {
    const doFetch =
      options.fetchImpl ??
      ((target: string, init?: unknown) =>
        fetch(target, init as RequestInit) as unknown as Promise<HttpResponseLike>);
    const response = await doFetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };

  const refreshAccountProfile = async (): Promise<AccountProfile> => {
    if (accountAuth === undefined || !accountAuth.isConnected()) {
      accountProfileCache = withTokenState(DISCONNECTED_ACCOUNT);
      return accountProfileCache;
    }
    const token = await accountAuth.getAccessToken();
    if (token === undefined) {
      accountProfileCache = withTokenState(DISCONNECTED_ACCOUNT);
      return accountProfileCache;
    }
    try {
      const [users, channels] = await Promise.all([
        fetchJson(ACCOUNT_USERS_URL, token),
        fetchJson(ACCOUNT_CHANNELS_URL, token),
      ]);
      accountProfileCache = withTokenState(parseAccountProfile(users, channels));
    } catch (error) {
      report(error);
      // Keep the last good identity; the account stays connected.
      accountProfileCache = withTokenState({ ...accountProfileCache, connected: true });
    }
    return accountProfileCache;
  };

  // 3. The shared sink: session-aware persist (the store's session helpers via
  //    SessionTracker) + bus publish (createEventSink semantics), then the
  //    projector fan-in. Derived projector outputs re-enter this same sink.
  const tracker = new SessionTracker({ store });
  const persist = createEventSink({ addEvent: (input) => tracker.handle(input) }, bus);
  const projectorsByChannel = new Map<string, ProjectorSet>();

  function projectorsFor(platform: Platform, channelId: string): ProjectorSet {
    let set = projectorsByChannel.get(channelId);
    if (set === undefined) {
      const counter = (name: string, value: string | number): void => {
        sink({ platform, channelId, type: "counter_update", payload: { counter: name, value } });
      };
      set = {
        list: new ListProjector({ emit: counter }),
        goals: new GoalProjector({
          getSetting: (key) => store.getSetting(key),
          getGoalConfig: goalConfigResolver,
          emitCounter: (name, value) => counter(name, value),
          emitEvent: (input) => {
            sink(input);
          },
          now: () => (options.now !== undefined ? options.now() : new Date()),
        }),
      };
      projectorsByChannel.set(channelId, set);
    }
    return set;
  }

  function sink(input: AddEventInput): StreamEvent {
    const event = persist(input);
    const set = projectorsFor(event.platform, event.channelId);
    set.list.addEvent(event);
    set.goals.handle(event);
    return event;
  }

  // 4. Keyword annotation in front of the sink (annotate, then exactly once).
  let matcher = new KeywordMatcher({
    rules: options.settings?.["keyword.rules"] ?? store.getSetting("keyword.rules") ?? [],
    sink,
    onError: report,
  });
  const ingress: EventSink = (input) => {
    matcher.addEvent(input);
  };

  // 5. Channel sources (Kick connector + REST poller) share the ingress.
  const wirings = new Map<string, Wiring>();

  function attach(slug: string, credentials?: KickCredentials): Wiring {
    const check = normalizeChannelSlug(slug);
    if (!check.ok) throw new Error(check.message);
    const existing = wirings.get(check.slug);
    if (existing !== undefined) return existing;

    const connector = new KickConnector({
      slug: check.slug,
      sink: ingress,
      ...(options.transportFactory !== undefined
        ? { transportFactory: options.transportFactory }
        : {}),
      ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.cache !== undefined ? { cache: options.cache } : {}),
      onError: report,
    });
    // Dual-world poller priority: a connected account's token (TokenStore via
    // the account wiring) selects the official endpoints; explicit per-channel
    // credentials keep precedence. No token = the verified fallbacks.
    const tokenProvider = credentials?.getToken ?? accountAuth?.getAccessToken;
    const poller = new KickPoller({
      slug: check.slug,
      sink: ingress,
      ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
      ...(tokenProvider !== undefined ? { tokenProvider } : {}),
      ...(options.pollIntervalMs !== undefined ? { intervalMs: options.pollIntervalMs } : {}),
      ...(options.pollTimers !== undefined
        ? {
            setIntervalImpl: options.pollTimers.setInterval,
            clearIntervalImpl: options.pollTimers.clearInterval,
          }
        : {}),
      onError: report,
    });

    const wiring: Wiring = { slug: check.slug, connector, poller };
    wirings.set(check.slug, wiring);
    return wiring;
  }

  async function startChannel(wiring: Wiring): Promise<void> {
    try {
      await wiring.connector.start();
    } catch (error) {
      // Id-resolution failures surface to the UI; polling keeps running.
      report(error);
    }
    try {
      await wiring.poller.start(); // startup resync first, then the interval
    } catch (error) {
      report(error);
    }
  }

  let started = false;
  let stopped = false;
  let boundPort: number | undefined;

  const app: App = {
    store,
    bus,
    widgets,
    server,
    port: () => boundPort,
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    counterSnapshot: (channelId) => bus.snapshot(channelId).counters,
    reseedDemo: () =>
      seedDemoChannel({
        store,
        channelId: DEMO_CHANNEL,
        targetFor: (typeId) => {
          const config = parseWidgetInstanceConfig(
            store.getSetting(widgetConfigSettingKey(widgetIdForType(typeId))),
          );
          return config?.goal?.target;
        },
      }),
    listChannels: () =>
      [...wirings.values()].map((wiring) => {
        const ids = wiring.connector.ids;
        if (ids === undefined) return { slug: wiring.slug };
        const channelId = ids.channelId;
        if (channelId === undefined) return { slug: wiring.slug };
        // Live/viewer values come from the persisted counters (the poller keeps
        // them current) and fall back to the attach-time payload.
        const counters = bus.snapshot(channelId).counters;
        const liveCounter = counters["stream_is_live"];
        const viewersCounter = counters["viewers"];
        return {
          slug: wiring.slug,
          channelId,
          platform: "kick" as const,
          ...(ids.avatarUrl !== undefined ? { avatarUrl: ids.avatarUrl } : {}),
          ...(ids.displayName !== undefined ? { displayName: ids.displayName } : {}),
          live:
            typeof liveCounter === "boolean" ? liveCounter : (ids.live ?? false),
          ...(typeof viewersCounter === "number"
            ? { viewers: viewersCounter }
            : ids.viewers !== undefined
              ? { viewers: ids.viewers }
              : {}),
        };
      }),
    async addChannel(slug, credentials) {
      const wiring = attach(slug, credentials);
      if (started) await startChannel(wiring);
    },
    accountState: () =>
      accountConnectionState({
        hasCredentials: accountAuth !== undefined,
        connected: accountAuth?.isConnected() ?? false,
      }),
    accountProfile: () => accountProfileCache,
    refreshAccountProfile,
    captureState: () => {
      const CAPTURE_GROUPS: readonly EventType[] = [
        "follow",
        "subscription",
        "gift",
        "donation",
        "redeem",
        "host",
        "chat",
        "pin",
        "poll",
      ];
      const ignored: readonly EventType[] = ["counter_update", "raw"];
      const channelStates: CaptureChannelState[] = [...wirings.values()].map((wiring) => {
        const channelId = wiring.connector.ids?.channelId;
        const groups: Record<string, string | undefined> = {};
        let lastEventAt: string | undefined;
        let lastEventType: string | undefined;
        let lastCounterAt: string | undefined;
        if (channelId !== undefined) {
          for (const type of CAPTURE_GROUPS) {
            const at = store.lastByType(type, channelId, 1)[0]?.at;
            if (at !== undefined) groups[type] = at;
          }
          lastCounterAt = store.lastByType("counter_update", channelId, 1)[0]?.at;
          const newest = store.recentEvents(channelId, 1, ignored)[0];
          lastEventAt = newest?.at;
          lastEventType = newest?.type;
        }
        const lastError = errorLog.at(-1);
        return {
          slug: wiring.slug,
          ...(channelId !== undefined ? { channelId } : {}),
          socket: wiring.connector.state,
          ...(lastEventAt !== undefined ? { lastEventAt } : {}),
          ...(lastEventType !== undefined ? { lastEventType } : {}),
          ...(lastCounterAt !== undefined ? { lastCounterAt } : {}),
          groups,
          ...(lastError !== undefined ? { lastError } : {}),
        };
      });
      const firstId = [...wirings.values()][0]?.connector.ids?.channelId;
      const recent: CaptureEvent[] =
        firstId === undefined
          ? []
          : store.recentEvents(firstId, 12, ignored).map((event) => {
              const message = captureMessage(event.payload);
              return {
                type: event.type,
                at: event.at,
                ...(event.actor?.name !== undefined ? { actor: event.actor.name } : {}),
                ...(message !== undefined ? { message } : {}),
              };
            });
      return { channels: channelStates, recent, errors: errorLog.slice(-5).reverse() };
    },
    beginAccountFlow() {
      if (accountAuth === undefined) {
        throw new Error(
          "Connect account is unavailable: Kick app credentials are not configured (config/kick-app.local.json).",
        );
      }
      return accountAuth.beginFlow();
    },
    async disconnectAccount() {
      if (accountAuth !== undefined) await accountAuth.disconnect();
      accountProfileCache = withTokenState(DISCONNECTED_ACCOUNT);
    },
    setKeywordRules(rules) {
      matcher = new KeywordMatcher({ rules, sink, onError: report });
    },
    async start() {
      if (stopped) throw new Error("the app was stopped; create a new one");
      if (!started) {
        boundPort = await server.listen();
        started = true;
        for (const wiring of wirings.values()) await startChannel(wiring);
      }
      return boundPort ?? 0;
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      started = false;
      for (const wiring of wirings.values()) {
        wiring.connector.stop();
        wiring.poller.stop();
      }
      await server.close(); // drops open SSE connections (closeAllConnections)
      store.close();
    },
  };

  if (options.kick.slug.trim() !== "") attach(options.kick.slug, options.kick.credentials);
  return app;
}
