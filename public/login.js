(function () {
  var form = document.getElementById('login-form');
  var msg = document.getElementById('msg');
  var btn = document.getElementById('submit');
  var pw = document.getElementById('password');
  var toggle = document.getElementById('toggle-pw');

  toggle.addEventListener('click', function () {
    var show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });

  function showError(text) { msg.textContent = text; msg.hidden = false; }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    msg.hidden = true;
    var username = form.username.value.trim();
    var password = form.password.value;
    if (!username || !password) { showError('Enter your username and password.'); return; }
    btn.disabled = true;
    btn.innerHTML = '<span class="spin" style="border-top-color:#fff"></span> Signing in...';
    fetch('/api/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'GSU' },
      body: JSON.stringify({ username: username, password: password })
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (res.ok) { window.location.replace('/'); return; }
        showError(res.j.error || 'Unable to sign in.');
        form.password.value = ''; form.password.focus();
      })
      .catch(function () { showError('Cannot reach the server. Check your connection and try again.'); })
      .then(function () { btn.disabled = false; btn.textContent = 'Sign in'; });
  });
})();
