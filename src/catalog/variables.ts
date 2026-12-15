/**
 * The `swc:` variable catalog — the product's public variable API.
 *
 * Ids are a FROZEN contract (T8–T12 widgets bind to them) and are derived
 * exactly from the design doc's catalog table
 * (docs/superpowers/specs/2026-11-26-kick-widget-engine-design.md,
 * "Variable system (the API)"). Payload shapes come from
 * docs/superpowers/specs/kick-capture-catalog.md. Where the design is silent
 * (entry fields of `swc:top.*`, badge entry fields, scalar `giftees` entries)
 * the conservative choices are noted on the descriptors and in the T4 report.
 */

export const VARIABLE_TYPES = ["string", "number", "url", "list", "event"] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];

export interface VariableDescriptor {
  /** Fully-qualified `swc:` id, e.g. "swc:last_follow.name". */
  id: string;
  label: string;
  type: VariableType;
  /** Design-doc catalog group. */
  group: string;
  description: string;
  /**
   * Fields of each entry when `type === "list"` (token accessors
   * `{{id[N].field}}`). Undefined for lists of scalar entries.
   */
  entryFields?: readonly string[];
}

const LAST_EVENTS = "Last events";
const COUNTERS = "Counters";
const STREAM_STATE = "Stream state";
const GOALS = "Goals";
const LISTS = "Lists";
const LIVE_OVERLAYS = "Live overlays";
const EVENT_HOOKS = "Event hooks";

