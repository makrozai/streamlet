/**
 * Widget runtime bridge — browser-side source (T5, specs S4/S5).
 *
 * `BRIDGE_SOURCE` is plain, dependency-free JavaScript meant to be inlined by
 * the widget server at the compiler's `<!--swc:bridge-->` marker (or served
 * from `/bridge.js`), e.g.:
 *
 *   html.replace(
 *     "<!--swc:bridge-->",
 *     "<script>\n" + BRIDGE_SOURCE + "\n</script>\n" +
 *       "<script>window.swc.init(" + JSON.stringify({ busUrl, channelId }) + ");</script>",
 *   );
 *
 * It defines `window.swc` with `init({ busUrl, channelId })`, `on(event, fn)`
 * and `destroy()`, mirroring bridge-core.ts (the testable TypeScript core —
 * the parity suite in tests/runtime/bridge-source.test.ts runs both against
 * the same scenarios). Hook dispatch (design's Event hooks row): `swc:on.chat`
 * fires per chat message; a keyword-marked chat fires BOTH `swc:on.chat` and
 * `swc:on.keyword`, in that order. The source must never contain a literal swc
 * token or `</script`, so it is safe to inline and never self-substitutes as an
 * asset.
 */

export const BRIDGE_SOURCE = `(function (w) {
  "use strict";

  var TOKEN_RE = /\\{\\{([^{}]*)\\}\\}/g;
  var ANIM_CLASS = "swc-anim";

  var HOOK_BY_EVENT = {
    follow: "follow",
    subscription: "sub",
    gift: "gift",
    donation: "donation",
    redeem: "redeem",
    host: "host",
    pin: "pin",
    poll: "poll",
    chat: "chat",
    stream_up: "stream_live",
    stream_down: "stream_offline",
    milestone: "milestone",
  };

  var LAST_GROUP_EVENT = {
    follow: "follow",
    sub: "subscription",
    gift: "gift",
    donor: "donation",
    redeem: "redeem",
    host: "host",
    pin: "pin",
    ban: "moderation",
    chat: "chat",
  };

  var LAST_GROUP_FIELDS = {
    follow: ["name", "avatar", "at"],
    sub: ["name", "months", "at", "is_gift", "gifter"],
    gift: ["gifter", "count", "giftees", "at"],
    donor: ["name", "amount", "gift_name", "tier", "message", "at"],
    redeem: ["user", "reward", "cost", "user_input", "status", "at"],
    host: ["host", "viewers", "message", "at"],
    pin: ["user", "content", "duration", "at"],
    ban: ["user", "moderator", "reason", "expires_at", "permanent", "duration", "at"],
    chat: ["user", "content", "color", "badges", "at"],
  };

  var PERSON_FIELDS = { name: true, user: true, host: true };

  var GROUP_BY_EVENT_TYPE = {};
  for (var group in LAST_GROUP_EVENT) {
    if (Object.prototype.hasOwnProperty.call(LAST_GROUP_EVENT, group)) {
      GROUP_BY_EVENT_TYPE[LAST_GROUP_EVENT[group]] = group;
    }
  }

  var LIST_FEEDS = {
    follow: {
      list: "followers",
      entry: function (e) { return { name: (e.actor && e.actor.name) || "", at: e.at }; },
    },
    subscription: {
      list: "subs",
      entry: function (e) { return { name: (e.actor && e.actor.name) || "", at: e.at }; },
    },
    donation: {
      list: "donors",
      entry: function (e) {
        return {
          name: (e.actor && e.actor.name) || "",
          at: e.at,
          amount: e.payload && e.payload.amount !== undefined ? e.payload.amount : "",
        };
      },
    },
    redeem: {
      list: "redeems",
      entry: function (e) { return { name: (e.actor && e.actor.name) || "", at: e.at }; },
    },
    moderation: {
      list: "bans",
      entry: function (e) {
        return {
          user: (e.payload && e.payload.user) || (e.actor && e.actor.name) || "",
          reason: (e.payload && e.payload.reason) || "",
          at: e.at,
        };
      },
      when: function (e) { return e.payload && e.payload.action !== "unban"; },
    },
  };

  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  function isPrimitive(value) {
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
  }

  function numeric(value) {
    if (typeof value === "number" && isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      var parsed = Number(value);
      if (isFinite(parsed)) return parsed;
    }
    return undefined;
  }

  function primitive(value) {
    return isPrimitive(value) ? value : undefined;
  }

  function jsonArray(value) {
    if (Array.isArray(value)) return value;
    if (typeof value === "string" && value !== "") {
      try {
        var parsed = JSON.parse(value);
        if (Array.isArray(parsed)) return parsed;
      } catch (error) {
        // Not JSON: not a list source.
      }
    }
    return undefined;
  }

  function scalarize(entry) {
    if (typeof entry === "string") return entry;
    if (typeof entry === "number") return isFinite(entry) ? String(entry) : "";
    if (typeof entry === "boolean") return entry ? "true" : "false";
    if (isRecord(entry)) {
      var keys = ["name", "user", "label"];
      for (var i = 0; i < keys.length; i += 1) {
        var value = entry[keys[i]];
        if (typeof value === "string") return value;
        if (typeof value === "number") return String(value);
      }
    }
    return "";
  }

  function parseBindingId(id) {
    var bracket = id.indexOf("[");
    if (bracket < 0) return { base: id };
    var match = /^\\[(\\d+)\\](?:\\.([a-z0-9_]+))?$/.exec(id.slice(bracket));
    if (!match) return { base: id };
    var parsed = { base: id.slice(0, bracket), index: Number(match[1]) };
    if (match[2] !== undefined) parsed.field = match[2];
    return parsed;
  }

  function renderValue(value) {
    if (value === undefined || value === null) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number") return isFinite(value) ? String(value) : "";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (!Array.isArray(value)) return scalarize(value);
    var parts = [];
    for (var i = 0; i < value.length; i += 1) parts.push(scalarize(value[i]));
    return parts.join(", ");
  }

  function substituteTokens(template, values) {
    return template.replace(TOKEN_RE, function (match, inner) {
      var id = String(inner).trim();
      if (id.indexOf("swc:") !== 0) return match;
      // A swc: token NEVER stays visible: an id with no resolved value renders
      // the placeholder (empty string), never the raw token.
      return renderValue(values.get(id));
    });
  }

  function lastFieldValue(event, field) {
    var payload = event.payload || {};
    if (field === "at") return event.at;
    if (field === "avatar") return event.actor ? event.actor.avatar : undefined;
    if (field === "moderator") {
      var moderator = payload.moderator !== undefined ? payload.moderator : payload.banned_by;
      return isPrimitive(moderator) ? moderator : undefined;
    }
    if (field === "badges") {
      var badges = payload.badges_v2 !== undefined ? payload.badges_v2 : payload.badges;
      return Array.isArray(badges) ? badges : primitive(badges);
    }
    if (field === "gifter") return primitive(payload.gifter);
    var value = payload[field];
    if (value !== undefined && value !== null) return value;
    if (PERSON_FIELDS[field]) return event.actor ? event.actor.name : undefined;
    return undefined;
  }

  function liveValue(state) {
    var counter = primitive(state.counters.stream_is_live);
    if (counter !== undefined) return counter;
    var up = state.last.stream_up;
    var down = state.last.stream_down;
    if (!up && !down) return undefined;
    var upMs = up ? Date.parse(up.at) : -Infinity;
    var downMs = down ? Date.parse(down.at) : -Infinity;
    return upMs >= downMs;
  }

  function streamValue(state, field, now) {
    var counters = state.counters;
    var streamUp = state.last.stream_up;
    var startedRaw =
      counters.stream_started_at !== undefined
        ? counters.stream_started_at
        : streamUp && streamUp.payload && streamUp.payload.created_at !== undefined
          ? streamUp.payload.created_at
          : streamUp
            ? streamUp.at
            : undefined;
    if (field === "is_live") return liveValue(state);
    if (field === "started_at") return primitive(startedRaw);
    if (field === "uptime") {
      if (liveValue(state) === false) return 0;
      var startedMs = typeof startedRaw === "string" ? Date.parse(startedRaw) : NaN;
      if (isFinite(startedMs)) {
        return Math.max(0, Math.floor((now.getTime() - startedMs) / 1000));
      }
      return primitive(counters.stream_uptime);
    }
    return primitive(counters["stream_" + field]);
  }

  function goalValue(state, rest) {
    var dot = rest.indexOf(".");
    if (dot < 0) return undefined;
    var goal = rest.slice(0, dot);
    var field = rest.slice(dot + 1);
    var direct = primitive(state.counters["goal_" + goal + "_" + field]);
    if (direct !== undefined) return direct;
    var current = numeric(state.counters["goal_" + goal + "_current"]);
    var target = numeric(state.counters["goal_" + goal + "_target"]);
    if (current === undefined || target === undefined) return undefined;
    if (field === "percent") return target > 0 ? Math.round((current / target) * 100) : 0;
    if (field === "remaining") return Math.max(target - current, 0);
    return undefined;
  }

  function pollValue(state, field) {
    var counterValue = state.counters["poll_" + field];
    if (counterValue !== undefined) {
      var list = jsonArray(counterValue);
      return list !== undefined ? list : primitive(counterValue);
    }
    var poll = state.last.poll;
    var payload = poll ? poll.payload : undefined;
    var value = payload ? payload[field] : undefined;
    if (Array.isArray(value)) return value;
    return isPrimitive(value) ? value : undefined;
  }

  function lastValue(state, rest) {
    var dot = rest.indexOf(".");
    if (dot < 0) return undefined;
    var eventType = LAST_GROUP_EVENT[rest.slice(0, dot)];
    if (!eventType) return undefined;
    var event = state.last[eventType];
    if (!event) return undefined;
    return lastFieldValue(event, rest.slice(dot + 1));
  }

  function listValue(state, counterName, localKey) {
    var fromCounter = jsonArray(state.counters[counterName]);
    if (fromCounter !== undefined) return fromCounter;
    return state.lists[localKey];
  }

  function resolveBase(state, base, now) {
    var value;
    if (base.indexOf("swc:count.") === 0) {
      value = primitive(state.counters[base.slice("swc:count.".length)]);
    } else if (base.indexOf("swc:stream.") === 0) {
      value = streamValue(state, base.slice("swc:stream.".length), now);
    } else if (base.indexOf("swc:goal.") === 0) {
      value = goalValue(state, base.slice("swc:goal.".length));
    } else if (base.indexOf("swc:poll.") === 0) {
      value = pollValue(state, base.slice("swc:poll.".length));
    } else if (base.indexOf("swc:last_") === 0) {
      value = lastValue(state, base.slice("swc:last_".length));
    } else if (base.indexOf("swc:list.") === 0) {
      var listName = base.slice("swc:list.".length);
      value = listValue(state, "list_" + listName, listName);
    } else if (base.indexOf("swc:top.") === 0) {
      var topName = base.slice("swc:top.".length);
      value = listValue(state, "top_" + topName, topName);
    }
    if (value !== undefined) return value;
    return state.initial[base];
  }

  function computeValue(state, id, now) {
    var parts = parseBindingId(id);
    var raw = resolveBase(state, parts.base, now || new Date());
    if (parts.index === undefined) return raw;
    var list = Array.isArray(raw) ? raw : undefined;
    var entry = list ? list[parts.index] : undefined;
    if (entry === undefined || entry === null) return undefined;
    if (parts.field === undefined) return entry;
    if (!isRecord(entry)) return undefined;
    var value = entry[parts.field];
    return value === undefined || value === null ? undefined : value;
  }

  function resolveTableValues(state, ids, now) {
    var values = new Map();
    for (var i = 0; i < ids.length; i += 1) {
      values.set(ids[i], computeValue(state, ids[i], now));
    }
    return values;
  }

  function hooksForEvent(event) {
    var names = [];
    var mapped = HOOK_BY_EVENT[event.type];
    if (mapped !== undefined) names.push(mapped);
    if (event.type === "chat") {
      var payload = event.payload || {};
      var marker = payload.keyword != null ? payload.keyword : payload.rule;
      if (typeof marker === "string" && marker !== "") names.push("keyword");
    }
    return names;
  }

  function isStreamEvent(value) {
    return (
      isRecord(value) &&
      typeof value.type === "string" &&
      typeof value.at === "string" &&
      isRecord(value.payload)
    );
  }

  function collectDom(root, table) {
    var keyed = new Map();
    var buckets = [];

    function walk(node, skip) {
      if (node.nodeType === 3) {
        if (skip) return;
        var template = node.nodeValue || "";
        if (!/\\{\\{[^{}]*\\}\\}/.test(template)) return;
        buckets.push({
          read: function () {
            return node.nodeValue || "";
          },
          render: function (values) {
            return substituteTokens(template, values);
          },
          write: function (text) {
            node.nodeValue = text;
          },
        });
        return;
      }
      var childSkip = skip;
      if (node.nodeType === 1 && node.getAttribute) {
        var key = node.getAttribute("data-swc-key");
        if (key !== null && key.trim() !== "") {
          var trimmed = key.trim();
          var elements = keyed.get(trimmed) || [];
          elements.push(node);
          keyed.set(trimmed, elements);
        }
        if (node.getAttribute("id") === "swc-binding-table") childSkip = true;
      }
      var children = node.childNodes;
      if (!children) return;
      for (var i = 0; i < children.length; i += 1) {
        if (children[i]) walk(children[i], childSkip);
      }
    }
    walk(root, false);

    var allIds = Object.keys(table.bindings);
    for (var t = 0; t < allIds.length; t += 1) {
      var targets = table.bindings[allIds[t]];
      for (var k = 0; k < targets.length; k += 1) {
        var target = targets[k];
        if (target.kind !== "attribute" || !target.key || !target.attribute) continue;
        var attribute = target.attribute;
        var elements = keyed.get(target.key) || [];
        for (var e = 0; e < elements.length; e += 1) {
          (function (element) {
            if (!element.getAttribute || !element.setAttribute) return;
            var attrTemplate = element.getAttribute(attribute);
            if (attrTemplate === null) return;
            buckets.push({
              read: function () {
                return element.getAttribute(attribute) || "";
              },
              render: function (values) {
                return substituteTokens(attrTemplate, values);
              },
              write: function (text) {
                element.setAttribute(attribute, text);
              },
            });
          })(elements[e]);
        }
      }
    }

    return { keyed: keyed, buckets: buckets };
  }

  function applyValues(model, values) {
    for (var i = 0; i < model.buckets.length; i += 1) {
      var bucket = model.buckets[i];
      var text = bucket.render(values);
      if (bucket.read() !== text) bucket.write(text);
    }
  }

  function textContentOf(node) {
    var out = "";
    function walk(current) {
      if (current.nodeType === 3) {
        out += current.nodeValue || "";
        return;
      }
      var children = current.childNodes;
      if (!children) return;
      for (var i = 0; i < children.length; i += 1) {
        if (children[i]) walk(children[i]);
      }
    }
    walk(node);
    return out;
  }

  function findBindingTableScript(root) {
    var found;
    function walk(node) {
      if (found) return;
      if (node.nodeType === 1 && node.getAttribute && node.getAttribute("id") === "swc-binding-table") {
        found = node;
        return;
      }
      var children = node.childNodes;
      if (!children) return;
      for (var i = 0; i < children.length; i += 1) {
        if (children[i]) walk(children[i]);
      }
    }
    walk(root);
    return found;
  }

  function readBindingTable(root) {
    var script = findBindingTableScript(root);
    var text = script ? textContentOf(script).trim() : "";
    if (text === "") throw new Error("swc: binding table not found in the document");
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error("swc: binding table is not valid JSON");
    }
    if (!isRecord(parsed) || !isRecord(parsed.bindings) || !Array.isArray(parsed.animations)) {
      throw new Error("swc: binding table has an unexpected shape");
    }
    return parsed;
  }

  function buildStreamUrl(busUrl, channelId) {
    var separator = busUrl.indexOf("?") >= 0 ? "&" : "?";
    return busUrl + separator + "channel=" + encodeURIComponent(channelId);
  }

  function createBridge(options) {
    var root = options.doc;
    var now = options.now || function () {
      return new Date();
    };
    var hooks = new Map();

    var source;
    var ticker;
    var model;
    var table;
    var state;
    var channelId = "";

    function render() {
      if (!model || !state || !table) return;
      var values = resolveTableValues(state, Object.keys(table.bindings), now());
      applyValues(model, values);
    }

    function stopStream() {
      if (source) {
        source.close();
        source = undefined;
      }
      if (ticker !== undefined) {
        clearInterval(ticker);
        ticker = undefined;
      }
    }

    function restartAnims(hookName) {
      if (!model || !table) return;
      for (var i = 0; i < table.animations.length; i += 1) {
        var anim = table.animations[i];
        if (anim.event !== hookName) continue;
        var elements = model.keyed.get(anim.key) || [];
        for (var e = 0; e < elements.length; e += 1) {
          var element = elements[e];
          var classList = element.classList;
          if (!classList) continue;
          // Animation restart mechanic (builder's choice): CSS animations only
          // start when the animated style actually changes. Removing the class
          // drops the running animation; reading offsetWidth forces a
          // synchronous style+layout flush so the browser cannot coalesce the
          // class removal and re-addition into one style change; re-adding the
          // class then restarts the design's @keyframes from frame 0. Designs
          // opt in with ".swc-anim { animation: ... }".
          classList.remove(ANIM_CLASS);
          void element.offsetWidth;
          classList.add(ANIM_CLASS);
        }
      }
    }

    function feedList(event) {
      if (!state || !table) return;
      var feed = LIST_FEEDS[event.type];
      if (!feed || (feed.when && !feed.when(event))) return;
      var cap = 0;
      var prefix = "swc:list." + feed.list + "[";
      var ids = Object.keys(table.bindings);
      for (var i = 0; i < ids.length; i += 1) {
        if (ids[i].indexOf(prefix) !== 0) continue;
        var index = parseBindingId(ids[i]).index;
        if (index !== undefined && index + 1 > cap) cap = index + 1;
      }
      if (cap === 0) return;
      var entries = state.lists[feed.list] || [];
      entries.unshift(feed.entry(event));
      entries.length = Math.min(entries.length, cap);
      state.lists[feed.list] = entries;
    }

    function handleSnapshot(envelope) {
      if (!state) return;
      var counters = isRecord(envelope.counters) ? envelope.counters : {};
      var last = isRecord(envelope.last) ? envelope.last : {};
      var nextCounters = {};
      for (var name in counters) {
        if (Object.prototype.hasOwnProperty.call(counters, name) && isPrimitive(counters[name])) {
          nextCounters[name] = counters[name];
        }
      }
      var nextLast = {};
      for (var type in last) {
        if (Object.prototype.hasOwnProperty.call(last, type) && isStreamEvent(last[type])) {
          nextLast[type] = last[type];
        }
      }
      state.counters = nextCounters;
      state.last = nextLast;
      for (var counterName in nextCounters) {
        if (!Object.prototype.hasOwnProperty.call(nextCounters, counterName)) continue;
        var match = /^(list|top)_(.+)$/.exec(counterName);
        if (!match) continue;
        var entries = jsonArray(nextCounters[counterName]);
        if (entries) state.lists[match[2] || ""] = entries;
      }
      // Idempotent full re-apply (snapshots never fire hooks: a reconnect must
      // not replay alert animations).
      render();
    }

    function handleEvent(event) {
      if (!state) return;
      if (event.type === "counter_update") {
        var name = event.payload ? event.payload.counter : undefined;
        var value = event.payload ? event.payload.value : undefined;
        if (typeof name === "string" && name !== "" && isPrimitive(value)) {
          state.counters[name] = value;
        }
      } else {
        state.last[event.type] = event;
        feedList(event);
      }
      render();

      var hookNames = hooksForEvent(event);
      for (var h = 0; h < hookNames.length; h += 1) {
        var hookName = hookNames[h];
        restartAnims(hookName);
        var derived = {};
        var group = GROUP_BY_EVENT_TYPE[event.type];
        var fields = (group && LAST_GROUP_FIELDS[group]) || [];
        for (var f = 0; f < fields.length; f += 1) {
          var derivedValue = computeValue(state, "swc:last_" + group + "." + fields[f]);
          if (derivedValue !== undefined) derived[fields[f]] = derivedValue;
        }
        var payload = {};
        for (var key in event.payload) {
          if (Object.prototype.hasOwnProperty.call(event.payload, key)) payload[key] = event.payload[key];
        }
        for (var derivedKey in derived) {
          if (Object.prototype.hasOwnProperty.call(derived, derivedKey)) payload[derivedKey] = derived[derivedKey];
        }
        var subscribers = hooks.get(hookName);
        var list = subscribers ? Array.from(subscribers) : [];
        for (var s = 0; s < list.length; s += 1) {
          try {
            list[s](payload, event);
          } catch (error) {
            // One broken design callback never blocks the other subscribers.
          }
        }
      }
    }

    function onStreamMessage(kind, data) {
      var envelope;
      try {
        envelope = JSON.parse(data);
      } catch (error) {
        return; // malformed frame: skip silently
      }
      if (!isRecord(envelope) || envelope.channelId !== channelId) return;
      if (envelope.kind !== kind) return;
      if (kind === "snapshot") {
        handleSnapshot(envelope);
      } else {
        if (isStreamEvent(envelope.event)) handleEvent(envelope.event);
      }
    }

    // Loads table + model + state once; templates capture the original tokens.
    function loadModel() {
      if (model && table && state) return true;
      try {
        var loaded = readBindingTable(root);
        table = loaded;
        model = collectDom(root, loaded);
        state = {
          counters: {},
          last: {},
          lists: {},
          initial: loaded.initialValues ? Object.assign({}, loaded.initialValues) : {},
        };
        return true;
      } catch (error) {
        // Best-effort at load: init() surfaces the precise table error later.
        return false;
      }
    }

    function init(initOptions) {
      stopStream();
      if (!model || !table || !state) {
        // Throws with the precise error when the table is missing/unparseable.
        table = readBindingTable(root);
        model = collectDom(root, table);
        state = {
          counters: {},
          last: {},
          lists: {},
          initial: table.initialValues ? Object.assign({}, table.initialValues) : {},
        };
      }
      channelId = initOptions.channelId;
      render();

      // Uptime is derived from the clock; tick only while bound (~0% idle
      // budget: no timer at all when no widget shows uptime).
      if (Object.keys(table.bindings).indexOf("swc:stream.uptime") >= 0) {
        ticker = setInterval(function () {
          render();
        }, 1000);
      }

      source = options.eventSourceFactory(
        buildStreamUrl(initOptions.busUrl, initOptions.channelId),
      );
      source.addEventListener("snapshot", function (message) {
        onStreamMessage("snapshot", message.data);
      });
      source.addEventListener("event", function (message) {
        onStreamMessage("event", message.data);
      });
    }

    function on(event, fn) {
      var name = event.indexOf("swc:on.") === 0 ? event.slice("swc:on.".length) : event;
      var subscribers = hooks.get(name) || new Set();
      subscribers.add(fn);
      hooks.set(name, subscribers);
      return function () {
        subscribers.delete(fn);
      };
    }

    function destroy() {
      stopStream();
      hooks.clear();
      model = undefined;
      table = undefined;
      state = undefined;
      channelId = "";
    }

    // Placeholder render at LOAD: the token-laden compiled DOM must never
    // paint raw token text — not before init(), not without it (late or
    // missing wiring). Every binding target renders the placeholder (or its
    // initialValues) the moment the bridge script executes.
    if (loadModel()) render();

    return { init: init, on: on, destroy: destroy };
  }

  w.swc = createBridge({
    doc: w.document,
    eventSourceFactory: function (url) {
      return new w.EventSource(url);
    },
  });
})(typeof window !== "undefined" ? window : globalThis);
`;
