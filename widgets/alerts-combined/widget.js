// Combined alert source: queues every event and reveals one alert at a time.
// Each alert keeps its own template, design and options; this page only owns
// the queue and the single OBS URL.
(function () {
  var root = document.getElementById("swc-alerts-combined");
  var swc = window.swc;
  if (!root || !swc || typeof swc.on !== "function") return;

  var frames = {};
  for (var i = 0; i < root.children.length; i += 1) {
    var frame = root.children[i];
    if (frame.getAttribute && frame.getAttribute("data-mode")) {
      frames[frame.getAttribute("data-mode")] = frame;
    }
  }

  var queue = [];
  var busy = false;
  var safety = 0;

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

  function finish() {
    window.clearTimeout(safety);
    busy = false;
    pump();
  }

  function pump() {
    if (busy || queue.length === 0) return;
    var mode = queue.shift();
    var frame = frames[mode];
    if (!frame) {
      pump();
      return;
    }
    busy = true;
    for (var key in frames) {
      frames[key].classList.remove("is-active");
    }
    frame.classList.add("is-active");
    try {
      frame.contentWindow.postMessage({ "swc-alert": mode }, "*");
    } catch (error) {
      /* frame not ready */
    }
    // The child reports when it finished leaving; this is the safety net.
    safety = window.setTimeout(finish, durationMs() + 4000);
  }

  window.addEventListener("message", function (event) {
    var done = event.data && event.data["swc-alert-done"];
    if (!done) return;
    var active = null;
    for (var key in frames) {
      if (frames[key].classList.contains("is-active")) active = frames[key];
    }
    if (!active) return;
    active.classList.remove("is-active");
    finish();
  });

  function enqueue(mode) {
    queue.push(mode);
    pump();
  }

  swc.on("follow", function () { enqueue("follow"); });
  swc.on("sub", function () { enqueue("sub"); });
  swc.on("gift", function () { enqueue("gift"); });
  swc.on("donation", function () { enqueue("donation"); });
  swc.on("redeem", function () { enqueue("redeem"); });
  swc.on("host", function () { enqueue("host"); });
})();
