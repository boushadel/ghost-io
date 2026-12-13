# Ghost.io architecture

## Runtime and source layout

Wrangler deploys the Cloudflare Worker from `ghost-io.js`. Worker ES modules
under `src/worker/` own the D1/KV API:

| Module | Responsibility |
| --- | --- |
| `src/worker/helpers.js` | JSON responses, authentication, hashing, validation, and ghost classification |
| `src/worker/auth.js` | `POST /api/auth` |
| `src/worker/account.js` | `GET /api/me` and `GET /api/leaderboards` |
| `src/worker/match.js` | `POST /api/match` |
| `src/worker/report.js` | `POST /api/report` and ghost/model persistence |
| `src/worker/ghosts.js` | `POST /api/ghosts/manage` |

The Worker entry dispatches those routes and sends all other requests to the
Wrangler Static Assets binding (`ASSETS`). Wrangler serves `public/index.html`
at `/`, plus its referenced styles and scripts. `wrangler.jsonc` keeps the
Cloudflare D1 binding `DB` and KV binding `KV`.

## Browser game

- `public/index.html`: page structure and ordered script loading.
- `public/style.css`: mobile-first page and HUD styling.
- `public/js/config.js`: board dimensions, colors, and simulation constants.
- `public/js/state.js`: shared game state, diagnostics, and common helpers.
- `public/js/api.js`: session, API client, and local ghost repository.
- `public/js/entities.js`: entity creation, spawning, and elimination.
- `public/js/physics.js`: movement, territory, and collision rules.
- `public/js/learning.js`: single-round player behavior and style learning.
- `public/js/ai.js`: ghost policy and pathfinding.
- `public/js/rendering.js`: canvas and minimap rendering.
- `public/js/ui.js`: input, screens, match lifecycle, and simulation loop.

The browser scripts are classic scripts rather than isolated ES modules because
the original game is one IIFE whose functions share mutable state. The HTML
loads them synchronously in dependency order, preserving those bindings without
rewriting gameplay. Keep shared declarations unique and in their owning script.
If a future change converts a script to an ES module, first replace implicit
cross-file globals with explicit imports and exports and verify load order.

## Data contracts

Cloudflare D1 stores:

- `users(id, username, username_lower, pass_hash, salt, token, peak, kills, wins, games, elo, created_at)`
- `ghosts(id, user_id, owner_name, slot_num, badge, peak, aggr, caut, max_trail, elo, kills, matches, wins, locked, kv_key, created_at)`
- `battle_logs(id, owner_user_id, ghost_label, challenger_name, ghost_kills, ghost_won, elo_delta, seen, created_at)`

Cloudflare KV stores serialized single-round ghost brains and trip templates.
The browser game is an 80x80 territory-capture simulation; entity IDs and grid
ownership conventions are documented in `AGENTS.md`.

## Deploy and check

Deploy with `npx wrangler deploy`. There is no separate front-end build step:
Wrangler bundles Worker module imports and publishes `public/` as static assets.
Use `npx wrangler deploy --dry-run` to verify the Worker bundle and asset
configuration before deployment.
