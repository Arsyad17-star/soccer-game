// Boot and the one loop: input is read every frame, the world advances in fixed
// 1/60 s steps (several in a slow frame, none in a fast one), and the renderer
// paints what is there. The game moves between four screens: title, play,
// paused and game over. Sound and feel are wired to the world's events here.
//
// ?seed=N fixes the match. ?shot=start|play|goal|end (with &seed=N) stages that
// scene instead of running the loop, paints it twice and sets window.__shotReady
// for a screenshot.

import { BEST_KEY, STEP } from './config.js';
import { createRandom } from './random.js';
import {
  createWorld,
  EVENT_GOAL_AWAY,
  EVENT_GOAL_HOME,
  EVENT_KICK,
  EVENT_KICKOFF,
  EVENT_OVER,
  EVENT_PASS,
  EVENT_POST,
  EVENT_SAVE,
  EVENT_TACKLE,
} from './world.js';
import {
  ACTION_CAM,
  ACTION_CONFIRM,
  ACTION_DIFF_PRO,
  ACTION_DIFF_ROOKIE,
  ACTION_DIFF_STREET,
  ACTION_MUTE,
  ACTION_PASS,
  ACTION_PAUSE,
  ACTION_SHAKE,
  ACTION_TACKLE,
  createInput,
} from './input.js';
import { DIFFICULTY, TEAMS } from './config.js';
import { createRenderer, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE } from './render.js';
import { createAudio } from './audio.js';
import { createFeel } from './feel.js';
import { stageShot } from './shots.js';

/** The longest frame the loop catches up on; a longer stall (a hidden tab) is dropped. */
const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);
// V5.3 — hybrid camera (1.0x overview, 1.2x attacking, 1.7x Flow/goal).
// No input remap needed: the world is still flat top-down.

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const random = createRandom(seed);
const world = createWorld(random);
const renderer = createRenderer(canvas);
// Exposed for camera/rendering alignment tests.
window.__worldToScreen = (x, y) => renderer.project(x, y);
window.__cam = renderer.cam;
window.__camState = () => renderer.camState();
window.__camZoom = () => renderer.camState().zoom;
// Exposed for input-remap and interaction tests (read-only from tests).
window.__world = world;
const audio = createAudio();
const feel = createFeel(random);

let best = readBest();
let reduceShake = false;
/** Pass/tackle pressed since the last step; consumed by the next step. */
const pendingIntent = { pass: false, tackle: false };

function readBest() {
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    if (!raw) return { wins: 0, mostGoals: 0 };
    const parsed = JSON.parse(raw);
    return { wins: parsed.wins | 0, mostGoals: parsed.mostGoals | 0 };
  } catch {
    return { wins: 0, mostGoals: 0 };
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, JSON.stringify(value));
  } catch {
    // Storage can be off (private windows): the best then lasts this visit only.
  }
}

/** Fit the 1280x720 logical pitch into the window, letterboxed, staying crisp.
 *  V2: only touch the canvas when the size actually changed — the old code
 *  reset canvas.width every animation frame, which resets the whole drawing
 *  state and wastes a layout every frame. */
let lastFit = { cw: 0, ch: 0, dpr: 0 };
function fitCanvas() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = window.innerWidth;
  const ch = window.innerHeight;
  if (cw === lastFit.cw && ch === lastFit.ch && dpr === lastFit.dpr) return;
  lastFit = { cw, ch, dpr };
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  canvas.style.width = `${cw}px`;
  canvas.style.height = `${ch}px`;
  const ctx = canvas.getContext('2d');
  const scale = Math.min(cw / 1280, ch / 720);
  ctx.setTransform(
    dpr * scale,
    0,
    0,
    dpr * scale,
    dpr * ((cw - 1280 * scale) / 2),
    dpr * ((ch - 720 * scale) / 2),
  );
}

