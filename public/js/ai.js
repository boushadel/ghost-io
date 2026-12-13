// [SECTION 7] TACTICAL GHOST AI & STYLE-MATCHED PATHFINDING
// Purpose: Drives autonomous AI ghosts strictly through the human player's
// learned behavioral parameters ([RULE-08], [RULE-10], [RULE-11], [RULE-12])
// without hardcoded "smartness" overrides that make all ghosts play identically.
// ============================================================================
function safe(e, c){
  var nx = e.x + DX[c], ny = e.y + DY[c];
  return nx >= 0 && ny >= 0 && nx < W && ny < H;
}

function okCell(e, c){
  var nx = e.x + DX[c], ny = e.y + DY[c];
  return nx >= 0 && ny >= 0 && nx < W && ny < H && trail[ny * W + nx] !== e.id;
}

/**
 * Greedy Manhattan router toward cell index 't' with full 180-degree U-turn support.
 * FIX RATIONALE [RULE-09]: Previously goTo() only considered [d, (d+1)%4, (d+3)%4]
 * and excluded (d+2)%4 (180-degree U-turn), causing Boo#2 on the top wall (y=0)
 * with its trail at y=1 to walk 122 tiles around the perimeter instead of U-turning
 * 180 degrees back to its territory. Now:
 *   1. When target 't' is directly behind (rem <= 0 && side === 0), allows immediate
 *      180-degree U-turn (d + 2) % 4 (since stepping on own trail is safe in Ghost.io).
 *   2. Evaluates all 4 directions (0, 1, 2, 3) with only a tiny own-trail preference
 *      when NOT retreating (!e.ret), so retreating ghosts freely double back 180°
 *      along their trail to reach safety.
 */
function goTo(e, t){
  var tx = t % W, ty = (t / W) | 0, best = -1, bs = 1e9, k, c, nx, ny, sc, d = e.d, ex = tx - e.x, ey = ty - e.y;
  var rem = (d % 2 === 0) ? ex * DX[d] : ey * DY[d];
  var side = (d % 2 === 0) ? ey : ex;
  if (rem > 0 && okCell(e, d)) return d;
  if (rem <= 0 && side === 0){
    var uDir = (d + 2) % 4;
    if (safe(e, uDir)) return uDir;
  }
  if (rem <= 0 && side !== 0){
    c = (d % 2 === 0) ? (side > 0 ? 1 : 3) : (side > 0 ? 0 : 2);
    if (okCell(e, c)) return c;
  }
  for (k = 0; k < 4; k++){
    c = (e.d + k) % 4;
    nx = e.x + DX[c]; ny = e.y + DY[c];
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    var wrongWayPen = (k === 0 && rem <= 0) ? 2.5 : (k ? 0.4 : 0);
    var ownTrailPen = (!e.ret && trail[ny * W + nx] === e.id) ? 1.5 : 0;
    sc = Math.abs(tx - nx) + Math.abs(ty - ny) + ownTrailPen + wrongWayPen;
    if (sc < bs){ bs = sc; best = c; }
  }
  return best;
}

function nearestOwn(e){
  var best = -1, bd = 1e9, i, d;
  for (i = 0; i < N; i++){
    if (owner[i] !== e.id) continue;
    d = Math.abs(i % W - e.x) + Math.abs(((i / W) | 0) - e.y);
    if (d < bd){ bd = d; best = i; }
  }
  return best;
}

/**
 * Selects a home territory cell to retreat to, scaling enemy-avoidance
 * awareness by e.awareness (so attentive players pick unguarded return borders
 * while oblivious players simply head to the nearest home tile).
 */
