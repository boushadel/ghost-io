// [SECTION 8] CANVAS RENDERING ENGINE & MINIMAP COMPOSITOR
// Purpose: Renders smooth 60/120fps sub-tick interpolated movement on top of
// the 10Hz grid simulation, culls off-screen tiles, draws respawn/kill UI
// overlays, and composites the top-right radar minimap.
// ============================================================================

/**
 * Updates the 80x80 offscreen minimap ImageData pixel-by-pixel from owner[].
 */
function updateMini(){
  var d = mimg.data, i, o;
  for (i = 0; i < N; i++){
    o = owner[i];
    d[i * 4] = o ? CRGB[o - 1][0] : 22;
    d[i * 4 + 1] = o ? CRGB[o - 1][1] : 26;
    d[i * 4 + 2] = o ? CRGB[o - 1][2] : 48;
    d[i * 4 + 3] = 255;
  }
  mctx.putImageData(mimg, 0, 0);
}

/**
 * Main render pass. Parameter 'a' in [0, 1] is the fractional sub-tick
 * interpolation progress between (px, py) and (x, y) for silky motion.
 */
function draw(a){
  if (!ents.length || !cw) return;
  var p = player, vw = cw / cell, vh = ch / cell;
  var hx = p.px + (p.x - p.px) * a + 0.5, hy = p.py + (p.y - p.py) * a + 0.5;
  var camX = Math.max(-2, Math.min(W + 2 - vw, hx - vw / 2));
  var camY = Math.max(-2, Math.min(H + 2 - vh, hy - vh / 2));
  var i, o, x, y, e;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = OUTSIDE; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(dpr, 0, 0, dpr, -Math.round(camX * cell * dpr), -Math.round(camY * cell * dpr));

  // Arena neon border wall & floor
  ctx.fillStyle = WALL; ctx.fillRect(-cell, -cell, (W + 2) * cell, (H + 2) * cell);
  ctx.fillStyle = FLOOR; ctx.fillRect(0, 0, W * cell, H * cell);

  // Viewport culling bounds: only iterate cells currently visible on screen
  var x0 = Math.max(0, Math.floor(camX)), x1 = Math.min(W, Math.ceil(camX + vw));
  var y0 = Math.max(0, Math.floor(camY)), y1 = Math.min(H, Math.ceil(camY + vh));

  ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1; ctx.beginPath();
  for (x = x0; x <= x1; x++){ ctx.moveTo(x * cell, y0 * cell); ctx.lineTo(x * cell, y1 * cell); }
  for (y = y0; y <= y1; y++){ ctx.moveTo(x0 * cell, y * cell); ctx.lineTo(x1 * cell, y * cell); }
  ctx.stroke();

  // Render owned territory blocks and active trails
  for (y = y0; y < y1; y++) for (x = x0; x < x1; x++){
    i = y * W + x;
    o = owner[i];
    if (o){ ctx.globalAlpha = 0.42; ctx.fillStyle = ents[o - 1].color; ctx.fillRect(x * cell, y * cell, cell, cell); }
    o = trail[i];
    if (o){ ctx.globalAlpha = 0.9; ctx.fillStyle = ents[o - 1].color; ctx.fillRect(x * cell + 1, y * cell + 1, cell - 2, cell - 2); }
  }

  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(255,43,214,.35)'; ctx.lineWidth = cell * 0.5;
  ctx.strokeRect(cell * 0.25, cell * 0.25, W * cell - cell * 0.5, H * cell - cell * 0.5);

  // Render living entity heads (with eyes on AI ghosts to distinguish them from the human player)
  for (i = 0; i < ents.length; i++){
    e = ents[i];
    if (!e.alive) continue;
    var ex = (e.px + (e.x - e.px) * a) * cell, ey = (e.py + (e.y - e.py) * a) * cell;
    ctx.fillStyle = e.color; ctx.fillRect(ex - 1, ey - 1, cell + 2, cell + 2);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = e.isPlayer ? 2 : 1; ctx.strokeRect(ex - 1, ey - 1, cell + 2, cell + 2);
    if (!e.isPlayer){
      ctx.fillStyle = '#fff';
      var s = Math.max(2, cell * 0.2);
      ctx.fillRect(ex + cell * 0.2, ey + cell * 0.25, s, s);
      ctx.fillRect(ex + cell * 0.6, ey + cell * 0.25, s, s);
    }
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Player respawn countdown overlay
  // FIX RATIONALE [RULE-11]: Display the name and kill cause of whichever ghost eliminated
  // the player directly above the respawn countdown timer.
  if (!p.alive && p.deaths < LIVES){
    var rem = p.respawn - tick, fs = Math.round(Math.min(cw, ch) * 0.28);
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(10,12,24,.58)'; ctx.fillRect(0, 0, cw, ch);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.font = '700 ' + fs + 'px system-ui,sans-serif';
    ctx.fillText(rem > 0 ? String(Math.ceil(rem / 10)) : '...', cw / 2, ch / 2 + fs * 0.12);
    var killerTitle = p.lastKiller ? ('Killed by ' + p.lastKiller) : 'You died';
    var causeLabel = p.lastKillCause ? (' (' + p.lastKillCause + ')') : '';
    ctx.fillStyle = p.lastKillerColor || '#ff5d73';
    ctx.font = '700 18px system-ui,sans-serif';
    ctx.fillText(killerTitle + causeLabel, cw / 2, ch / 2 - fs * 0.78);
    ctx.fillStyle = '#e8ebff';
    ctx.font = '600 14px system-ui,sans-serif';
    ctx.fillText((LIVES - p.deaths) + (LIVES - p.deaths === 1 ? ' life' : ' lives') + ' left', cw / 2, ch / 2 - fs * 0.54);
  }

  // Elimination territory-capture toast notification
  if (tick < toast.until){
    ctx.globalAlpha = Math.min(1, (toast.until - tick) / 8);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.font = '700 18px system-ui,sans-serif';
    ctx.fillText(toast.msg, cw / 2, ch - 40);
    ctx.globalAlpha = 1;
  }

  // Top-right radar minimap with camera viewport box and live head blips
  var ms = Math.round(Math.min(92, cw * 0.26)), mx = cw - ms - 6, my = 6;
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = 0.9; ctx.drawImage(mini, mx, my, ms, ms);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = WALL; ctx.lineWidth = 2; ctx.strokeRect(mx, my, ms, ms);
  ctx.save(); ctx.beginPath(); ctx.rect(mx, my, ms, ms); ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1;
  ctx.strokeRect(mx + camX / W * ms, my + camY / H * ms, vw / W * ms, vh / H * ms);
  ctx.restore();
  for (i = 0; i < ents.length; i++){
    e = ents[i];
    if (!e.alive) continue;
    var dx = mx + (e.x + 0.5) / W * ms, dy = my + (e.y + 0.5) / H * ms, r = e.isPlayer ? 3 : 2;
    ctx.fillStyle = e.isPlayer ? '#fff' : e.color;
    ctx.fillRect(dx - r, dy - r, r * 2, r * 2);
  }
}

function resize(){
  cw = stage.clientWidth; ch = stage.clientHeight;
  cell = Math.max(12, Math.min(28, Math.round(Math.min(cw, ch) / 22)));
  dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
  draw(1);
}


// ============================================================================
