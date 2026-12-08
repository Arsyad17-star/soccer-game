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
  home: { name: 'AZURE', short: 'AZU', kit: '#2f7fe0', kitDark: '#17509e', trim: '#bfe0ff' },
  away: { name: 'CRIMSON', short: 'CRI', kit: '#e0492f', kitDark: '#9e2413', trim: '#ffd2c7' },
};

export const PALETTE = {
  backdrop: '#0c1420',
  stand: '#131c2b',
  grassA: '#2f9e4f',
  grassB: '#2a8f47',
  line: 'rgba(255,255,255,0.92)',
  lineSoft: 'rgba(255,255,255,0.55)',
  net: 'rgba(255,255,255,0.75)',
  post: '#ffffff',
  ball: '#f8fafc',
  ballPatch: '#1f2937',
  text: '#f4f7fb',
  muted: '#9fb0c3',
  panel: 'rgba(10,18,30,0.82)',
  panelEdge: 'rgba(255,255,255,0.14)',
  gold: '#f2c94c',
  green: '#4ade80',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where the best result is kept between visits (this browser only). */
export const BEST_KEY = 'kickoff-strikers.best';
