import { jsonRes, randomHex, hashPassword } from "./helpers.js";

/**
 * Handles both `register` and `login` modes.
 * Enforces 3-14 alphanumeric/underscore usernames and case-insensitive uniqueness
 * via `username_lower` while preserving original display casing in `username`.
 */
export async function handleAuth(request, env) {
  let body;
  try { body = await request.json(); } catch { return jsonRes({ ok: false, error: "Invalid JSON" }, 400); }

  const mode = body.mode === "register" ? "register" : "login";
  const username = String(body.username || "").trim();
  const password = String(body.password || "");

  if (!/^[a-zA-Z0-9_]{3,14}$/.test(username)) {
    return jsonRes({ ok: false, error: "Username must be 3-14 chars (letters, numbers, _)" }, 400);
  }
  if (password.length < 4 || password.length > 64) {
    return jsonRes({ ok: false, error: "Password must be at least 4 characters" }, 400);
  }

  const lower = username.toLowerCase();
  const existing = await env.DB.prepare(
    "SELECT id, username, pass_hash, salt, peak, kills, wins, games, elo FROM users WHERE username_lower = ?"
  ).bind(lower).first();

  if (mode === "register") {
    if (existing) return jsonRes({ ok: false, error: "Username already taken" }, 409);
    const salt = randomHex(12);
    const passHash = await hashPassword(password, salt);
    const token = randomHex(24);
    const now = Date.now();

    const res = await env.DB.prepare(
      "INSERT INTO users (username, username_lower, pass_hash, salt, token, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(username, lower, passHash, salt, token, now).run();

    const userId = res.meta?.last_row_id;
    return jsonRes({
      ok: true,
      token,
      user: { id: userId, username, peak: 0, kills: 0, wins: 0, games: 0, elo: 1000 },
    });
  } else {
    if (!existing) return jsonRes({ ok: false, error: "Account not found" }, 404);
    const checkHash = await hashPassword(password, existing.salt);
    if (checkHash !== existing.pass_hash) {
      return jsonRes({ ok: false, error: "Incorrect password" }, 401);
    }
    // Rotate session token on every login
    const token = randomHex(24);
    await env.DB.prepare("UPDATE users SET token = ? WHERE id = ?").bind(token, existing.id).run();
    return jsonRes({
      ok: true,
      token,
      user: {
        id: existing.id,
        username: existing.username,
        peak: existing.peak,
        kills: existing.kills,
        wins: existing.wins,
        games: existing.games,
        elo: existing.elo,
      },
    });
  }
}
