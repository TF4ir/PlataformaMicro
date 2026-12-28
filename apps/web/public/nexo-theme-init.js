(function () {
  var allowedThemes = {
    sinapsis: { light: "#13162B", dark: "#080B14" },
    editorial: { light: "#1F2421", dark: "#0D0C0B" },
    botanico: { light: "#0D2620", dark: "#060D0B" },
    prisma: { light: "#181326", dark: "#090710" },
  };
  var allowedModes = { light: true, dark: true, system: true };
  var theme = "sinapsis";
  var mode = "light";

  try {
    var storedTheme = window.localStorage.getItem("nexo_theme");
    if (
      storedTheme &&
      Object.prototype.hasOwnProperty.call(allowedThemes, storedTheme)
    ) {
      theme = storedTheme;
    }
    var storedMode = window.localStorage.getItem("nexo_color_mode");
    if (
      storedMode &&
      Object.prototype.hasOwnProperty.call(allowedModes, storedMode)
    ) {
      mode = storedMode;
    }
  } catch (_err) {
    theme = "sinapsis";
    mode = "light";
  }

  var prefersDark = false;
  try {
    prefersDark =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch (_err) {
    prefersDark = false;
  }

  var isDark = mode === "dark" || (mode === "system" && prefersDark);
  var root = document.documentElement;
  root.dataset.nexoTheme = theme;
  root.dataset.nexoMode = isDark ? "dark" : "light";
  root.classList.toggle("dark", isDark);
  root.style.colorScheme = isDark ? "dark" : "light";

  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", allowedThemes[theme][isDark ? "dark" : "light"]);
  }
})();
