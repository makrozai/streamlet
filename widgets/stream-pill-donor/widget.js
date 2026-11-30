// Pill empty state: the name is bound to live data. While no event was
// captured the bridge renders an empty string; this script turns the
// `emptyText` option (`config.options.emptyText`, injected as #swc-config) into
// a CSS variable the stylesheet uses for `::before`. It never writes into
// token-bound text.
(function () {
  var node = document.getElementById("swc-config");
  if (!node) return;
  try {
    var text = JSON.parse(node.textContent).emptyText;
    if (typeof text === "string" && text !== "") {
      document.documentElement.style.setProperty("--pill-empty", JSON.stringify(text));
    }
  } catch (error) {
    // Keep the stylesheet fallback.
  }
})();
