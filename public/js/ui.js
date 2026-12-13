// [SECTION 9] UI SCREENS, TOUCH INPUTS & FIXED-TIMESTEP SIMULATION LOOP
// Purpose: Manages player turn buffering, the 10Hz step() orchestrator,
// matchmaking launch (launchMatch / initArenaWithGhosts), and all 5 modal
// screens (Lobby, Auth, Leaderboards, Ghost Roster, and End-of-Round Summary).
// ============================================================================

/**
 * Enqueues a cardinal turn direction 'nd' into the 2-slot input buffer 'q'.
 * Deduplicates consecutive identical directions so a single swipe never wastes
 * both buffer slots.
 */
function turn(nd){
  var lastD = q.length ? q[q.length - 1] : (player ? player.d : 0);
  if (nd === lastD) return;
  if (q.length < 2){
    q.push(nd);
    // [DEV-LOG START]
    if (player && player.alive){
      dlog('[INPUT] turn->' + nd + ' at (' + player.x + ',' + player.y + ') trail=' + player.trail.length);
    }
    // [DEV-LOG END]
  }
}

/**
 * Pops the next buffered player turn, records the action in the behavioral
 * cloning model (learn + tripTrack + track) BEFORE updating p.d so the
 * context keys reflect the exact state in which the player made the decision.
 */
function playerDecide(p){
  var nd = q.length ? q.shift() : -1, turned = nd >= 0 && nd !== p.d, rel = turned ? (nd - p.d + 4) % 4 : 0;
  learn(p, rel);
  tripTrack(p, rel);
  if (turned){ p.d = nd; p.since = 0; }
  p.since++;
  track(p);
  p.lastReason = (owner[p.y * W + p.x] === p.id) ? 'home' : 'out(' + p.trail.length + ')';
}

function updateHud(){
  var list = ents.slice().sort(function(a, b){ return b.pct - a.pct; }), h = '';
  for (var i = 0; i < list.length; i++){
    var e = list[i];
    h += '<span class="chip' + (e.isPlayer ? ' me' : '') + '" style="border-color:' + e.color + (e.alive ? '' : ';opacity:.45') + '">' +
         esc(e.name) + ' ' + (e.pct >= 10 ? e.pct.toFixed(0) : e.pct.toFixed(1)) + '%</span>';
  }
  chipsEl.innerHTML = h;
  var lost = Math.min(LIVES, player.deaths);
  timeEl.textContent = '♥'.repeat(LIVES - lost) + '♡'.repeat(lost);
}

function rivalsOut(){
  for (var i = 1; i < ents.length; i++) if (ents[i].alive) return false;
  return true;
}

function roomLeft(){
  return findSpots(player, 4, 0).length > 0;
}

/**
 * Advances the simulation by 1 deterministic logic tick (100ms):
 *   1. Handles respawns for dead entities whose 30-tick timer expired.
 *   2. Collects movement decisions (playerDecide / ghostDecide) for all living entities.
 *   3. Resolves head-on collisions, commits pending trails, moves heads, and updates territory %.
 *   4. Checks round termination conditions (lives, noroom, or won).
 */
function step(){
  tick++;
  lastLoopCloser = null;
  var i, e;
  for (i = 0; i < ents.length; i++){
    e = ents[i];
    if (!e.alive){
      if (tick >= e.respawn && (!e.isPlayer || e.deaths < LIVES)){
        if (spawn(e)){
          e.si = 0; e.sc = 0;
          if (e.isPlayer){ q = []; e.since = 0; }
        } else {
          e.respawn = tick + 5; e.wait += 5;
          // [DEV-LOG START]
          if (e.wait === 15) dlog('[SPAWN-FAIL] ' + e.name + ' waiting for free room (' + e.wait + ' ticks)');
          // [DEV-LOG END]
          if (e.isPlayer && e.wait >= 30) endRound('noroom');
        }
      }
      continue;
    }
    if (e.isPlayer) playerDecide(e); else ghostDecide(e);
  }
  if (!running) return;
  resolveHeadOn();
  commit();
  for (i = 0; i < ents.length; i++) move(ents[i]);
  recount();
  updateMini();
  if (tick % 3 === 0) updateHud();

  // [DEV-LOG START] Periodic 5-second full-arena state snapshot
  if (tick % 50 === 0){
    var snap = ents.map(function(en){
      var isOut = en.alive && owner[en.y * W + en.x] !== en.id ? 1 : 0;
      return en.name + ':' + (en.alive ? (en.pct.toFixed(1) + '%@(' + en.x + ',' + en.y + ')d=' + en.d + ',out=' + isOut + ',t=' + en.trail.length + ',idle=' + en.idle + ',r=' + en.lastReason) : 'DEAD');
    }).join(' | ');
    dlog('[SNAP] ' + snap);
  }
  // [DEV-LOG END]

  if (!player.alive && player.deaths >= LIVES) endRound('lives');
  else if (player.alive && tick % 5 === 0 && rivalsOut() && !roomLeft()) endRound('won');
}

/**
 * requestAnimationFrame driver with fixed-timestep accumulator (acc >= TICK_MS)
 * and a 500ms frame-delta clamp to prevent spiral-of-death catchup after tab switches.
 */
function frame(t){
  if (!running) return;
  if (!last) last = t;
  acc += t - last; last = t;
  if (acc > 500) acc = 500;
  while (acc >= TICK_MS && running){ acc -= TICK_MS; step(); }
  draw(running ? acc / TICK_MS : 1);
  if (running) requestAnimationFrame(frame);
}

