// Every tuning number and colour in one place. The pitch is a fixed 1280x720 logical
// area; the renderer scales it to the window, so no rule below depends on screen size.
// Game: KICKOFF! Street Strikers — 3v3 arcade soccer, 90-second matches.

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

/** Logical pitch size, in pixels. Goals sit on the left and right ends. */
export const PITCH = {
  width: 1280,
  height: 720,
  // Playable bounds inside the crowd stands.
  left: 70,
  right: 1210,
  top: 96,
  bottom: 624,
  goalHalf: 62, // half the goal mouth height
  goalDepth: 26,
};

export const MATCH_SECONDS = 90;
export const GOAL_CELEBRATION_SECONDS = 2.6;
export const KICKOFF_COUNTDOWN_SECONDS = 3;

export const PLAYER = {
  radius: 15,
  walkSpeed: 255,
  sprintSpeed: 375,
  accel: 2600,
  // Stamina: sprinting drains it, resting restores it; a tired player slows down.
  // Passing and shooting reward shaping a move instead of chasing the ball.
  staminaMax: 100,
  sprintDrain: 34,
  staminaRegen: 20,
  tiredBelow: 25,
  tiredSpeedFactor: 0.82,
  tackleCost: 12,
  tackleRange: 30,
  tackleCooldown: 0.9,
  controlRadius: 27,
  stealRadius: 24,
  stealCooldown: 0.85,
};

export const BALL = {
  radius: 10,
  friction: 0.35, // per second, exponential damping
  stopSpeed: 12,
  maxSpeed: 980,
  passSpeed: 560,
  shotSpeedMin: 540,
  shotSpeedMax: 980,
  shotChargeSeconds: 0.55,
  shotRiseMax: 300, // upward velocity of a full-power shot: the shot rises
  gravity: 900, // pulls the ball's height back down
  kickoffSpeed: 0,
};

export const AI = {
  // How often the AI re-picks its target (seconds); keeps decisions stable.
  thinkInterval: 0.12,
  pressRadius: 240,
  supportDistance: 170,
  shootRange: 300,
  shootChance: 0.9,
  passChance: 0.35,
  keeperReaction: 0.9,
  keeperSpeed: 260,
  keeperDiveSpeed: 380,
};

export const TEAMS = {
  // Street clubs of the Rooftop League. Home attacks right, away attacks left.
  // Format: 3v3 outfield plus a goalkeeper per side — 4v4 on the pitch.
  home: { name: 'NEON AZURE', short: 'AZU', club: 'AZURE', kit: '#22b8f0', kitDark: '#0b5fa8', trim: '#ff2e88', stripe: '#ff2e88', keeperKit: '#f2c94c', keeperDark: '#8a6d00' },
  away: { name: 'MONSTERS', short: 'MON', club: 'MONSTERS', kit: '#e0492f', kitDark: '#8f1d10', trim: '#f2c94c', stripe: '#f2c94c', keeperKit: '#4ade80', keeperDark: '#166534' },
};

/** Original stylised character looks: one skin tone and hair style per
 *  squad number, so each player reads as a person at gameplay scale. */
export const SKINS = ['#c98a5a', '#8a5a34', '#f0c8a0', '#5a3a22'];
export const HAIRS = ['afro', 'short', 'headband', 'cap', 'mohawk', 'bun'];

/** Difficulty presets, chosen on the title screen (1/2/3). */
export const DIFFICULTY = {
  rookie: { label: 'ROOKIE', keeperSpeed: 0.85, keeperDive: 0.85, aiShoot: 0.7, aiPress: 0.9, desc: 'Relaxed — learn the moves' },
  street: { label: 'STREET', keeperSpeed: 1, keeperDive: 1, aiShoot: 1, aiPress: 1, desc: 'The real rooftop game' },
  pro: { label: 'PRO', keeperSpeed: 1.15, keeperDive: 1.15, aiShoot: 1.15, aiPress: 1.1, desc: 'Keepers dive fast, AI presses hard' },
};

/** Skill Chain: consecutive completed passes without losing the ball.
 *  V3: flowAt raised 3 -> 4, and a Flow Shot now also needs a hard-charged
 *  shot (power >= 0.65, in world.js). V2 measured ~14 Flow Shots per AI
 *  match at 3 — a reward that fires that often is not earned. At 4 the
 *  chain is a real build-up; human play arms it less often still, AI sims
 *  are re-measured after each tuning change.
 *  V4: flowAt raised 4 -> 5. At 4 a Flow Shot fired every ~11 s of play
 *  (8.1/match, max 14 over 60 seeds); at 5 it fires ~5.2/match (max 10)
 *  while scoring is unchanged (235 goals vs 228 over the same 60 seeds),
 *  so the signature mechanic now feels earned. */
export const COMBO = {
  flowAt: 5, // a shot taken at combo >= 5 is a FLOW SHOT: faster, gold, harder to save
  flowSpeed: 1.15,
  flowKeeperDelay: 0.22, // extra keeper reaction delay against a Flow Shot
};

export const PALETTE = {
  backdrop: '#070a18',
  stand: '#0d1126',
  skyline: '#141a38',
  skylineLit: '#f2c94c',
  neon: '#22d3ee',
  neonPink: '#ff2e88',
  grassA: '#1d7a44',
  grassB: '#196e3c',
  grassNight: '#14532d',
  line: 'rgba(255,255,255,0.95)',
  lineGlow: 'rgba(34,211,238,0.85)',
  lineSoft: 'rgba(255,255,255,0.55)',
  net: 'rgba(255,255,255,0.75)',
  post: '#ffffff',
  ball: '#f8fafc',
  ballPatch: '#1f2937',
  text: '#f4f7fb',
  muted: '#9fb0c3',
  panel: 'rgba(8,12,28,0.88)',
  panelEdge: 'rgba(34,211,238,0.35)',
  gold: '#f2c94c',
  green: '#4ade80',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where the best result is kept between visits (this browser only). */
export const BEST_KEY = 'kickoff-strikers.best';
