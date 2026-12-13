// [SECTION 1] GAME CONFIGURATION & CONSTANTS
// Purpose: Centralizes core simulation constants, direction vectors, color
// palettes, tick frequency, and machine-learning confidence thresholds.
// ============================================================================
// Cardinal direction vectors: index 0=Right (+x), 1=Down (+y), 2=Left (-x), 3=Up (-y).
// Turning right (CW) is (d + 1) % 4; turning left (CCW) is (d + 3) % 4; U-turn is (d + 2) % 4.
var DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];

// Distinct neon palette for up to 7 entities; pre-parsed to RGB tuples for fast ImageData minimap writes
var COLORS = ['#4da3ff','#ff5d73','#ffc14d','#59e0a0','#c58bff','#ff8f5a','#5ad7e6'];
var CRGB = COLORS.map(function(h){ return [parseInt(h.substr(1,2),16), parseInt(h.substr(3,2),16), parseInt(h.substr(5,2),16)]; });
var WALL = '#ff2bd6', OUTSIDE = '#0a0b16', FLOOR = '#161a30';

var TICK_MS = 100;               // Fixed simulation step interval (100ms = 10 logic ticks/sec; decoupled from render FPS)
var LIVES = 3;                   // Total lives per round for the human player (rivals respawn indefinitely until out of room)
var MINS = 6;                    // Minimum observed samples in a context bucket before a ghost trusts that specific bucket
var KEY = 'ghostio_runs_v2';     // localStorage key storing offline/guest ghost models
var AUTH_KEY = 'ghostio_tok_v1'; // localStorage key storing persisted Bearer session token
var W = 80, H = 80, N = W * H;   // Arena grid dimensions (80x80 = 6,400 cells)


// ============================================================================