function showCard(html){ card.innerHTML = html; ov.style.display = 'flex'; }

/**
 * Fetches hydrated opponent ghosts from '/api/match' (or local storage if guest
 * in 'mine' mode) and transitions into initArenaWithGhosts.
 */
function launchMatch(opts){
  opts = opts || {};
  var mode = opts.mode || gameMode;
  var targetName = opts.targetName || friendQuery;
  var ghostId = opts.ghostId || challengeGhostId;
  lastMatchConfig = { mode: mode, targetName: targetName, ghostId: ghostId };

  var playBtn = document.getElementById('go');
  if (playBtn){ playBtn.disabled = true; playBtn.textContent = 'Finding Ghosts...'; }

  var fetchPromise;
  if (mode === 'mine' && !currentUser){
    var localPicks = pickLocalGhosts(loadLocalRuns()).map(function(r){
      var mt = r.t90 ? Math.max(10, Math.min(70, Math.round(r.t90 * 1.25 + 4))) : 22;
      var cautVal = r.caut != null ? r.caut : 0.4;
      var aggrVal = r.aggr != null ? r.aggr : 0.4;
      var awVal = r.awareness != null ? r.awareness : 0.5;
      return {
        dbId: 0, ownerName: 'Me', slotNum: r.id, badge: '👻 Local', elo: 1000,
        model: r.model || null, trips: r.trips || null, script: r.script || null,
        maxTrail: mt,
        earlyMaxTrail: r.earlyMaxTrail != null ? r.earlyMaxTrail : Math.min(mt, 26),
        lateMaxTrail: r.lateMaxTrail != null ? r.lateMaxTrail : mt,
        maxHuntTrail: r.maxHuntTrail != null ? r.maxHuntTrail : Math.max(4, Math.round((1 - cautVal) * mt * 0.8 + aggrVal * 6)),
        maxHomeIdle: Math.min(20, r.maxHomeIdle != null ? r.maxHomeIdle : Math.max(5, Math.round(18 - aggrVal * 10 - awVal * 6))),
        caut: cautVal,
        lateCaut: r.lateCaut != null ? r.lateCaut : cautVal,
        aggr: aggrVal,
        wallPref: r.wallPref != null ? r.wallPref : 0.35,
        stealPref: r.stealPref != null ? r.stealPref : 0.3,
        spinBias: r.spinBias != null ? r.spinBias : 0,
        defendPref: r.defendPref != null ? r.defendPref : 0.5,
        uturnRate: r.uturnRate != null ? r.uturnRate : 0.03,
        awareness: awVal
      };
    });
    fetchPromise = Promise.resolve({ ok: true, ghosts: localPicks });
  } else {
    fetchPromise = apiFetch('/api/match', {
      method: 'POST',
      body: { mode: mode, targetName: targetName, ghostId: ghostId }
    }).catch(function(){
      return { ok: true, ghosts: [] };
    });
  }

  fetchPromise.then(function(res){
    if (!res || !res.ok){
      alert(res && res.error ? res.error : 'Could not start match');
      showStart();
      return;
    }
    initArenaWithGhosts(res.ghosts || []);
  });
}

/**
 * Resets grid buffers and populates the arena with the human player (ents[0])
 * plus up to 4 hydrated cloud ghosts.
 * FIX RATIONALE [RULE-04]: Local# localStorage backfill is strictly gated behind
 * 'if (!currentUser)' so authenticated accounts never face stale local browser ghosts.
 */
