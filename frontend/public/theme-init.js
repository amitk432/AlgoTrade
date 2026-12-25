// Runs before first paint, so the saved theme never flashes. A file, not inline, because the CSP blocks inline scripts.
try {
  document.documentElement.dataset.density = localStorage.getItem("delta-density") === "comfortable" ? "comfortable" : "compact";
  const theme = localStorage.getItem("delta-theme");
  document.documentElement.dataset.theme = theme === "dark" || theme === "light" || theme === "system" ? theme : "system";
} catch {
  document.documentElement.dataset.theme = "system";
}
const choice = document.documentElement.dataset.theme;
document.documentElement.dataset.color = choice === "system"
  ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
  : choice;
