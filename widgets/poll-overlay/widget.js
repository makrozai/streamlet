/* Poll design logic (T12) — intentionally tiny. The bridge keeps every
   token-bound text and attribute current; this script only derives the two
   displays the bridge cannot own: each bar's share of the vote (a scaleX
   transform on the fill) and the countdown readout (mm:ss text). It never
   writes into token-bound text or attributes — the votes values feed it
   through the row data attributes. No token literals in this file on
   purpose: the compiler scans script text for them. */
(function () {
  var card = document.querySelector(".poll-card");
  if (!card) return;

  function fmtClock(raw) {
    if (raw === null || raw === "") return "—";
    var total = Number(raw);
    if (!Number.isFinite(total) || total < 0) return "—";
    total = Math.floor(total);
    var minutes = Math.floor(total / 60);
    var seconds = total % 60;
    return (
      (minutes < 10 ? "0" + minutes : String(minutes)) +
      ":" +
      (seconds < 10 ? "0" + seconds : String(seconds))
    );
  }

  function refreshCountdown() {
    var chip = card.querySelector(".countdown");
    if (!chip) return;
    var text = chip.querySelector(".countdown-text");
    if (text) text.textContent = fmtClock(chip.getAttribute("data-swc-remaining"));
  }

  function refreshBars() {
    var rows = card.querySelectorAll(".opt");
    var votes = [];
    var total = 0;
    for (var i = 0; i < rows.length; i += 1) {
      var raw = rows[i].getAttribute("data-votes");
      var value = raw === null || raw === "" ? 0 : Number(raw);
      if (!Number.isFinite(value) || value < 0) value = 0;
      votes.push(value);
      total += value;
    }
    for (var j = 0; j < rows.length; j += 1) {
      var share = total > 0 ? votes[j] / total : 0;
      var fill = rows[j].querySelector(".opt-fill");
      if (fill) fill.style.setProperty("--mk-progress-value", String(share * 100));
      var pct = rows[j].querySelector(".opt-pct");
      if (pct) pct.textContent = Math.round(share * 100) + "%";
      var word = rows[j].querySelector(".opt-votes-word");
      if (word) word.classList.toggle("is-hidden", votes[j] === 1);
      var wordOne = rows[j].querySelector(".opt-votes-word-one");
      if (wordOne) wordOne.classList.toggle("is-hidden", votes[j] !== 1);
    }
  }

  function refresh() {
    refreshCountdown();
    refreshBars();
  }

  refresh();
  new MutationObserver(refresh).observe(card, {
    attributes: true,
    subtree: true,
    attributeFilter: ["data-swc-remaining", "data-votes"],
  });
})();
