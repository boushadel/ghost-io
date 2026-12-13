// [SECTION 5] GAME RULES, PHYSICS & TERRITORY FLOOD-FILL ENGINE
// Purpose: Executes deterministic grid movement, deferred trail placement,
// exterior boundary flood-fill for loop enclosures, and head-on collisions.
// ============================================================================

/**
 * Flood-fills from all 4 outer arena borders across cells NOT owned by 'id'.
 * Any unvisited cell after the traversal is completely enclosed by 'id's
 * border and is converted to owner[j] = id. Returns count of newly enclosed cells.
 */
function fill(id){
  var seen = new Uint8Array(N), st = [];
  function push(i){ if (!seen[i] && owner[i] !== id){ seen[i] = 1; st.push(i); } }
  var x, y;
  for (x = 0; x < W; x++){ push(x); push((H - 1) * W + x); }
  for (y = 0; y < H; y++){ push(y * W); push(y * W + W - 1); }
  while (st.length){
    var i = st.pop(); x = i % W; y = (i / W) | 0;
    if (x > 0) push(i - 1); if (x < W - 1) push(i + 1);
    if (y > 0) push(i - W); if (y < H - 1) push(i + W);
  }
  var enclosed = 0;
  for (var j = 0; j < N; j++) if (!seen[j] && owner[j] !== id){ owner[j] = id; enclosed++; }
  return enclosed;
}

/**
 * Converts an entity's completed trail into owned territory and invokes fill()
 * to claim any interior area enclosed by the loop.
 */
function closeLoop(e){
  var tLen = e.trail.length;
  var prevPct = e.pct;
  if (e.isPlayer){ tripSum += tLen; tripN++; trips.push(tLen); }
  for (var k = 0; k < tLen; k++){ owner[e.trail[k]] = e.id; trail[e.trail[k]] = 0; }
  e.trail = [];
  var enclosed = fill(e.id);
  if (enclosed > 0) lastLoopCloser = e;
  // [DEV-LOG START]
  var totalCells = tLen + enclosed;
  var gainPct = (totalCells * 100 / N).toFixed(1);
  if (tLen >= 4) dlog('[LOOP] ' + e.name + ' trail=' + tLen + ' enclosed=' + enclosed + ' (+' + gainPct + '% from ' + prevPct.toFixed(1) + '%)');
  // [DEV-LOG END]
}

/**
 * Commits the previous tick's pending trail cell (e.pend) onto the 'trail' grid.
 * FIX RATIONALE: Deferred by 1 tick so an entity stepping onto an unowned tile
 * occupies it with its head first; the trail segment behind it only materializes
 * once the head advances out of that cell (unless blocked by the outer arena wall).
 */
function commit(){
  for (var i = 0; i < ents.length; i++){
    var e = ents[i];
    if (!e.alive || e.pend < 0) continue;
    var nx = e.x + DX[e.d], ny = e.y + DY[e.d];
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    trail[e.pend] = e.id; e.trail.push(e.pend); e.pend = -1;
  }
}

/**
 * Advances entity 'e' by 1 cell in direction 'e.d'.
 * Clamps at arena walls (surviving without dying, matching Paper.io rules),
 * cuts any rival trail stepped onto, closes loops upon re-entering home land,
 * or stages 'e.pend' when venturing outside home land.
 */
function move(e){
  if (!e.alive) return;
  var ox = e.x, oy = e.y, nx = ox + DX[e.d], ny = oy + DY[e.d];
  if (nx < 0 || ny < 0 || nx >= W || ny >= H){
    e.px = ox; e.py = oy;
    // [DEV-LOG START]
    e.wallStall++;
    if (e.wallStall === 3) dlog('[WALL-STALL] ' + e.name + ' hitting border at (' + ox + ',' + oy + ') d=' + e.d + ' reason=' + e.lastReason);
    // [DEV-LOG END]
    return;
  }
  e.wallStall = 0;
  var i = ny * W + nx, t = trail[i];
  if (t && t !== e.id){ kill(byId(t), e, 'trail-cut'); e.kills++; }
  e.px = ox; e.py = oy; e.x = nx; e.y = ny;
  if (owner[i] === e.id){
    if (e.trail.length) closeLoop(e);
  } else if (t !== e.id){
    if (!e.trail.length) e.exit = oy * W + ox;
    e.pend = i;
  }
}

/**
 * Resolves head-on collisions (two heads entering the same cell OR swapping cells)
 * BEFORE commit() and move().
 * FIX RATIONALE [RULE-12] & [RULE-06]: If the collision occurs on territory owned
 * by one of the two colliding entities ('aOnOwn' vs 'bOnOwn'), that territory owner
 * wins immediately regardless of total territory %. Only when the collision occurs
 * in empty/neutral land (or land owned by neither colliding party) does the entity
 * with higher territory % ('pct') win, with an exact tie eliminating both.
 */
function resolveHeadOn(){
  var n = ents.length, nx = [], i, j, a, b, tx, ty;
  for (i = 0; i < n; i++){
    a = ents[i]; tx = a.x + DX[a.d]; ty = a.y + DY[a.d];
    nx[i] = (a.alive && tx >= 0 && ty >= 0 && tx < W && ty < H) ? ty * W + tx : a.y * W + a.x;
  }
  for (i = 0; i < n; i++) for (j = i + 1; j < n; j++){
    a = ents[i]; b = ents[j];
    if (!a.alive || !b.alive) continue;
    var cellA = a.y * W + a.x, cellB = b.y * W + b.x;
    if (nx[i] === nx[j] || (nx[i] === cellB && nx[j] === cellA)){
      var aOnOwn = (owner[nx[i]] === a.id) || (owner[cellA] === a.id && owner[nx[j]] === a.id);
      var bOnOwn = (owner[nx[j]] === b.id) || (owner[cellB] === b.id && owner[nx[i]] === b.id);
      if (aOnOwn && !bOnOwn){ kill(b, a, 'head-on-home'); a.kills++; }
      else if (bOnOwn && !aOnOwn){ kill(a, b, 'head-on-home'); b.kills++; }
      else if (a.pct > b.pct){ kill(b, a, 'head-on(' + a.pct.toFixed(1) + '>' + b.pct.toFixed(1) + ')'); a.kills++; }
      else if (b.pct > a.pct){ kill(a, b, 'head-on(' + b.pct.toFixed(1) + '>' + a.pct.toFixed(1) + ')'); b.kills++; }
      else { kill(a, null, 'head-on-tie'); kill(b, null, 'head-on-tie'); }
    }
  }
}

/**
 * Recalculates live territory percentages for all entities and eliminates
 * any living entity whose territory was completely swallowed (c[e.id] === 0).
 * FIX RATIONALE [RULE-11]: Attributes 100% territory enclosure kills to
 * 'lastLoopCloser' when a rival's loop flood-fill swallowed the entity's land.
 */
function recount(){
  var c = new Array(ents.length + 1), i;
  for (i = 0; i < c.length; i++) c[i] = 0;
  for (i = 0; i < N; i++) if (owner[i]) c[owner[i]]++;
  for (i = 0; i < ents.length; i++){
    var e = ents[i];
    e.pct = c[e.id] * 100 / N;
    if (e.pct > e.peak) e.peak = e.pct;
    if (e.alive && c[e.id] === 0 && tick > 3){
      var encloser = (lastLoopCloser && lastLoopCloser !== e && lastLoopCloser.alive) ? lastLoopCloser : null;
      kill(e, encloser, encloser ? 'enclosed' : '0%-land');
      if (encloser) encloser.kills++;
    }
  }
}


// ============================================================================
