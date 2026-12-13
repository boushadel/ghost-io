import { getAuthUser, jsonRes } from "./helpers.js";

/**
 * Selects up to 4 rival ghosts from D1 based on the requested game mode, then
 * hydrates each ghost's full neural/context model & trip templates from KV in parallel.
 * Modes:
 *   - 'mine'   : Practice against the logged-in user's own saved ghosts.
 *   - 'friend' : Challenge up to 4 ghosts belonging to a specific username.
 *   - 'ghost'  : Leaderboard revenge mode; guarantees target `ghostId` + up to 3
 *                teammates from the same owner, backfilled with random global ghosts.
 *   - 'others' : Standard ranked matchmaking against random ghosts from other users.
 */
export async function handleMatch(request, env) {
  let body = {};
  try { body = await request.json(); } catch {}

  const user = await getAuthUser(request, env);
  const mode = body.mode || "others";
  let rows = [];

  if (mode === "mine") {
    if (!user) return jsonRes({ ok: true, ghosts: [] });
    const res = await env.DB.prepare(
      "SELECT * FROM ghosts WHERE user_id = ? ORDER BY elo DESC, id DESC LIMIT 4"
    ).bind(user.id).all();
    rows = res.results || [];
  } else if (mode === "friend") {
    const target = String(body.targetName || "").trim().toLowerCase();
    if (!target) return jsonRes({ ok: false, error: "Enter a player name" }, 400);
    const friend = await env.DB.prepare(
      "SELECT id, username FROM users WHERE username_lower = ?"
    ).bind(target).first();
    if (!friend) return jsonRes({ ok: false, error: "Player not found" }, 404);
    const res = await env.DB.prepare(
      "SELECT * FROM ghosts WHERE user_id = ? ORDER BY elo DESC, id DESC LIMIT 4"
    ).bind(friend.id).all();
    rows = res.results || [];
    if (!rows.length) {
      return jsonRes({ ok: false, error: friend.username + " has no saved ghosts yet" }, 404);
    }
  } else if (mode === "ghost") {
    const ghostId = Number(body.ghostId || 0);
    const primary = await env.DB.prepare("SELECT * FROM ghosts WHERE id = ?").bind(ghostId).first();
    if (!primary) return jsonRes({ ok: false, error: "Ghost not found" }, 404);
    rows.push(primary);
    const teammates = await env.DB.prepare(
      "SELECT * FROM ghosts WHERE user_id = ? AND id != ? ORDER BY elo DESC LIMIT 3"
    ).bind(primary.user_id, primary.id).all();
    rows = rows.concat(teammates.results || []);
    if (rows.length < 4) {
      const fillers = await env.DB.prepare(
        "SELECT * FROM ghosts WHERE id != ? AND user_id != ? ORDER BY RANDOM() LIMIT ?"
      ).bind(primary.id, primary.user_id, 4 - rows.length).all();
      rows = rows.concat(fillers.results || []);
    }
  } else {
    const excludeId = user ? user.id : -1;
    const res = await env.DB.prepare(
      "SELECT * FROM ghosts WHERE user_id != ? ORDER BY RANDOM() LIMIT 4"
    ).bind(excludeId).all();
    rows = res.results || [];
  }

  // Hydrate each ghost's behavioral brain & style DNA from KV in parallel
  // FIX RATIONALE [RULE-11]: Hydrate player-observed `maxHuntTrail`, `maxHomeIdle`, and `lateCaut`
  // from KV (with trait-proportional fallbacks for legacy ghosts) so tactical thresholds reflect
  // the individual player's round rather than fixed constants.
  const hydrated = await Promise.all(
    rows.map(async (r) => {
      let brain = null;
      try {
        brain = await env.KV.get(r.kv_key, "json");
      } catch {}
      const fallbackMaxHunt = Math.max(4, Math.round((1 - r.caut) * r.max_trail * 0.8 + r.aggr * 6));
      const fallbackAwareness = Math.min(0.95, (r.aggr + r.caut) * 0.6);
      const fallbackHomeIdle = Math.max(5, Math.min(20, Math.round(18 - r.aggr * 10 - fallbackAwareness * 6)));
      return {
        dbId: r.id,
        ownerId: r.user_id,
        ownerName: r.owner_name,
        slotNum: r.slot_num,
        badge: r.badge,
        elo: r.elo,
        peak: r.peak,
        aggr: r.aggr,
        caut: r.caut,
        lateCaut: brain?.lateCaut ?? r.caut,
        maxTrail: r.max_trail,
        earlyMaxTrail: brain?.earlyMaxTrail ?? Math.min(r.max_trail, 26),
        lateMaxTrail: brain?.lateMaxTrail ?? r.max_trail,
        maxHuntTrail: brain?.maxHuntTrail ?? fallbackMaxHunt,
        maxHomeIdle: Math.min(20, brain?.maxHomeIdle ?? fallbackHomeIdle),
        wallPref: brain?.wallPref ?? 0.35,
        stealPref: brain?.stealPref ?? 0.3,
        spinBias: brain?.spinBias ?? 0,
        defendPref: brain?.defendPref ?? 0.5,
        uturnRate: brain?.uturnRate ?? 0.03,
        awareness: brain?.awareness ?? fallbackAwareness,
        model: brain?.model || null,
        trips: brain?.trips || null,
      };
    })
  );

  return jsonRes({ ok: true, ghosts: hydrated });
}