function initArenaWithGhosts(cloudGhosts){
  owner = new Uint8Array(N); trail = new Uint8Array(N);
  ents = []; tick = 0; q = []; tripSum = 0; tripN = 0; trips = []; toast.until = 0;

  // [DEV-LOG START] Reset match log at round start
  devLogs = [];
  // [DEV-LOG END]

  var myName = currentUser ? currentUser.username : 'You';
  player = mk(1, myName, true);
  player.model = {};
  player.elo = currentUser ? currentUser.elo : 1000;
  ents.push(player);

  var id = 2, g;
  cloudGhosts.slice(0, 4).forEach(function(r){
    var label = (r.ownerName || 'Ghost') + '#' + (r.slotNum || (id - 1));
    g = mk(id, label, false);
    g.dbId = r.dbId || 0;
    g.badge = r.badge || '';
    g.elo = r.elo || 1000;
    g.model = r.model || null;
    g.trips = r.trips && r.trips.length >= 3 ? r.trips : null;
    g.script = g.model ? null : (r.script && r.script.length >= 3 ? r.script : genDefault());
    g.maxTrail = r.maxTrail || 22;
    g.earlyMaxTrail = r.earlyMaxTrail != null ? r.earlyMaxTrail : Math.min(g.maxTrail, 26);
    g.lateMaxTrail = r.lateMaxTrail != null ? r.lateMaxTrail : g.maxTrail;
    g.caut = r.caut != null ? r.caut : 0.4;
    g.lateCaut = r.lateCaut != null ? r.lateCaut : g.caut;
    g.aggr = r.aggr != null ? r.aggr : 0.4;
    g.awareness = r.awareness != null ? r.awareness : Math.min(0.95, (g.aggr + g.caut) * 0.6);
    g.maxHuntTrail = r.maxHuntTrail != null ? r.maxHuntTrail : Math.max(4, Math.round((1 - g.caut) * g.maxTrail * 0.8 + g.aggr * 6));
    g.maxHomeIdle = Math.min(20, r.maxHomeIdle != null ? r.maxHomeIdle : Math.max(5, Math.round(18 - g.aggr * 10 - g.awareness * 6)));
    g.wallPref = r.wallPref != null ? r.wallPref : 0.35;
    g.stealPref = r.stealPref != null ? r.stealPref : 0.3;
    g.spinBias = r.spinBias != null ? r.spinBias : 0;
    g.defendPref = r.defendPref != null ? r.defendPref : 0.5;
    g.uturnRate = r.uturnRate != null ? r.uturnRate : 0.03;
    ents.push(g);
    id++;
  });

  if (!currentUser && ents.length < 5){
    var localFallbacks = pickLocalGhosts(loadLocalRuns());
    for (var lf = 0; lf < localFallbacks.length && ents.length < 5; lf++){
      var lr = localFallbacks[lf];
      g = mk(id, 'Local#' + lr.id, false);
      g.model = lr.model || null;
      g.trips = lr.trips && lr.trips.length >= 3 ? lr.trips : null;
      g.script = g.model ? null : genDefault();
      g.maxTrail = 20; g.earlyMaxTrail = lr.earlyMaxTrail || 20; g.lateMaxTrail = lr.lateMaxTrail || 24;
      g.aggr = lr.aggr || 0.4; g.caut = lr.caut || 0.4;
      g.lateCaut = lr.lateCaut != null ? lr.lateCaut : g.caut;
      g.awareness = lr.awareness != null ? lr.awareness : 0.5;
      g.maxHuntTrail = lr.maxHuntTrail != null ? lr.maxHuntTrail : Math.max(4, Math.round((1 - g.caut) * g.maxTrail * 0.8 + g.aggr * 6));
      g.maxHomeIdle = Math.min(20, lr.maxHomeIdle != null ? lr.maxHomeIdle : Math.max(5, Math.round(18 - g.aggr * 10 - g.awareness * 6)));
      g.wallPref = lr.wallPref != null ? lr.wallPref : 0.35;
      g.stealPref = lr.stealPref != null ? lr.stealPref : 0.3;
      g.spinBias = lr.spinBias != null ? lr.spinBias : 0;
      g.defendPref = lr.defendPref != null ? lr.defendPref : 0.5;
      g.uturnRate = lr.uturnRate != null ? lr.uturnRate : 0.03;
      ents.push(g); id++;
    }
  }

  while (ents.length < 5){
    g = mk(id, 'BOT-' + (id - 1), false);
    g.script = genDefault(); g.maxTrail = 16 + rnd(12); g.earlyMaxTrail = g.maxTrail; g.lateMaxTrail = g.maxTrail + 6;
    g.aggr = 0.3 + Math.random() * 0.4; g.awareness = 0.4;
    g.maxHuntTrail = Math.max(4, Math.round((1 - g.caut) * g.maxTrail * 0.8 + g.aggr * 6));
    g.maxHomeIdle = Math.max(5, Math.round(18 - g.aggr * 10 - g.awareness * 6));
    ents.push(g); id++;
  }

  for (var i = 0; i < ents.length; i++) spawn(ents[i], true);

  // [DEV-LOG START] Log initial roster & DNA configuration
  dlog('[START] user=' + myName + ' loggedIn=' + (currentUser ? 1 : 0) + ' mode=' + (lastMatchConfig ? lastMatchConfig.mode : gameMode));
  for (var di = 0; di < ents.length; di++){
    var de = ents[di];
    dlog('[ENT] ' + de.name + ' pos=(' + de.x + ',' + de.y + ') d=' + de.d + ' badge=' + de.badge +
         ' model=' + (de.model ? Object.keys(de.model).length : 0) + ' trips=' + (de.trips ? de.trips.length : 0) +
         ' aggr=' + de.aggr + ' caut=' + de.caut + ' lateCaut=' + de.lateCaut + ' aw=' + de.awareness +
         ' wall=' + de.wallPref + ' steal=' + de.stealPref + ' spin=' + de.spinBias + ' def=' + de.defendPref +
         ' maxTrail=' + de.earlyMaxTrail + '/' + de.lateMaxTrail + ' huntT=' + de.maxHuntTrail + ' idleT=' + de.maxHomeIdle);
  }
  // [DEV-LOG END]

  recount(); updateMini(); updateHud();
  ov.style.display = 'none';
  running = true; last = 0; acc = 0;
  resize();
  requestAnimationFrame(frame);
}

