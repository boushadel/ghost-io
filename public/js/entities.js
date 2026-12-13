// [SECTION 4] ENTITY MANAGEMENT, SPAWNING & ELIMINATION
// Purpose: Creates entity state objects, scans the 80x80 grid for safe empty
// 3x3 spawn locations away from rivals, and handles death/territory transfer.
// ============================================================================
function mk(id, name, isPlayer){
  return {
    id: id, name: name, isPlayer: isPlayer, color: COLORS[id - 1],
    // Grid coordinates: (x, y) is current cell; (px, py) is previous cell for smooth sub-tick rendering
    x: 0, y: 0, px: 0, py: 0, d: 0, alive: false,
    trail: [], exit: -1, respawn: 0, kills: 0, pct: 0, peak: 0, deaths: 0, wait: 0,
    // FIX RATIONALE [RULE-11]: Stores the killer's display name, color, and kill cause so the
    // death countdown overlay and final game-over summary can show who eliminated the player.
    lastKiller: '', lastKillerColor: '#ff5d73', lastKillCause: '',
    // Cloud metadata & combat telemetry for ELO calculation:
    dbId: 0, badge: '', elo: 1000, killsOnPlayer: 0, killedByPlayer: 0,
    // Behavioral Cloning DNA traits (loaded from KV for ghosts, or default for bots):
    // FIX RATIONALE [RULE-11]: Added player-learned 'maxHuntTrail', 'maxHomeIdle', and 'lateCaut'
    // so ghosts inherit their owner's exact hunting trail tolerance, home-exit pacing, and late-game caution.
    script: null, si: 0, sc: 0, maxTrail: 20, earlyMaxTrail: 20, lateMaxTrail: 20,
    maxHuntTrail: 6, maxHomeIdle: 10, aggr: 0.4, caut: 0.3, lateCaut: 0.3,
    wallPref: 0.35, stealPref: 0.3, spinBias: 0, defendPref: 0.5, uturnRate: 0.03, awareness: 0.5,
    // Real-time single-round player telemetry accumulators (recorded only when isPlayer === true):
    idle: 0, goal: -1, since: 0, pend: -1, model: null, ns: 0,
    chT: 0, chA: 0, fT: 0, fA: 0, lateFT: 0, lateFA: 0,
    wallTicks: 0, totalTicks: 0, stealSteps: 0, neutralSteps: 0,
    rightTurns: 0, leftTurns: 0, uturns: 0, defT: 0, defA: 0,
    huntTrails: [], curHomeIdle: 0, idleDurations: [],
    // FIX RATIONALE [RULE-08] & [RULE-09]: Tracks overall max observed trail plus
    // early-round (<20% land) vs late-round (>=20% land) trail peaks so ghosts mirror
    // how the player scales loop size as they gain map control.
    maxObservedTrail: 0, earlyObservedTrail: 0, lateObservedTrail: 0,
    // Geometric loop ("trip") recorder & playback state:
    trips: null, tpl: null, tplAway: 1, tplMirror: false, ti: 0, tc: 0, ret: false, tripOn: false,
    tseg: [], tp0: 0, tlist: [], tHunt: false, tripWall: 0, tripSteal: 0, tripSteps: 0, tripAway: 1,
    // FIX RATIONALE: Tracks last turn action chosen by policy() inside home land to prevent 2x2 self-loops
    lastPolicyAct: 0,
    // [DEV-LOG START] Per-entity diagnostic state trackers
    turnHist: [], lastReason: 'init', prevReason: 'init', spinWarnedTick: -99, wallStall: 0
    // [DEV-LOG END]
  };
}

/**
 * Scans the arena for candidate spawn centers (x, y) where:
 *   1. A (2*rad + 1)^2 square around (x, y) has zero owned cells and zero trails.
 *   2. Every living rival head is at least 'dist' Manhattan tiles away.
 */
function findSpots(e, rad, dist){
  var spots = [], x, y, dx, dy, n, o, ok;
  for (y = rad; y < H - rad; y++) for (x = rad; x < W - rad; x++){
    ok = true;
    for (dy = -rad; dy <= rad && ok; dy++) for (dx = -rad; dx <= rad; dx++){
      if (owner[(y + dy) * W + (x + dx)] || trail[(y + dy) * W + (x + dx)]){ ok = false; break; }
    }
    for (n = 0; n < ents.length && ok; n++){
      o = ents[n];
      if (o !== e && o.alive && Math.abs(o.x - x) + Math.abs(o.y - y) < dist) ok = false;
    }
    if (ok) spots.push(y * W + x);
  }
  return spots;
}