export const VARIABLE_CATALOG: readonly VariableDescriptor[] = [
  // ── Last events ─────────────────────────────────────────────────────────
  {
    id: "swc:last_follow.name",
    label: "Nombre del seguidor",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent follower.",
  },
  {
    id: "swc:last_follow.avatar",
    label: "Avatar del seguidor",
    type: "url",
    group: LAST_EVENTS,
    description:
      "Profile picture URL of the most recent follower (empty when not enriched).",
  },
  {
    id: "swc:last_follow.at",
    label: "Fecha del seguimiento",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent follow.",
  },
  {
    id: "swc:last_sub.name",
    label: "Nombre del suscriptor",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent subscriber.",
  },
  {
    id: "swc:last_sub.months",
    label: "Meses de suscripción",
    type: "number",
    group: LAST_EVENTS,
    description: "Months of the most recent subscription.",
  },
  {
    id: "swc:last_sub.at",
    label: "Fecha de la suscripción",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent subscription.",
  },
  {
    id: "swc:last_sub.is_gift",
    label: "Suscripción de regalo",
    type: "string",
    group: LAST_EVENTS,
    description:
      "Whether the most recent subscription was gifted (boolean rendered as 'true'/'false'; the type enum has no boolean).",
  },
  {
    id: "swc:last_sub.gifter",
    label: "Quién regaló la suscripción",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the gifter when the subscription was gifted.",
  },
  {
    id: "swc:last_gift.gifter",
    label: "Quién regaló los subs",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent gift-subscription gifter.",
  },
  {
    id: "swc:last_gift.count",
    label: "Cantidad de subs regalados",
    type: "number",
    group: LAST_EVENTS,
    description: "Number of subs in the most recent gift.",
  },
  {
    id: "swc:last_gift.giftees",
    label: "Destinatarios del regalo",
    type: "list",
    group: LAST_EVENTS,
    description:
      "Usernames that received a sub in the most recent gift (scalar entries: {{swc:last_gift.giftees[N]}}).",
  },
  {
    id: "swc:last_gift.at",
    label: "Fecha del regalo",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent gift.",
  },
  {
    id: "swc:last_donor.name",
    label: "Nombre del donador",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent Kicks donor.",
  },
  {
    id: "swc:last_donor.amount",
    label: "Monto de la donación",
    type: "number",
    group: LAST_EVENTS,
    description: "Kicks amount of the most recent donation.",
  },
  {
    id: "swc:last_donor.gift_name",
    label: "Nombre del regalo donado",
    type: "string",
    group: LAST_EVENTS,
    description: "Name of the gifted item of the most recent donation.",
  },
  {
    id: "swc:last_donor.tier",
    label: "Nivel de la donación",
    type: "string",
    group: LAST_EVENTS,
    description:
      "Platform-defined tier of the most recent donation gift (string label; the source is silent on its shape).",
  },
  {
    id: "swc:last_donor.message",
    label: "Mensaje de la donación",
    type: "string",
    group: LAST_EVENTS,
    description: "Message attached to the most recent donation.",
  },
  {
    id: "swc:last_donor.at",
    label: "Fecha de la donación",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent donation.",
  },
  {
    id: "swc:last_redeem.user",
    label: "Nombre de quien canjeó",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent reward redeemer.",
  },
  {
    id: "swc:last_redeem.reward",
    label: "Recompensa canjeada",
    type: "string",
    group: LAST_EVENTS,
    description: "Title of the most recently redeemed reward.",
  },
  {
    id: "swc:last_redeem.cost",
    label: "Costo del canje",
    type: "number",
    group: LAST_EVENTS,
    description: "Channel-points cost of the most recent redemption.",
  },
  {
    id: "swc:last_redeem.user_input",
    label: "Texto del canje",
    type: "string",
    group: LAST_EVENTS,
    description: "User-supplied input of the most recent redemption.",
  },
  {
    id: "swc:last_redeem.status",
    label: "Estado del canje",
    type: "string",
    group: LAST_EVENTS,
    description: "Status of the most recent redemption (pending/accepted/rejected).",
  },
  {
    id: "swc:last_redeem.at",
    label: "Fecha del canje",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent redemption.",
  },
  {
    id: "swc:last_host.host",
    label: "Nombre del host",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent host.",
  },
  {
    id: "swc:last_host.viewers",
    label: "Viewers del host",
    type: "number",
    group: LAST_EVENTS,
    description: "Viewers brought by the most recent host.",
  },
  {
    id: "swc:last_host.message",
    label: "Mensaje del host",
    type: "string",
    group: LAST_EVENTS,
    description: "Optional message of the most recent host.",
  },
  {
    id: "swc:last_host.at",
    label: "Fecha del host",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent host.",
  },
  {
    id: "swc:last_pin.user",
    label: "Autor del mensaje fijado",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the author of the most recent pinned message.",
  },
  {
    id: "swc:last_pin.content",
    label: "Contenido del mensaje fijado",
    type: "string",
    group: LAST_EVENTS,
    description: "Content of the most recent pinned message.",
  },
  {
    id: "swc:last_pin.duration",
    label: "Duración del mensaje fijado",
    type: "number",
    group: LAST_EVENTS,
    description: "Pin duration of the most recent pinned message, in seconds.",
  },
  {
    id: "swc:last_pin.at",
    label: "Fecha del mensaje fijado",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent pinned message.",
  },
  {
    id: "swc:last_ban.user",
    label: "Usuario baneado",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recently banned or timed-out user.",
  },
  {
    id: "swc:last_ban.moderator",
    label: "Moderador",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the moderator who issued the most recent ban.",
  },
  {
    id: "swc:last_ban.reason",
    label: "Motivo del ban",
    type: "string",
    group: LAST_EVENTS,
    description: "Reason of the most recent ban.",
  },
  {
    id: "swc:last_ban.expires_at",
    label: "Fin del ban",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 expiry of the most recent timeout, empty for permanent bans.",
  },
  {
    id: "swc:last_ban.permanent",
    label: "Ban permanente",
    type: "string",
    group: LAST_EVENTS,
    description: "\"true\" when the most recent ban is permanent, \"false\" for timeouts.",
  },
  {
    id: "swc:last_ban.duration",
    label: "Duración del ban",
    type: "number",
    group: LAST_EVENTS,
    description: "Timeout duration of the most recent ban, in minutes (0 when permanent).",
  },
  {
    id: "swc:last_ban.at",
    label: "Fecha del ban",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent ban.",
  },
  {
    id: "swc:last_chat.user",
    label: "Autor del chat",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the author of the most recent chat message.",
  },
  {
    id: "swc:last_chat.content",
    label: "Contenido del mensaje de chat",
    type: "string",
    group: LAST_EVENTS,
    description: "Content of the most recent chat message.",
  },
  {
    id: "swc:last_chat.color",
    label: "Color del nombre en el chat",
    type: "string",
    group: LAST_EVENTS,
    description: "Name color of the author of the most recent chat message.",
  },
  {
    id: "swc:last_chat.badges",
    label: "Insignias del chat",
    type: "list",
    group: LAST_EVENTS,
    description:
      "Badges of the author of the most recent chat message (identity.badges_v2 entries).",
    entryFields: ["name", "badge_type", "image_url"],
  },
  {
    id: "swc:last_chat.at",
    label: "Fecha del mensaje de chat",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent chat message.",
  },

  // ── Counters ────────────────────────────────────────────────────────────
  {
    id: "swc:count.followers",
    label: "Seguidores",
    type: "number",
    group: COUNTERS,
    description: "Total follower count of the channel.",
  },
  {
    id: "swc:count.subs_active",
    label: "Suscriptores activos",
    type: "number",
    group: COUNTERS,
    description: "Active subscriber count.",
  },
  {
    id: "swc:count.subs_gifted",
    label: "Suscriptores de regalo activos",
    type: "number",
    group: COUNTERS,
    description: "Active gifted-subscriber count.",
  },
  {
    id: "swc:count.subs_canceled",
    label: "Suscriptores cancelados",
    type: "number",
    group: COUNTERS,
    description: "Canceled-subscriber count.",
  },
  {
    id: "swc:count.viewers",
    label: "Viewers en vivo",
    type: "number",
    group: COUNTERS,
    description: "Current viewer count of the live stream.",
  },
  {
    id: "swc:count.viewers_peak",
    label: "Pico de viewers",
    type: "number",
    group: COUNTERS,
    description: "Peak viewer count of the current stream session.",
  },
  {
    id: "swc:count.kicks_stream",
    label: "Kicks de esta transmisión",
    type: "number",
    group: COUNTERS,
    description: "Kicks donated during the current stream session.",
  },
  {
    id: "swc:count.follows_stream",
    label: "Seguimientos de esta transmisión",
    type: "number",
    group: COUNTERS,
    description: "Follows received during the current stream session.",
  },
  {
    id: "swc:count.subs_stream",
    label: "Suscripciones de esta transmisión",
    type: "number",
    group: COUNTERS,
    description: "Subscriptions during the current stream session.",
  },
  {
    id: "swc:count.gifts_stream",
    label: "Subs regalados de esta transmisión",
    type: "number",
    group: COUNTERS,
    description: "Gifted subs during the current stream session.",
  },
  {
    id: "swc:count.redeems_stream",
    label: "Canjes de esta transmisión",
    type: "number",
    group: COUNTERS,
    description: "Reward redemptions during the current stream session.",
  },
  {
    id: "swc:count.chat_messages_stream",
    label: "Mensajes de chat de esta transmisión",
    type: "number",
    group: COUNTERS,
    description: "Chat messages during the current stream session.",
  },

  // ── Stream state ────────────────────────────────────────────────────────
  {
    id: "swc:stream.is_live",
    label: "En vivo",
    type: "string",
    group: STREAM_STATE,
    description:
      "Whether the channel is live (boolean rendered as 'true'/'false'; the type enum has no boolean).",
  },
  {
    id: "swc:stream.title",
    label: "Título de la transmisión",
    type: "string",
    group: STREAM_STATE,
    description: "Title of the current (or last) stream.",
  },
  {
    id: "swc:stream.category",
    label: "Categoría de la transmisión",
    type: "string",
    group: STREAM_STATE,
    description: "Category of the current (or last) stream.",
  },
  {
    id: "swc:stream.language",
    label: "Idioma de la transmisión",
    type: "string",
    group: STREAM_STATE,
    description: "Language of the current (or last) stream.",
  },
  {
    id: "swc:stream.started_at",
    label: "Inicio de la transmisión",
    type: "string",
    group: STREAM_STATE,
    description: "ISO-8601 timestamp of when the current stream started.",
  },
  {
    id: "swc:stream.uptime",
    label: "Duración de la transmisión",
    type: "number",
    group: STREAM_STATE,
    description:
      "Uptime of the current stream in seconds (formatting is the design's concern).",
  },

  // ── Goals ───────────────────────────────────────────────────────────────
  {
    id: "swc:goal.followers.current",
    label: "Meta de seguidores: actual",
    type: "number",
    group: GOALS,
    description: "Current value of the followers goal.",
  },
  {
    id: "swc:goal.followers.target",
    label: "Meta de seguidores: objetivo",
    type: "number",
    group: GOALS,
    description: "Target value of the followers goal.",
  },
  {
    id: "swc:goal.followers.percent",
    label: "Meta de seguidores: porcentaje",
    type: "number",
    group: GOALS,
    description: "Completion percentage of the followers goal.",
  },
  {
    id: "swc:goal.followers.remaining",
    label: "Meta de seguidores: restante",
    type: "number",
    group: GOALS,
    description: "Remaining amount of the followers goal.",
  },
  {
    id: "swc:goal.kicks.current",
    label: "Meta de Kicks: actual",
    type: "number",
    group: GOALS,
    description: "Current value of the stream Kicks goal.",
  },
  {
    id: "swc:goal.kicks.target",
    label: "Meta de Kicks: objetivo",
    type: "number",
    group: GOALS,
    description: "Target value of the stream Kicks goal.",
  },
  {
    id: "swc:goal.kicks.percent",
    label: "Meta de Kicks: porcentaje",
    type: "number",
    group: GOALS,
    description: "Completion percentage of the stream Kicks goal.",
  },
  {
    id: "swc:goal.kicks.remaining",
    label: "Meta de Kicks: restante",
    type: "number",
    group: GOALS,
    description: "Remaining amount of the stream Kicks goal.",
  },
  {
    id: "swc:goal.subs.current",
    label: "Meta de suscriptores: actual",
    type: "number",
    group: GOALS,
    description: "Current value of the subs goal.",
  },
  {
    id: "swc:goal.subs.target",
    label: "Meta de suscriptores: objetivo",
    type: "number",
    group: GOALS,
    description: "Target value of the subs goal.",
  },
  {
    id: "swc:goal.subs.percent",
    label: "Meta de suscriptores: porcentaje",
    type: "number",
    group: GOALS,
    description: "Completion percentage of the subs goal.",
  },
  {
    id: "swc:goal.subs.remaining",
    label: "Meta de suscriptores: restante",
    type: "number",
    group: GOALS,
    description: "Remaining amount of the subs goal.",
  },

  // ── Lists ───────────────────────────────────────────────────────────────
  {
    id: "swc:list.followers",
    label: "Seguidores recientes",
    type: "list",
    group: LISTS,
    description: "Most recent followers of the current session window.",
    entryFields: ["name", "at"],
  },
  {
    id: "swc:list.subs",
    label: "Suscriptores recientes",
    type: "list",
    group: LISTS,
    description: "Most recent subscribers of the current session window.",
    entryFields: ["name", "at"],
  },
  {
    id: "swc:list.donors",
    label: "Donadores recientes",
    type: "list",
    group: LISTS,
    description: "Most recent Kicks donors of the current session window.",
    entryFields: ["name", "at", "amount"],
  },
  {
    id: "swc:list.bans",
    label: "Bans recientes",
    type: "list",
    group: LISTS,
    description: "Most recent moderation bans and timeouts (newest first).",
    entryFields: ["user", "reason", "at"],
  },
  {
    id: "swc:list.redeems",
    label: "Canjes recientes",
    type: "list",
    group: LISTS,
    description: "Most recent reward redemptions of the current session window.",
    entryFields: ["name", "at"],
  },
  {
    id: "swc:top.donors_stream",
    label: "Top donadores de esta transmisión",
    type: "list",
    group: LISTS,
    description: "Top Kicks donors of the current stream session.",
    entryFields: ["name", "amount"],
  },
  {
    id: "swc:top.donors_weekly",
    label: "Top donadores de la semana",
    type: "list",
    group: LISTS,
    description: "Top Kicks donors of the week (Kick's leaderboard boundaries).",
    entryFields: ["name", "amount"],
  },
  {
    id: "swc:top.donors_monthly",
    label: "Top donadores del mes",
    type: "list",
    group: LISTS,
    description: "Top Kicks donors of the month (Kick's leaderboard boundaries).",
    entryFields: ["name", "amount"],
  },
  {
    id: "swc:top.gifters_weekly",
    label: "Top regaladores de la semana",
    type: "list",
    group: LISTS,
    description: "Top gift-subscription gifters of the week.",
    entryFields: ["name", "amount"],
  },
  {
    id: "swc:top.gifters_monthly",
    label: "Top regaladores del mes",
    type: "list",
    group: LISTS,
    description: "Top gift-subscription gifters of the month.",
    entryFields: ["name", "amount"],
  },

  // ── Live overlays ───────────────────────────────────────────────────────
  {
    id: "swc:poll.title",
    label: "Título de la encuesta",
    type: "string",
    group: LIVE_OVERLAYS,
    description: "Title of the active poll.",
  },
  {
    id: "swc:poll.options",
    label: "Opciones de la encuesta",
    type: "list",
    group: LIVE_OVERLAYS,
    description: "Options of the active poll with live vote counts.",
    entryFields: ["label", "votes"],
  },
  {
    id: "swc:poll.remaining",
    label: "Tiempo restante de la encuesta",
    type: "number",
    group: LIVE_OVERLAYS,
    description: "Remaining time of the active poll, in seconds.",
  },

  // ── Event hooks ─────────────────────────────────────────────────────────
  {
    id: "swc:on.follow",
    label: "Al seguir",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a new follow arrives.",
  },
  {
    id: "swc:on.sub",
    label: "Al suscribirse",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a new subscription arrives.",
  },
  {
    id: "swc:on.gift",
    label: "Al regalar subs",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when gifted subscriptions arrive.",
  },
  {
    id: "swc:on.donation",
    label: "Al donar",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a Kicks donation arrives.",
  },
  {
    id: "swc:on.redeem",
    label: "Al canjear",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a reward redemption arrives.",
  },
  {
    id: "swc:on.host",
    label: "Al llegar un host",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a host arrives.",
  },
  {
    id: "swc:on.pin",
    label: "Al fijar un mensaje",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a message is pinned.",
  },
  {
    id: "swc:on.poll",
    label: "Al actualizarse la encuesta",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a poll updates.",
  },
  {
    id: "swc:on.chat",
    label: "Al llegar un mensaje de chat",
    type: "event",
    group: EVENT_HOOKS,
    description:
      "Fires per chat message (the chat wall's primary feed; amendment T11b).",
  },
  {
    id: "swc:on.stream_live",
    label: "Al iniciar la transmisión",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when the stream goes live.",
  },
  {
    id: "swc:on.stream_offline",
    label: "Al terminar la transmisión",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when the stream goes offline.",
  },
  {
    id: "swc:on.milestone",
    label: "Al alcanzar un hito",
    type: "event",
    group: EVENT_HOOKS,
    description:
      "Fires on user-configured thresholds in settings (goal reached; every N followers/viewers/Kicks).",
  },
  {
    id: "swc:on.keyword",
    label: "Al coincidir una palabra clave",
    type: "event",
    group: EVENT_HOOKS,
    description:
      "Fires when chat matches a user-configured keyword rule and carries the matched swc:last_chat.* payload.",
  },
];

const CATALOG_BY_ID = new Map(VARIABLE_CATALOG.map((v) => [v.id, v]));

/** Looks up a catalog variable by its full `swc:` id. */
export function getVariable(id: string): VariableDescriptor | undefined {
  return CATALOG_BY_ID.get(id);
}

/**
 * Event names of the `swc:on.*` hooks (e.g. "follow"), derived from the
 * catalog so there is a single source of truth.
 */
export const HOOK_EVENTS: readonly string[] = VARIABLE_CATALOG.filter(
  (v) => v.type === "event" && v.id.startsWith("swc:on."),
).map((v) => v.id.slice("swc:on.".length));