// --- Screen 1: Main Start Lobby ---
function showStart(){
  // Reset temporary leaderboard revenge mode back to standard ranked mode on lobby return
  if (gameMode === 'ghost') gameMode = 'others';
  var accountBar = '';
  if (currentUser){
    accountBar = '<div class="bar">' +
      '<div><b>👤 ' + esc(currentUser.username) + '</b> &middot; <span class="pos">' + currentUser.elo + ' ELO</span></div>' +
      '<button id="logoutBtn" class="sm">Logout</button>' +
    '</div>';
  } else {
    accountBar = '<div class="bar">' +
      '<div class="muted">Playing as <b>Guest</b></div>' +
      '<button id="authOpenBtn" class="sm">Login / Register</button>' +
    '</div>';
  }

  var reportHtml = '';
  if (offlineReport){
    var deltaClass = offlineReport.netElo >= 0 ? 'pos' : 'neg';
    var deltaSign = offlineReport.netElo >= 0 ? '+' : '';
    var logLines = offlineReport.logs.map(function(l){
      var dStr = (l.elo_delta >= 0 ? '+' : '') + l.elo_delta;
      return '<div>&bull; <b>' + esc(l.ghost_label) + '</b> vs ' + esc(l.challenger_name) +
             ' (' + l.ghost_kills + ' kills, ' + dStr + ' ELO)</div>';
    }).join('');
    reportHtml = '<div class="report">' +
      '<div style="display:flex;justify-content:space-between;align-items:center">' +
        '<b>📬 While You Were Away</b>' +
        '<button id="dismissRep" class="sm">OK</button>' +
      '</div>' +
      '<div>Your ghosts fought <b>' + offlineReport.battles + '</b> battles, scored <b>' + offlineReport.kills +
      '</b> kills (<span class="' + deltaClass + '">' + deltaSign + offlineReport.netElo + ' ELO</span>)</div>' +
      '<div class="muted" style="margin-top:4px">' + logLines + '</div>' +
    '</div>';
  }

  var friendInputHtml = gameMode === 'friend'
    ? '<input id="friendInput" placeholder="Enter friend username..." value="' + esc(friendQuery) + '">'
    : '';

  var ghostCountLabel = currentUser ? (myCloudGhosts.length + '/5') : (loadLocalRuns().runs.length);

  showCard(
    accountBar +
    '<h1>&#128123; Ghost.io</h1>' +
    '<div class="muted">Swipe to claim territory &middot; Cut trails &middot; Fight real players&apos; ghosts</div>' +
    reportHtml +
    '<div class="modes">' +
      '<button id="mOthers" class="mbtn' + (gameMode === 'others' ? ' on' : '') + '">🌍 Vs Others</button>' +
      '<button id="mMine" class="mbtn' + (gameMode === 'mine' ? ' on' : '') + '">👻 My Ghosts</button>' +
      '<button id="mFriend" class="mbtn' + (gameMode === 'friend' ? ' on' : '') + '">🎯 Friend</button>' +
    '</div>' +
    friendInputHtml +
    '<button id="go" style="width:100%">Play (' + (gameMode === 'others' ? 'Ranked' : gameMode === 'friend' ? 'Challenge' : 'Practice') + ')</button>' +
    '<div style="margin-top:8px">' +
      '<button id="lbBtn" class="alt">🏆 Leaderboards</button>' +
      '<button id="rosterBtn" class="alt">🧬 My Ghosts (' + ghostCountLabel + ')</button>' +
    '</div>'
  );

  if (document.getElementById('logoutBtn')){
    document.getElementById('logoutBtn').onclick = function(){
      setToken(''); currentUser = null; myCloudGhosts = []; offlineReport = null; showStart();
    };
  }
  if (document.getElementById('authOpenBtn')){
    document.getElementById('authOpenBtn').onclick = function(){ showAuth('login'); };
  }
  if (document.getElementById('dismissRep')){
    document.getElementById('dismissRep').onclick = function(){ offlineReport = null; showStart(); };
  }

  document.getElementById('mOthers').onclick = function(){ gameMode = 'others'; showStart(); };
  document.getElementById('mMine').onclick = function(){ gameMode = 'mine'; showStart(); };
  document.getElementById('mFriend').onclick = function(){ gameMode = 'friend'; showStart(); };

  var fi = document.getElementById('friendInput');
  if (fi) fi.oninput = function(){ friendQuery = fi.value; };

  document.getElementById('go').onclick = function(){
    if (fi) friendQuery = fi.value.trim();
    launchMatch({ mode: gameMode, targetName: friendQuery });
  };
  document.getElementById('lbBtn').onclick = showLeaderboards;
  document.getElementById('rosterBtn').onclick = showRoster;
}

// --- Screen 2: Login & Registration ---
function showAuth(tab){
  tab = tab || 'login';
  showCard(
    '<h2>' + (tab === 'login' ? 'Login to Account' : 'Create Account') + '</h2>' +
    '<div class="muted">Save your ghosts online, earn ELO, and play from any phone.</div>' +
    '<input id="uIn" placeholder="Username (3-14 chars)" maxlength="14">' +
    '<input id="pIn" type="password" placeholder="Password (min 4 chars)" maxlength="64">' +
    '<div id="authErr" class="neg" style="min-height:18px;font-size:12px"></div>' +
    '<button id="subAuth" style="width:100%">' + (tab === 'login' ? 'Login' : 'Create Account') + '</button>' +
    '<div style="margin-top:8px">' +
      '<button id="swAuth" class="alt">' + (tab === 'login' ? 'Need an account? Register' : 'Already have an account? Login') + '</button>' +
      '<button id="backAuth" class="alt">Back</button>' +
    '</div>'
  );

  document.getElementById('swAuth').onclick = function(){ showAuth(tab === 'login' ? 'register' : 'login'); };
  document.getElementById('backAuth').onclick = showStart;
  document.getElementById('subAuth').onclick = function(){
    var u = document.getElementById('uIn').value.trim();
    var p = document.getElementById('pIn').value;
    var errEl = document.getElementById('authErr');
    var btn = document.getElementById('subAuth');
    btn.disabled = true; errEl.textContent = '';

    apiFetch('/api/auth', { method: 'POST', body: { mode: tab, username: u, password: p } })
      .then(function(res){
        btn.disabled = false;
        if (!res || !res.ok){
          errEl.textContent = (res && res.error) ? res.error : 'Authentication failed';
          return;
        }
        setToken(res.token);
        currentUser = res.user;
        refreshSession().then(showStart);
      })
      .catch(function(){
        btn.disabled = false;
        errEl.textContent = 'Network error. Check your connection.';
      });
  };
}

