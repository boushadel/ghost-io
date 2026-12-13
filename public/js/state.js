// [SECTION 2] GLOBAL GAME STATE, GRID BUFFERS & DIAGNOSTIC LOGGER
// Purpose: Holds mutable round state, flat TypedArray grid buffers for O(1)
// cell lookups, cloud session cache, and the persistent Dev Log system.
// ============================================================================
var cv = document.getElementById('cv'), ctx = cv.getContext('2d');
var chipsEl = document.getElementById('chips'), timeEl = document.getElementById('time');
var ov = document.getElementById('ov'), card = document.getElementById('card'), stage = document.getElementById('stage');

// Offscreen 80x80 1:1 pixel buffer for the minimap; updated via direct Uint8ClampedArray writes each tick
var mini = document.createElement('canvas'); mini.width = W; mini.height = H;
var mctx = mini.getContext('2d'), mimg = mctx.createImageData(W, H);

var owner;          // Uint8Array(6400): stores 1-based entity ID owning each cell (0 = neutral floor)
var trail;          // Uint8Array(6400): stores 1-based entity ID of active exposed trail in each cell (0 = none)
var ents = [];      // Active entity list; ents[0] is always the human player (id=1), ents[1..4] are AI ghosts/bots
var player = null;  // Direct pointer to ents[0]
var lastLoopCloser = null; // Entity that closed a loop on the current tick (for attributing 100% territory enclosure kills)
var tick = 0;       // Monotonic simulation tick counter for the current round
var running = false;// True while the simulation & animation loop are active
var cell = 16;      // Dynamic pixel size of 1 grid cell, recalculated on viewport resize
var dpr = 1, cw = 0, ch = 0;
var q = [];         // Buffered turn queue (max 2 inputs) so rapid two-finger/quick swipes execute cleanly on consecutive ticks
var tripSum = 0, tripN = 0, trips = [];
var last = 0, acc = 0;
var toast = { msg: '', until: 0 };

// Cloud account & matchmaking session state
var authToken = '';
try { authToken = localStorage.getItem(AUTH_KEY) || ''; } catch(e) {}
var currentUser = null;     // Authenticated user object { id, username, elo, peak, kills, wins, games }
var myCloudGhosts = [];     // User's up-to-5 ghosts fetched from D1
var offlineReport = null;   // Unseen offline battle summary fetched on login/boot
var gameMode = 'others';    // Selected matchmaking mode: 'others' | 'mine' | 'friend' | 'ghost'
var friendQuery = '';       // Username entered in 'friend' challenge mode
var challengeGhostId = 0;   // Target ghost DB ID when challenging from Leaderboards
var lastMatchConfig = null; // Preserves match parameters for instant "Play again"

// [DEV-LOG START] [RULE-03] Comprehensive diagnostic ring-buffer logger
// FIX RATIONALE: Added persistent telemetry ring-buffer and instant HUD/modal copy
// buttons so mobile gameplay bugs (spinning, stalling, spawn failures) can be
// diagnosed from exact tick-by-tick logs without needing desktop DevTools.
var devLogs = [];
function dlog(msg){
  if (devLogs.length >= 800) devLogs.shift();
  devLogs.push('T' + tick + ' ' + msg);
}
function copyDevLog(btnEl){
  var text = '=== GHOST.IO DEV LOG (' + devLogs.length + ' entries) ===\n' + devLogs.join('\n');
  function done(){
    if (btnEl){
      var prev = btnEl.textContent;
      btnEl.textContent = btnEl.id === 'devHudBtn' ? '✅' : '✅ Copied! Paste in chat';
      setTimeout(function(){ if (btnEl) btnEl.textContent = prev; }, 1800);
    }
  }
  if (navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(text).then(done).catch(fallbackCopy);
  } else {
    fallbackCopy();
  }
  // Fallback copy via hidden textarea for mobile WebViews that block async Clipboard API
  function fallbackCopy(){
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try { document.execCommand('copy'); } catch(e) {}
    document.body.removeChild(ta);
    done();
  }
}
var devHudBtn = document.getElementById('devHudBtn');
if (devHudBtn){
  devHudBtn.addEventListener('touchstart', function(ev){ ev.stopPropagation(); }, { passive: true });
  devHudBtn.onclick = function(ev){ ev.stopPropagation(); copyDevLog(devHudBtn); };
}
// [DEV-LOG END]

// Shared utility helpers
function rnd(n){ return Math.floor(Math.random() * n); }
function byId(id){ return ents[id - 1]; }
function esc(s){
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}


// ============================================================================