function safestOwn(e){
  var aw = e.awareness != null ? e.awareness : 0.5;
  if (aw < 0.25) return nearestOwn(e);
  var best = -1, bs = 1e9, i, cx, cy, mx, my, d, n, o, ed, md, pen;
  for (i = 0; i < N; i++){
    if (owner[i] !== e.id) continue;
    cx = i % W; cy = (i / W) | 0;
    d = Math.abs(cx - e.x) + Math.abs(cy - e.y);
    mx = (cx + e.x) >> 1; my = (cy + e.y) >> 1;
    pen = 0;
    for (n = 0; n < ents.length; n++){
      o = ents[n];
      if (o === e || !o.alive) continue;
      ed = Math.abs(o.x - cx) + Math.abs(o.y - cy);
      if (ed <= 4) pen += (5 - ed) * 4 * aw;
      md = Math.abs(o.x - mx) + Math.abs(o.y - my);
      if (md <= 3) pen += (4 - md) * 5 * aw;
    }
    if (d + pen < bs){ bs = d + pen; best = i; }
  }
  return best >= 0 ? best : nearestOwn(e);
}

/**
 * Samples a recorded player loop template (e.trips) weighted proportionally to
 * the actual enclosed cell gain (g) achieved by the player in that round and
 * matching wall-proximity context (nearWall), returning '{ s, away }'.
 * FIX RATIONALE [RULE-11]: Previously gave 0-cell accidental border slips the same
 * sampling weight as 300-cell rectangular loops. Weighting by '(1 + Math.sqrt(g))'
 * reflects the player's actual loop distribution (small if player only made small loops;
 * substantial if player regularly closed large rectangles) without hardcoded thresholds.
 */
function pickTrip(e){
  var list = e.trips;
  var nearWall = (Math.min(e.x, W - 1 - e.x, e.y, H - 1 - e.y) <= 4) ? 1 : 0;
  var tot = 0, i, r, w, gainW;
  for (i = 0; i < list.length; i++){
    gainW = 1 + Math.sqrt(Math.max(0, list[i].g || 0));
    w = gainW * ((list[i].w === nearWall) ? 1.6 : 0.8);
    tot += w;
  }
  r = Math.random() * tot;
  for (i = 0; i < list.length; i++){
    gainW = 1 + Math.sqrt(Math.max(0, list[i].g || 0));
    w = gainW * ((list[i].w === nearWall) ? 1.6 : 0.8);
    r -= w;
    if (r < 0) return { s: list[i].s, away: list[i].away != null ? list[i].away : 1 };
  }
  return { s: list[0].s, away: list[0].away != null ? list[0].away : 1 };
}

/**
 * Scans for exposed rival trails within 'e's learned aggression range.
 * Passive/non-aggressive players (e.aggr < 0.2) rarely hunt unless a rival
 * is literally 1-2 tiles in front of them; hunters pursue up to 11 tiles.
 */
function hunt(e){
  if (tick - e.born < 25) return -1;
  var baseRange = Math.max(2, Math.floor(e.aggr * 11));
  var best = -1, bestScore = 1e9;
  for (var n = 0; n < ents.length; n++){
    var o = ents[n];
    if (o === e || !o.alive || !o.trail.length) continue;
    var trespassing = (owner[o.y * W + o.x] === e.id);
    var range = trespassing ? Math.round(baseRange + (e.defendPref || 0.5) * 6) : baseRange;
    var rivalHome = nearestOwn(o);
    var rivalHomeDist = rivalHome >= 0 ? (Math.abs((rivalHome % W) - o.x) + Math.abs(((rivalHome / W) | 0) - o.y)) : 10;

    for (var k = 0; k < o.trail.length; k++){
      var idx = o.trail[k];
      var d = Math.abs((idx % W) - e.x) + Math.abs(((idx / W) | 0) - e.y);
      if (d <= range && (e.aggr < 0.45 || d <= rivalHomeDist + 3)){
        var score = d - (trespassing ? 3.5 : 0);
        if (score < bestScore){ bestScore = score; best = idx; }
      }
    }
  }
  return best;
}