// --- Screen 3: Global Leaderboards (Top Players & Top Ghosts + Direct Challenge Button) ---
function showLeaderboards(){
  showCard('<h2>🏆 Leaderboards</h2><div class="muted">Loading rankings...</div>');
  apiFetch('/api/leaderboards').then(function(res){
    if (!res || !res.ok){
      showCard('<h2>🏆 Leaderboards</h2><div class="neg">Failed to load rankings.</div><button id="bk">Back</button>');
      document.getElementById('bk').onclick = showStart;
      return;
    }
    var activeTab = 'ghosts';
    function renderTab(){
      var tableHtml = '';
      if (activeTab === 'players'){
        var pRows = res.players.map(function(p, idx){
          return '<tr><td><b>#' + (idx + 1) + '</b> ' + esc(p.username) + '</td><td>' + p.peak.toFixed(1) + '%</td><td><b>' + p.elo + '</b></td></tr>';
        }).join('') || '<tr><td colspan="3" class="muted">No players yet</td></tr>';
        tableHtml = '<table><tr><th>Player</th><th>Peak</th><th>ELO</th></tr>' + pRows + '</table>';
      } else {
        var gRows = res.ghosts.map(function(g, idx){
          var isMine = currentUser && g.user_id === currentUser.id;
          var btn = isMine ? '<span class="muted">Yours</span>' : '<button class="sm fightBtn" data-gid="' + g.id + '">⚔️ Fight</button>';
          return '<tr>' +
            '<td><b>#' + (idx + 1) + '</b> ' + esc(g.owner_name + '#' + g.slot_num) + '<div class="muted">' + esc(g.badge) + ' &middot; ' + g.kills + ' kills</div></td>' +
            '<td><b>' + g.elo + '</b><div class="muted">' + g.peak.toFixed(0) + '%</div></td>' +
            '<td>' + btn + '</td>' +
          '</tr>';
        }).join('') || '<tr><td colspan="3" class="muted">No ghosts ranked yet</td></tr>';
        tableHtml = '<table><tr><th>Ghost</th><th>ELO</th><th>Action</th></tr>' + gRows + '</table>';
      }

      showCard(
        '<h2>🏆 Global Rankings</h2>' +
        '<div class="tabs">' +
          '<button id="tabG" class="mbtn' + (activeTab === 'ghosts' ? ' on' : '') + '">👻 Top Ghosts</button>' +
          '<button id="tabP" class="mbtn' + (activeTab === 'players' ? ' on' : '') + '">👤 Top Players</button>' +
        '</div>' +
        tableHtml +
        '<button id="bkLb" class="alt">Back</button>'
      );

      document.getElementById('tabG').onclick = function(){ activeTab = 'ghosts'; renderTab(); };
      document.getElementById('tabP').onclick = function(){ activeTab = 'players'; renderTab(); };
      document.getElementById('bkLb').onclick = showStart;

      var fBtns = card.querySelectorAll('.fightBtn');
      for (var i = 0; i < fBtns.length; i++){
        fBtns[i].onclick = function(){
          var gid = Number(this.getAttribute('data-gid'));
          challengeGhostId = gid;
          launchMatch({ mode: 'ghost', ghostId: gid });
        };
      }
    }
    renderTab();
  }).catch(function(){
    showCard('<h2>🏆 Leaderboards</h2><div class="neg">Offline — cannot fetch rankings.</div><button id="bk">Back</button>');
    document.getElementById('bk').onclick = showStart;
  });
}

