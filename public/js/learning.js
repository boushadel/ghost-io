// [SECTION 6] DEEP PLAYER BEHAVIOR LEARNING (STYLE DNA + CONTEXT CLONING)
// Purpose: Passively observes every human player tick within a SINGLE round
// ([RULE-07]) to extract:
//   1. A 5-level hierarchical context-action frequency table (ctxKeys) using
//      egocentric relative coordinates so learned habits generalize to any heading.
//   2. Geometric loop templates (tripTrack / keepTrips) capturing full return
//      legs and outward vs inward turn orientation.
//   3. Continuous behavioral DNA traits (aggr, caut, lateCaut, wallPref, stealPref,
//      spinBias, defendPref, uturnRate, awareness, maxHuntTrail, maxHomeIdle)
//      plus phase-scaled loop limits.
// ============================================================================

/**
 * Projects world-space vector (dx, dy) into entity 'e's egocentric frame:
 * returns 0 (ahead), 1 (right), 2 (behind), or 3 (left).
 */
function sector(e, dx, dy){
  var f = dx * DX[e.d] + dy * DY[e.d], r = dx * DX[(e.d + 1) % 4] + dy * DY[(e.d + 1) % 4];
  return Math.abs(f) >= Math.abs(r) ? (f > 0 ? 0 : 2) : (r > 0 ? 1 : 3);
}

/**
 * Computes minimum Manhattan distance from any living enemy head to either
 * entity 'e's head or any cell of 'e's exposed trail.
 */
function minEnemyDistToTrail(e){
  var bd = 99, n, o, k, d, ti;
  for (n = 0; n < ents.length; n++){
    o = ents[n];
    if (o === e || !o.alive) continue;
    d = Math.abs(o.x - e.x) + Math.abs(o.y - e.y);
    if (d < bd) bd = d;
    for (k = 0; k < e.trail.length; k++){
      ti = e.trail[k];
      d = Math.abs(o.x - (ti % W)) + Math.abs(o.y - ((ti / W) | 0));
      if (d < bd) bd = d;
    }
  }
  return bd;
}

/**
 * Builds a 5-level hierarchical array of context keys (from ultra-specific level 0
 * down to coarse level 4) representing the entity's immediate tactical state.
 * FIX RATIONALE [RULE-09]: Uses nearestOwn(e) instead of e.exit for the home
 * return sector 'hs' and home distance 'hd', and encodes territory phase (pctPhase)
 * so the ghost accurately mirrors how the player closes loops toward the nearest
 * border and scales aggression/loop size from early game to late game.
 */
function ctxKeys(e){
  var cellIdx = e.y * W + e.x;
  var home = owner[cellIdx] === e.id;
  var onEnemy = (!home && owner[cellIdx] > 0) ? 1 : 0;
  var len = e.trail.length + (e.pend >= 0 ? 1 : 0);
  var lb = home ? 0 : len <= 2 ? 1 : len <= 6 ? 2 : len <= 12 ? 3 : len <= 20 ? 4 : len <= 30 ? 5 : 6;
  var nearCell = !home ? nearestOwn(e) : -1;
  var hs = nearCell >= 0 ? sector(e, (nearCell % W) - e.x, ((nearCell / W) | 0) - e.y) : 0;
  var pctPhase = e.pct < 15 ? 0 : e.pct < 40 ? 1 : 2;

  var wallDist = Math.min(e.x, W - 1 - e.x, e.y, H - 1 - e.y);
  var nearWall = wallDist <= 3 ? 1 : 0;
  var x2 = e.x + 2 * DX[e.d], y2 = e.y + 2 * DY[e.d], wl = (x2 < 0 || y2 < 0 || x2 >= W || y2 >= H) ? 1 : 0;

  var bd = 9, kind = 0, sx = 0, sy = 0, i, k, o, d;
  for (i = 0; i < ents.length; i++){
    o = ents[i]; if (o === e || !o.alive) continue;
    d = Math.abs(o.x - e.x) + Math.abs(o.y - e.y);
    if (d < bd){ bd = d; kind = 1; sx = o.x; sy = o.y; }
    for (k = 0; k < o.trail.length; k++){
      d = Math.abs(o.trail[k] % W - e.x) + Math.abs(((o.trail[k] / W) | 0) - e.y);
      if (d < bd){ bd = d; kind = 0; sx = o.trail[k] % W; sy = (o.trail[k] / W) | 0; }
    }
  }

  var td = home ? 99 : minEnemyDistToTrail(e);
  var hd = nearCell >= 0 ? (Math.abs((nearCell % W) - e.x) + Math.abs(((nearCell / W) | 0) - e.y)) : 0;
  var danger = (!home && td <= hd + 1 && td <= 7) ? 2 : (!home && td <= 5) ? 1 : 0;

  var thr = bd > 8 ? 0 : 1 + kind * 8 + (bd <= 3 ? 0 : 4) + sector(e, sx - e.x, sy - e.y), tp = thr ? 1 : 0;
  var s = e.since, rb = s <= 1 ? 0 : s <= 4 ? s - 1 : s <= 6 ? 4 : s <= 8 ? 5 : s <= 11 ? 6 : s <= 15 ? 7 : s <= 22 ? 8 : 9;

  return [
    '0' + lb + hs + wl + danger + onEnemy + pctPhase + thr.toString(36) + rb,
    '1' + lb + hs + danger + nearWall + pctPhase + rb,
    '2' + lb + hs + tp + danger,
    '3' + lb + rb,
    '4' + (lb ? 1 : 0)
  ];
}

