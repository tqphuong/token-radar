// LaunchScope's page. Everything it shows comes from window.LAUNCH_RADAR, the dataset main.ts
// writes beside this folder from the sealed snapshot: no fetch, no network, no framework.
// Views are addressable for the hand-in's screenshots: ?open=<slug> opens a detail view,
// ?category=<name> and ?watch=1 open filtered boards.
(function () {
  'use strict';
  var D = window.LAUNCH_RADAR;
  if (!D) return;

  var params = new URLSearchParams(location.search);
  var state = {
    q: params.get('q') || '',
    category: params.get('category') || 'all',
    chain: params.get('chain') || 'all',
    sort: params.get('sort') || 'implied',
    watch: params.get('watch') === '1',
    open: params.get('open') || null,
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined) return '<span class="flat">n/a</span>';
    var cls = n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (n > 0 ? '+' : '') + n.toFixed(2) + '%</span>';
  }
  function tracked(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return days + ' days';
  }

  // Header statistics and the model strip: the model's claim, stated where a reader lands.
  $('mast-stats').innerHTML =
    '<div class="stat"><b>' + D.board_size + '</b><span>protocols ranked</span></div>' +
    '<div class="stat"><b>' + D.watchlist_size + '</b><span>on the watchlist</span></div>' +
    '<div class="stat"><b>' + D.early_size + '</b><span>found below the floor</span></div>' +
    '<div class="stat"><b>' + D.market_multiple.toFixed(3) + '&times;</b><span>market peer multiple</span></div>';
  $('model-strip').innerHTML =
    '<b>The model (' + esc(D.model_label) + ').</b> Each category of live, already-trading protocols sets a peer ' +
    'multiple — the median market cap per TVL dollar across ' + D.measured_live + ' measured peers. A protocol that ' +
    'records no token is priced from its own record alone: <span class="formula">implied = TVL &times; peer multiple ' +
    '&times; momentum factor &times; track-record factor &times; reach factor</span>. Nothing is priced from its name.';

  // Filter option lists, drawn from the rows themselves.
  var cats = {}, chains = {};
  D.rows.forEach(function (r) {
    if (r.category) cats[r.category] = 1;
    r.chains.forEach(function (c) { chains[c] = 1; });
  });
  function fillSelect(id, values, allLabel) {
    var sel = $(id);
    sel.innerHTML = '<option value="all">' + allLabel + '</option>' + values.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
    }).join('');
  }
  fillSelect('f-cat', Object.keys(cats).sort(), 'All categories');
  fillSelect('f-chain', Object.keys(chains).sort(), 'All chains');
  $('f-q').value = state.q;
  $('f-cat').value = state.category;
  $('f-chain').value = state.chain;
  $('f-sort').value = state.sort;
  $('f-watch').checked = state.watch;

  function visible() {
    var q = state.q.trim().toLowerCase();
    var rows = D.rows.filter(function (r) {
      if (state.watch && !r.on_watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var key = {
      implied: function (r) { return r.implied_value_usd; },
      tvl: function (r) { return r.tvl_usd; },
      growth: function (r) { return r.change_7d === null ? -1e9 : r.change_7d; },
      age: function (r) { return r.age_days === null ? -1 : r.age_days; },
      multiple: function (r) { return r.model.peer_multiple; },
    }[state.sort];
    rows.sort(function (a, b) { return key(b) - key(a) || a.rank - b.rank; });
    return rows;
  }

  function renderBoard() {
    var rows = visible();
    $('row-count').textContent = rows.length + ' of ' + D.board_size + ' protocols shown';
    $('board-body').innerHTML = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (state.open === r.slug ? ' class="selected"' : '') + '>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + (r.on_watchlist ? '<span class="watch">WATCHLIST</span>' : '') +
        '<br><span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(r.chains.slice(0, 3).join(', ') || '—') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + tracked(r.age_days) + '</td>' +
        '<td class="num">' + r.model.peer_multiple.toFixed(3) + '&times;</td>' +
        '<td class="num implied">' + money(r.implied_value_usd) + '</td></tr>';
    }).join('');
    var trs = $('board-body').querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) {
      trs[i].addEventListener('click', function () { openDetail(this.getAttribute('data-slug'), true); });
    }
  }

  function openDetail(slug, scroll) {
    state.open = slug;
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    var box = $('detail');
    if (!r) { box.hidden = true; renderBoard(); return; }
    var m = r.model;
    box.innerHTML =
      '<button class="close-btn" id="d-close">Close</button>' +
      '<h2>' + esc(r.name) + (r.on_watchlist ? '<span class="watch">WATCHLIST</span>' : '') + '</h2>' +
      '<p class="meta">Rank #' + r.rank + ' of ' + D.board_size + ' &middot; ' + esc(r.category || 'uncategorised') +
      ' &middot; ' + esc(r.chains.join(', ') || 'no chains recorded') + ' &middot; tracked by DefiLlama since ' +
      esc(r.listed_at || 'an unrecorded day') + '. Its record still shows no token: no CoinGecko id, no ticker.</p>' +
      '<div class="detail-grid"><div><h4>How this row was priced</h4>' +
      '<div class="kv"><span>TVL</span><b>' + money(r.tvl_usd) + '</b></div>' +
      '<div class="kv"><span>Peer multiple (' + esc(r.category || 'market') + ')</span><b>' + m.peer_multiple.toFixed(4) + '&times;</b></div>' +
      '<div class="kv"><span>Momentum factor (7d ' + (r.change_7d === null ? 'unreported' : r.change_7d.toFixed(2) + '%') + ')</span><b>' + m.momentum_factor.toFixed(4) + '&times;</b></div>' +
      '<div class="kv"><span>Track-record factor (' + tracked(r.age_days) + ')</span><b>' + m.track_factor.toFixed(4) + '&times;</b></div>' +
      '<div class="kv"><span>Reach factor (' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ')</span><b>' + m.reach_factor.toFixed(4) + '&times;</b></div>' +
      '<div class="kv"><span>Implied value</span><b class="implied">' + money(r.implied_value_usd) + '</b></div></div>' +
      '<div><h4>Farm plan</h4><ol class="plan">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol></div></div>';
    box.hidden = false;
    $('d-close').addEventListener('click', function () { state.open = null; box.hidden = true; renderBoard(); });
    renderBoard();
    if (scroll) box.scrollIntoView({ block: 'start' });
  }

  // The trading strip: live tokens at the market's own prices, never ranked with the board.
  $('trading-body').innerHTML = D.trading.map(function (r) {
    var ratio = r.mcap_usd !== null && r.tvl_usd > 0 ? (r.mcap_usd / r.tvl_usd).toFixed(3) + '&times;' : 'n/a';
    return '<tr class="static"><td><span class="pname">' + esc(r.name) + '</span></td><td>' + esc(r.category || '—') +
      '</td><td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + money(r.mcap_usd) +
      '</td><td class="num">' + ratio + '</td></tr>';
  }).join('');

  // Method: the whole model in words, with the knob values the run actually used.
  var k = D.knobs;
  $('method').innerHTML =
    '<p><b>Peers first.</b> For every category, the page takes the live protocols in it — the ones whose token ' +
    'already trades and whose record carries both a market cap and a TVL — clamps each one\'s cap-per-TVL into ' +
    '[' + k.multiple_min + ', ' + k.multiple_max + '], and takes the median. A category with few live peers is ' +
    'pulled toward the whole market\'s median (' + D.market_multiple.toFixed(3) + '&times;) with a shrinkage weight of ' +
    k.shrink_weight + ', so a thin category cannot shout.</p>' +
    '<p><b>Then the protocol\'s own record.</b> Momentum moves the price by ' + k.momentum_weight + ' of the 7-day TVL ' +
    'change, clamped to [' + k.momentum_floor + '%, +' + k.momentum_cap + '%]. The track-record factor runs from ' +
    k.track_base + ' to ' + (k.track_base + k.track_span).toFixed(2) + ' over ' + k.track_days + ' days tracked while ' +
    'still recording no token — the radar\'s bet is that a launch long deferred by a protocol that keeps growing is ' +
    'worth more, not less. Each extra chain adds ' + (k.reach_per_chain * 100) + '% up to ' + k.reach_max_extra + ' extra chains.</p>' +
    '<p><b>Who is ranked.</b> Every protocol on the snapshot\'s watchlist, plus every other protocol that records no ' +
    'token and is not a wrapped, staked or bridged product of one that already trades: those products are claims on ' +
    'someone else\'s token, not launches of their own. An implied value is this board\'s own claim about what a token ' +
    'would be worth if the protocol\'s record stayed as it is — not a prediction that one will be issued.</p>';
  $('multiples-body').innerHTML = D.categories.map(function (c) {
    return '<tr class="static"><td>' + esc(c.category) + '</td><td class="num">' + c.samples +
      '</td><td class="num">' + (c.raw === null ? 'n/a' : c.raw.toFixed(3) + '&times;') +
      '</td><td class="num">' + c.applied.toFixed(3) + '&times;</td></tr>';
  }).join('');

  $('foot').textContent =
    'Data: ' + D.source + ' (as of ' + D.as_of + '). The board is generated offline from that sealed snapshot; ' +
    'figures are the snapshot\'s own and implied values are the model\'s claims, not market prices.';

  ['f-q', 'f-cat', 'f-chain', 'f-sort', 'f-watch'].forEach(function (id) {
    $(id).addEventListener('input', function () {
      state.q = $('f-q').value;
      state.category = $('f-cat').value;
      state.chain = $('f-chain').value;
      state.sort = $('f-sort').value;
      state.watch = $('f-watch').checked;
      renderBoard();
    });
  });

  renderBoard();
  if (state.open) openDetail(state.open, false);
})();
