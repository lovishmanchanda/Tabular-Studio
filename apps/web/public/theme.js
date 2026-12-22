// Sets the theme before the page paints, so there is no flash. It is a separate file, not inline
// in the page, so the security policy can forbid inline scripts.
try {
  var saved = localStorage.getItem('tabular-studio.theme') || 'system';
  var dark =
    saved === 'dark' || (saved === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
} catch (e) {
  /* storage can be blocked; the page then follows the light theme */
}