// --- Screen 4: Player's Ghost Roster Management (Lock / Delete) ---
function showRoster(){
  if (!currentUser){
    showCard(
      '<h2>🧬 My Ghosts</h2>' +
      '<div class="muted">You are playing as a Guest. Create a free account to manage up to 5 cloud ghosts, lock your best ones, and earn ELO while offline!</div>' +
      '<button id="regNow">Login / Register</button>' +
      '<button id="bkRos" class="alt">Back</button>'
    );
    document.getElementById('regNow').onclick = function(){ showAuth('register'); };
    document.getElementById('bkRos').onclick = showStart;
    return;
  }

  var rows = myCloudGhosts.map(function(g){
    return '<tr>' +
      '<td><b>' + esc(currentUser.username + '#' + g.slot_num) + '</b><div class="muted">' + esc(g.badge) + ' &middot; ' + g.peak.toFixed(1) + '%</div></td>' +
      '<td><b>' + g.elo + '</b><div class="muted">' + g.kills + 'K / ' + g.matches + 'M</div></td>' +
      '<td>' +
        '<button class="sm lockBtn" data-id="' + g.id + '">' + (g.locked ? '🔒' : '🔓') + '</button>' +
        '<button class="sm danger delBtn" data-id="' + g.id + '">🗑️</button>' +
      '</td>' +
    '</tr>';
  }).join('') || '<tr><td colspan="3" class="muted">No saved ghosts yet. Play a round to clone your first ghost!</td></tr>';

  showCard(
    '<h2>🧬 My Ghosts (' + myCloudGhosts.length + '/5)</h2>' +
    '<div class="muted">Locked (🔒) ghosts are protected from being overwritten by new runs.</div>' +
    '<table><tr><th>Ghost</th><th>ELO</th><th>Manage</th></tr>' + rows + '</table>' +
    '<button id="bkRos" class="alt">Back</button>'
  );

  document.getElementById('bkRos').onclick = showStart;

  var lBtns = card.querySelectorAll('.lockBtn');
  for (var i = 0; i < lBtns.length; i++){
    lBtns[i].onclick = function(){
      var id = Number(this.getAttribute('data-id'));
      apiFetch('/api/ghosts/manage', { method: 'POST', body: { action: 'toggle_lock', ghostId: id } })
        .then(function(){ return refreshSession(); })
        .then(showRoster);
    };
  }

  var dBtns = card.querySelectorAll('.delBtn');
  for (var j = 0; j < dBtns.length; j++){
    dBtns[j].onclick = function(){
      var id = Number(this.getAttribute('data-id'));
      apiFetch('/api/ghosts/manage', { method: 'POST', body: { action: 'delete', ghostId: id } })
        .then(function(){ return refreshSession(); })
        .then(showRoster);
    };
  }
}

