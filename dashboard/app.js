// Headless Dev dashboard: private and read-only. Sign-in is a Supabase Auth email link. The data comes only from the
// dashboard-data function (hd-support), which checks the signed-in email against its allowlist. Nothing on this page can
// change anything. Every value is written with textContent, never as HTML.
(function () {
  'use strict';

  var cfg = window.HD_DASHBOARD_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var panels = ['loading', 'setup', 'signin', 'board'];
  function show(id) {
    for (var i = 0; i < panels.length; i++) $(panels[i]).hidden = panels[i] !== id;
    $('sign-out').hidden = id !== 'board';
  }
  function note(id, text, bad) {
    var n = $(id);
    n.textContent = text || '';
    n.hidden = !text;
    n.classList.toggle('bad', !!bad);
  }

  var configured = typeof cfg.supabaseUrl === 'string' && /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(cfg.supabaseUrl)
    && typeof cfg.publishableKey === 'string' && cfg.publishableKey.length > 20 && cfg.publishableKey.indexOf('YOUR-') === -1;
  if (!configured) { show('setup'); return; }
  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    show('setup');
    $('setup').querySelector('p').textContent = "The sign-in code didn't load. Check your connection and reload the page.";
    return;
  }

  var FN_URL = cfg.supabaseUrl + '/functions/v1/dashboard-data';
  var client = window.supabase.createClient(cfg.supabaseUrl, cfg.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
  });

  // ---------------------------------------------------------------- formatting (plain words)

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function money(cents) { return cents === null || cents === undefined ? 'n/a' : usd0.format(Math.round(cents / 100)); }
  function pct(v) { return v === null || v === undefined ? 'no data' : (Math.round(v * 10) / 10) + '%'; }
  function stakePct(v) { return (Math.round(v * 100) / 100) + '%'; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function day(iso) {
    if (!iso) return '';
    var s = String(iso);
    var d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00Z') : new Date(s);
    if (isNaN(d)) return '';
    return d.toLocaleDateString('en-US', /^\d{4}-\d{2}-\d{2}$/.test(s) ? { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' } : { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function days(n) { return n === null || n === undefined ? null : Math.floor(n); }

  var SEVERITY = { p0: 'Urgent', p1: 'High', p2: 'Normal', p3: 'Low' };
  var ISSUE_STAGE = { new: 'New', fix_ready: 'Fix ready', approved: 'Approved', shipped: 'Fix shipped', verified: 'Fixed, checking' };
  var SALES_STAGE = { prospect: 'Prospects', contacted: 'Contacted', replied: 'Replied', proposal: 'Proposal sent', won: 'Won', lost: 'Lost' };
  var CONTRACT_STATUS = { draft: 'Draft', sent: 'Sent', signed: 'Signed by them', countersigned: 'Fully signed', void: 'Cancelled' };
  var SITE_STATUS = { up: 'Up', down: 'Down', unknown: 'No data' };

  // ---------------------------------------------------------------- DOM helpers (textContent only)

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }
  function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]); return parent; }
  function card(title, wide) { var c = el('div', 'dash-card' + (wide ? ' wide' : '')); add(c, el('h2', null, title)); return c; }
  function stat(num, label, bad) { return add(el('div', 'stat' + (bad ? ' bad' : '')), el('div', 'stat-num', num), el('div', 'stat-label', label)); }
  function row(title, side, subs) {
    var li = el('li');
    add(li, add(el('div', 'row-main'), el('span', 'row-title', title), side instanceof Node ? side : side ? el('span', 'row-side', side) : null));
    (subs || []).forEach(function (s) { if (s) add(li, typeof s === 'string' ? el('span', 'row-sub', s) : el('span', 'row-sub' + (s.bad ? ' bad' : ''), s.text)); });
    return li;
  }
  function chip(n, label) { var c = el('span', 'chip-stat'); add(c, el('strong', null, n)); c.appendChild(document.createTextNode(label)); return c; }
  function failed(c) { return add(c, el('p', 'dash-error', "Couldn't load this part. Try Refresh.")); }

  // ---------------------------------------------------------------- sections

  function summary(d) {
    var c = card('At a glance', true);
    var s = el('div', 'stats');
    var sites = d.sites && !d.sites.error ? d.sites : null;
    add(s, stat(sites ? sites.up + ' of ' + sites.total : '?', 'sites up', sites && sites.down > 0));
    add(s, stat(d.support && !d.support.error ? String(d.support.open) : '?', 'open support requests', d.support && !d.support.error && d.support.by_severity && d.support.by_severity.p0 > 0));
    add(s, stat(d.sales && !d.sales.error ? money(d.sales.open.value_cents) : '?', 'open deals value'));
    add(s, stat(d.stakes && !d.stakes.error ? money(d.stakes.totals.vested_value_cents) : '?', 'value of vested stakes'));
    return add(c, s);
  }

  function sitesCard(s) {
    var c = card('Client sites');
    if (!s || s.error) return failed(c);
    if (!s.sites.length) return add(c, el('p', 'dash-empty', 'No sites yet.'));
    add(c, add(el('div', 'chips'), chip(s.up, 'up'), chip(s.down, 'down'), s.unknown ? chip(s.unknown, 'no data') : null));
    var list = el('ul', 'rows');
    s.sites.forEach(function (site) {
      var subs = [site.uptime_24h === null && site.uptime_30d === null ? 'No uptime data yet' : 'Uptime ' + pct(site.uptime_24h) + ' today, ' + pct(site.uptime_30d) + ' over 30 days'];
      (site.open_incidents || []).forEach(function (i) { subs.push({ text: 'Down since ' + when(i.since), bad: true }); });
      var cert = days(site.cert_expires_in_days), dom = days(site.domain_expires_in_days);
      if (cert !== null) subs.push({ text: 'Security certificate expires in ' + plural(cert, 'day'), bad: cert < 14 });
      if (dom !== null) subs.push({ text: 'Domain expires in ' + plural(dom, 'day'), bad: dom < 30 });
      var pill = el('span', 'pill ' + site.status, SITE_STATUS[site.status] || site.status);
      add(list, row(site.name, pill, subs));
    });
    return add(c, list);
  }

  function supportCard(s) {
    var c = card('Support requests');
    if (!s || s.error) return failed(c);
    add(c, add(el('div', 'stats'), stat(String(s.open), 'open', false), stat(String(s.by_severity.p0 || 0), 'urgent', s.by_severity.p0 > 0)));
    if (!s.open) return add(c, el('p', 'dash-empty', 'Nothing open.'));
    add(c, add(el('div', 'chips'), chip(s.by_severity.p0, 'urgent'), chip(s.by_severity.p1, 'high'), chip(s.by_severity.p2, 'normal'), chip(s.by_severity.p3, 'low')));
    add(c, el('h3', null, 'By site'));
    var bySite = el('ul', 'rows');
    s.by_site.forEach(function (b) {
      var parts = [];
      ['p0', 'p1', 'p2', 'p3'].forEach(function (k) { if (b[k]) parts.push(b[k] + ' ' + SEVERITY[k].toLowerCase()); });
      add(bySite, row(b.name, plural(b.total, 'open', 'open'), [parts.join(', ')]));
    });
    add(c, bySite);
    add(c, el('h3', null, 'Newest'));
    var list = el('ul', 'rows');
    s.newest.forEach(function (i) {
      var age = i.age_days === 0 ? 'today' : plural(i.age_days, 'day') + ' old';
      add(list, row(i.title, i.ref, [i.site + ' · ' + (SEVERITY[i.severity] || i.severity) + ' · ' + (ISSUE_STAGE[i.stage] || i.stage) + ' · ' + age]));
    });
    return add(c, list);
  }

  function salesCard(s) {
    var c = card('Sales');
    if (!s || s.error) return failed(c);
    add(c, add(el('div', 'stats'),
      stat(String(s.open.count), 'open deals'),
      stat(money(s.open.value_cents), 'open deals value'),
      stat(String(s.overdue_next_steps), 'overdue next steps', s.overdue_next_steps > 0),
      stat(String(s.contacted_30d), 'leads contacted in the last 30 days')));
    add(c, el('h3', null, 'Pipeline'));
    var list = el('ul', 'rows');
    s.pipeline.forEach(function (p) { add(list, row(SALES_STAGE[p.stage] || p.stage, p.count + ' · ' + money(p.value_cents))); });
    return add(c, list);
  }

  function stakesCard(s) {
    var c = card('Stakes');
    if (!s || s.error) return failed(c);
    if (!s.companies.length) return add(c, el('p', 'dash-empty', 'No stakes yet.'));
    add(c, add(el('div', 'stats'), stat(money(s.totals.vested_value_cents), 'value of vested stakes'), stat(money(s.totals.distributions_cents), 'paid out to date')));
    if (s.totals.without_valuation) add(c, el('p', 'row-sub', plural(s.totals.without_valuation, 'company has', 'companies have') + ' no valuation yet and are not counted in the value.'));
    var list = el('ul', 'rows');
    s.companies.forEach(function (co) {
      var subs = ['Vested ' + stakePct(co.vested_pct) + ' · waiting to vest ' + stakePct(co.pending_pct)];
      if (co.next_milestone) subs.push({ text: 'Next milestone: ' + co.next_milestone.title + (co.next_milestone.due_date ? ', due ' + day(co.next_milestone.due_date) : '') + (co.next_milestone.overdue ? ' (overdue)' : ''), bad: co.next_milestone.overdue });
      else subs.push('No open milestones');
      subs.push(co.latest_valuation ? 'Valued at ' + money(co.latest_valuation.post_money_cents) + ' (' + day(co.latest_valuation.as_of) + ') · vested stake worth ' + money(co.vested_value_cents) : 'No valuation yet');
      subs.push('Paid out to date ' + money(co.distributions_cents));
      add(list, row(co.name, co.status === 'active' ? null : co.status === 'exited' ? 'Exited' : 'Written off', subs));
    });
    return add(c, list);
  }

  function contractsCard(s) {
    var c = card('Contracts');
    if (!s || s.error) return failed(c);
    if (!s.total) return add(c, el('p', 'dash-empty', 'No contracts yet.'));
    var chips = el('div', 'chips');
    Object.keys(CONTRACT_STATUS).forEach(function (k) { if (s.by_status[k]) add(chips, chip(s.by_status[k], CONTRACT_STATUS[k].toLowerCase())); });
    add(c, chips);
    add(c, el('h3', null, 'Most recent'));
    var list = el('ul', 'rows');
    s.recent.forEach(function (a) { add(list, row(a.counterparty, day(a.date), [CONTRACT_STATUS[a.status] || a.status])); });
    return add(c, list);
  }

  function render(d) {
    var cards = $('cards');
    cards.replaceChildren(summary(d), sitesCard(d.sites), supportCard(d.support), salesCard(d.sales), stakesCard(d.stakes), contractsCard(d.contracts));
    $('updated').textContent = 'Last updated ' + when(d.generated_at);
  }

  // ---------------------------------------------------------------- data and session

  var session = null;
  var loadedAt = 0;
  var loading = false;
  // Bumped whenever the signed-in account changes or signs out. A request started for an earlier account checks it before it
  // touches the page, so its answer (data, 401 or 403) can never land on another account's board.
  var epoch = 0;

  function userId(s) { return (s && s.user && s.user.id) || null; }
  function clearBoard() { $('cards').replaceChildren(); $('updated').textContent = ''; note('board-msg', ''); loadedAt = 0; }
  // A different account (or none): drop everything shown and orphan any request still in flight.
  function resetForNewAccount() {
    epoch++;
    loading = false;
    $('refresh').disabled = false;
    clearBoard();
  }

  function getData(token) {
    return fetch(FN_URL, { method: 'GET', cache: 'no-store', headers: { authorization: 'Bearer ' + token, apikey: cfg.publishableKey } });
  }

  // The freshest token: getSession() refreshes an expired one first (a phone tab reopened after an hour).
  function freshToken() {
    return client.auth.getSession().then(function (r) { var s = r && r.data && r.data.session; return s ? s.access_token : null; });
  }

  function load() {
    if (!session || loading) return;
    var mine = epoch;
    var stale = function () { return mine !== epoch; };
    loading = true;
    $('refresh').disabled = true;
    note('board-msg', '');
    freshToken()
      .then(function (token) { if (stale()) return null; return getData(token || session.access_token); })
      .then(function (res) {
        if (!res || stale() || res.status !== 401) return res;
        // One retry with a refreshed token before giving up on the session.
        return client.auth.refreshSession().then(function (r) {
          var s = r && r.data && r.data.session;
          return s ? getData(s.access_token) : res;
        }, function () { return res; });
      })
      .then(function (res) {
        if (!res || stale()) return null;
        if (res.status === 401) {
          // Clear the board now rather than waiting for the SIGNED_OUT event, and end only this browser's session: a failed
          // dashboard request must not sign Tyler out on his other devices.
          resetForNewAccount();
          session = null;
          show('signin');
          note('signin-msg', 'Please sign in again.');
          return client.auth.signOut({ scope: 'local' }).then(function () { return null; }, function () { return null; });
        }
        if (res.status === 403) { clearBoard(); note('board-msg', "This account can't see the dashboard. Sign out and use the right email.", true); return null; }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (d) { if (d && !stale()) { render(d); loadedAt = Date.now(); } })
      .catch(function () { if (!stale()) note('board-msg', "Couldn't reach the dashboard data. Check your connection and tap Refresh.", true); })
      .then(function () { if (!stale()) { loading = false; $('refresh').disabled = false; } });
  }

  function setSession(s) {
    var changed = userId(s) !== userId(session) || !s;
    session = s;
    if (changed) resetForNewAccount();
    if (!s) { show('signin'); return; }
    show('board');
    if (!loadedAt) load();
  }

  // A link that expired or was already used comes back with an error in the URL.
  var hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('error') || hash.get('error_description')) {
    note('signin-msg', 'That sign-in link expired or was already used. Ask for a new one.', true);
    history.replaceState(null, '', location.pathname);
  }

  client.auth.onAuthStateChange(function (event, s) {
    if (event === 'TOKEN_REFRESHED' && s && userId(s) === userId(session)) { session = s; return; }
    setTimeout(function () { setSession(s); }, 0);
    if (location.hash.indexOf('access_token') !== -1) history.replaceState(null, '', location.pathname);
  });
  client.auth.getSession().then(function (r) { setSession(r && r.data ? r.data.session : null); }, function () { setSession(null); });

  $('signin-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var email = $('email').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { note('signin-msg', 'Enter a valid email.', true); return; }
    var btn = $('signin-btn');
    btn.disabled = true;
    client.auth.signInWithOtp({ email: email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } })
      .then(function (r) {
        var err = r && r.error;
        var status = err ? Number(err.status) || 0 : 200;
        if (err && status === 429) note('signin-msg', 'Too many links asked for. Wait a few minutes and try again.', true);
        // No answer (offline: status 0) or a server failure (5xx): nothing was sent, so say so.
        else if (err && (status === 0 || status >= 500 || err.name === 'AuthRetryableFetchError')) note('signin-msg', "Couldn't send the link. Check your connection and try again.", true);
        // Any other answer, including the 4xx for an email with no account: the same words, so the form never says who can sign in.
        else note('signin-msg', 'If that email can sign in, a link is on its way. Open it on this device.');
      }, function () { note('signin-msg', "Couldn't send the link. Check your connection and try again.", true); })
      .then(function () { btn.disabled = false; });
  });

  var signOutFailed = function () { note('board-msg', "Couldn't sign out. You're still signed in. Check your connection and try again.", true); };
  $('sign-out').addEventListener('click', function () {
    client.auth.signOut().then(function (r) {
      if (r && r.error) { signOutFailed(); return; }
      setSession(null); // clear now; the SIGNED_OUT event that follows finds nothing left to clear
      note('signin-msg', 'Signed out.');
    }, signOutFailed);
  });
  $('refresh').addEventListener('click', load);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && session && Date.now() - loadedAt > 5 * 60 * 1000) load();
  });
})();