/**
 * Frontier-aware expansion goal selector.
 * FIX RATIONALE [RULE-11]: Previously sampled only 80 global random cells up to 48
 * tiles away, causing ghosts holding 15-75% territory to spend 35+ ticks walking inside
 * their own interior ([LONG-IDLE]). Now scans nearby frontier cells within 18 tiles
 * of '(e.x, e.y)' plus global candidates, preferring unowned frontier tiles adjacent
 * ('adjOwn') to 'e's border while scoring by 'e.wallPref' and 'e.stealPref'.
 */
function pickGoal(e){
  var best = -1, bestScore = -1e9;
  var wantWall = e.wallPref != null ? e.wallPref : 0.35;
  var wantSteal = e.stealPref != null ? e.stealPref : 0.3;

  function evalCandidate(i){
    var x = i % W, y = (i / W) | 0;
    if (owner[i] === e.id || x <= 1 || y <= 1 || x >= W - 2 || y >= H - 2) return;
    var adjOwn = (x > 0 && owner[i - 1] === e.id) ||
                 (x < W - 1 && owner[i + 1] === e.id) ||
                 (y > 0 && owner[i - W] === e.id) ||
                 (y < H - 1 && owner[i + W] === e.id);
    var dist = Math.abs(x - e.x) + Math.abs(y - e.y);
    if (dist < 1 || dist > 48) return;

    var wd = Math.min(x, W - 1 - x, y, H - 1 - y);
    var isEdge = wd <= 5 ? 1 : 0;
    var isRival = owner[i] > 0 ? 1 : 0;
    var sc = (adjOwn ? 24 : 0) +
             (isEdge ? wantWall * 14 : (1 - wantWall) * 8) +
             (isRival ? wantSteal * 14 : (1 - wantSteal) * 6) -
             dist * 0.55 + Math.random() * 4;
    if (sc > bestScore){ bestScore = sc; best = i; }
  }

  for (var lt = 0; lt < 60; lt++){
    var lx = e.x + rnd(37) - 18, ly = e.y + rnd(37) - 18;
    if (lx > 1 && ly > 1 && lx < W - 2 && ly < H - 2) evalCandidate(ly * W + lx);
  }
  for (var t = 0; t < 50; t++){
    evalCandidate(rnd(N));
  }
  return best;
}

/**
 * Samples a relative turn action (0=straight, 1=right, 2=uturn, 3=left) from the
 * most specific context bucket in e.model that has at least MINS (6) samples.
 * FIX RATIONALE [RULE-09]: Uses the player's recorded e.uturnRate in fallback
 * sampling so ghosts naturally perform 180-degree cutbacks at the player's own rate,
 * while blocking repeated identical 90-degree turns inside home land to prevent 2x2 spins.
 */
function policy(e){
  var ks = ctxKeys(e), c, t, r, a;
  var home = owner[e.y * W + e.x] === e.id;
  for (var l = 0; l < 5; l++){
    c = e.model[ks[l]];
    if (!c) continue;
    t = c[0] + c[1] + c[2] + c[3];
    if (t >= MINS || l === 4){
      r = Math.random() * t;
      for (a = 0; a < 4; a++){
        r -= c[a];
        if (r < 0){
          if (home && e.since <= 2 && (a === 1 || a === 3) && a === e.lastPolicyAct) return 0;
          e.lastPolicyAct = a;
          return a;
        }
      }
      e.lastPolicyAct = 0;
      return 0;
    }
  }
  if (home && e.since > 3 && Math.random() < (e.uturnRate || 0.03)){
    e.lastPolicyAct = 2;
    return 2;
  }
  if (Math.random() < 0.12 && (!home || e.since > 2)){
    var bias = e.spinBias != null ? e.spinBias : 0;
    var chosen = Math.random() < (0.5 + bias * 0.35) ? 1 : 3;
    e.lastPolicyAct = chosen;
    return chosen;
  }
  e.lastPolicyAct = 0;
  return 0;
}

