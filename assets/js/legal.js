// Builds a table of contents for legal pages: fixed sidebar on desktop,
// collapsible <details> on mobile. Highlights current section on scroll.
(function () {
  var heads = Array.prototype.slice.call(document.querySelectorAll("main h2, main h3"));
  if (!heads.length) return;
  heads.forEach(function (h, i) { if (!h.id) h.id = "sec-" + (i + 1); });
  var nav = document.createElement("nav");
  nav.className = "toc";
  nav.setAttribute("aria-label", "目录 · Contents");
  var details = document.createElement("details");
  var summary = document.createElement("summary");
  summary.textContent = "目录 · Contents";
  details.appendChild(summary);
  var list = document.createElement("div");
  list.className = "toc-list";
  heads.forEach(function (h) {
    var a = document.createElement("a");
    a.href = "#" + h.id;
    a.textContent = h.textContent;
    a.className = h.tagName === "H3" ? "toc-sub" : "";
    a.dataset.target = h.id;
    list.appendChild(a);
  });
  details.appendChild(list);
  nav.appendChild(details);
  document.body.appendChild(nav);
  // Desktop: always open. Mobile: collapsed by default.
  var mq = window.matchMedia("(min-width: 1100px)");
  function apply() { details.open = mq.matches; }
  apply();
  if (mq.addEventListener) mq.addEventListener("change", apply);
  list.addEventListener("click", function () { if (!mq.matches) details.open = false; });
  var links = {};
  list.querySelectorAll("a").forEach(function (a) { links[a.dataset.target] = a; });
  var current = null;
  function onScroll() {
    var pos = window.scrollY + 120, active = heads[0];
    heads.forEach(function (h) { if (h.offsetTop <= pos) active = h; });
    if (active && active.id !== current) {
      if (current && links[current]) links[current].classList.remove("active");
      current = active.id;
      if (links[current]) links[current].classList.add("active");
    }
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
})();
