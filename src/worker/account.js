import { getAuthUser, jsonRes } from "./helpers.js";

/**
 * Restores the current user's profile, their up-to-5 saved ghosts, and any
 * unseen asynchronous battles fought by their ghosts while offline.
 * Automatically marks fetched `battle_logs` as `seen = 1` so the popup shows once.
 */
export async function handleMe(request, env) {
  const user = await getAuthUser(request, env);
  if (!user) return jsonRes({ ok: false, error: "Unauthorized" }, 401);

  const ghostsRes = await env.DB.prepare(
    "SELECT id, slot_num, badge, peak, aggr, caut, max_trail, elo, kills, matches, wins, locked, created_at FROM ghosts WHERE user_id = ? ORDER BY locked DESC, elo DESC, id DESC"
  ).bind(user.id).all();

  const logsRes = await env.DB.prepare(
    "SELECT id, ghost_label, challenger_name, ghost_kills, ghost_won, elo_delta, created_at FROM battle_logs WHERE owner_user_id = ? AND seen = 0 ORDER BY id DESC LIMIT 20"
  ).bind(user.id).all();

  const unseen = logsRes.results || [];
  if (unseen.length > 0) {
    await env.DB.prepare("UPDATE battle_logs SET seen = 1 WHERE owner_user_id = ? AND seen = 0").bind(user.id).run();
  }

  let report = null;
  if (unseen.length > 0) {
    let totalKills = 0, netElo = 0, wins = 0;
    for (const l of unseen) {
      totalKills += l.ghost_kills || 0;
      netElo += l.elo_delta || 0;
      if (l.ghost_won) wins++;
    }
    report = {
      battles: unseen.length,
      kills: totalKills,
      wins,
      netElo,
      logs: unseen.slice(0, 6), // Send top 6 recent entries for compact UI display
    };
  }

  return jsonRes({
    ok: true,
    user,
    ghosts: ghostsRes.results || [],
    report,
  });
}


/**
 * Fetches global Top 15 Players and Top 15 Ghosts ordered by ELO rating.
 */
export async function handleLeaderboards(env) {
  const playersRes = await env.DB.prepare(
    "SELECT username, elo, peak, kills, wins, games FROM users ORDER BY elo DESC, peak DESC LIMIT 15"
  ).all();

  const ghostsRes = await env.DB.prepare(
    "SELECT id, user_id, owner_name, slot_num, badge, elo, kills, matches, wins, peak FROM ghosts ORDER BY elo DESC, kills DESC LIMIT 15"
  ).all();

  return jsonRes({
    ok: true,
    players: playersRes.results || [],
    ghosts: ghostsRes.results || [],
  });
}
