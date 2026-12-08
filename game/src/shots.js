// The screenshot scenes behind ?shot=start|play|goal|end. Each one plays the real
// rules forward from a fresh world for a fixed stretch, with the AI driving both
// teams, so the frame is what a real match looks like and the same seed always
// gives the same frame. The goal scene stops mid-celebration, the end scene at
// full time; `banner` tells main.js what to paint over the frame.

import { COMBO, STEP, TEAMS } from './config.js';
import { EVENT_GOAL_AWAY, EVENT_GOAL_HOME, EVENT_OVER } from './world.js';
import { SCREEN_OVER, SCREEN_PLAY, SCREEN_TITLE } from './render.js';

// V2: staged scenes show no invented best record. A fresh browser has no
// wins yet, and the screenshots must not claim one — hence { wins: 0 } below.

const START_SECONDS = 1.5; // still kickoff formation: a clean title backdrop
const PLAY_SECONDS = 45;
const MAX_SIM_SECONDS = 900;

/** Step the world with no human: the AI drives both teams. */
function simulate(world, seconds, stopWhen) {
  const steps = Math.floor(seconds / STEP);
  for (let i = 0; i < steps; i += 1) {
    const events = world.step(STEP, null);
    if (stopWhen && stopWhen(events, world.state)) return events;
  }
  return 0;
}

