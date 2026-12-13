import { getAuthUser, jsonRes } from "./helpers.js";

/**
 * Allows an authenticated user to toggle the protection lock (`locked = 0|1`)
 * or permanently delete one of their own ghost slots (cleaning up both D1 & KV).
 */
export async function handleManageGhost(request, env) {
  const user = await getAuthUser(request, env);
  if (!user) return jsonRes({ ok: false, error: "Unauthorized" }, 401);

  let body;
  try { body = await request.json(); } catch { return jsonRes({ ok: false, error: "Invalid JSON" }, 400); }

  const ghostId = Number(body.ghostId || 0);
  const action = body.action;

  const ghost = await env.DB.prepare(
    "SELECT id, user_id, locked, kv_key FROM ghosts WHERE id = ? AND user_id = ?"
  ).bind(ghostId, user.id).first();

  if (!ghost) return jsonRes({ ok: false, error: "Ghost not found" }, 404);

  if (action === "toggle_lock") {
    const nextLock = ghost.locked ? 0 : 1;
    await env.DB.prepare("UPDATE ghosts SET locked = ? WHERE id = ?").bind(nextLock, ghost.id).run();
    return jsonRes({ ok: true, locked: nextLock });
  } else if (action === "delete") {
    await env.DB.prepare("DELETE FROM ghosts WHERE id = ?").bind(ghost.id).run();
    try { await env.KV.delete(ghost.kv_key); } catch {}
    return jsonRes({ ok: true });
  }

  return jsonRes({ ok: false, error: "Unknown action" }, 400);
}
