// [WORKER SECTION 1] CRYPTOGRAPHY, AUTHENTICATION & DNA CLASSIFICATION HELPERS
// Purpose: Provides stateless JSON response builders, Web Crypto token/password
// hashing, Bearer token session resolution, input sanitization, and automatic
// archetype badge assignment based on a player's extracted Style DNA.
/**
 * Wraps any plain JS object into an HTTP Response with UTF-8 JSON headers
 * and `no-store` caching so live matchmaking/ELO data is never stale.
 */
export function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json;charset=UTF-8",
      "cache-control": "no-store",
    },
  });
}

/**
 * Generates a cryptographically secure random hexadecimal string.
 * Used for per-user password salts, session Bearer tokens, and unique KV keys.
 */
export function randomHex(bytes = 16) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Computes a salted SHA-256 hex digest using the Web Crypto API.
 * Salt is prepended (`salt:password`) to prevent rainbow-table lookups.
 */
export async function hashPassword(password, salt) {
  const enc = new TextEncoder().encode(salt + ":" + password);
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Resolves the authenticated user row from the `Authorization: Bearer <token>` header.
 * Returns `null` if missing, malformed, or unmatched in D1 (guest session).
 */
export async function getAuthUser(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || token.length < 16) return null;
  return await env.DB.prepare(
    "SELECT id, username, peak, kills, wins, games, elo FROM users WHERE token = ?"
  ).bind(token).first();
}

/**
 * Assigns a human-readable archetype badge to a cloned ghost based on its
 * dominant behavioral traits recorded during the human player's single round.
 * Evaluated in priority order from most specialized combat/expansion style
 * down to the general-purpose "Phantom" fallback.
 */
export function classifyGhostBadge(aggr, caut, maxTrail, stealPref, wallPref, defendPref) {
  if (aggr >= 0.68) return "🗡️ Hunter";       // Frequently chases & cuts rival trails
  if (stealPref >= 0.55) return "🏴‍☠️ Raider";   // Prefers carving territory directly from rivals
  if (defendPref >= 0.68) return "🏰 Warden";    // Aggressively intercepts intruders inside home land
  if (wallPref >= 0.68) return "🧱 Wall-Hugger"; // Hugs outer arena borders for safe expansion
  if (caut >= 0.68 && maxTrail <= 26) return "🛡️ Defender"; // Short loops, retreats early on threat
  if (maxTrail >= 42) return "👑 Greedy";        // Takes huge, risky high-reward loops
  return "👻 Phantom";                           // Balanced / adaptive playstyle
}

/**
 * Safely coerces client-submitted telemetry numbers into bounded finite values
 * to prevent NaN/Infinity or out-of-range payloads from corrupting D1/KV.
 */
export function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}


// ============================================================================