/**
 * Evaluates candidate direction 'c' for Style DNA alignment and player-scaled
 * hazard awareness.
 * FIX RATIONALE [RULE-10] & [RULE-12]: Scales head-on and exposed-trail danger
 * penalties by e.awareness (0.05..0.98) and aligns head-on outcome prediction
 * with territory priority: stepping into a rival's own territory ('owner[idx] === o.id')
 * is a losing head-on even with larger territory %, whereas stepping inside one's
 * own territory ('owner[idx] === e.id') wins head-ons regardless of territory %.
 */
function scoreMove(e, c, isPreferred){
  var nx = e.x + DX[c], ny = e.y + DY[c];
  if (nx < 0 || ny < 0 || nx >= W || ny >= H) return -1e9;

  var idx = ny * W + nx;
  var len = e.trail.length + (e.pend >= 0 ? 1 : 0);
  var sc = isPreferred ? 50 : 0;
  var aw = e.awareness != null ? e.awareness : 0.5;

  if (e.ret && len > 0 && owner[idx] === e.id) sc += 35;
  if (!e.ret && trail[idx] === e.id) sc -= 1.5;

  for (var n = 0; n < ents.length; n++){
    var o = ents[n];
    if (o === e || !o.alive) continue;
    var d = Math.abs(o.x - nx) + Math.abs(o.y - ny);
    var loseHeadOn = (owner[idx] === o.id) || (owner[idx] !== e.id && o.pct >= e.pct);
    if (d === 0 && loseHeadOn) sc -= 80 * aw;
    else if (d === 1 && len > 0) sc -= 28 * aw;
    else if (d === 1 && loseHeadOn) sc -= 18 * aw;
  }

  var wd = Math.min(nx, W - 1 - nx, ny, H - 1 - ny);
  if (wd <= 4) sc += ((e.wallPref != null ? e.wallPref : 0.35) - 0.35) * 8;
  if (owner[idx] > 0 && owner[idx] !== e.id) sc += ((e.stealPref != null ? e.stealPref : 0.3) - 0.3) * 8;

  var rel = (c - e.d + 4) % 4;
  if (rel === 0) sc += 2.0;
  var bias = e.spinBias != null ? e.spinBias : 0;
  if (rel === 1) sc += bias * 0.6;
  else if (rel === 3) sc -= bias * 0.6;

  return sc;
}

/**
 * Computes the ghost's current effective trail limit by interpolating between
 * earlyMaxTrail (when pct < 15%) and lateMaxTrail (when pct >= 35%),
 * mirroring how human players scale loop size across early vs late game.
 */
function effectiveMaxTrail(e){
  var early = e.earlyMaxTrail != null ? e.earlyMaxTrail : Math.min(e.maxTrail, 26);
  var late = e.lateMaxTrail != null ? e.lateMaxTrail : e.maxTrail;
  if (e.pct <= 15) return early;
  if (e.pct >= 35) return late;
  var t = (e.pct - 15) / 20;
  return Math.round(early + (late - early) * t);
}

/**
 * Master per-tick decision pipeline for every AI ghost:
 *   1. Evaluates loop return purely from player-observed traits (effectiveMaxTrail,
 *      awareness-scaled threat horizon, and lateCaut when holding >= 30% land).
 *   2. Gates hunt() behind player-learned maxHuntTrail so ghosts never abandon
 *      long retreats to hunt unless their human owner actually hunted with long trails.
 *   3. Mirrors outward trip turns when 'tplAway === 1' so replayed loops expand
 *      into open space rather than folding back onto the ghost's own border.
 *   4. Scores all 4 candidate directions (including 180° U-turns) via scoreMove().
 */
