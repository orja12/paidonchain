// Site-wide behaviour: theme toggle, mobile menu, copy buttons, reveal-on-scroll, docs TOC highlighting.
(function () {
  var root = document.documentElement, btn = document.getElementById("theme");
  var SUN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  function cur() { var t = root.getAttribute("data-theme"); if (t) return t; return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; }
  function label() { if (!btn) return; var d = cur() === "dark"; btn.setAttribute("aria-label", "Switch to " + (d ? "light" : "dark") + " theme"); btn.innerHTML = d ? SUN : MOON; }
  function announce() { window.dispatchEvent(new CustomEvent("poc-theme", { detail: cur() })); }
  if (btn) { label(); btn.addEventListener("click", function () { var n = cur() === "dark" ? "light" : "dark"; var go = function () { root.setAttribute("data-theme", n); try { localStorage.setItem("poc-theme", n); } catch (e) {} label(); announce(); }; if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) { var vt = document.startViewTransition(go); var q = function () {}; if (vt) { if (vt.ready) vt.ready.catch(q); if (vt.finished) vt.finished.catch(q); if (vt.updateCallbackDone) vt.updateCallbackDone.catch(q); } } else go(); }); }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () { if (!root.getAttribute("data-theme")) { label(); announce(); } });

  var mb = document.getElementById("menu"), nav = document.getElementById("mainnav");
  if (mb && nav) mb.addEventListener("click", function () { var o = nav.classList.toggle("open"); mb.setAttribute("aria-expanded", o ? "true" : "false"); });
  var sd = document.querySelector(".side details");
  if (sd && matchMedia("(max-width:880px)").matches) sd.removeAttribute("open");

  document.querySelectorAll(".cp").forEach(function (b) {
    b.addEventListener("click", function () {
      var pre = b.closest(".code").querySelector("pre"), t = pre ? pre.innerText : "";
      var done = function (ok) { b.textContent = ok ? "Copied" : "Press Ctrl+C"; b.classList.toggle("done", ok); setTimeout(function () { b.textContent = "Copy"; b.classList.remove("done"); }, 1400); };
      // Fallback for browsers/webviews that deny the async Clipboard API: select the code and use the
      // synchronous copy command; if that fails too, leave it selected for Ctrl+C.
      var fallback = function () { var r = document.createRange(); r.selectNodeContents(pre); var s = getSelection(); s.removeAllRanges(); s.addRange(r); var ok = false; try { ok = document.execCommand("copy"); } catch (e) {} if (ok) s.removeAllRanges(); done(ok); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { done(true); }, fallback);
      else fallback();
    });
  });

  var els = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && els.length) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }); }, { rootMargin: "0px 0px -8% 0px" });
    els.forEach(function (el) { io.observe(el); });
  } else els.forEach(function (el) { el.classList.add("in"); });

  var toc = document.querySelectorAll(".toc a");
  if (toc.length && "IntersectionObserver" in window) {
    var map = {}; toc.forEach(function (a) { map[a.getAttribute("href").slice(1)] = a; });
    var hs = Object.keys(map).map(function (id) { return document.getElementById(id); }).filter(Boolean);
    var tio = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { toc.forEach(function (a) { a.classList.remove("on"); }); map[e.target.id].classList.add("on"); } }); }, { rootMargin: "-80px 0px -70% 0px" });
    hs.forEach(function (h) { tio.observe(h); });
  }
})();
