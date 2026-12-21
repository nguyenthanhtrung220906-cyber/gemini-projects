(function () {
  try {
    var pref = localStorage.getItem('gp_theme');
    var theme = 'light';
    if (pref === 'dark' || pref === 'light') {
      theme = pref;
    } else if (pref === 'system') {
      theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', theme);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