function ghostDecide(e){
  var d = e.d, prefs = [], target = -1, k, c, h, s;
  var out = owner[e.y * W + e.x] !== e.id, len = e.trail.length + (e.pend >= 0 ? 1 : 0);
  e.idle = (!out && !len) ? e.idle + 1 : 0;
  if (!e.model) e.sc++;
  var reason = 'none';
  var curMaxTrail = effectiveMaxTrail(e);
  var aw = e.awareness != null ? e.awareness : 0.5;
  var activeCaut = (e.pct >= 30 && e.lateCaut != null) ? e.lateCaut : e.caut;
  var homeIdleLimit = Math.min(20, e.maxHomeIdle != null ? e.maxHomeIdle : 10);

  if (!out){
    e.tpl = null; e.ret = false;
  } else {
    var td = minEnemyDistToTrail(e);
    var safeHome = safestOwn(e);
    var hd = safeHome >= 0 ? (Math.abs((safeHome % W) - e.x) + Math.abs(((safeHome / W) | 0) - e.y)) : 0;
    // FIX RATIONALE [RULE-11]: Scale threat-detection radius by player-observed awareness
    // ('4 + aw * 8' = 5..12 tiles) and compare against return distance ('hd + 2') using
    // 'activeCaut' so attentive players' ghosts retreat in time even at 50%+ land, while
    // oblivious/reckless players' ghosts still overextend just like their owners.
    var threatRadius = Math.round(4 + aw * 8);
    if (len > curMaxTrail) e.ret = true;
    else if (len >= 2 && !e.ret && td <= hd + 2 && td <= threatRadius && Math.random() < (activeCaut * 1.15)) e.ret = true;
    else if (len >= 4 && !e.ret && headNear(e) && Math.random() < activeCaut) e.ret = true;
  }

  // FIX RATIONALE [RULE-11]: Only allow hunt() when exposed trail length is within the
  // player's observed 'maxHuntTrail', preventing ghosts from abandoning 35-80 tile retreats
  // to chase enemies unless their human owner actually hunted with long trails.
  var maxHuntLen = e.maxHuntTrail != null ? e.maxHuntTrail : Math.max(4, Math.round((1 - e.caut) * curMaxTrail * 0.8 + e.aggr * 6));
  h = (len <= maxHuntLen) ? hunt(e) : -1;
  if (h >= 0){
    target = h; e.tpl = null; e.ret = true; e.goal = -1; reason = 'hunt';
  } else if (e.ret){
    target = safestOwn(e); reason = 'retreat';
  } else if (!out && e.idle > homeIdleLimit){
    if (e.goal < 0 || owner[e.goal] === e.id || (e.idle % Math.max(6, homeIdleLimit) === 0)) e.goal = pickGoal(e);
    target = e.goal; reason = 'goal';
  } else {
    e.goal = -1;
    // FIX RATIONALE [RULE-10]: Abort trip launch near an enemy ONLY proportionally to
    // the human player's observed caution (activeCaut), allowing fearless/reckless ghosts
    // to step right out in front of rivals just like their human owner did.
    if (e.model && out && e.trips && e.trips.length){
      var enemyNearStart = !e.tpl && minEnemyDistToTrail(e) <= Math.round(3 + aw * 4) && Math.random() < activeCaut;
      if (enemyNearStart){
        e.ret = true;
        target = safestOwn(e);
        reason = 'retreat';
      } else {
        reason = 'trip';
        if (!e.tpl){
          var picked = pickTrip(e);
          e.tpl = picked.s;
          e.tplAway = picked.away;
          e.tplMirror = false;
          // FIX RATIONALE [RULE-11]: If the player's recorded loop turned outward away from
          // home ('tplAway === 1'), mirror left/right turns when needed so the ghost's first
          // turn also steers outward rather than folding back onto its own territory.
          if (e.tplAway === 1 && e.tpl.length && e.tpl[0][1] > 0){
            var firstRel = e.tpl[0][1];
            var testDir = (d + firstRel) % 4;
            var hc = nearestOwn(e);
            if (hc >= 0){
              var hx = hc % W, hy = (hc / W) | 0;
              var dCur = Math.abs(hx - e.x) + Math.abs(hy - e.y);
              var dTest = Math.abs(hx - (e.x + DX[testDir])) + Math.abs(hy - (e.y + DY[testDir]));
              if (dTest < dCur) e.tplMirror = true;
            }
          }
          e.ti = 0; e.tc = 0;
        }
        e.tc++;
        if (e.ti < e.tpl.length){
          if (e.tc >= e.tpl[e.ti][0]){
            var rawRel = e.tpl[e.ti][1];
            var useRel = (e.tplMirror && (rawRel === 1 || rawRel === 3)) ? (4 - rawRel) : rawRel;
            if (useRel > 0) prefs = [(d + useRel) % 4];
            e.tc = 0; e.ti++;
          }
        } else {
          e.ret = true; target = safestOwn(e); reason = 'trip-end';
        }
      }
    }
  }

  if (target >= 0){
    var uturnDir = (d + 2) % 4;
    var ux = e.x + DX[uturnDir], uy = e.y + DY[uturnDir];
    if (e.ret && len > 0 && ux >= 0 && uy >= 0 && ux < W && uy < H && owner[uy * W + ux] === e.id){
      prefs = [uturnDir];
    } else {
      c = goTo(e, target);
      if (c >= 0) prefs = [c];
    }
  } else if (!prefs.length && !(out && e.model && e.trips && e.trips.length)){
    if (e.model){
      reason = 'policy';
      c = policy(e);
      if (c) prefs = [(d + c) % 4];
    } else {
      reason = 'script';
      s = e.script[e.si % e.script.length];
      if (e.sc >= s[0]){ prefs = [(d + s[1]) % 4]; e.sc = 0; e.si++; }
    }
  }

  var candidates = [d, (d + 1) % 4, (d + 3) % 4, (d + 2) % 4];
  var bestDir = d, bestVal = -1e9;
  for (k = 0; k < candidates.length; k++){
    var cand = candidates[k];
    if (!safe(e, cand)) continue;
    var val = scoreMove(e, cand, prefs.indexOf(cand) >= 0);
    if (val > bestVal){ bestVal = val; bestDir = cand; }
  }
  e.d = bestDir;
  e.lastReason = reason;
  if (e.d !== d) e.since = 0;
  e.since++;

  // [DEV-LOG START] Log major AI mode switches and detect anomalous wandering spins or prolonged idle
  if (reason !== e.prevReason && (reason === 'hunt' || reason === 'retreat' || reason === 'goal' || reason === 'trip')){
    var tInfo = target >= 0 ? ('->(' + (target % W) + ',' + ((target / W) | 0) + ')') : '';
    dlog('[AI-MODE] ' + e.name + ' ' + e.prevReason + '->' + reason + tInfo + ' at (' + e.x + ',' + e.y + ') trail=' + len);
  }
  e.prevReason = reason;

  if (e.d !== d){
    e.turnHist.push(tick);
    if (e.turnHist.length > 5) e.turnHist.shift();
    if (!out && reason !== 'hunt' && e.turnHist.length === 5 && (tick - e.turnHist[0]) <= 10 && (tick - e.spinWarnedTick) >= 25){
      e.spinWarnedTick = tick;
      var tStr = target >= 0 ? ('(' + (target % W) + ',' + ((target / W) | 0) + ')') : 'none';
      dlog('[SPIN] ' + e.name + ' pos=(' + e.x + ',' + e.y + ') idle=' + e.idle + ' reason=' + reason +
           ' prefs=[' + prefs.join(',') + '] d=' + e.d + ' target=' + tStr + ' spinBias=' + e.spinBias);
    }
  }
  if (!out && e.idle === 35){
    dlog('[LONG-IDLE] ' + e.name + ' idle=35 pos=(' + e.x + ',' + e.y + ') pct=' + e.pct.toFixed(1) + '% reason=' + reason + ' goal=' + e.goal);
  }
  // [DEV-LOG END]
}


// ============================================================================
