# Agent guidance

## Before changing code

- Read this file and the relevant area of `docs/architecture.md`; inspect the
  specific modules involved instead of treating the old monolith as the source
  of truth.
- Keep each change focused on its owning subsystem and preserve existing API,
  database, gameplay, and mobile interaction contracts unless the request says
  otherwise.
- In the change summary, explain the reason for every logical change: what
  requirement or problem prompted it, and why the chosen change addresses it.
  Add inline comments only when they clarify non-obvious algorithms, invariants,
  or architectural decisions.
- Keep architecture and deployment notes in `docs/architecture.md` current when
  module boundaries, routes, or Cloudflare bindings change.

## Cloudflare deployment

- `ghost-io.js` is the Cloudflare Worker entry point. Keep request routing there
  and put endpoint implementations and shared helpers in `src/worker/`.
- The browser game is served from `public/` through Wrangler Static Assets and
  the Worker `ASSETS` binding. Preserve the D1 (`DB`) and KV (`KV`) bindings in
  `wrangler.jsonc`; do not commit credentials or replace deployed resource IDs.
- Deploy with `npx wrangler deploy`. Wrangler bundles Worker ES-module imports
  and serves browser assets; do not introduce a separate build step without an
  explicit requirement.
- The game scripts in `public/js/` are classic scripts loaded in order by
  `public/index.html`. They intentionally share the former IIFE's top-level
  state and functions. Preserve that order and avoid name collisions. Converting
  a script to an ES module requires first making its shared state and
  dependencies explicit.

## Persistent product and gameplay requirements

- Keep the `[DEV-LOG START] ... [DEV-LOG END]` telemetry system, the HUD instant
  copy button (`📋`), and end-of-round/pause copy buttons active unless the
  developer explicitly asks to remove them.
- Enforce strict account isolation: authenticated users must never have
  `Local#` localStorage ghosts injected into matches. Only cloud D1/KV ghosts
  or clean `BOT-N` fillers may be used for authenticated sessions; localStorage
  runs are for unauthenticated guest sessions only.
- Each cloned ghost learns exclusively from one round (three lives or victory).
  Never merge, average, or accumulate behavioral models across matches.
- Ghosts must mirror the competence and style observed in that single round.
  Baseline `BOT-N` fillers must avoid pathfinding stalls and tight spin loops.
- Preserve safe 180-degree U-turns onto an entity's own trail. Track and replay
  early- and late-game loop sizing so ghost loop ambition scales with territory.
- Do not add hardcoded tactical intelligence that makes ghosts smarter or more
  cautious than their owners. Head-on avoidance, trail-threat retreat, hunt
  range, and loop selection must scale with observed player traits.
- Derive loop-closure, home-idle exit, late-game caution, and maximum hunting
  trail thresholds from robust percentiles of the player's single round rather
  than raw outliers or fixed constants. The respawn countdown must attribute the
  killer's name and cause, including territory-enclosure kills.
- For head-on collisions, territory ownership by either colliding entity takes
  priority. On neutral territory or territory owned by neither, the entity with
  higher territory percentage wins.
- Preserve core engine invariants: `ents[0]` is the human player (`id = 1`),
  ghosts occupy IDs `2..5`, and `owner`/`trail` grid buffers use 1-based entity
  IDs with `0` for neutral/empty cells.

## Verification

- Run syntax checks on changed JavaScript.
- Before considering Cloudflare configuration complete, run
  `npx wrangler deploy --dry-run` and check that `/`, browser scripts/styles,
  and the existing `/api/*` routes are still routed by the Worker as intended.
