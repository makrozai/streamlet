/* Formats the rows' ISO timestamps into streamer-local HH:MM once the bridge
   fills them. A MutationObserver keeps up with live counter updates and the
   snapshot apply; re-formatting an already formatted value is a no-op, so the
   observer settles immediately. */
(function () {
  var ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

  function format(text) {
    if (!ISO.test(text)) return null;
    var ms = Date.parse(text);
    if (isNaN(ms)) return null;
    var d = new Date(ms);
    var hh = String(d.getHours());
    var mm = String(d.getMinutes());
    return (hh.length < 2 ? "0" + hh : hh) + ":" + (mm.length < 2 ? "0" + mm : mm);
  }

  function sweep(root) {
    var nodes = root.querySelectorAll("time.ts");
    for (var i = 0; i < nodes.length; i += 1) {
      var next = format(nodes[i].textContent);
      if (next !== null && next !== nodes[i].textContent) {
        nodes[i].textContent = next;
      }
    }
  }

  function start() {
    var root = document.querySelector(".board") || document.body;
    sweep(root);
    var observer = new MutationObserver(function () {
      sweep(root);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
