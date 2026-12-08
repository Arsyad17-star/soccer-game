// The screenshot scenes behind ?shot=start|play|goal|end. Each one plays the real
// rules forward from a fresh world for a fixed stretch, with the AI driving both
// teams, so the frame is what a real match looks like and the same seed always
// gives the same frame. The goal scene stops mid-celebration, the end scene at
// full time; `banner` tells main.js what to paint over the frame.

import { STEP, TEAMS } from './config.js';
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
  if (name !== 'play' && name !== 'goal' && name !== 'end' && name !== 'flow') {
    // Title screen over a live pitch: the AI plays behind the menu.
    simulate(world, START_SECONDS);
    return { screen: SCREEN_TITLE, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0 };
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
    return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0 };
  }

  if (name === 'flow') {
    // V3: freeze the exact frame a Flow Shot is flying — the signature
    // mechanic, gold ball and trail, mid-flight toward goal. A shot that has
    // just left the foot is loose, fast and flagged flowShot.
    const steps = Math.floor(MAX_SIM_SECONDS / STEP);
    for (let i = 0; i < steps; i += 1) {
      world.step(STEP, null);
      const b = world.state.ball;
      if (b.flowShot && !b.owner && Math.hypot(b.vx, b.vy) > 500) break;
    }
    return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0 };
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
      return { screen: SCREEN_PLAY, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0 };
    }
    simulate(world, 1.1);
    const team = scored & EVENT_GOAL_HOME ? 'home' : 'away';
    return {
      screen: SCREEN_PLAY,
      best: { wins: 0, mostGoals: 0 },
      banner: { text: 'GOAL!', sub: team === 'home' ? `${TEAMS.home.name} scores!` : `${TEAMS.away.name} scores!`, color: '#f2c94c', t: 0.6, max: 10 },
      celebration: 1.1,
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
  return { screen: SCREEN_OVER, best: { wins: 0, mostGoals: 0 }, banner: null, celebration: 0 };
}
