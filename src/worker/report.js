import { getAuthUser, jsonRes, clampNum, classifyGhostBadge, randomHex } from "./helpers.js";

/**
 * Processes end-of-round results in 3 transactional steps:
 *   1. Updates ELO & match counters for each rival D1 ghost (when `ranked = true`,
 *      ignoring any ghost owned by the challenger to prevent self-boosting) and
 *      inserts an unseen `battle_logs` entry for each ghost's owner.
 *   2. Updates the authenticated player's ELO rating, peak territory, and career stats.
 *   3. [RULE-07] If the player made >= 40 decisions (`ns >= 40`) in THIS single round,
 *      saves their newly trained behavioral model & trips to KV and registers a new
 *      ghost slot in D1 (max 5 slots; evicts lowest-ELO unlocked ghost when full).
 */
export async function handleReport(request, env) {
  let body;
  try { body = await request.json(); } catch { return jsonRes({ ok: false, error: "Invalid JSON" }, 400); }

  const user = await getAuthUser(request, env);
  const round = body.round || {};
  const opponents = Array.isArray(body.opponents) ? body.opponents : [];
  const ranked = Boolean(body.ranked);

  const peak = clampNum(round.peak, 0, 100, 0);
  const kills = Math.round(clampNum(round.kills, 0, 50, 0));
  const ns = Math.round(clampNum(round.ns, 0, 100000, 0));
  const won = Boolean(round.won);
  const aggr = Math.round(clampNum(round.aggr, 0.05, 0.95, 0.4) * 100) / 100;
  const caut = Math.round(clampNum(round.caut, 0.05, 0.95, 0.4) * 100) / 100;
  const lateCaut = Math.round(clampNum(round.lateCaut, 0.05, 0.96, caut) * 100) / 100;
  const maxTrail = Math.round(clampNum(round.maxTrail, 10, 80, 20));
  const earlyMaxTrail = Math.round(clampNum(round.earlyMaxTrail, 10, 72, Math.min(maxTrail, 24)));
  const lateMaxTrail = Math.round(clampNum(round.lateMaxTrail, 10, 80, maxTrail));
  const maxHuntTrail = Math.round(clampNum(round.maxHuntTrail, 2, 60, 6));
  const maxHomeIdle = Math.round(clampNum(round.maxHomeIdle, 4, 20, 10));
  const wallPref = Math.round(clampNum(round.wallPref, 0, 1, 0.35) * 100) / 100;
  const stealPref = Math.round(clampNum(round.stealPref, 0, 1, 0.3) * 100) / 100;
  const spinBias = Math.round(clampNum(round.spinBias, -1, 1, 0) * 100) / 100;
  const defendPref = Math.round(clampNum(round.defendPref, 0, 1, 0.5) * 100) / 100;
  const uturnRate = Math.round(clampNum(round.uturnRate, 0, 0.5, 0.03) * 1000) / 1000;
  const awareness = Math.round(clampNum(round.awareness, 0.05, 0.98, 0.5) * 100) / 100;

  const challengerName = user ? user.username : "Guest";
  const challengerElo = user ? user.elo : 1000;
  const challengerId = user ? user.id : -1;

  // Step 1: Update ELO ratings & offline battle logs for rival D1 ghosts
  let oppEloSum = 0, oppCount = 0;
  const eloUpdates = [];

  if (ranked) {
    for (const opp of opponents) {
      const dbId = Number(opp.dbId || 0);
      if (!dbId) continue;
      const gRow = await env.DB.prepare(
        "SELECT id, user_id, owner_name, slot_num, elo FROM ghosts WHERE id = ?"
      ).bind(dbId).first();
      if (!gRow || gRow.user_id === challengerId) continue;

      oppEloSum += gRow.elo;
      oppCount++;

      const killsByGhost = Math.round(clampNum(opp.killsOnPlayer, 0, 10, 0));
      const killedByPlayer = Math.round(clampNum(opp.killedByPlayer, 0, 10, 0));
      const oppPeak = clampNum(opp.peak, 0, 100, 0);

      // Performance score for ELO: 1.0 if ghost killed player, 0.75 if ghost out-peaked losing player, 0.0 if beaten
      let ghostScore = 0.4;
      if (killsByGhost > 0) ghostScore = 1.0;
      else if (!won && oppPeak > peak) ghostScore = 0.75;
      else if (won || killedByPlayer > 0) ghostScore = 0.0;

      const expectedGhost = 1 / (1 + Math.pow(10, (challengerElo - gRow.elo) / 400));
      let delta = Math.round(24 * (ghostScore - expectedGhost));
      delta = Math.max(-18, Math.min(24, delta));

      const newGhostElo = Math.max(100, gRow.elo + delta);
      const ghostWon = ghostScore >= 0.75 ? 1 : 0;

      await env.DB.prepare(
        "UPDATE ghosts SET elo = ?, kills = kills + ?, matches = matches + 1, wins = wins + ? WHERE id = ?"
      ).bind(newGhostElo, killsByGhost, ghostWon, gRow.id).run();

      const label = gRow.owner_name + "#" + gRow.slot_num;
      await env.DB.prepare(
        "INSERT INTO battle_logs (owner_user_id, ghost_label, challenger_name, ghost_kills, ghost_won, elo_delta, seen, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)"
      ).bind(gRow.user_id, label, challengerName, killsByGhost, ghostWon, delta, Date.now()).run();

      eloUpdates.push({ label, delta, newElo: newGhostElo });
    }
  }

  // Step 2: Update Player ELO & Career Stats (if logged in)
  let playerDelta = 0;
  let updatedUser = user;
  if (user) {
    if (ranked && oppCount > 0) {
      const avgOppElo = oppEloSum / oppCount;
      const expectedPlayer = 1 / (1 + Math.pow(10, (avgOppElo - user.elo) / 400));
      const playerScore = won ? 1.0 : Math.min(0.6, kills * 0.12);
      playerDelta = Math.round(26 * (playerScore - expectedPlayer));
      playerDelta = Math.max(-16, Math.min(28, playerDelta));
    }
    const newPlayerElo = Math.max(100, user.elo + playerDelta);
    const newPeak = Math.max(user.peak, peak);

    await env.DB.prepare(
      "UPDATE users SET elo = ?, peak = ?, kills = kills + ?, wins = wins + ?, games = games + 1 WHERE id = ?"
    ).bind(newPlayerElo, newPeak, kills, won ? 1 : 0, user.id).run();

    updatedUser = {
      ...user,
      elo: newPlayerElo,
      peak: newPeak,
      kills: user.kills + kills,
      wins: user.wins + (won ? 1 : 0),
      games: user.games + 1,
    };
  }

  // Step 3: Save Player's New Single-Round Ghost to D1 + KV (max 5 slots per user)
  let ghostSaved = false;
  let ghostMsg = "";
  const badge = classifyGhostBadge(aggr, caut, maxTrail, stealPref, wallPref, defendPref);

  if (user && ns >= 40 && round.model) {
    // Query ordered by `locked ASC, elo ASC` so the first row is the best candidate for eviction
    const existingRes = await env.DB.prepare(
      "SELECT id, slot_num, elo, locked, kv_key FROM ghosts WHERE user_id = ? ORDER BY locked ASC, elo ASC, id ASC"
    ).bind(user.id).all();
    const existingGhosts = existingRes.results || [];

    let slotNum = 1;
    let evicted = null;

    if (existingGhosts.length < 5) {
      const usedSlots = new Set(existingGhosts.map((g) => g.slot_num));
      while (usedSlots.has(slotNum) && slotNum <= 5) slotNum++;
    } else {
      evicted = existingGhosts.find((g) => g.locked === 0) || null;
      if (!evicted) {
        ghostMsg = "All 5 ghost slots are locked — unlock one to save new ghosts.";
      } else {
        slotNum = evicted.slot_num;
      }
    }

    if (existingGhosts.length < 5 || evicted) {
      if (evicted) {
        await env.DB.prepare("DELETE FROM ghosts WHERE id = ?").bind(evicted.id).run();
        try { await env.KV.delete(evicted.kv_key); } catch {}
      }
      const kvKey = "ghost:" + user.id + ":" + Date.now() + ":" + randomHex(4);
      // FIX RATIONALE [RULE-11]: Persist player-observed `lateCaut`, `maxHuntTrail`, and `maxHomeIdle`
      // inside KV brainPayload so each ghost replays its owner's exact hunting/idle/caution limits.
      const brainPayload = JSON.stringify({
        model: round.model,
        trips: Array.isArray(round.trips) ? round.trips.slice(0, 40) : [],
        earlyMaxTrail,
        lateMaxTrail,
        maxHuntTrail,
        maxHomeIdle,
        lateCaut,
        wallPref,
        stealPref,
        spinBias,
        defendPref,
        uturnRate,
        awareness,
      });

      await env.KV.put(kvKey, brainPayload);
      await env.DB.prepare(
        "INSERT INTO ghosts (user_id, owner_name, slot_num, badge, peak, aggr, caut, max_trail, elo, kills, matches, wins, locked, kv_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1000, 0, 0, 0, 0, ?, ?)"
      ).bind(user.id, user.username, slotNum, badge, peak, aggr, caut, maxTrail, kvKey, Date.now()).run();

      ghostSaved = true;
      ghostMsg = "Saved as " + user.username + "#" + slotNum + " (" + badge + ")";
    }
  } else if (!user && ns >= 40) {
    ghostMsg = "Style learned: " + badge + " — Login to save your ghost online!";
  }

  return jsonRes({
    ok: true,
    user: updatedUser,
    playerDelta,
    eloUpdates,
    ghostSaved,
    ghostMsg,
    badge,
  });
}