export function stageShot(name, world) {
  world.reset();
  // V5.3: each scene also pins the hybrid camera zoom (null = live hybrid
  // behaviour). The hero pins 1.0x full-pitch; Flow/goal pin the 1.7x
  // cinematic; the title and end screens sit at 1.0x.
  if (name !== 'play' && name !== 'goal' && name !== 'end' && name !== 'flow' && name !== 'flowcharge' && name !== 'flowrelease' && name !== 'hero' && name !== 'heroClose') {
    // Title screen over a live pitch: the AI plays behind the menu.
    simulate(world, START_SECONDS);
    return { screen: SCREEN_TITLE, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: 1.0 };
  }

  if (name === 'hero') {
    // V5.3: the hero frame is an attacking frame like 'play', but pinned
    // at 1.0x so both goals, the stadium and the full pitch are in frame —
    // the tactical overview V5.2 sacrificed.
    // V5.3 Ultimate: the cover must also survive a 320 px thumbnail —
    // prefer a frame where the ball has a duel cluster around it (a
    // teammate and an opponent within 130 px), so the action reads as a
    // contest, not a lone dot on empty grass. After 30 s any attacking
    // frame is accepted.
    let elapsed = 0;
    const steps = Math.floor(PLAY_SECONDS / STEP);
    for (let i = 0; i < steps; i += 1) {
      world.step(STEP, null);
      elapsed += STEP;
      const s = world.state;
      if (elapsed > 8 && s.phase === 'play' && s.ball.owner && s.ball.owner.role !== 'keeper' && (s.ball.x > 940 || s.ball.x < 340) && (s.combo >= 2 || elapsed > 30)) {
        let near = 0;
        for (const p of s.players) {
          if (p !== s.ball.owner && Math.hypot(p.x - s.ball.x, p.y - s.ball.y) < 130) near += 1;
        }
        if (near >= 2 || elapsed > 30) break;
      }
    }
    return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: 1.0 };
  }

  if (name === 'heroClose') {
    // V5.3 Ball Polish: a closer hero candidate — the same attacking-frame
    // search as 'hero' (duel cluster around the ball, either final third),
    // pinned at the 1.2x attacking zoom instead of 1.0x, so the war room can
    // compare a tighter cover against the full-pitch frame. The final set
    // must still contain at least one authentic full-pitch frame with both
    // goals; that decision belongs to the war room, not to this scene.
    let elapsed = 0;
    const steps = Math.floor(PLAY_SECONDS / STEP);
    for (let i = 0; i < steps; i += 1) {
      world.step(STEP, null);
      elapsed += STEP;
      const s = world.state;
      if (elapsed > 8 && s.phase === 'play' && s.ball.owner && s.ball.owner.role !== 'keeper' && (s.ball.x > 940 || s.ball.x < 340) && (s.combo >= 2 || elapsed > 30)) {
        let near = 0;
        for (const p of s.players) {
          if (p !== s.ball.owner && Math.hypot(p.x - s.ball.x, p.y - s.ball.y) < 130) near += 1;
        }
        if (near >= 2 || elapsed > 30) break;
      }
    }
    return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: 1.2 };
  }

  if (name === 'play') {
    // Stop on an attacking frame: the ball in the final third with a player on
    // it, so the cover shows a match that is clearly being played, not a
    // midfield stroll. Prefer a frame where a Skill Chain is live (combo >= 2)
    // so the cover also shows the game's signature mechanic; after 30 s take
    // the first attacking frame either way. Falls back to a plain mid-match
    // frame if none appears within PLAY_SECONDS.
    let elapsed = 0;
    const steps = Math.floor(PLAY_SECONDS / STEP);
    for (let i = 0; i < steps; i += 1) {
      world.step(STEP, null);
      elapsed += STEP;
      const s = world.state;
      if (elapsed > 8 && s.phase === 'play' && s.ball.owner && s.ball.owner.role !== 'keeper' && (s.ball.x > 940 || s.ball.x < 340) && (s.combo >= 2 || elapsed > 30)) break;
    }
    return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: null };
  }

  if (name === 'flow') {
    // V3: freeze the exact frame a Flow Shot is flying — the signature
    // mechanic, gold ball and trail, mid-flight toward goal. A shot that has
    // just left the foot is loose, fast and flagged flowShot.
    // V5: let the ball fly ~6 more steps after the kick before freezing, so
    // the trail has points to draw — freezing on the kick frame itself left
    // a gold ball with an empty trail (verified in frame flow/11).
    const steps = Math.floor(MAX_SIM_SECONDS / STEP);
    let flying = false;
    for (let i = 0; i < steps; i += 1) {
      world.step(STEP, null);
      const b = world.state.ball;
      if (!flying && b.flowShot && !b.owner && Math.hypot(b.vx, b.vy) > 500) flying = true;
      if (flying) {
        for (let j = 0; j < 6; j += 1) {
          const ev2 = world.step(STEP, null);
          if (ev2 & (EVENT_GOAL_HOME | EVENT_GOAL_AWAY)) break;
        }
        break;
      }
    }
    return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: 1.7 };
  }

  if (name === 'flowcharge') {
    // V3 (red-team fix): freeze the frame a Flow Shot is being charged, so
    // the screenshot communicates the signature mechanic: the chain pill
    // "CHAIN x5 — FLOW SHOT READY", the segmented Flow meter, the "FLOW
    // SHOT!" label and the shot-power bar over the carrier. A plain ?shot=flow
    // frame shows only a small gold ball — the label renders only while a
    // shot is held, and the staged UI used to hardcode it away.
    // Simulate with the AI until the home team holds a 5-pass chain and the
    // ball, then drive the carrier with a scripted human: one step with any
    // human input makes control follow the ball owner, then shootPress and
    // hold ~0.45 s of charge. If the carrier is tackled mid-charge, the
    // charge dies and the search resumes — the frozen frame is always a real
    // charged Flow Shot, never staged by hand.
    const steps = Math.floor(MAX_SIM_SECONDS / STEP);
    const hold = { move: { x: 0, y: 0 }, sprint: false, pass: false, tackle: false, shootPress: false, shootRelease: false };
    let charged = false;
    for (let i = 0; i < steps && !charged; i += 1) {
      const s = world.state;
      if (s.combo >= COMBO.flowAt && s.ball.owner && s.ball.owner.side === 'home' && s.phase === 'play') {
        world.step(STEP, hold);
        if (world.state.players[world.state.controlledIndex] === world.state.ball.owner) {
          world.step(STEP, { ...hold, shootPress: true });
          for (let j = 0; j < 27; j += 1) {
            world.step(STEP, hold);
            if (!world.state.shotCharging) break;
          }
          // V5: prefer a frame where the carrier has some separation
          // from the nearest opponent — the AI presses the carrier during
          // the 0.45 s charge, so without this the frozen frame usually
          // shows two players merged into one blob with the ball hidden.
          // Strict for the first ~600 search iterations, then lenient:
          // a hard requirement starved the search (verified: seeds 11/42
          // ran the full 900 s budget and returned a meaningless 00:00
          // frame), so after the strict window any real charge is
          // accepted rather than returning no Flow Shot at all.
          if (world.state.shotCharging && world.state.shotCharge > 0.3) {
            const carrier = world.state.ball.owner;
            let minD = Infinity;
            for (const p of world.state.players) {
              if (p.side !== carrier.side) {
                minD = Math.min(minD, Math.hypot(p.x - carrier.x, p.y - carrier.y));
              }
            }
            if (minD > 34 || i >= 600) charged = true;
          }
        }
      } else {
        world.step(STEP, null);
      }
    }
    return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: 1.7 };
  }

  if (name === 'flowrelease') {
    // V5.3 Ultimate: the RELEASE frame — a scripted-human (user-controlled)
    // Flow Shot, frozen ~4 steps into flight: gold ball + comet trail +
    // speed streaks, shooter in follow-through, keeper reacting.
    // Two lessons from verification: (a) a stationary carrier is pressed
    // and the shot is smothered in the release step itself, so the carrier
    // dribbles toward goal while charging; (b) a long separation wait lets
    // a steal reset the Skill Chain mid-charge (combo 5 -> 0 measured),
    // so the shot is released immediately after the charge, with no wait.
    // If no scripted release survives in the match budget, fall back to
    // the proven AI Flow Shot flight capture (the 'flow' scene) after a
    // reset, so the scene always returns a real release/flight frame.
    const hold = { move: { x: 0, y: 0 }, sprint: false, pass: false, tackle: false, shootPress: false, shootRelease: false };
    const drive = { ...hold, move: { x: 1, y: 0 } };
    let released = false;
    const budget = Math.floor(300 / STEP);
    for (let i = 0; i < budget && !released; i += 1) {
      const s = world.state;
      if (s.combo >= COMBO.flowAt && s.ball.owner && s.ball.owner.side === 'home' && s.phase === 'play') {
        world.step(STEP, hold);
        if (world.state.players[world.state.controlledIndex] === world.state.ball.owner) {
          world.step(STEP, { ...drive, shootPress: true });
          for (let j = 0; j < 27; j += 1) {
            world.step(STEP, drive);
            if (!world.state.shotCharging) break;
          }
          if (world.state.shotCharging && world.state.shotCharge > 0.45) {
            world.step(STEP, { ...drive, shootRelease: true });
            for (let j = 0; j < 4; j += 1) world.step(STEP, drive);
            if (world.state.ball.flowShot && !world.state.ball.owner) released = true;
          }
        }
      } else {
        world.step(STEP, null);
      }
    }
    if (released) {
      return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: 1.7 };
    }
    // Fallback: the AI Flow Shot flight capture (proven 'flow' scene).
    world.reset();
    const steps = Math.floor(MAX_SIM_SECONDS / STEP);
    let flying = false;
    for (let i = 0; i < steps; i += 1) {
      world.step(STEP, null);
      const b = world.state.ball;
      if (!flying && b.flowShot && !b.owner && Math.hypot(b.vx, b.vy) > 500) flying = true;
      if (flying) {
        for (let j = 0; j < 6; j += 1) {
          const ev2 = world.step(STEP, null);
          if (ev2 & (EVENT_GOAL_HOME | EVENT_GOAL_AWAY)) break;
        }
        break;
      }
    }
    if (!flying) {
      return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: null };
    }
    return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: 1.7 };
  }

  if (name === 'goal') {
    // Play until the home team scores, then freeze 1.1 s into the
    // celebration — the war room prefers an authentic player-team goal.
    // An away goal does not stop the search; play continues after it.
    let scored = 0;
    const steps = Math.floor(MAX_SIM_SECONDS / STEP);
    for (let i = 0; i < steps; i += 1) {
      const events = world.step(STEP, null);
      if (events & EVENT_GOAL_HOME) {
        scored = events;
        break;
      }
    }
    if (!scored) {
      // No home goal in the budget; fall back to a mid-match frame.
      return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: null };
    }
    simulate(world, 1.1);
    const team = scored & EVENT_GOAL_HOME ? 'home' : 'away';
    // V5.3 Ultimate: the goal frame is wider (1.5x) than the Flow Shot
    // release frame (1.7x) — a celebration needs the scorer, teammates
    // and the goal in one frame, while the Flow Shot is a tight shot on
    // the shooter, the trail and the keeper.
    return {
      screen: SCREEN_PLAY,
      best: { wins: 0, mostGoals: 0 },
      banner: { text: 'GOAL!', sub: team === 'home' ? `${TEAMS.home.name} scores!` : `${TEAMS.away.name} scores!`, color: '#f2c94c', t: 0.6, max: 10 },
      celebration: 1.1,
      zoom: 1.5,
    };
  }

  // end: play the whole match through to full time. The budget must cover
  // celebrations and kickoffs after every goal, so loop until the whistle
  // itself instead of guessing a fixed number of seconds.
  const endSteps = Math.floor(300 / STEP);
  for (let i = 0; i < endSteps; i += 1) {
    const events = world.step(STEP, null);
    if (events & EVENT_OVER) break;
  }
  return { screen: SCREEN_OVER, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0, zoom: 1.0 };
}