// --- Screen 5: End of Round, Style DNA Summary & Cloud Sync ---
// [RULE-07] & [RULE-08] & [RULE-10] & [RULE-11]: Extracts Style DNA strictly from this
// single round's telemetry with zero upward bias so every player type produces an authentic mirror.
function endRound(reason){
  if (!running) return;
  running = false;
  draw(1); updateHud();

  // Compute Style DNA ratios + early/late trail limits + tactical awareness from this single round
  // FIX RATIONALE [RULE-10] & [RULE-11]: Uses 80th percentile of 'huntTrails' and 75th percentile
  // of 'idleDurations' so single-round outliers (e.g., retreating past a rival with a 55-tile trail
  // or crossing 70% land once at the end of a match) do not inflate 'maxHuntTrail' or 'maxHomeIdle'.
  var tl = trips.slice().sort(function(a, b){ return a - b; });
  var cs = player.chT + player.chA;
  var aggr = cs >= 6 ? Math.max(0.05, Math.min(0.92, (player.chT / cs - 0.30) / 0.50)) : Math.min(0.85, 0.15 + player.kills * 0.15);
  var fs = player.fT + player.fA;
  var caut = fs >= 4 ? Math.max(0.05, Math.min(0.95, (player.fT / fs - 0.35) / 0.50)) : (player.maxObservedTrail > 36 ? 0.15 : 0.35);
  var lateFs = player.lateFT + player.lateFA;
  var lateCaut = lateFs >= 3 ? Math.max(0.05, Math.min(0.96, (player.lateFT / lateFs - 0.35) / 0.50)) : caut;
  var awareness = (fs + cs >= 6)
    ? Math.max(0.10, Math.min(0.96, ((player.fT + player.chT) / (fs + cs) - 0.25) / 0.55))
    : Math.max(0.15, Math.min(0.85, 0.25 + player.kills * 0.10 - player.deaths * 0.06));
  var closedP90 = tl.length ? tl[Math.floor((tl.length - 1) * 0.9)] : 0;
  var rawTrailRef = tl.length ? Math.max(closedP90, Math.round(player.maxObservedTrail * 0.85)) : Math.max(12, player.maxObservedTrail);
  var maxTrailEst = Math.max(10, Math.min(72, Math.round(rawTrailRef * 1.15 + 3)));

  var earlyRef = player.earlyObservedTrail > 0 ? player.earlyObservedTrail : Math.min(rawTrailRef, 22);
  var lateRef = player.lateObservedTrail > 0 ? player.lateObservedTrail : rawTrailRef;
  var earlyMaxTrailEst = Math.max(10, Math.min(60, Math.round(earlyRef * 1.12 + 2)));
  var lateMaxTrailEst = Math.max(earlyMaxTrailEst, Math.min(72, Math.round(lateRef * 1.15 + 3)));

  var htSorted = player.huntTrails.slice().sort(function(a, b){ return a - b; });
  var htP80 = htSorted.length ? htSorted[Math.floor((htSorted.length - 1) * 0.8)] : 4;
  var maxHuntTrailEst = Math.max(3, Math.min(60, Math.round(htP80 + 2)));

  var idSorted = player.idleDurations.slice().sort(function(a, b){ return a - b; });
  var idP75 = idSorted.length ? idSorted[Math.floor((idSorted.length - 1) * 0.75)] : 6;
  var maxHomeIdleEst = Math.max(4, Math.min(20, Math.round(idP75 + 2)));

  var wallPref = player.totalTicks > 0 ? Math.round((player.wallTicks / player.totalTicks) * 100) / 100 : 0.35;
  var expTotal = player.stealSteps + player.neutralSteps;
  var stealPref = expTotal >= 10 ? Math.round((player.stealSteps / expTotal) * 100) / 100 : 0.3;
  var turnTotal = player.rightTurns + player.leftTurns;
  var spinBias = turnTotal >= 6 ? Math.round(((player.rightTurns - player.leftTurns) / turnTotal) * 100) / 100 : 0;
  var defTotal = player.defT + player.defA;
  var defendPref = defTotal >= 6 ? Math.round((player.defT / defTotal) * 100) / 100 : 0.5;
  var uturnRate = player.ns > 0 ? Math.round((player.uturns / player.ns) * 1000) / 1000 : 0.03;

  // [DEV-LOG START]
  dlog('[END] reason=' + reason + ' tick=' + tick + ' peak=' + player.peak.toFixed(1) + '% kills=' + player.kills +
       ' ns=' + player.ns + ' dna=(aggr=' + aggr.toFixed(2) + ',caut=' + caut.toFixed(2) + ',lateCaut=' + lateCaut.toFixed(2) +
       ',aw=' + awareness.toFixed(2) + ',wall=' + wallPref + ',steal=' + stealPref + ',spin=' + spinBias + ',def=' + defendPref +
       ',uturn=' + uturnRate + ',maxTrail=' + earlyMaxTrailEst + '/' + lateMaxTrailEst +
       ',huntT=' + maxHuntTrailEst + ',idleT=' + maxHomeIdleEst + ')');
  // [DEV-LOG END]

  var prunedModel = pruneModel(player.model);
  var bestTrips = keepTrips(player.tlist);
  var won = reason === 'won';

  // [RULE-04] Persist locally in localStorage ONLY when playing as an unauthenticated Guest
  if (!currentUser && player.ns >= 40){
    var store = loadLocalRuns();
    store.n++;
    store.runs.push({
      id: store.n, model: prunedModel, ns: player.ns,
      peak: Math.round(player.peak * 10) / 10, trip: tripN ? tripSum / tripN : 20,
      t90: tl.length ? tl[Math.floor((tl.length - 1) * 0.9)] : maxTrailEst, kills: player.kills,
      earlyMaxTrail: earlyMaxTrailEst, lateMaxTrail: lateMaxTrailEst,
      maxHuntTrail: maxHuntTrailEst, maxHomeIdle: maxHomeIdleEst,
      aggr: Math.round(aggr * 100) / 100, caut: Math.round(caut * 100) / 100,
      lateCaut: Math.round(lateCaut * 100) / 100,
      awareness: Math.round(awareness * 100) / 100,
      wallPref: wallPref, stealPref: stealPref, spinBias: spinBias, defendPref: defendPref, uturnRate: uturnRate,
      trips: bestTrips, t: Date.now()
    });
    while (store.runs.length > 20){
      var mi = 0;
      for (var k = 1; k < store.runs.length - 1; k++) if (store.runs[k].peak < store.runs[mi].peak) mi = k;
      store.runs.splice(mi, 1);
    }
    saveLocalRuns(store);
  }

  var list = ents.slice().sort(function(a, b){ return b.peak - a.peak; }), rows = '', rank = 1;
  for (var i = 0; i < list.length; i++){
    var e = list[i];
    if (e === player) rank = i + 1;
    var badgeTag = e.badge ? (' <span class="muted">(' + esc(e.badge) + ')</span>') : '';
    rows += '<tr><td><span class="dot" style="background:' + e.color + '"></span>' +
            (e.isPlayer ? '<b>' + esc(e.name) + '</b>' : '&#128123; ' + esc(e.name) + badgeTag) +
            '</td><td>' + e.kills + 'K</td><td>' + e.peak.toFixed(1) + '%</td></tr>';
  }

  // FIX RATIONALE [RULE-11]: Include the final killer's name and cause when the player loses all lives
  var killerNote = (reason === 'lives' && player.lastKiller)
    ? ('Killed by <b>' + esc(player.lastKiller) + '</b>' + (player.lastKillCause ? ' (' + esc(player.lastKillCause) + ')' : '') + ' &mdash; ')
    : '';
  var sub = won ? 'Every rival is out and no room is left for them to land' :
            reason === 'noroom' ? 'No room left for you to land' :
            killerNote + 'You used all ' + LIVES + ' lives';

  var spinLabel = spinBias > 0.2 ? 'CW ↻' : spinBias < -0.2 ? 'CCW ↺' : 'Balanced';
  var dnaBar = '<div class="dna">' +
    '<span>⚔️ Aggr: <b>' + Math.round(aggr * 100) + '%</b></span>' +
    '<span>🏴‍☠️ Steal: <b>' + Math.round(stealPref * 100) + '%</b></span>' +
    '<span>🧱 Wall: <b>' + Math.round(wallPref * 100) + '%</b></span>' +
    '<span>🔄 Turn: <b>' + spinLabel + '</b></span>' +
  '</div>';

  showCard(
    '<h2>' + (won ? 'You win!' : 'Game over') + '</h2>' +
    '<div class="muted">' + sub + '</div>' +
    '<div>Peak territory: <b>' + player.peak.toFixed(1) + '%</b> &mdash; rank <b>' + rank + '/' + list.length + '</b></div>' +
    dnaBar +
    '<table>' + rows + '</table>' +
    '<div id="syncStatus" class="muted" style="margin:6px 0">Syncing results &amp; ghost DNA...</div>' +
    '<button id="again">Play again</button>' +
    '<button id="homeBtn" class="alt">Lobby</button>' +
    // [DEV-LOG START]
    '<div style="margin-top:8px"><button id="copyLogEnd" class="dev">📋 Copy Dev Log (' + devLogs.length + ')</button></div>'
    // [DEV-LOG END]
  );

  document.getElementById('again').onclick = function(){ launchMatch(lastMatchConfig || { mode: gameMode }); };
  document.getElementById('homeBtn').onclick = function(){ refreshSession().then(showStart); };
  // [DEV-LOG START]
  var copyEndBtn = document.getElementById('copyLogEnd');
  if (copyEndBtn) copyEndBtn.onclick = function(){ copyDevLog(copyEndBtn); };
  // [DEV-LOG END]

  var oppPayload = [];
  for (var j = 1; j < ents.length; j++){
    if (ents[j].dbId > 0){
      oppPayload.push({
        dbId: ents[j].dbId,
        killsOnPlayer: ents[j].killsOnPlayer || 0,
        killedByPlayer: ents[j].killedByPlayer || 0,
        peak: Math.round(ents[j].peak * 10) / 10
      });
    }
  }

  // Practice matches against one's own ghosts (mode === 'mine') do not affect ELO
  var isRanked = !lastMatchConfig || lastMatchConfig.mode !== 'mine';

  apiFetch('/api/report', {
    method: 'POST',
    body: {
      ranked: isRanked,
      opponents: oppPayload,
      round: {
        won: won,
        peak: Math.round(player.peak * 10) / 10,
        kills: player.kills,
        ns: player.ns,
        aggr: Math.round(aggr * 100) / 100,
        caut: Math.round(caut * 100) / 100,
        lateCaut: Math.round(lateCaut * 100) / 100,
        awareness: Math.round(awareness * 100) / 100,
        maxTrail: maxTrailEst,
        earlyMaxTrail: earlyMaxTrailEst,
        lateMaxTrail: lateMaxTrailEst,
        maxHuntTrail: maxHuntTrailEst,
        maxHomeIdle: maxHomeIdleEst,
        wallPref: wallPref,
        stealPref: stealPref,
        spinBias: spinBias,
        defendPref: defendPref,
        uturnRate: uturnRate,
        model: player.ns >= 40 ? prunedModel : null,
        trips: player.ns >= 40 ? bestTrips : []
      }
    }
  }).then(function(res){
    // [DEV-LOG START]
    dlog('[API-SYNC] ok=' + (res && res.ok ? 1 : 0) + ' delta=' + (res ? res.playerDelta : 0) + ' msg="' + (res ? res.ghostMsg : '') + '"');
    var endBtn = document.getElementById('copyLogEnd');
    if (endBtn) endBtn.textContent = '📋 Copy Dev Log (' + devLogs.length + ')';
    // [DEV-LOG END]

    var st = document.getElementById('syncStatus');
    if (!st) return;
    if (!res || !res.ok){
      st.textContent = 'Saved locally (offline).';
      return;
    }
    if (res.user) currentUser = res.user;
    var lines = [];
    if (currentUser && res.playerDelta){
      var sign = res.playerDelta >= 0 ? '+' : '';
      var cls = res.playerDelta >= 0 ? 'pos' : 'neg';
      lines.push('Your ELO: <b>' + currentUser.elo + '</b> (<span class="' + cls + '">' + sign + res.playerDelta + '</span>)');
    }
    if (res.ghostMsg) lines.push(esc(res.ghostMsg));
    else if (player.ns < 40) lines.push('Round too short to clone a ghost (need 40+ moves).');
    st.innerHTML = lines.join('<br>') || 'Results synced!';
  }).catch(function(){
    // [DEV-LOG START]
    dlog('[API-SYNC] network-error');
    // [DEV-LOG END]
    var st = document.getElementById('syncStatus');
    if (st) st.textContent = 'Saved locally (network unavailable).';
  });
}

