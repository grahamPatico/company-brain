// Site script for the Headway landing page and the guides (SPEC-0012 REQ-177, SPEC-0014 REQ-210, REQ-224).
// Only the theme switch. The page is complete without it: with scripts off the
// theme follows the system setting and the switch stays hidden, and industrial
// is never applied. The landing page (html.hw) cycles system, light, dark,
// industrial; the guides have no industrial look, so they cycle the first three
// and show the system theme while industrial is the stored choice.
(function () {
  var KEY = 'company-brain-theme';
  var root = document.documentElement;
  var industrial = root.classList.contains('hw');
  var order = industrial ? ['system', 'light', 'dark', 'industrial'] : ['system', 'light', 'dark'];
  var labels = {
    system: 'Theme: system',
    light: 'Theme: light',
    dark: 'Theme: dark',
    industrial: 'Theme: industrial',
  };

  function read() {
    try {
      var v = window.localStorage.getItem(KEY);
      return order.indexOf(v) >= 0 ? v : 'system';
    } catch {
      return 'system';
    }
  }

  function write(v) {
    try {
      window.localStorage.setItem(KEY, v);
    } catch {
      /* storage blocked: the choice lasts for this page only */
    }
  }

  function apply(v) {
    if (v === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', v);
  }

  var current = read();
  apply(current);

  function ready() {
    var btn = document.querySelector('[data-theme-toggle]');
    if (!btn) return;
    var text = btn.querySelector('[data-theme-label]');
    function render() {
      if (text) text.textContent = labels[current];
      btn.setAttribute('aria-label', labels[current] + '. Change theme');
    }
    btn.hidden = false;
    render();
    btn.addEventListener('click', function () {
      current = order[(order.indexOf(current) + 1) % order.length];
      apply(current);
      write(current);
      render();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
})();