/**
 * Increments action counts [straight, right, uturn, left] across all 5 context
 * specificity levels for the player's current decision 'act'.
 */
function learn(p, act){
  var ks = ctxKeys(p), m = p.model, k, l;
  for (l = 0; l < ks.length; l++){ k = ks[l]; (m[k] || (m[k] = [0, 0, 0, 0]))[act]++; }
  p.ns++;
  if (act === 1) p.rightTurns++;
  else if (act === 3) p.leftTurns++;
  else if (act === 2) p.uturns++;
}

/**
 * Records complete non-combat expansion excursions outside home territory as
 * relative [stepCount, relativeTurn] sequences so cloned ghosts can replay
 * the player's signature geometric loop shapes.
 * FIX RATIONALE [RULE-11]: Records whether the player's first turn turned outward
 * away from home ('away') and pushes the final return leg '[p.tc, 0]' when closing
 * the loop so ghosts complete the full rectangular shape rather than cutting short.
 */
function tripTrack(p, rel){
  var cellIdx = p.y * W + p.x;
  var out = owner[cellIdx] !== p.id;
  if (out){
    if (!p.tripOn){
      p.tripOn = true; p.tseg = []; p.tc = 0; p.tp0 = p.pct; p.tHunt = false;
      p.tripWall = (Math.min(p.x, W - 1 - p.x, p.y, H - 1 - p.y) <= 4) ? 1 : 0;
      p.tripSteal = 0; p.tripSteps = 0; p.tripAway = 1;
    }
    p.tc++;
    p.tripSteps++;
    if (owner[cellIdx] > 0) p.tripSteal++;
    if (rel > 0){
      if (p.tseg.length === 0){
        var turnDir = (p.d + rel) % 4;
        var hc = nearestOwn(p);
        if (hc >= 0){
          var hx = hc % W, hy = (hc / W) | 0;
          var dCur = Math.abs(hx - p.x) + Math.abs(hy - p.y);
          var dNext = Math.abs(hx - (p.x + DX[turnDir])) + Math.abs(hy - (p.y + DY[turnDir]));
          p.tripAway = dNext >= dCur ? 1 : 0;
        }
      }
      p.tseg.push([Math.min(p.tc, 40), rel]);
      p.tc = 0;
    }
  } else if (p.tripOn){
    p.tripOn = false;
    if (p.tseg.length && p.tseg.length <= 12 && !p.tHunt){
      if (p.tc > 0) p.tseg.push([Math.min(p.tc, 40), 0]);
      var gain = Math.max(0, Math.round((p.pct - p.tp0) * N / 100));
      var steps = Math.max(1, p.tripSteps);
      var eff = Math.round((gain / steps) * 10) / 10;
      p.tlist.push({ g: gain, eff: eff, w: p.tripWall, st: p.tripSteal, away: p.tripAway, s: p.tseg });
    }
  }
}

/**
 * Retains a faithful representative sample (up to 40 trips) across the entire
 * single round without cherry-picking only high-gain loops.
 * FIX RATIONALE [RULE-10]: Previously sorted trips by highest (gain + eff * 6),
 * which discarded a cautious or beginner player's small/modest loops and made
 * their ghost play more ambitiously than the player actually did. Now uniformly
 * samples across the player's chronological trip list so loop sizes match reality.
 */