function runShot(name) {
  fitCanvas();
  const scene = stageShot(name, world);
  // V5.3: pin the hybrid camera zoom for the staged frame (null = live
  // hybrid behaviour). Without this, a staged frame's first draw would
  // snap the zoom to whatever the frozen state computes — which is the
  // same value, but explicit is deterministic.
  renderer.setZoomOverride(scene.zoom ?? null);
  const ui = {
    banner: scene.banner,
    countdown: null,
    muted: false,
    reduceShake: false,
    // V3 (red-team fix): the staged UI used to hardcode combo/flowReady/
    // charge to 0, so no staged screenshot could ever show the chain pill,
    // the Flow meter or the "FLOW SHOT!" charge label. Pass the world's real
    // state, as live play does — the frozen frame shows what the match
    // actually held at that moment.
    charge: world.state.shotCharging ? world.state.shotCharge / 0.55 : 0,
    combo: world.state.combo,
    flowReady: world.state.flowReady,
    difficulty: DIFFICULTY.street,
    flowShot: world.state.ball.flowShot,
    passTarget: world.passTarget(),
  };
  // The goal scene wants its confetti and shake in the frame, as in real play.
  // V5.3 Ultimate: five bursts, dense at the goalmouth, matching the live goal celebration.
  if (scene.celebration > 0) {
    const goalX = world.state.lastGoalTeam === 'home' ? 1210 : 70;
    const colors = ['#f2c94c', '#ffffff', '#4ade80', '#ff2e88', '#22d3ee'];
    feel.burst(goalX, 360, 200, { colors, speed: 520, up: 320, life: 1.8 });
    feel.burst(goalX, 240, 90, { colors, speed: 460, up: 300, life: 1.7 });
    feel.burst(goalX, 480, 90, { colors, speed: 460, up: 300, life: 1.7 });
    feel.burst(640, 200, 80, { colors, speed: 380, up: 240, life: 1.5 });
    feel.burst(640, 520, 80, { colors, speed: 380, up: 240, life: 1.5 });
    feel.addTrauma(0.55);
  }
  let painted = 0;
  function paint() {
    feel.update(1 / 60);
    const shake = scene.celebration > 0 ? feel.shakeOffset(1 / 60) : { x: 0, y: 0, roll: 0 };
    renderer.snapCamera(world.state.ball.x, world.state.ball.y);
    renderer.draw(world.state, scene.screen, scene.best, ui, shake);
    const ctx = canvas.getContext('2d');
    renderer.beginWorld(ctx);
    feel.drawParticles(ctx);
    feel.drawPops(ctx);
    renderer.endWorld(ctx);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput(canvas);
  let screen = SCREEN_TITLE;
  let accumulator = 0;
  let last = performance.now();
  let banner = null;
  let prevShootHeld = false;
  // True while the Space key that started the match is still held down:
  // shooting stays disarmed until the player releases it once.
  let ignoreShootUntilRelease = false;

  function announce(message) {
    status.textContent = message;
  }

  function showBanner(text, sub, color, seconds = 1.6) {
    banner = { text, sub, color, t: 0, max: seconds };
  }

  function startGame() {
    audio.unlock();
    audio.click();
    world.reset();
    banner = null;
    // V2: Space is both "confirm" and "charged shot". The Space press that
    // starts the match must not also begin a charged shot at kickoff, and
    // any pass/tackle pressed on a menu must not survive into the match.
    pendingIntent.pass = false;
    pendingIntent.tackle = false;
    ignoreShootUntilRelease = input.shootHeld();
    prevShootHeld = input.shootHeld();
    screen = SCREEN_PLAY;
    announce('Playing. 90 seconds. Neon Azure attacks right.');
  }

  function endGame() {
    screen = SCREEN_OVER;
    audio.whistle(3);
    const won = world.state.scoreHome > world.state.scoreAway;
    if (won) best.wins += 1;
    best.mostGoals = Math.max(best.mostGoals, world.state.scoreHome);
    saveBest(best);
    announce(`Full time. Azure ${world.state.scoreHome}, Crimson ${world.state.scoreAway}.`);
  }

  function goalBurst(x) {
    // V5.3 Ultimate: a goal fills the frame — five bursts, dense at the goalmouth, not one
    // small cluster at the goalmouth.
    const colors = ['#f2c94c', '#ffffff', '#4ade80', '#ff2e88', '#22d3ee'];
    feel.burst(x, 360, 200, { colors, speed: 520, up: 320, life: 1.8 });
    feel.burst(x, 240, 90, { colors, speed: 460, up: 300, life: 1.7 });
    feel.burst(x, 480, 90, { colors, speed: 460, up: 300, life: 1.7 });
    feel.burst(640, 200, 80, { colors, speed: 380, up: 240, life: 1.5 });
    feel.burst(640, 520, 80, { colors, speed: 380, up: 240, life: 1.5 });
  }

  function handleWorldEvents(events) {
    if (events & EVENT_GOAL_HOME) {
      showBanner('GOAL!', `${TEAMS.home.name} scores!`, '#f2c94c', 2.2);
      feel.hitStop(0.12, 0.05);
      feel.addTrauma(0.85);
      goalBurst(1210);
      feel.pop(640, 240, '+1', '#f2c94c', 44);
      audio.cheer();
    }
    if (events & EVENT_GOAL_AWAY) {
      showBanner('GOAL!', `${TEAMS.away.name} scores!`, '#f87171', 2.2);
      feel.hitStop(0.12, 0.05);
      feel.addTrauma(0.85);
      goalBurst(70);
      audio.cheer();
    }
    if (events & EVENT_SAVE) {
      feel.pop(world.state.ball.x, world.state.ball.y - 40, 'SAVED!', '#7cc0ff', 30);
      feel.addTrauma(0.3);
      audio.groan();
    }
    if (events & EVENT_KICK) {
      audio.kick(0.5 + world.state.shotCharge * 0.8);
      // V4 (B4): a Flow Shot taken by the human gets unmistakable feedback —
      // a gold pop at the ball, extra shake and a hit-stop beat — so the
      // signature mechanic reads as an event, not a slightly faster shot.
      if (world.state.ball.flowShot) {
        feel.pop(world.state.ball.x, world.state.ball.y - 46, 'FLOW SHOT!', '#f2c94c', 34);
        feel.addTrauma(0.4);
        feel.hitStop(0.09, 0.04);
      }
    }
    if (events & EVENT_PASS) audio.pass();
    if (events & EVENT_TACKLE) {
      feel.addTrauma(0.18);
      audio.kick(0.3);
    }
    if (events & EVENT_POST) {
      feel.addTrauma(0.25);
      audio.bounce();
    }
    if (events & EVENT_KICKOFF) audio.whistle(1);
    if (events & EVENT_OVER) endGame();
  }

  function handleActions(dt) {
    const actions = input.takeActions(dt);
    const mouse = input.mouse();
    if (actions & ACTION_MUTE) {
      const muted = audio.toggleMute();
      announce(muted ? 'Muted.' : 'Sound on.');
    }
    if (actions & ACTION_SHAKE) {
      reduceShake = !reduceShake;
      announce(reduceShake ? 'Reduced shake on.' : 'Reduced shake off.');
    }
    // V5.3: V toggles the locked 1.0x full-pitch overview camera. Reduced
    // motion already locks the zoom at 1.0x, so the toggle is a no-op there.
    if (actions & ACTION_CAM) {
      const locked = renderer.toggleCamLock();
      announce(locked ? 'Camera: Full pitch.' : 'Camera: Hybrid.');
    }
    // Difficulty is chosen on the title screen (1/2/3) and applies to the
    // next match; it never changes mid-match.
    if (screen === SCREEN_TITLE) {
      if (actions & ACTION_DIFF_ROOKIE) {
        world.setDifficulty('rookie');
        announce('Difficulty: Rookie.');
      } else if (actions & ACTION_DIFF_STREET) {
        world.setDifficulty('street');
        announce('Difficulty: Street.');
      } else if (actions & ACTION_DIFF_PRO) {
        world.setDifficulty('pro');
        announce('Difficulty: Pro.');
      }
    }
    if (actions & ACTION_PASS) pendingIntent.pass = true;
    if (actions & ACTION_TACKLE) pendingIntent.tackle = true;
    if (actions & ACTION_CONFIRM || mouse.clicked) {
      audio.unlock();
      if (screen === SCREEN_TITLE || screen === SCREEN_OVER) startGame();
      else if (screen === SCREEN_PAUSED) {
        // V2: a buffered pass/tackle from before the pause must not fire
        // the moment play resumes.
        pendingIntent.pass = false;
        pendingIntent.tackle = false;
        screen = SCREEN_PLAY;
        announce('Playing.');
      }
    }
    if (actions & ACTION_PAUSE) {
      if (screen === SCREEN_PLAY) {
        screen = SCREEN_PAUSED;
        pendingIntent.pass = false;
        pendingIntent.tackle = false;
        announce('Paused.');
      } else if (screen === SCREEN_PAUSED) {
        screen = SCREEN_PLAY;
        pendingIntent.pass = false;
        pendingIntent.tackle = false;
        announce('Playing.');
      }
    }
  }

  function stepWithIntent(dt) {
    if (screen === SCREEN_TITLE) {
      // Attract mode: the AI plays both teams behind the menu.
      world.step(dt, null);
      // V4: loop the attract. A long attract can run the 90-second clock
      // to full time (phase 'over' would freeze the demo), and a goal
      // scored by the attract AI would leave a non-0-0 score on the title
      // scoreboard — so reset once the next kickoff starts with a score.
      if (world.state.phase === 'over'
        || (world.state.phase === 'kickoff' && world.state.scoreHome + world.state.scoreAway > 0)) {
        world.reset();
      }
      return;
    }
    if (screen !== SCREEN_PLAY) return;
    let shootHeld = input.shootHeld();
    // The Space key that started the match is disarmed until released once.
    if (ignoreShootUntilRelease) {
      if (!shootHeld) ignoreShootUntilRelease = false;
      else shootHeld = false;
    }
    const human = {
      move: input.direction(),
      sprint: input.sprintHeld(),
      pass: pendingIntent.pass,
      tackle: pendingIntent.tackle,
      shootPress: shootHeld && !prevShootHeld,
      shootRelease: !shootHeld && prevShootHeld,
    };
    prevShootHeld = shootHeld;
    pendingIntent.pass = false;
    pendingIntent.tackle = false;
    const events = world.step(dt, human);
    handleWorldEvents(events);
    if (banner) {
      banner.t += dt;
      if (banner.t >= banner.max) banner = null;
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const realDt = Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    handleActions(realDt);
    // Hit-stop slows the simulation; the shake still decays in real time.
    accumulator += realDt * feel.timeScale;
    if (screen === SCREEN_TITLE || screen === SCREEN_PLAY) {
      while (accumulator >= STEP && (screen === SCREEN_TITLE || screen === SCREEN_PLAY)) {
        stepWithIntent(STEP);
        accumulator -= STEP;
      }
    } else {
      accumulator = 0;
    }
    feel.update(realDt);
    const shake = reduceShake ? { x: 0, y: 0, roll: 0 } : feel.shakeOffset(realDt);
    const ui = {
      banner,
      countdown:
        world.state.phase === 'kickoff' && screen === SCREEN_PLAY ? world.state.countdown : null,
      muted: audio.muted,
      reduceShake,
      charge: world.state.shotCharging ? world.state.shotCharge / 0.55 : 0,
      combo: world.state.combo,
      flowReady: world.state.flowReady,
      difficulty: DIFFICULTY[world.state.difficulty] || DIFFICULTY.street,
      flowShot: world.state.ball.flowShot,
      passTarget: world.passTarget(),
    };
    fitCanvas();
    renderer.draw(world.state, screen, best, ui, shake);
    const ctx = canvas.getContext('2d');
    renderer.beginWorld(ctx);
    feel.drawParticles(ctx);
    feel.drawPops(ctx);
    renderer.endWorld(ctx);
  }

  // Leaving the tab pauses a running game rather than letting goals fly unseen.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    }
  });

  window.addEventListener('resize', fitCanvas);
  fitCanvas();
  // V4: populate the world once at startup so attract mode actually plays
  // behind the title menu. Before this fix, createWorld() left players=[]
  // until startGame(), so the title screen showed an empty pitch with only
  // the ball on the centre spot (verified by screenshot). startGame()
  // resets again, so a real match always starts 0-0.
  world.reset();
  announce('KICKOFF! Street Strikers. Press Space or click to start.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();
