// Alert box design logic ÔÇö intentionally tiny. The bridge keeps every swc:
// token and optional-line attribute current and restarts the entrance
// animation through .swc-anim; this script only picks which card is
// visible, stamps the initials monogram and hides the card after the entrance
// has played. It never writes into token-bound text or attributes.
(function () {
  var root = document.getElementById("swc-alert");
  var swc = window.swc;
  if (!root || !swc || typeof swc.on !== "function") return;

  var panels = root.querySelectorAll("[data-mode]");
  var hideTimer = 0;
  var leaveTimer = 0;
  var watchdog = 0;
  var lastShownAt = 0;

  // `config.options.durationSeconds` (injected as the #swc-config JSON block)
  // controls how long the card stays visible after its entrance.
  function durationMs() {
    var node = document.getElementById("swc-config");
    if (!node) return 5600;
    try {
      var seconds = Number(JSON.parse(node.textContent).durationSeconds);
      return isFinite(seconds) && seconds > 0 ? Math.max(1200, seconds * 1000) : 5600;
    } catch (error) {
      return 5600;
    }
  }

  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/);
    var first = parts[0] ? parts[0].charAt(0) : "";
    var last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : "";
    return (first + last).toUpperCase();
  }

  function currentMode() {
    for (var i = 0; i < panels.length; i += 1) {
      if (panels[i].classList.contains("is-active")) {
        return panels[i].getAttribute("data-mode");
      }
    }
    return null;
  }

  function hideNow(panel) {
    window.clearTimeout(leaveTimer);
    window.clearTimeout(watchdog);
    panel.classList.add("is-leaving");
    window.setTimeout(function () {
      panel.classList.remove("is-active");
      panel.classList.remove("is-leaving");
      tellParent({ "swc-done": panel.getAttribute("data-mode") });
    }, 260);
  }


  var DEFAULT_DING = "data:audio/wav;base64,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";

  function playSound() {
    var url = DEFAULT_DING;
    var node = document.getElementById("swc-config");
    if (node) {
      try {
        var custom = JSON.parse(node.textContent).soundUrl;
        if (custom) url = custom;
      } catch (error) {
        /* keep the default ding */
      }
    }
    try {
      new Audio(url).play().catch(function () {});
    } catch (error) {
      /* audio unavailable */
    }
  }

  var controlled = location.search.indexOf("controlled=1") !== -1;

  function tellParent(message) {
    if (!controlled) return;
    try {
      window.parent.postMessage(message, "*");
    } catch (error) {
      /* no parent */
    }
  }

  function show(mode, payload) {
    var panel = null;
    for (var i = 0; i < panels.length; i += 1) {
      var active = panels[i].getAttribute("data-mode") === mode;
      panels[i].classList.toggle("is-active", active);
      if (active) panel = panels[i];
    }
    if (!panel) return;
    var mono = panel.querySelector(".monogram");
    if (mono) {
      mono.textContent = initials(
        payload.name || payload.user || payload.host || payload.gifter || "",
      );
    }
    panel.classList.remove("is-broken");
    panel.classList.remove("is-leaving");
    playSound();
    window.clearTimeout(hideTimer);
    window.clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(function () {
      panel.classList.add("is-leaving");
      window.setTimeout(function () {
        panel.classList.remove("is-active");
        panel.classList.remove("is-leaving");
      }, 260);
    }, durationMs());
  }

  if (controlled) {
    window.addEventListener("message", function (event) {
      var wanted = event.data && event.data["swc-show"];
      if (wanted) show(wanted, {});
    });
    swc.on("follow", function () { tellParent({ "swc-alert": "follow" }); });
    swc.on("sub", function () { tellParent({ "swc-alert": "sub" }); });
    swc.on("gift", function () { tellParent({ "swc-alert": "gift" }); });
    swc.on("donation", function () { tellParent({ "swc-alert": "donation" }); });
    swc.on("redeem", function () { tellParent({ "swc-alert": "redeem" }); });
    swc.on("host", function () { tellParent({ "swc-alert": "host" }); });
    return;
  }

  swc.on("follow", function (payload) { show("follow", payload || {}); });
  swc.on("sub", function (payload) { show("sub", payload || {}); });
  swc.on("gift", function (payload) { show("gift", payload || {}); });
  swc.on("donation", function (payload) { show("donation", payload || {}); });
  swc.on("redeem", function (payload) { show("redeem", payload || {}); });
  swc.on("host", function (payload) { show("host", payload || {}); });

  // Avatar fallback: a broken image falls back to the monogram.
  root.addEventListener(
    "error",
    function (e) {
      var t = e.target;
      if (!t || !t.classList || !t.classList.contains("photo")) return;
      var panel = t.closest(".alert");
      if (panel) panel.classList.add("is-broken");
    },
    true,
  );
})();
