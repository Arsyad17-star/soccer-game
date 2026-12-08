// The match simulation: pure logic, no DOM, no canvas. Players, the ball, the
// clock, stamina, goals and the AI all live here, stepped at a fixed 1/60 s.
// The renderer only paints what this file computes.

import { AI, BALL, COMBO, DIFFICULTY, GOAL_CELEBRATION_SECONDS, KICKOFF_COUNTDOWN_SECONDS, MATCH_SECONDS, PITCH, PLAYER, STEP, TEAMS } from './config.js';

export const EVENT_NONE = 0;
export const EVENT_KICK = 1;
export const EVENT_PASS = 2;
export const EVENT_GOAL_HOME = 4;
export const EVENT_GOAL_AWAY = 8;
export const EVENT_SAVE = 16;
export const EVENT_OVER = 32;
export const EVENT_KICKOFF = 64;
export const EVENT_TACKLE = 128;
export const EVENT_POST = 256;

const HOME = 'home';
const AWAY = 'away';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function distance(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

/** Formation anchors for the three outfielders and the keeper, per side. */
function formation(side) {
  const attack = side === HOME ? 1 : -1;
  const cx = PITCH.width / 2;
  const cy = (PITCH.top + PITCH.bottom) / 2;
  return [
    { role: 'keeper', x: cx - attack * (cx - PITCH.left - 26), y: cy },
    { role: 'defender', x: cx - attack * 300, y: cy },
    { role: 'midfielder', x: cx - attack * 130, y: cy - 120 },
    { role: 'forward', x: cx - attack * 60, y: cy + 120 },
  ];
}

function makePlayer(side, index, anchor, random) {
  return {
    side,
    index,
    role: anchor.role,
    x: anchor.x,
    y: anchor.y,
    vx: 0,
    vy: 0,
    faceX: side === HOME ? 1 : -1,
    faceY: 0,
    stamina: PLAYER.staminaMax,
    sprinting: false,
    tired: false,
    tackleTimer: 0,
    stealTimer: 0,
    // Brief protection after gaining the ball: no instant re-steal ping-pong.
    protectTimer: 0,
    // Cooldown between shots: the AI cannot machine-gun the goal.
    shootTimer: 0,
    // How long the keeper has held the ball after a save.
    holdTimer: 0,
    // Reaction delay before the keeper dives at a new shot.
    reactTimer: 0,
    thinkTimer: random.next() * AI.thinkInterval,
    targetX: anchor.x,
    targetY: anchor.y,
    kickFlash: 0,
    saveFlash: 0,
  };
}

export function createWorld(random) {
  const state = {
    phase: 'kickoff', // kickoff | play | celebrate | over
    phaseTime: 0,
    clock: MATCH_SECONDS,
    scoreHome: 0,
    scoreAway: 0,
    players: [],
    ball: { x: 640, y: 360, z: 0, vx: 0, vy: 0, vz: 0, owner: null, lastTouch: null, trail: [], flowShot: false },
    controlledIndex: 3, // the home forward starts on the ball
    kickoffTeam: HOME,
    countdown: KICKOFF_COUNTDOWN_SECONDS,
    stats: {
      home: { shots: 0, passes: 0, saves: 0, possession: 0, flowShots: 0 },
      away: { shots: 0, passes: 0, saves: 0, possession: 0, flowShots: 0 },
    },
    lastGoalTeam: null,
    goalScorer: null,
    crowdExcite: 0,
    shotCharge: 0,
    shotCharging: false,
    // Skill Chain: consecutive completed passes by the possessing team.
    combo: 0,
    comboSide: null,
    flowReady: false,
    difficulty: 'street',
  };

  function diff() {
    return DIFFICULTY[state.difficulty] || DIFFICULTY.street;
  }

  function resetPositions(kickoffTeam) {
    state.players = [];
    for (const side of [HOME, AWAY]) {
      const anchors = formation(side);
      for (let i = 0; i < anchors.length; i += 1) {
        state.players.push(makePlayer(side, i, anchors[i], random));
      }
    }
    state.ball.x = 640;
    state.ball.y = 360;
    state.ball.z = 0;
    state.ball.vx = 0;
    state.ball.vy = 0;
    state.ball.vz = 0;
    state.ball.trail = [];
    const taker = state.players.find((p) => p.side === kickoffTeam && p.role === 'forward');
    state.ball.owner = taker;
    state.ball.lastTouch = taker;
    taker.x = 640 - (kickoffTeam === HOME ? 26 : -26);
    taker.y = 360;
    state.controlledIndex = state.players.findIndex((p) => p.side === HOME && p.role === 'forward');
  }

  function homePlayers() {
    return state.players.filter((p) => p.side === HOME);
  }

  function awayPlayers() {
    return state.players.filter((p) => p.side === AWAY);
  }

  function keeperOf(side) {
    return state.players.find((p) => p.side === side && p.role === 'keeper');
  }

  function ballOwner() {
    return state.ball.owner;
  }

  function giveBall(player) {
    state.ball.owner = player;
    state.ball.lastTouch = player;
    state.ball.vx = 0;
    state.ball.vy = 0;
    state.ball.vz = 0;
    state.ball.z = 0;
    state.ball.flowShot = false;
    player.protectTimer = 0.6;
    player.holdTimer = 0;
    player.thinkTimer = 0; // decide at once with the ball
  }

  function looseBall(vx, vy, vz = 0) {
    state.ball.owner = null;
    state.ball.vx = vx;
    state.ball.vy = vy;
    state.ball.vz = vz;
    state.ball.flowShot = false;
  }

  /** A pass was completed: the passing team kept the ball. Any team-mate
   *  trapping the pass counts — in a real move the ball rarely reaches the
   *  exact intended foot first, and counting only that made the chain
   *  unreachable (measured: 6 of 1116 passes in 10 AI matches).
   *  A progressive-only rule was tried and measured: it made the chain
   *  unreachable again (max combo 1 in 30 matches), because support runners
   *  usually sit behind the carrier. The chain is a reward loop for keeping
   *  the ball, like a Gamebreaker meter — it arms often in AI sims
   *  (measured ~14 flow shots per AI-vs-AI match) and less often in human
   *  play, where passes are fewer and less accurate. */
  function notePassComplete(receiver) {
    if (state.ball.passTarget !== null) {
      if (state.comboSide === receiver.side) state.combo += 1;
      else {
        state.combo = 1;
        state.comboSide = receiver.side;
      }
      if (state.combo >= COMBO.flowAt) state.flowReady = true;
      state.ball.passTarget = null;
    }
  }

  /** Possession changed hands: the chain breaks. */
  function noteTurnover(newSide) {
    if (state.comboSide !== null && state.comboSide !== newSide) {
      state.combo = 0;
      state.comboSide = null;
      state.flowReady = false;
    }
    state.ball.passTarget = null;
  }

  /** Best team-mate to pass to from `from`, in the direction the player faces. */
  function bestPassTarget(player) {
    const mates = state.players.filter((p) => p.side === player.side && p !== player && p.role !== 'keeper');
    if (mates.length === 0) return null;
    let best = null;
    let bestScore = -Infinity;
    for (const mate of mates) {
      const dx = mate.x - player.x;
      const dy = mate.y - player.y;
      const dist = Math.hypot(dx, dy);
      const forward = (dx * player.faceX + dy * player.faceY) / Math.max(1, dist);
      const attack = (player.side === HOME ? dx : -dx) / Math.max(1, dist);
      const score = forward * 1.4 + attack * 0.9 - dist / 900;
      if (score > bestScore) {
        bestScore = score;
        best = mate;
      }
    }
    return best;
  }

  function passBall(player) {
    const target = bestPassTarget(player);
    if (!target) return false;
    const dx = target.x - player.x;
    const dy = target.y - player.y;
    const dist = Math.hypot(dx, dy);
    const lead = 0.22;
    const tx = target.x + target.vx * lead;
    const ty = target.y + target.vy * lead;
    const adx = tx - player.x;
    const ady = ty - player.y;
    const adist = Math.hypot(adx, ady);
    const speed = Math.min(BALL.passSpeed, 380 + dist * 0.9);
    looseBall((adx / adist) * speed, (ady / adist) * speed, 0);
    state.ball.passTarget = target;
    state.stats[player.side].passes += 1;
    player.kickFlash = 0.18;
    return true;
  }

  function shootBall(player, power) {
    const goalX = player.side === HOME ? PITCH.right : PITCH.left;
    const cy = (PITCH.top + PITCH.bottom) / 2;
    const aimY = cy + clamp(player.faceY * 90, -46, 46) + random.range(-14, 14);
    const dx = goalX - player.x;
    const dy = aimY - player.y;
    const dist = Math.hypot(dx, dy);
    // FLOW SHOT: a shot taken on a Skill Chain of 4+ completed passes AND
    // charged hard (power >= 0.65) is faster and gold — the reward for
    // shaping the move and committing to the shot, not a tap-in. V3: the
    // power requirement stops the chain arming on every quick AI shot.
    const isFlow = state.combo >= COMBO.flowAt && state.comboSide === player.side && power >= 0.65;
    let speed = BALL.shotSpeedMin + (BALL.shotSpeedMax - BALL.shotSpeedMin) * power;
    if (isFlow) speed *= COMBO.flowSpeed;
    looseBall((dx / dist) * speed, (dy / dist) * speed, BALL.shotRiseMax * power);
    state.ball.flowShot = isFlow;
    if (isFlow) {
      state.combo = 0;
      state.comboSide = null;
      state.flowReady = false;
    }
    state.stats[player.side].shots += 1;
    if (isFlow) state.stats[player.side].flowShots += 1;
    player.kickFlash = 0.22;
    player.shootTimer = 1.4;
    return true;
  }

  /**
   * Move a player toward a point, with acceleration and stamina-aware speed.
   * `speedFactor` shapes the move: dribbling with the ball is slower than
   * running free (0.86), pressing the carrier is faster (1.12).
   */
  function movePlayer(player, tx, ty, dt, sprint, speedFactor = 1) {
    const dx = tx - player.x;
    const dy = ty - player.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 4) {
      player.vx *= 1 - 8 * dt;
      player.vy *= 1 - 8 * dt;
      return;
    }
    const wantSprint = sprint && player.stamina > 0 && !player.tired;
    const speed = (wantSprint ? PLAYER.sprintSpeed : PLAYER.walkSpeed) * speedFactor;
    const targetVx = (dx / dist) * speed * (player.tired ? PLAYER.tiredSpeedFactor : 1);
    const targetVy = (dy / dist) * speed * (player.tired ? PLAYER.tiredSpeedFactor : 1);
    player.vx += clamp(targetVx - player.vx, -PLAYER.accel * dt, PLAYER.accel * dt);
    player.vy += clamp(targetVy - player.vy, -PLAYER.accel * dt, PLAYER.accel * dt);
    player.sprinting = wantSprint && dist > 8;
    if (player.sprinting) {
      player.stamina = Math.max(0, player.stamina - PLAYER.sprintDrain * dt);
      if (player.stamina <= 0) player.tired = true;
    } else {
      player.stamina = Math.min(PLAYER.staminaMax, player.stamina + PLAYER.staminaRegen * dt);
      if (player.stamina > PLAYER.tiredBelow + 15) player.tired = false;
    }
    if (Math.abs(player.vx) + Math.abs(player.vy) > 20) {
      const len = Math.hypot(player.vx, player.vy);
      player.faceX = player.vx / len;
      player.faceY = player.vy / len;
    }
  }

  function integratePlayer(player, dt) {
    player.x += player.vx * dt;
    player.y += player.vy * dt;
    player.x = clamp(player.x, PITCH.left + 12, PITCH.right - 12);
    player.y = clamp(player.y, PITCH.top + 12, PITCH.bottom - 12);
    player.tackleTimer = Math.max(0, player.tackleTimer - dt);
    player.stealTimer = Math.max(0, player.stealTimer - dt);
    player.protectTimer = Math.max(0, player.protectTimer - dt);
    player.shootTimer = Math.max(0, player.shootTimer - dt);
    player.reactTimer = Math.max(0, player.reactTimer - dt);
    player.kickFlash = Math.max(0, player.kickFlash - dt);
    player.saveFlash = Math.max(0, player.saveFlash - dt);
  }

  /** The goalkeeper: hold the line, track the ball, dive at shots, distribute. */
  function keeperThink(keeper, dt) {
    const ball = state.ball;
    const goalX = keeper.side === HOME ? PITCH.left + 14 : PITCH.right - 14;
    const cy = (PITCH.top + PITCH.bottom) / 2;

    // With the ball: hold it a beat, then distribute upfield to a team-mate.
    if (ball.owner === keeper) {
      keeper.holdTimer += dt;
      keeper.vx *= 1 - 6 * dt;
      keeper.vy *= 1 - 6 * dt;
      if (keeper.holdTimer > 0.7) {
        keeper.holdTimer = 0;
        passBall(keeper);
      }
      keeper.faceX = keeper.side === HOME ? 1 : -1;
      keeper.faceY = 0;
      return;
    }

    const shotIncoming =
      ball.owner === null &&
      Math.hypot(ball.vx, ball.vy) > 480 &&
      ball.vx * (keeper.side === HOME ? -1 : 1) > 0 &&
      Math.abs(ball.x - goalX) < 340;
    if (shotIncoming && keeper.reactTimer <= 0 && keeper._lastShot !== ball.lastTouch) {
      keeper._lastShot = ball.lastTouch;
      // A human beat before the dive: corners can beat him. A Flow Shot
      // buys extra time against the keeper.
      keeper.reactTimer = 0.12 + (ball.flowShot ? COMBO.flowKeeperDelay : 0);
    }
    const attacking = ball.owner ? ball.owner.side !== keeper.side : ball.vx * (keeper.side === HOME ? -1 : 1) > 120;
    let ty = cy + clamp((ball.y - cy) * 0.45, -PITCH.goalHalf + 10, PITCH.goalHalf - 10);
    let speed = AI.keeperSpeed * diff().keeperSpeed;
    if (attacking && ball.owner === null && Math.abs(ball.x - goalX) < 320 && keeper.reactTimer <= 0) {
      // A shot is coming: dive to the ball's line.
      ty = clamp(ball.y, cy - PITCH.goalHalf + 6, cy + PITCH.goalHalf - 6);
      speed = AI.keeperDiveSpeed * diff().keeperDive;
    }
    const dx = goalX - keeper.x;
    const dy = ty - keeper.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 3) {
      keeper.vx += clamp((dx / dist) * speed - keeper.vx, -PLAYER.accel * 1.4 * dt, PLAYER.accel * 1.4 * dt);
      keeper.vy += clamp((dy / dist) * speed - keeper.vy, -PLAYER.accel * 1.4 * dt, PLAYER.accel * 1.4 * dt);
    } else {
      keeper.vx *= 1 - 8 * dt;
      keeper.vy *= 1 - 8 * dt;
    }
    keeper.faceX = keeper.side === HOME ? 1 : -1;
    keeper.faceY = 0;
  }

  /** One AI outfielder's decision: chase, support, dribble, pass or shoot. */
  function outfieldThink(player, dt) {
    const ball = state.ball;
    const owner = ball.owner;
    const attackDir = player.side === HOME ? 1 : -1;
    const goalX = player.side === HOME ? PITCH.right : PITCH.left;
    const cy = (PITCH.top + PITCH.bottom) / 2;
    const anchor = formation(player.side)[player.index];

    // The ball carrier decides every frame: a stale support target must never
    // pull the carrier back while they dribble at goal.
    if (owner === player) {
      player.thinkTimer = 0;
    } else {
      player.thinkTimer -= dt;
      if (player.thinkTimer > 0) {
        movePlayer(player, player.targetX, player.targetY, dt, false);
        return;
      }
      player.thinkTimer = AI.thinkInterval;
    }

    if (owner === player) {
      // On the ball: drive at goal, pass when pressed, shoot in range.
      const distToGoal = Math.abs(goalX - player.x);
      const nearestFoe = nearestOpponent(player);
      const foeDist = nearestFoe ? distance(player.x, player.y, nearestFoe.x, nearestFoe.y) : Infinity;
      const pressed = foeDist < 70;
      if (distToGoal < AI.shootRange && player.shootTimer <= 0 && random.next() < AI.shootChance * 0.6 * diff().aiShoot) {
        shootBall(player, 0.55 + random.next() * 0.45);
        return;
      }
      // Pass only once the first touch has settled and a defender is truly on top
      // of the carrier; otherwise dribble away from the pressure instead.
      if (pressed && player.protectTimer <= 0.25 && random.next() < AI.passChance) {
        if (passBall(player)) return;
      }
      let tx = goalX - attackDir * 60;
      let ty = cy + clamp((player.y - cy) * 0.4, -140, 140);
      if (pressed && nearestFoe) {
        // Sidestep away from the presser to buy space instead of passing at once.
        const awayX = player.x - nearestFoe.x;
        const awayY = player.y - nearestFoe.y;
        const len = Math.hypot(awayX, awayY) || 1;
        tx = clamp(player.x + (awayX / len) * 120 + attackDir * 60, PITCH.left + 30, PITCH.right - 30);
        ty = clamp(player.y + (awayY / len) * 120, PITCH.top + 30, PITCH.bottom - 30);
      }
      movePlayer(player, tx, ty, dt, distToGoal > 200 || pressed, 0.86); // dribbling is slower
      return;
    }

    if (owner && owner.side === player.side) {
      // A team-mate has it: spread out and support the move.
      const spread = player.role === 'forward' ? 210 : player.role === 'midfielder' ? 150 : 90;
      const tx = clamp(owner.x + attackDir * spread, PITCH.left + 30, PITCH.right - 30);
      const ty = clamp(cy + (player.index - 1.5) * 130 + (ball.y - cy) * 0.25, PITCH.top + 30, PITCH.bottom - 30);
      player.targetX = tx;
      player.targetY = ty;
      movePlayer(player, tx, ty, dt, false);
      return;
    }

    // Defending: the closest outfielder presses, the others hold shape.
    const mates = state.players.filter((p) => p.side === player.side && p.role !== 'keeper');
    const closest = mates.reduce((best, p) => {
      const d = distance(p.x, p.y, ball.x, ball.y);
      return !best || d < best.d ? { p, d } : best;
    }, null);
    const second = mates
      .filter((p) => p !== closest.p)
      .reduce((best, p) => {
        const d = distance(p.x, p.y, ball.x, ball.y);
        return !best || d < best.d ? { p, d } : best;
      }, null);
    if (closest.p === player) {
      const tx = ball.x + (ball.vx || 0) * 0.12;
      const ty = ball.y + (ball.vy || 0) * 0.12;
      // Keep the target fresh: between re-thinks the player still runs at the ball.
      player.targetX = tx;
      player.targetY = ty;
      // Pressing is faster than dribbling: the press wins the ball back.
      movePlayer(player, tx, ty, dt, distance(player.x, player.y, ball.x, ball.y) > 60, 1.06 * diff().aiPress);
    } else if (second && second.p === player) {
      // Second presser: cut the passing lane, halfway between ball and goal.
      const gx = player.side === HOME ? PITCH.left : PITCH.right;
      player.targetX = (ball.x + gx) / 2;
      player.targetY = (ball.y + cy) / 2;
      movePlayer(player, player.targetX, player.targetY, dt, false);
    } else {
      const tx = clamp(anchor.x + (ball.x - 640) * 0.35, PITCH.left + 30, PITCH.right - 30);
      const ty = clamp(anchor.y + (ball.y - cy) * 0.3, PITCH.top + 30, PITCH.bottom - 30);
      player.targetX = tx;
      player.targetY = ty;
      movePlayer(player, tx, ty, dt, false);
    }
  }

  function nearestOpponent(player) {
    let best = null;
    let bestD = Infinity;
    for (const p of state.players) {
      if (p.side === player.side) continue;
      const d = distance(player.x, player.y, p.x, p.y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  /** A steal attempt: the defender within reach pops the ball loose. */
  function trySteal(defender) {
    const owner = state.ball.owner;
    if (!owner || owner.side === defender.side) return EVENT_NONE;
    if (defender.stealTimer > 0) return EVENT_NONE;
    if (owner.protectTimer > 0) return EVENT_NONE;
    if (state.ball.z > 30) return EVENT_NONE;
    const d = distance(defender.x, defender.y, state.ball.x, state.ball.y);
    if (d > PLAYER.stealRadius + 6) return EVENT_NONE;
    defender.stealTimer = PLAYER.stealCooldown;
    const angle = Math.atan2(defender.y - owner.y, defender.x - owner.x) + Math.PI;
    looseBall(Math.cos(angle) * 160, Math.sin(angle) * 160, 0);
    noteTurnover(defender.side);
    return EVENT_TACKLE;
  }

  function stepBall(dt) {
    const ball = state.ball;
    let events = EVENT_NONE;
    const cy = (PITCH.top + PITCH.bottom) / 2;

    if (ball.owner) {
      const owner = ball.owner;
      ball.x = owner.x + owner.faceX * 21;
      ball.y = owner.y + owner.faceY * 21;
      ball.z = 0;
      ball.trail.push({ x: ball.x, y: ball.y });
      if (ball.trail.length > 14) ball.trail.shift();
      return EVENT_NONE;
    }

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.z += ball.vz * dt;
    if (ball.z > 0) ball.vz -= BALL.gravity * dt;
    if (ball.z <= 0) {
      if (ball.z < -2 && ball.vz < -140) {
        ball.vz = -ball.vz * 0.45; // bounce
        ball.z = 0;
        events |= EVENT_NONE;
      } else {
        ball.z = 0;
        ball.vz = 0;
      }
    }
    const damp = Math.exp(-BALL.friction * dt);
    ball.vx *= damp;
    ball.vy *= damp;
    if (Math.hypot(ball.vx, ball.vy) < BALL.stopSpeed) {
      ball.vx = 0;
      ball.vy = 0;
    }
    ball.trail.push({ x: ball.x, y: ball.y });
    if (ball.trail.length > 14) ball.trail.shift();

    // Goal or post: the ball crosses a goal line.
    if (ball.x < PITCH.left - 2 || ball.x > PITCH.right + 2) {
      const inMouth = Math.abs(ball.y - cy) < PITCH.goalHalf;
      const lowEnough = ball.z < 40;
      if (inMouth && lowEnough) {
        const scoring = ball.x < PITCH.left - 2 ? AWAY : HOME;
        return finishGoal(scoring);
      }
      if (inMouth && !lowEnough) {
        // Over the bar: it drops back into play.
        ball.x = ball.x < PITCH.left - 2 ? PITCH.left - 2 : PITCH.right + 2;
        ball.vx = -ball.vx * 0.4;
      }
    }

    // The four posts are small round colliders.
    for (const px of [PITCH.left, PITCH.right]) {
      for (const py of [cy - PITCH.goalHalf, cy + PITCH.goalHalf]) {
        const d = distance(ball.x, ball.y, px, py);
        if (d < BALL.radius + 5 && d > 0.01) {
          const nx = (ball.x - px) / d;
          const ny = (ball.y - py) / d;
          const dot = ball.vx * nx + ball.vy * ny;
          if (dot < 0) {
            ball.vx -= 2 * dot * nx;
            ball.vy -= 2 * dot * ny;
            ball.vx *= 0.7;
            ball.vy *= 0.7;
            events |= EVENT_POST;
          }
        }
      }
    }

    // Walls: the ball stays in play off the touchlines and behind the goals.
    if (ball.y < PITCH.top + BALL.radius) {
      ball.y = PITCH.top + BALL.radius;
      ball.vy = Math.abs(ball.vy) * 0.75;
    }
    if (ball.y > PITCH.bottom - BALL.radius) {
      ball.y = PITCH.bottom - BALL.radius;
      ball.vy = -Math.abs(ball.vy) * 0.75;
    }
    if (ball.x < PITCH.left - PITCH.goalDepth && !inMouthGoal(ball)) {
      ball.x = PITCH.left - PITCH.goalDepth;
      ball.vx = Math.abs(ball.vx) * 0.6;
    }
    if (ball.x > PITCH.right + PITCH.goalDepth && !inMouthGoal(ball)) {
      ball.x = PITCH.right + PITCH.goalDepth;
      ball.vx = -Math.abs(ball.vx) * 0.6;
    }

    // Anyone close to a loose low ball traps it. (Only when the ball is loose:
    // re-trapping an owned ball every step would refresh the owner's protection
    // forever and the keeper would never distribute.)
    if (ball.z < 30 && !ball.owner) {
      let best = null;
      let bestD = Infinity;
      for (const p of state.players) {
        const d = distance(p.x, p.y, ball.x, ball.y);
        const reach = p.role === 'keeper' ? 30 : PLAYER.controlRadius;
        if (d < reach && d < bestD) {
          bestD = d;
          best = p;
        }
      }
      if (best) {
        const prevSide = state.ball.lastTouch ? state.ball.lastTouch.side : null;
        if (best.role === 'keeper' && best.side !== prevSide) {
          // A keeper smothers a shot: save.
          state.stats[best.side].saves += 1;
          best.saveFlash = 0.4;
          noteTurnover(best.side);
          giveBall(best);
          return events | EVENT_SAVE;
        }
        if (state.ball.passTarget !== null && prevSide !== null && best.side === prevSide) {
          notePassComplete(best);
        } else if (prevSide !== null && prevSide !== best.side) {
          noteTurnover(best.side);
        }
        giveBall(best);
      }
    }
    return events;
  }

  function inMouthGoal(ball) {
    const cy = (PITCH.top + PITCH.bottom) / 2;
    return Math.abs(ball.y - cy) < PITCH.goalHalf && ball.z < 40;
  }

  function finishGoal(scoringTeam) {
    if (scoringTeam === HOME) state.scoreHome += 1;
    else state.scoreAway += 1;
    state.lastGoalTeam = scoringTeam;
    state.goalScorer = state.ball.lastTouch;
    state.combo = 0;
    state.comboSide = null;
    state.flowReady = false;
    state.phase = 'celebrate';
    state.phaseTime = 0;
    state.crowdExcite = 1;
    state.ball.owner = null;
    state.ball.vx = 0;
    state.ball.vy = 0;
    state.ball.vz = 0;
    return scoringTeam === HOME ? EVENT_GOAL_HOME : EVENT_GOAL_AWAY;
  }

  function resetKickoff(concededTeam) {
    const kickoffTeam = concededTeam === HOME ? AWAY : HOME;
    state.kickoffTeam = kickoffTeam;
    resetPositions(kickoffTeam);
    state.phase = 'kickoff';
    state.phaseTime = 0;
    state.countdown = KICKOFF_COUNTDOWN_SECONDS;
  }

  function switchControlToNearest() {
    const ball = state.ball;
    let best = null;
    let bestD = Infinity;
    for (const p of homePlayers()) {
      if (p.role === 'keeper') continue;
      const d = distance(p.x, p.y, ball.x, ball.y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (best) state.controlledIndex = state.players.indexOf(best);
  }

  return {
    state,
    setDifficulty(key) {
      if (DIFFICULTY[key]) state.difficulty = key;
      return state.difficulty;
    },
    reset() {
      state.scoreHome = 0;
      state.scoreAway = 0;
      state.clock = MATCH_SECONDS;
      state.stats = {
        home: { shots: 0, passes: 0, saves: 0, possession: 0, flowShots: 0 },
        away: { shots: 0, passes: 0, saves: 0, possession: 0, flowShots: 0 },
      };
      state.lastGoalTeam = null;
      state.crowdExcite = 0;
      state.shotCharge = 0;
      state.shotCharging = false;
      state.combo = 0;
      state.comboSide = null;
      state.flowReady = false;
      resetPositions(HOME);
      state.phase = 'kickoff';
      state.phaseTime = 0;
      state.countdown = KICKOFF_COUNTDOWN_SECONDS;
    },
    controlledPlayer() {
      return state.players[state.controlledIndex];
    },
    /** The team-mate a pass from the controlled player would go to right
     *  now (same choice passBall makes), or null when the controlled player
     *  does not have the ball. The renderer uses it for the pass-target
     *  indicator — with a follow-camera the receiver is often off-screen,
     *  and the player needs to see where X will send the ball. */
    passTarget() {
      const controlled = state.players[state.controlledIndex];
      if (!controlled || state.ball.owner !== controlled) return null;
      return bestPassTarget(controlled);
    },
    /**
     * Advance the world one fixed step. `human` carries the human player's intent
     * (move direction, sprint, pass, shoot press/release, tackle) or null when the
     * home team is driven by the autopilot (title screen, screenshots).
     * Returns an event bitmask for sound and feel.
     */
    step(dt, human) {
      let events = EVENT_NONE;
      state.phaseTime += dt;
      state.crowdExcite = Math.max(0, state.crowdExcite - dt * 0.25);

      if (state.phase === 'over') return EVENT_NONE;

      if (state.phase === 'celebrate') {
        // The ball is dead; players jog back, the crowd goes wild.
        for (const p of state.players) {
          p.vx *= 1 - 3 * dt;
          p.vy *= 1 - 3 * dt;
          integratePlayer(p, dt);
        }
        if (state.phaseTime >= GOAL_CELEBRATION_SECONDS) {
          const conceded = state.lastGoalTeam === HOME ? AWAY : HOME;
          resetKickoff(conceded);
          events |= EVENT_KICKOFF;
        }
        return events;
      }

      if (state.phase === 'kickoff') {
        state.countdown -= dt;
        for (const p of state.players) integratePlayer(p, dt);
        if (state.countdown <= 0) {
          state.phase = 'play';
          state.phaseTime = 0;
        }
        return events;
      }

      // Phase: play.
      state.clock -= dt;
      if (state.clock <= 0) {
        state.clock = 0;
        state.phase = 'over';
        state.phaseTime = 0;
        return EVENT_OVER;
      }

      const owner = ballOwner();
      if (owner) state.stats[owner.side].possession += dt;
      // A charge dies if the ball is taken mid-charge.
      if (state.shotCharging && (!owner || owner !== state.players[state.controlledIndex])) {
        state.shotCharging = false;
        state.shotCharge = 0;
      }

      // Human intent (or the autopilot driving the home team).
      const controlled = state.players[state.controlledIndex];
      if (human) {
        if (human.tackle) {
          if (controlled.tackleTimer <= 0 && state.ball.owner && state.ball.owner.side !== HOME) {
            controlled.tackleTimer = PLAYER.tackleCooldown;
            controlled.stamina = Math.max(0, controlled.stamina - PLAYER.tackleCost);
            events |= trySteal(controlled);
          }
        }
        if (human.pass && state.ball.owner === controlled) {
          if (passBall(controlled)) {
            events |= EVENT_PASS;
            switchControlToNearest();
          }
        }
        if (human.shootPress && state.ball.owner === controlled && !state.shotCharging) {
          state.shotCharging = true;
          state.shotCharge = 0;
        }
        if (state.shotCharging) {
          state.shotCharge = Math.min(BALL.shotChargeSeconds, state.shotCharge + dt);
          if (human.shootRelease && state.ball.owner === controlled) {
            const power = 0.35 + 0.65 * (state.shotCharge / BALL.shotChargeSeconds);
            shootBall(controlled, power);
            state.shotCharging = false;
            state.shotCharge = 0;
            events |= EVENT_KICK;
          }
        }
        const dribbling = state.ball.owner === controlled ? 0.86 : 1;
        movePlayer(controlled, controlled.x + human.move.x * 60, controlled.y + human.move.y * 60, dt, human.sprint, dribbling);
      }

      // AI for everyone else (and for the home team when there is no human).
      for (const p of state.players) {
        if (human && p === controlled) continue;
        if (p.role === 'keeper') keeperThink(p, dt);
        else outfieldThink(p, dt);
      }

      // Steals by AI defenders pressing the carrier.
      for (const p of state.players) {
        if (state.ball.owner && p.side !== state.ball.owner.side) {
          events |= trySteal(p);
        }
      }

      for (const p of state.players) integratePlayer(p, dt);
      events |= stepBall(dt);

      // The pass receiver takes control; the human follows the ball.
      if (!state.ball.owner && human) switchControlToNearest();
      else if (state.ball.owner && state.ball.owner.side === HOME && human) {
        state.controlledIndex = state.players.indexOf(state.ball.owner);
      }

      // A loose ball that stops dead belongs to whoever gets there first; if the
      // human's team has it, control follows it (handled above).
      return events;
    },
    // Exposed for the screenshot autopilot and for tests.
    _internals: { passBall, shootBall, giveBall, looseBall, resetPositions, switchControlToNearest, HOME, AWAY },
  };
}