function keepTrips(list){
  if (list.length <= 40) return list.slice();
  var out = [], step = list.length / 40;
  for (var i = 0; i < 40; i++){
    out.push(list[Math.floor(i * step)]);
  }
  return out;
}

/**
 * Accumulates continuous behavioral telemetry on every tick to estimate the
 * player's high-level traits: Aggression (chT/chA), Caution (fT/fA & lateFT/lateFA),
 * Wall Preference, Steal Preference, Home Defense (defT/defA), hunting trail
 * samples (huntTrails), home-idle durations (idleDurations), and phase-scaled
 * trail lengths (earlyObservedTrail vs lateObservedTrail).
 */
function track(p){
  var cellIdx = p.y * W + p.x;
  var out = owner[cellIdx] !== p.id;
  var curTrail = p.trail.length + (p.pend >= 0 ? 1 : 0);
  if (curTrail > p.maxObservedTrail) p.maxObservedTrail = curTrail;
  if (p.pct < 20){
    if (curTrail > p.earlyObservedTrail) p.earlyObservedTrail = curTrail;
  } else {
    if (curTrail > p.lateObservedTrail) p.lateObservedTrail = curTrail;
  }

  // FIX RATIONALE [RULE-11]: Record completed home-idle intervals into 'idleDurations'
  // so endRound() can take the 75th percentile rather than letting a single late-game
  // cross-map transit inflate 'maxHomeIdle' to 35 ticks.
  if (!out && curTrail === 0){
    p.curHomeIdle++;
  } else {
    if (p.curHomeIdle > 0) p.idleDurations.push(p.curHomeIdle);
    p.curHomeIdle = 0;
  }

  p.totalTicks++;
  if (Math.min(p.x, W - 1 - p.x, p.y, H - 1 - p.y) <= 4) p.wallTicks++;
  if (out){
    if (owner[cellIdx] > 0) p.stealSteps++;
    else p.neutralSteps++;
  }

  // Measure Aggression & Hunting Trail Distribution: when within 10 tiles of a rival trail, does player close distance?
  var bd = 11, tx = 0, ty = 0, i, k, o, d;
  for (i = 0; i < ents.length; i++){
    o = ents[i]; if (o === p || !o.alive) continue;
    for (k = 0; k < o.trail.length; k++){
      d = Math.abs(o.trail[k] % W - p.x) + Math.abs(((o.trail[k] / W) | 0) - p.y);
      if (d < bd){ bd = d; tx = o.trail[k] % W; ty = (o.trail[k] / W) | 0; }
    }
  }
  if (bd <= 10){
    if (Math.abs(tx - p.x - DX[p.d]) + Math.abs(ty - p.y - DY[p.d]) < bd){
      p.chT++;
      p.huntTrails.push(curTrail);
    } else {
      p.chA++;
    }
    p.tHunt = true;
  }

  // Measure Caution (overall + late-game when holding >= 30% land)
  if (curTrail >= 4 && headNear(p)){
    var n = nearestOwn(p);
    if (n >= 0){
      d = Math.abs(n % W - p.x) + Math.abs(((n / W) | 0) - p.y);
      var retreated = Math.abs(n % W - p.x - DX[p.d]) + Math.abs(((n / W) | 0) - p.y - DY[p.d]) < d;
      if (retreated){
        p.fT++;
        if (p.pct >= 30) p.lateFT++;
      } else {
        p.fA++;
        if (p.pct >= 30) p.lateFA++;
      }
    }
  }

  // Measure Home Defense: when a rival is actively carving inside player's land, does player intercept?
  for (i = 0; i < ents.length; i++){
    o = ents[i];
    if (o === p || !o.alive || !o.trail.length) continue;
    if (owner[o.y * W + o.x] === p.id){
      var distBefore = Math.abs(o.x - p.x) + Math.abs(o.y - p.y);
      if (distBefore <= 14){
        var distAfter = Math.abs(o.x - (p.x + DX[p.d])) + Math.abs(o.y - (p.y + DY[p.d]));
        if (distAfter < distBefore) p.defT++; else p.defA++;
      }
    }
  }
}

function headNear(e){
  for (var i = 0; i < ents.length; i++) {
    if (ents[i] !== e && ents[i].alive && Math.abs(ents[i].x - e.x) + Math.abs(ents[i].y - e.y) <= 6) return true;
  }
  return false;
}


// ============================================================================