/**
 * Spawns entity 'e' with a 3x3 home territory block and orients its initial
 * heading inward toward the center of the arena so it doesn't immediately hit a wall.
 */
function spawn(e, force){
  var x, y, s, spots = findSpots(e, 4, 24);
  if (!spots.length && e.isPlayer) spots = findSpots(e, 2, 8);
  if (spots.length){ s = spots[rnd(spots.length)]; x = s % W; y = (s / W) | 0; }
  else if (force){ x = 4 + rnd(W - 8); y = 4 + rnd(H - 8); }
  else return false;

  for (var dy2 = -1; dy2 <= 1; dy2++) for (var dx2 = -1; dx2 <= 1; dx2++) {
    owner[(y + dy2) * W + (x + dx2)] = e.id;
  }
  e.x = x; e.y = y; e.px = x; e.py = y; e.alive = true; e.born = tick;
  e.trail = []; e.pend = -1; e.since = 0; e.exit = -1; e.idle = 0; e.goal = -1;
  e.tripOn = false; e.tpl = null; e.ret = false; e.lastPolicyAct = 0;
  e.turnHist = []; e.wallStall = 0; e.prevReason = 'spawn';
  var cx = W / 2, cy = H / 2;
  e.d = (Math.abs(cx - x) > Math.abs(cy - y)) ? (x < cx ? 0 : 2) : (y < cy ? 1 : 3);
  // [DEV-LOG START]
  if (tick > 0) dlog('[SPAWN] ' + e.name + ' at (' + x + ',' + y + ') d=' + e.d);
  // [DEV-LOG END]
  return true;
}

/**
 * Eliminates entity 'e', clears its exposed trail, transfers all of its owned
 * territory to killer 'by' (or neutral 0 on tie/0%-land), updates ELO kill
 * counters, and schedules respawn after 30 ticks (3 seconds).
 */
function kill(e, by, cause){
  if (!e.alive) return;
  var tLen = e.trail.length;
  e.alive = false;
  for (var k = 0; k < tLen; k++) trail[e.trail[k]] = 0;
  e.trail = []; e.pend = -1; e.tripOn = false; e.deaths++;

  // FIX RATIONALE [RULE-11]: Record killer metadata on player death for the countdown overlay
  // and record confirmed hunting trail lengths when the human player scores a trail-cut kill.
  if (e.isPlayer){
    e.lastKiller = by ? by.name : '';
    e.lastKillerColor = by ? by.color : '#ff5d73';
    e.lastKillCause = !cause ? 'trail cut' :
                      cause === 'trail-cut' ? 'trail cut' :
                      cause === 'enclosed' ? 'enclosed' :
                      cause.indexOf('head-on') === 0 ? 'head-on' : cause;
  }
  if (by && by.isPlayer && cause === 'trail-cut'){
    var killerTrail = by.trail.length + (by.pend >= 0 ? 1 : 0);
    by.huntTrails.push(killerTrail, killerTrail);
  }

  if (e.isPlayer && by && !by.isPlayer) by.killsOnPlayer = (by.killsOnPlayer || 0) + 1;
  if (!e.isPlayer && by && by.isPlayer) e.killedByPlayer = (e.killedByPlayer || 0) + 1;

  var to = (by && by.alive) ? by.id : 0, moved = 0;
  for (var i = 0; i < N; i++) if (owner[i] === e.id){ owner[i] = to; moved++; }
  var gainPct = (moved * 100 / N).toFixed(1);

  // [DEV-LOG START]
  dlog('[KILL] ' + e.name + ' killed by ' + (by ? by.name : '0%-land') +
       ' cause=' + (cause || 'trail-cut') + ' at (' + e.x + ',' + e.y + ') trailLen=' + tLen + ' land=' + gainPct + '%');
  // [DEV-LOG END]

  if (to && by.isPlayer){
    toast.msg = '+' + gainPct + '% from ' + e.name;
    toast.until = tick + 25;
  }
  e.respawn = tick + 30; e.wait = 0;
  if (e.isPlayer && navigator.vibrate) navigator.vibrate(80);
}


// ============================================================================
