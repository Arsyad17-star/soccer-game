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
  ACTION_CONFIRM,
  ACTION_MUTE,
  ACTION_PASS,
  ACTION_PAUSE,
  ACTION_SHAKE,
  ACTION_TACKLE,
  createInput,
} from './input.js';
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

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const random = createRandom(seed);
const world = createWorld(random);
const renderer = createRenderer(canvas);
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

/** Fit the 1280x720 logical pitch into the window, letterboxed, staying crisp. */
function fitCanvas() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = window.innerWidth;
  const ch = window.innerHeight;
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
  const ui = {
    banner: scene.banner,
    countdown: null,
    muted: false,
    reduceShake: false,
    charge: 0,
  };
  // The goal scene wants its confetti and shake in the frame, as in real play.
  if (scene.celebration > 0) {
    const goalX = world.state.lastGoalTeam === 'home' ? 1210 : 70;
    feel.burst(goalX, 360, 90, {
      colors: ['#f2c94c', '#ffffff', '#4ade80', '#f472b6', '#7cc0ff'],
      speed: 420,
      up: 260,
      life: 1.4,
    });
    feel.burst(640, 360, 40, { colors: ['#f2c94c', '#ffffff'], speed: 300, up: 200, life: 1.1 });
    feel.addTrauma(0.55);
  }
  let painted = 0;
  function paint() {
    feel.update(1 / 60);
    const shake = scene.celebration > 0 ? feel.shakeOffset(1 / 60) : { x: 0, y: 0, roll: 0 };
    renderer.draw(world.state, scene.screen, scene.best, ui, shake);
    const ctx = canvas.getContext('2d');
    feel.drawParticles(ctx);
    feel.drawPops(ctx);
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
    screen = SCREEN_PLAY;
    announce('Playing. 90 seconds. Azure attacks right.');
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

  function handleWorldEvents(events) {
    if (events & EVENT_GOAL_HOME) {
      showBanner('GOAL!', 'AZURE scores!', '#f2c94c', 2.2);
      feel.hitStop(0.12, 0.05);
      feel.addTrauma(0.85);
      feel.burst(1210, 360, 90, {
        colors: ['#f2c94c', '#ffffff', '#4ade80', '#f472b6', '#7cc0ff'],
        speed: 420,
        up: 260,
        life: 1.4,
      });
      feel.pop(640, 240, '+1', '#f2c94c', 44);
      audio.cheer();
    }
    if (events & EVENT_GOAL_AWAY) {
      showBanner('GOAL!', 'CRIMSON scores!', '#f87171', 2.2);
      feel.hitStop(0.12, 0.05);
      feel.addTrauma(0.85);
      feel.burst(70, 360, 90, {
        colors: ['#f2c94c', '#ffffff', '#4ade80', '#f472b6', '#7cc0ff'],
        speed: 420,
        up: 260,
        life: 1.4,
      });
      audio.cheer();
    }
    if (events & EVENT_SAVE) {
      feel.pop(world.state.ball.x, world.state.ball.y - 40, 'SAVED!', '#7cc0ff', 30);
      feel.addTrauma(0.3);
      audio.groan();
    }
    if (events & EVENT_KICK) audio.kick(0.5 + world.state.shotCharge * 0.8);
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
    if (actions & ACTION_PASS) pendingIntent.pass = true;
    if (actions & ACTION_TACKLE) pendingIntent.tackle = true;
    if (actions & ACTION_CONFIRM || mouse.clicked) {
      audio.unlock();
      if (screen === SCREEN_TITLE || screen === SCREEN_OVER) startGame();
      else if (screen === SCREEN_PAUSED) {
        screen = SCREEN_PLAY;
        announce('Playing.');
      }
    }
    if (actions & ACTION_PAUSE) {
      if (screen === SCREEN_PLAY) {
        screen = SCREEN_PAUSED;
        announce('Paused.');
      } else if (screen === SCREEN_PAUSED) {
        screen = SCREEN_PLAY;
        announce('Playing.');
      }
    }
  }

  function stepWithIntent(dt) {
    if (screen === SCREEN_TITLE) {
      // Attract mode: the AI plays both teams behind the menu.
      world.step(dt, null);
      return;
    }
    if (screen !== SCREEN_PLAY) return;
    const shootHeld = input.shootHeld();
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
    };
    fitCanvas();
    renderer.draw(world.state, screen, best, ui, shake);
    const ctx = canvas.getContext('2d');
    feel.drawParticles(ctx);
    feel.drawPops(ctx);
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
  announce('KICKOFF! Street Strikers. Press Space or click to start.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();
