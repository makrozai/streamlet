/* Watch-desk design logic (T12) — intentionally tiny. The bridge keeps every
   token-bound text and attribute current and restarts the redeem entrance
   through the .swc-anim class; this script (1) shows and retires the
   redemption card on the redeem hook, (2) derives the latest-action wording
   of the ban header from its data attributes (permanent vs timeout, minutes
   formatted, expiry as local time), and (3) renders HH:MM timestamps. It
   never writes into token-bound text or attributes. No token literals in
   this file on purpose: the compiler scans script text for them. */
(function () {
  var root = document.getElementById("swc-redeem-mod");
  if (!root) return;

  // 1) Redemption card: entrance on the hook, quiet again after a while.
  var alert = root.querySelector(".alert");
  var hideTimer = 0;
  var swc = window.swc;
  if (alert && swc && typeof swc.on === "function") {
    swc.on("redeem", function () {
      alert.classList.add("is-active");
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(function () {
        alert.classList.remove("is-active");
      }, 6000);
    });
  }

  // 2) + 3) Derived readouts: wording, minutes and local times.
  function fmtMinutes(raw) {
    if (raw === null || raw === "") return "";
    var minutes = Number(raw);
    if (!Number.isFinite(minutes) || minutes < 0) return "";
    minutes = Math.floor(minutes);
    if (minutes < 60) return minutes + " min";
    var hours = Math.floor(minutes / 60);
    var rest = minutes % 60;
    return rest === 0 ? hours + " h" : hours + " h " + rest + " min";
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

  function refreshHead() {
    var head = root.querySelector(".mod-head");
    if (!head) return;
    // The verb wording lives in config-managed slots: the is-permanent /
    // is-timeout classes pick which slot shows (CSS only, no text writes).
    var isPermanent = head.getAttribute("data-permanent") === "true";
    head.classList.toggle("is-permanent", isPermanent);
    head.classList.toggle("is-timeout", !isPermanent);
    var dur = head.querySelector(".mod-dur");
    if (dur) dur.textContent = isPermanent ? "" : fmtMinutes(head.getAttribute("data-duration"));
    var until = head.querySelector(".mod-until");
    if (until) {
      var end = fmtTime(head.getAttribute("data-expires"));
      var time = until.querySelector(".mod-until-time");
      if (time) time.textContent = end;
      until.classList.toggle("is-empty", end === "");
    }
  }

  function refreshTimes() {
    var times = root.querySelectorAll("time.ts");
    for (var i = 0; i < times.length; i += 1) {
      var text = fmtTime(times[i].getAttribute("data-swc-at"));
      if (text !== times[i].textContent) times[i].textContent = text;
    }
  }

  function refresh() {
    refreshHead();
    refreshTimes();
  }

  refresh();
  new MutationObserver(refresh).observe(root, {
    attributes: true,
    subtree: true,
    attributeFilter: ["data-permanent", "data-duration", "data-expires", "data-swc-at"],
  });
})();
