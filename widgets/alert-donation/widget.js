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

  function notifyDone() {
    if (window.parent === window) return;
    try {
      window.parent.postMessage({ "swc-alert-done": "donation" }, "*");
    } catch (error) {
      /* no parent */
    }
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
      notifyDone();
    }, 260);
  }

  var controlled = window.parent !== window;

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
        notifyDone();
      }, 260);
    }, durationMs());
  }

  if (controlled) {
    window.addEventListener("message", function (event) {
      var mode = event.data && event.data["swc-alert"];
      if (mode) show(mode, {});
    });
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
