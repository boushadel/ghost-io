// [SECTION 3] API CLIENT, SESSION SYNC & LOCAL GHOST REPOSITORY
// Purpose: Wraps fetch() with automatic Bearer authentication, manages local
// offline fallback runs for guest users, and prunes low-confidence buckets
// before uploading trained behavioral models to Cloudflare KV.
// ============================================================================
function apiFetch(path, opts){
  opts = opts || {};
  var headers = { 'Content-Type': 'application/json' };
  if (authToken) headers['Authorization'] = 'Bearer ' + authToken;
  return fetch(path, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  }).then(function(r){ return r.json(); });
}

function setToken(tok){
  authToken = tok || '';
  try {
    if (authToken) localStorage.setItem(AUTH_KEY, authToken);
    else localStorage.removeItem(AUTH_KEY);
  } catch(e) {}
}

function loadLocalRuns(){
  try {
    var r = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (r && r.runs) return r;
  } catch(e) {}
  return { n: 0, runs: [] };
}

function saveLocalRuns(r){
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch(e) {}
}

/**
 * Generates a simple procedural step-turn script for standard fallback BOT-N
 * entities when fewer than 4 real player ghosts are available.
 */
function genDefault(){
  var s = Math.random() < 0.5 ? 1 : 3, out = [];
  for (var i = 0; i < 40; i++){
    out.push([3 + rnd(7), Math.random() < 0.8 ? s : (s === 1 ? 3 : 1)]);
  }
  return out;
}

/**
 * Selects up to 4 local runs for Guest "My Ghosts" practice mode:
 * top 3 highest peak territory runs + the single most recent run.
 */
function pickLocalGhosts(store){
  var runs = store.runs.slice(), out = [], i;
  var best = runs.slice().sort(function(a, b){ return b.peak - a.peak; });
  var latest = runs.slice().reverse();
  [best[0], best[1], best[2], latest[0]].forEach(function(r){
    if (r && out.indexOf(r) < 0) out.push(r);
  });
  for (i = 3; i < best.length && out.length < 4; i++) {
    if (out.indexOf(best[i]) < 0) out.push(best[i]);
  }
  return out;
}

/**
 * Compresses a player's context-action table before KV serialization by
 * discarding fine-grained buckets with fewer than MINS (6) observations,
 * while always preserving level-4 ('40'/'41') global fallback buckets.
 */
function pruneModel(m){
  var o = {}, k, c;
  for (k in m){
    c = m[k];
    if (k.charAt(0) === '4' || c[0] + c[1] + c[2] + c[3] >= MINS) o[k] = c;
  }
  return o;
}

/**
 * Validates the stored Bearer token against '/api/me' and refreshes
 * 'currentUser', 'myCloudGhosts', and any unseen 'offlineReport'.
 */
function refreshSession(){
  if (!authToken){
    currentUser = null;
    myCloudGhosts = [];
    return Promise.resolve();
  }
  return apiFetch('/api/me').then(function(res){
    if (res && res.ok){
      currentUser = res.user;
      myCloudGhosts = res.ghosts || [];
      if (res.report) offlineReport = res.report;
    } else {
      setToken('');
      currentUser = null;
      myCloudGhosts = [];
    }
  }).catch(function(){});
}


// ============================================================================
