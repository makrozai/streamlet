/* Uptime formatting for the viewers panel (T10).
   The bridge binds the swc:stream.uptime value (raw seconds) into the
   data-swc-uptime attribute; this script renders the H:MM:SS display the
   attribute change feeds. No token literals in this file on purpose: the
   compiler scans script text for them. */
(function () {
  var el = document.querySelector("[data-swc-uptime]");
  if (!el) return;

  function format(raw) {
    if (raw === null || raw === "") return "—";
    var total = Number(raw);
    if (!Number.isFinite(total) || total < 0) return "—";
    total = Math.floor(total);
    var hours = Math.floor(total / 3600);
    var minutes = Math.floor((total % 3600) / 60);
    var seconds = total % 60;
    var mm = minutes < 10 ? "0" + minutes : String(minutes);
    var ss = seconds < 10 ? "0" + seconds : String(seconds);
    return hours + ":" + mm + ":" + ss;
  }

  function refresh() {
    el.textContent = format(el.getAttribute("data-swc-uptime"));
  }

  refresh();
  new MutationObserver(refresh).observe(el, {
    attributes: true,
    attributeFilter: ["data-swc-uptime"],
  });
})();