// Mobile touch swipe gesture recognizer (16px deadzone prevents accidental micro-turns)
var tsx = 0, tsy = 0;
window.addEventListener('touchstart', function(ev){
  var t = ev.touches[0]; tsx = t.clientX; tsy = t.clientY;
}, { passive: true });

window.addEventListener('touchmove', function(ev){
  if (!running) return;
  ev.preventDefault();
  var t = ev.touches[0], dx = t.clientX - tsx, dy = t.clientY - tsy;
  if (Math.abs(dx) < 16 && Math.abs(dy) < 16) return;
  turn(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 0 : 2) : (dy > 0 ? 1 : 3));
  tsx = t.clientX; tsy = t.clientY;
}, { passive: false });

window.addEventListener('resize', resize);

// Automatically pauses the game if the mobile browser is backgrounded/minimized
document.addEventListener('visibilitychange', function(){
  if (!document.hidden || !running) return;
  running = false;
  showCard(
    '<h2>Paused</h2>' +
    '<button id="res">Resume</button>' +
    // [DEV-LOG START]
    '<div style="margin-top:8px"><button id="copyLogPause" class="dev">📋 Copy Dev Log (' + devLogs.length + ')</button></div>'
    // [DEV-LOG END]
  );
  document.getElementById('res').onclick = function(){
    ov.style.display = 'none'; running = true; last = 0; acc = 0; requestAnimationFrame(frame);
  };
  // [DEV-LOG START]
  var copyPauseBtn = document.getElementById('copyLogPause');
  if (copyPauseBtn) copyPauseBtn.onclick = function(){ copyDevLog(copyPauseBtn); };
  // [DEV-LOG END]
});

// Boot sequence: restore persisted user session if token exists, then open Start Lobby
refreshSession().then(showStart);
