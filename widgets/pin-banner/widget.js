/* Pin banner design logic (T12) — intentionally tiny. The bridge keeps every
   token-bound text and attribute current and restarts the entrance through
   the .swc-anim class; this script renders the two readouts the bridge
   cannot own (pin length mm:ss, landing time HH:MM) from the data
   attributes and dips the inner card when the next pin replaces the
   current one. It never writes into token-bound text or attributes. No
   token literals in this file on purpose: the compiler scans script text
   for them. */
(function () {
  var root = document.querySelector(".pin");
  if (!root) return;

  function fmtClock(raw) {
    if (raw === null || raw === "") return "";
    var total = Number(raw);
    if (!Number.isFinite(total) || total < 0) return "";
    total = Math.floor(total);
    var minutes = Math.floor(total / 60);
    var seconds = total % 60;
    return (
      (minutes < 10 ? "0" + minutes : String(minutes)) +
      ":" +
      (seconds < 10 ? "0" + seconds : String(seconds))
    );
  }

  function fmtTime(raw) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw || "")) return "";
    var ms = Date.parse(raw);
    if (isNaN(ms)) return "";
    var d = new Date(ms);
    var hh = String(d.getHours());
    var mm = String(d.getMinutes());
    return (hh.length < 2 ? "0" + hh : hh) + ":" + (mm.length < 2 ? "0" + mm : mm);
  }

  function refresh() {
    var dur = root.querySelector(".pin-dur");
    if (dur) {
      var num = dur.querySelector(".pin-dur-num");
      if (num) num.textContent = fmtClock(dur.getAttribute("data-swc-duration"));
    }
    var times = root.querySelectorAll("time.ts");
    for (var i = 0; i < times.length; i += 1) {
      var text = fmtTime(times[i].getAttribute("data-swc-at"));
      if (text !== times[i].textContent) times[i].textContent = text;
    }
  }

  refresh();
  new MutationObserver(refresh).observe(root, {
    attributes: true,
    subtree: true,
    attributeFilter: ["data-swc-duration", "data-swc-at"],
  });

  // Replacement fade around the pin swap. The class drops again when the
  // dip animation ends.
  var card = root.querySelector(".pin-card");
  var swc = window.swc;
  if (card && swc && typeof swc.on === "function") {
    swc.on("pin", function () {
      card.classList.remove("is-swap");
      void card.offsetWidth;
      card.classList.add("is-swap");
    });
    card.addEventListener("animationend", function () {
      card.classList.remove("is-swap");
    });
  }
})();
