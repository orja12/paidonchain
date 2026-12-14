// Runs before first paint: apply a saved theme choice without a flash.
(function () { try { var t = localStorage.getItem("poc-theme"); if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t); } catch (e) {} document.documentElement.classList.remove("no-js"); })();
