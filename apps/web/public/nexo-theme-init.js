(function () {
  var allowed = {
    sinapsis: "#13162B",
    editorial: "#1F2421",
    botanico: "#0D2620",
    prisma: "#181326",
  };
  var theme = "sinapsis";
  try {
    var stored = window.localStorage.getItem("nexo_theme");
    if (stored && Object.prototype.hasOwnProperty.call(allowed, stored)) {
      theme = stored;
    }
  } catch (_err) {
    theme = "sinapsis";
  }
  document.documentElement.dataset.nexoTheme = theme;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", allowed[theme]);
  }
})();
