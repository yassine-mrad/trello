// Applies the saved theme before first paint (avoids a light flash in dark mode).
(function () {
  try {
    var t = localStorage.getItem('tf.theme') || 'system';
    var dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
  } catch (e) {}
})();
