// Chat overlay design logic. The rows list is design-owned DOM: this script
// keeps its own rolling history (capped at 30) fed by the chat and keyword
// hooks, with the list element's rendered data-* attributes as a fallback
// feed for message streams that do not dispatch a per-message hook. Emotes
// use the inline "emote:<id>:<name>" markers from the capture catalog and
// fall back to their name text when the CDN image fails; badges fall back to
// a name chip. Keyword-matched rows get a subtle highlight with the rule
// label as a small tag. Comments must not spell out catalog tokens literally
// (the compiler binds every token-wrapped swc: id in css/js text).
(function () {
  "use strict";

  var CDN = "https://files.kick.com/emotes/";
  var MAX_ROWS = 30;
  var MAX_BADGES = 4;
  var MAX_SEEN = 240;
  var EMOTE_RE = /\[emote:([A-Za-z0-9_-]+):([^\]]*)\]/g;

  // Display options (injected by the compiler as #swc-config). Absent values
  // fall back to the safe defaults below; excludedUsers defaults to the usual
  // chat bots so the wall is not flooded.
  var CFG = (function () {
    try {
      var node = document.getElementById("swc-config");
      return node && node.textContent ? JSON.parse(node.textContent) || {} : {};
    } catch (e) {
      return {};
    }
  })();
  var EXCLUDED = (function () {
    var raw =
      typeof CFG.excludedUsers === "string"
        ? CFG.excludedUsers
        : "streamelements, botrix, nightbot, streamlabs";
    var set = Object.create(null);
    raw.split(",").forEach(function (part) {
      var user = part.trim().toLowerCase();
      if (user) set[user] = true;
    });
    return set;
  })();
  function intOpt(value, min, max, fallback) {
    var n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    if (!isFinite(n)) return fallback;
    n = Math.floor(n);
    return n < min ? min : n > max ? max : n;
  }
  var MAX_MESSAGES = intOpt(CFG.maxMessages, 1, 100, MAX_ROWS);
  var SHOW_BADGES = CFG.showBadges !== false;
  var SHOW_COLORS = CFG.showColors !== false;
  var HIDE_COMMANDS = CFG.hideCommands !== false;

  function shouldSkip(msg) {
    if (msg.user && EXCLUDED[String(msg.user).toLowerCase()]) return true;
    if (HIDE_COMMANDS && typeof msg.content === "string" && msg.content.trim().charAt(0) === "!") {
      return true;
    }
    return false;
  }

  var swc = window.swc;
  var rows = document.getElementById("swc-chat-rows");
  if (!rows || !swc || typeof swc.on !== "function") return;

  var seen = Object.create(null); // dedupe key -> row
  var seenOrder = [];
  var byId = Object.create(null); // message id -> row
  var locked = false; // scroll-lock while the user hovers the list

  function keyOf(msg) {
    return msg.user + "\u0001" + msg.content + "\u0001" + msg.at;
  }

  function remember(key, row, id) {
    if (!seen[key]) {
      seen[key] = row;
      seenOrder.push(key);
      if (seenOrder.length > MAX_SEEN) {
        delete seen[seenOrder.shift()];
      }
    }
    if (id && !byId[id]) byId[id] = row;
  }

  // Normalized message from a hook payload (the resolved last-chat values).
  function messageFromPayload(payload) {
    var badges = [];
    var list = payload && Array.isArray(payload.badges) ? payload.badges : [];
    for (var i = 0; i < list.length && badges.length < MAX_BADGES; i += 1) {
      var entry = list[i];
      if (!entry || typeof entry !== "object") continue;
      var src = typeof entry.image_url === "string" ? entry.image_url : "";
      if (!src) continue;
      badges.push({
        src: src,
        name: typeof entry.name === "string" ? entry.name : "",
      });
    }
    return {
      id: payload && payload.id != null ? String(payload.id) : "",
      user: payload && typeof payload.user === "string" ? payload.user : "",
      content: payload && typeof payload.content === "string" ? payload.content : "",
      color: payload && typeof payload.color === "string" ? payload.color : "",
      at: payload && typeof payload.at === "string" ? payload.at : "",
      badges: badges,
    };
  }

  // Normalized message from the token-rendered data-* attributes. Values that
  // still hold unresolved binding tokens (late or missing bridge init) are
  // not data: they are treated as empty so a painted row can never show raw
  // token text.
  var UNRESOLVED_RE = /\{\{\s*swc:[^{}]*\}\}/;

  function mirrorValue(name) {
    var value = rows.getAttribute(name) || "";
    return UNRESOLVED_RE.test(value) ? "" : value;
  }

  function readChannel() {
    var badges = [];
    for (var i = 0; i < MAX_BADGES; i += 1) {
      var src = mirrorValue("data-b" + i + "-src");
      if (!src) continue;
      badges.push({
        src: src,
        name: mirrorValue("data-b" + i + "-name"),
      });
    }
    return {
      id: "",
      user: mirrorValue("data-user"),
      content: mirrorValue("data-content"),
      color: mirrorValue("data-color"),
      at: mirrorValue("data-at"),
      badges: badges,
    };
  }

  function appendBadge(parent, badge) {
    var img = document.createElement("img");
    img.className = "badge";
    img.alt = badge.name;
    img.src = badge.src;
    img.addEventListener("error", function () {
      if (!img.parentNode) return;
      if (badge.name) {
        var chip = document.createElement("span");
        chip.className = "badge-fallback mk-badge mk-badge-purple";
        chip.textContent = badge.name;
        img.parentNode.replaceChild(chip, img);
      } else {
        img.parentNode.removeChild(img);
      }
    });
    parent.appendChild(img);
  }

  // Emote markup: text nodes around <img> emotes, name text on image error.
  function parseEmotes(content) {
    var frag = document.createDocumentFragment();
    var text = String(content || "");
    var last = 0;
    var m;
    EMOTE_RE.lastIndex = 0;
    while ((m = EMOTE_RE.exec(text)) !== null) {
      if (m.index > last) {
        frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      }
      var id = m[1] || "";
      var name = m[2] || "";
      if (id) {
        var img = document.createElement("img");
        img.className = "emote";
        img.alt = name;
        img.src = CDN + id + "/fullsize";
        img.addEventListener("error", function () {
          if (!img.parentNode) return;
          img.parentNode.replaceChild(
            document.createTextNode(name || id),
            img,
          );
        });
        frag.appendChild(img);
      } else {
        frag.appendChild(document.createTextNode(name));
      }
      last = m.index + m[0].length;
    }
    if (last < text.length) {
      frag.appendChild(document.createTextNode(text.slice(last)));
    }
    return frag;
  }

  function markKeyword(row, rule) {
    if (!row || row.classList.contains("is-keyword")) return;
    row.classList.add("is-keyword");
    if (rule) {
      var tag = document.createElement("span");
      tag.className = "rule-tag mk-badge mk-badge-purple";
      tag.textContent = rule;
      row.appendChild(tag);
    }
  }

  function scrollDown() {
    if (!locked) rows.scrollTop = rows.scrollHeight;
  }

  function appendRow(msg) {
    if (!msg.content && !msg.user) return null;
    if (shouldSkip(msg)) return null;
    var key = keyOf(msg);
    var existing = seen[key];
    if (existing) return existing;

    var hint = rows.querySelector(".hint");
    if (hint) rows.removeChild(hint);

    var row = document.createElement("li");
    row.className = "row mk-row mk-rise swc-anim";
    if (msg.id) row.setAttribute("data-msg-id", msg.id);

    if (msg.badges.length && SHOW_BADGES) {
      var badges = document.createElement("span");
      badges.className = "badges";
      for (var i = 0; i < msg.badges.length; i += 1) {
        appendBadge(badges, msg.badges[i]);
      }
      row.appendChild(badges);
    }

    var name = document.createElement("span");
    name.className = "name";
    name.textContent = msg.user;
    if (msg.color && SHOW_COLORS) name.style.color = msg.color;
    row.appendChild(name);

    var body = document.createElement("span");
    body.className = "msg";
    body.appendChild(parseEmotes(msg.content));
    row.appendChild(body);

    rows.appendChild(row);
    remember(key, row, msg.id);

    while (rows.children.length > MAX_MESSAGES) {
      rows.removeChild(rows.firstElementChild);
    }
    scrollDown();
    return row;
  }

  function findRow(msg) {
    if (msg.id && byId[msg.id]) return byId[msg.id];
    return seen[keyOf(msg)] || null;
  }

  // Primary feed: every chat message (fires once the runtime dispatches the
  // per-message chat hook).
  swc.on("chat", function (payload) {
    appendRow(messageFromPayload(payload || {}));
  });

  // Keyword alerts: highlight the matched row (or surface it if it is not in
  // the wall yet) with the rule label as a small tag.
  swc.on("keyword", function (payload) {
    var msg = messageFromPayload(payload || {});
    var rule = payload && typeof payload.rule === "string" ? payload.rule : "";
    var row = findRow(msg) || appendRow(msg);
    if (row) {
      if (msg.id) remember(keyOf(msg), row, msg.id);
      markKeyword(row, rule);
    }
  });

  // Fallback feed: the rendered latest-message attributes change on every
  // chat message, so mirror them into rows when no hook delivers the
  // message. The dedupe above keeps both feeds from double-posting.
  if (typeof MutationObserver === "function") {
    var mirror = new MutationObserver(function () {
      appendRow(readChannel());
    });
    mirror.observe(rows, {
      attributes: true,
      attributeFilter: [
        "data-user",
        "data-content",
        "data-color",
        "data-at",
        "data-b0-src",
        "data-b0-name",
        "data-b1-src",
        "data-b1-name",
        "data-b2-src",
        "data-b2-name",
        "data-b3-src",
        "data-b3-name",
      ],
    });
    appendRow(readChannel());
  }

  rows.addEventListener("mouseenter", function () {
    locked = true;
  });
  rows.addEventListener("mouseleave", function () {
    locked = false;
    scrollDown();
  });
})();
