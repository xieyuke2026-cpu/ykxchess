// Protocol center: tab switching (terms / privacy / license) plus a table
// of contents for the active panel: fixed sidebar on desktop, collapsible
// <details> on mobile. Highlights current section on scroll.
// Hash routes: #terms / #privacy / #license select a tab; heading anchors
// are prefixed per panel (e.g. #terms-sec-3) so old per-page links land
// on the right section after redirect.
(function () {
  var panels = Array.prototype.slice.call(document.querySelectorAll(".legal-panel"));
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".legal-tab"));
  if (!panels.length) panels = [document.querySelector("main")];
  panels.forEach(function (panel) {
    var name = panel.getAttribute("data-panel") || "";
    Array.prototype.forEach.call(panel.querySelectorAll("h2, h3"), function (h, i) {
      if (!h.id) h.id = (name ? name + "-" : "") + "sec-" + (i + 1);
    });
  });
  var nav = document.createElement("nav");
  nav.className = "toc";
  nav.setAttribute("aria-label", "目录 · Contents");
  var details = document.createElement("details");
  var summary = document.createElement("summary");
  summary.textContent = "目录 · Contents";
  details.appendChild(summary);
  var list = document.createElement("div");
  list.className = "toc-list";
  details.appendChild(list);
  nav.appendChild(details);
  document.body.appendChild(nav);
  var mq = window.matchMedia("(min-width: 1100px)");
  function applyMq() { details.open = mq.matches; }
  applyMq();
  if (mq.addEventListener) mq.addEventListener("change", applyMq);
  list.addEventListener("click", function () { if (!mq.matches) details.open = false; });
  var heads = [], links = {}, current = null;
  function buildToc(panel) {
    heads = Array.prototype.slice.call(panel.querySelectorAll("h2, h3"));
    list.innerHTML = ""; links = {}; current = null;
    heads.forEach(function (h) {
      var a = document.createElement("a");
      a.href = "#" + h.id;
      a.textContent = h.textContent;
      a.className = h.tagName === "H3" ? "toc-sub" : "";
      a.dataset.target = h.id;
      list.appendChild(a);
      links[h.id] = a;
    });
    onScroll();
  }
  function onScroll() {
    if (!heads.length) return;
    var pos = window.scrollY + 120, active = heads[0];
    heads.forEach(function (h) { if (h.offsetTop <= pos) active = h; });
    if (active && active.id !== current) {
      if (current && links[current]) links[current].classList.remove("active");
      current = active.id;
      if (links[current]) links[current].classList.add("active");
    }
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  function activate(name, scrollToId) {
    var panel = null;
    panels.forEach(function (p) {
      var on = p.getAttribute("data-panel") === name;
      if (p.classList.contains("legal-panel")) p.hidden = !on;
      if (on) panel = p;
    });
    if (!panel) panel = panels[0];
    tabs.forEach(function (t) {
      var on = t.getAttribute("data-tab") === name;
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.classList.toggle("active", on);
    });
    buildToc(panel);
    if (scrollToId) {
      var target = document.getElementById(scrollToId);
      if (target) { target.scrollIntoView(); return; }
    }
    window.scrollTo(0, 0);
  }
  function route() {
    var hash = location.hash.slice(1);
    var names = panels.map(function (p) { return p.getAttribute("data-panel"); });
    if (!hash || names.indexOf(hash) >= 0) { activate(hash || names[0]); return; }
    var el = document.getElementById(hash);
    if (el) {
      var panel = el.closest ? el.closest(".legal-panel") : null;
      activate(panel ? panel.getAttribute("data-panel") : names[0], hash);
      return;
    }
    for (var i = 0; i < names.length; i++) {
      if (document.getElementById(names[i] + "-" + hash)) {
        activate(names[i], names[i] + "-" + hash);
        return;
      }
    }
    activate(names[0]);
  }
  tabs.forEach(function (t) {
    t.addEventListener("click", function () {
      var name = t.getAttribute("data-tab");
      if (location.hash === "#" + name) route();
      else location.hash = name;
    });
  });
  window.addEventListener("hashchange", route);
  route();
})();
