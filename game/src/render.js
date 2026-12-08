// Canvas rendering: the pitch, the crowd, the players, the ball, the HUD and
// every screen. The renderer only paints; the world decides what is there.
// All drawing is in the 1280x720 logical pitch space; main.js scales the canvas.
//
// V3 — premium stylised 2.5D: original vector football characters (head,
// hair, torso, arms, legs, boots, run/idle/kick/tackle/dive animation) drawn
// standing up from the pitch plane, a real rooftop stadium (skyline, lit
// windows, floodlights, crowd silhouettes), and a broadcast HUD. Physics and
// collision geometry are untouched: a player's (x, y) is still the centre of
// the simulation circle; the character is drawn with its feet at y + 12.

import { BALL, COMBO, FONT, HAIRS, MATCH_SECONDS, PITCH, PALETTE, PLAYER, SKINS, TEAMS } from './config.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';

const STRIPES = 12;

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function formatClock(seconds) {
  const total = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const W = PITCH.width;
  const H = PITCH.height;
  const cy = (PITCH.top + PITCH.bottom) / 2;

  /** Rooftop League at night, painted once into the static background:
   *  a dusk sky, a city skyline with lit windows and neon rooftop signs,
   *  floodlight towers at the corners, and the pitch itself. The crowd is
   *  animated and drawn every frame on top of this. */
  function drawSkyline(c) {
    const sky = c.createLinearGradient(0, 0, 0, PITCH.top);
    sky.addColorStop(0, '#1b1040');
    sky.addColorStop(0.6, '#2a1a5e');
    sky.addColorStop(1, '#0d1126');
    c.fillStyle = sky;
    c.fillRect(0, 0, W, PITCH.top);
    // Buildings: varied heights, lit windows, neon rooftop signs.
    const neonColors = ['#22d3ee', '#ff2e88', '#f2c94c'];
    for (let i = 0; i < 14; i += 1) {
      const bw = 62 + ((i * 37) % 46);
      const bh = 34 + ((i * 53) % 52);
      const bx = i * 94 - 8;
      const by = PITCH.top - bh;
      // V3 (red-team fix): the skyline was nearly invisible — dark buildings
      // on a dark sky read as empty space, so the "rooftop" identity rested
      // on text alone. Lighter façades and more, brighter windows.
      const g = c.createLinearGradient(0, by, 0, PITCH.top);
      g.addColorStop(0, '#3a4780');
      g.addColorStop(1, '#1d2449');
      c.fillStyle = g;
      c.fillRect(bx, by, bw, bh);
      for (let wy = by + 8; wy < PITCH.top - 6; wy += 15) {
        for (let wx = bx + 7; wx < bx + bw - 7; wx += 15) {
          if ((wx * 3 + wy * 5 + i) % 3 === 0) {
            c.fillStyle = (wx + i) % 3 ? '#ffe08a' : '#9fdcff';
            c.fillRect(wx, wy, 6, 7);
          }
        }
      }
      if (i % 5 === 2) {
        c.fillStyle = neonColors[i % neonColors.length];
        c.fillRect(bx + 10, by + 3, bw - 20, 3);
      }
    }
    // Rooftop signage, kept clear of the centre scoreboard (x 405-875).
    // Floodlight masts are vertical poles at the very edges, clear of the text.
    c.font = `800 15px ${FONT}`;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillStyle = '#22d3ee';
    c.fillText('★ ROOFTOP LEAGUE', 48, 22);
    c.fillStyle = '#f2c94c';
    c.textAlign = 'right';
    c.fillText('NIGHT 01', W - 48, 22);
    c.textAlign = 'center';
    for (const fx of [22, W - 22]) {
      c.strokeStyle = 'rgba(200,210,230,0.8)';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(fx, 6);
      c.lineTo(fx, 44);
      c.stroke();
      c.fillStyle = '#ffffff';
      c.beginPath();
      c.arc(fx, 48, 5, 0, Math.PI * 2);
      c.fill();
    }
    const cone = c.createLinearGradient(0, 0, 0, 170);
    cone.addColorStop(0, 'rgba(255,244,200,0.10)');
    cone.addColorStop(1, 'rgba(255,244,200,0)');
    c.fillStyle = cone;
    c.beginPath();
    c.moveTo(60, 30); c.lineTo(0, 170); c.lineTo(220, 170); c.closePath(); c.fill();
    c.beginPath();
    c.moveTo(W - 60, 30); c.lineTo(W - 220, 170); c.lineTo(W, 170); c.closePath(); c.fill();
  }

  // The static background (skyline, stands base, grass, markings, glow,
  // vignette) is painted once to an offscreen canvas.
  let bgCanvas = null;
  function paintStaticBackground(c) {
    drawSkyline(c);
    // Lower stand base + fence.
    c.fillStyle = PALETTE.stand;
    c.fillRect(0, PITCH.bottom, W, H - PITCH.bottom);
    c.fillStyle = 'rgba(34,211,238,0.25)';
    c.fillRect(0, PITCH.bottom, W, 3);
    // Night pitch: deep emerald with a soft floodlight glow at centre.
    const glow = c.createRadialGradient(W / 2, cy, 60, W / 2, cy, 720);
    glow.addColorStop(0, 'rgba(120,220,160,0.16)');
    glow.addColorStop(1, 'rgba(120,220,160,0)');
    const vig = c.createRadialGradient(W / 2, cy, 320, W / 2, cy, 780);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(2,6,18,0.42)');
    // Pitch texture: mow stripes + speckles + a faint centre mark.
    const pg = c.createLinearGradient(0, PITCH.top, 0, PITCH.bottom);
    pg.addColorStop(0, '#1e8a4c');
    pg.addColorStop(1, '#14532d');
    c.fillStyle = pg;
    c.fillRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    const stripeW = (PITCH.right - PITCH.left) / STRIPES;
    for (let i = 0; i < STRIPES; i += 1) {
      c.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
      c.fillRect(PITCH.left + i * stripeW, PITCH.top, stripeW + 1, PITCH.bottom - PITCH.top);
    }
    for (let i = 0; i < 220; i += 1) {
      const x = PITCH.left + ((i * 97) % (PITCH.right - PITCH.left));
      const y = PITCH.top + ((i * 61) % (PITCH.bottom - PITCH.top));
      c.fillStyle = i % 3 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
      c.fillRect(x, y, 3, 2);
    }
    c.fillStyle = glow;
    c.fillRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    // Neon touchline glow under the white line.
    c.strokeStyle = PALETTE.lineGlow;
    c.globalAlpha = 0.5;
    c.lineWidth = 9;
    c.strokeRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    c.globalAlpha = 1;
    c.fillStyle = vig;
    c.fillRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    // Touchlines and markings.
    c.strokeStyle = PALETTE.line;
    c.lineWidth = 3;
    c.strokeRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    c.beginPath();
    c.moveTo(W / 2, PITCH.top);
    c.lineTo(W / 2, PITCH.bottom);
    c.stroke();
    c.beginPath();
    c.arc(W / 2, cy, 86, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = PALETTE.line;
    c.beginPath();
    c.arc(W / 2, cy, 5, 0, Math.PI * 2);
    c.fill();
    // No centre wordmark: the red team found the faint "KICKOFF!" ghost text
    // reads like a leftover debug stamp in still screenshots.
    for (const side of [-1, 1]) {
      const x = side < 0 ? PITCH.left : PITCH.right;
      const dir = side < 0 ? 1 : -1;
      c.strokeStyle = PALETTE.line;
      c.lineWidth = 3;
      c.strokeRect(side < 0 ? x : x - 150, cy - 150, 150, 300);
      c.strokeRect(side < 0 ? x : x - 62, cy - 92, 62, 184);
      c.fillStyle = PALETTE.line;
      c.beginPath();
      c.arc(x + dir * 104, cy, 4, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.arc(x + dir * 104, cy, 62, side < 0 ? -0.9 : Math.PI - 0.9, side < 0 ? 0.9 : Math.PI + 0.9);
      c.stroke();
      c.beginPath();
      c.arc(x, PITCH.top, 18, side < 0 ? 0 : Math.PI / 2, side < 0 ? Math.PI / 2 : Math.PI);
      c.stroke();
      c.beginPath();
      c.arc(x, PITCH.bottom, 18, side < 0 ? -Math.PI / 2 : Math.PI, side < 0 ? 0 : Math.PI * 1.5);
      c.stroke();
      // Corner flags, small so they read as flags, not artefacts.
      c.strokeStyle = '#f2c94c';
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(x, PITCH.top); c.lineTo(x, PITCH.top - 9); c.stroke();
      c.beginPath(); c.moveTo(x, PITCH.bottom); c.lineTo(x, PITCH.bottom + 9); c.stroke();
      c.fillStyle = '#f2c94c';
      c.beginPath(); c.moveTo(x, PITCH.top - 9); c.lineTo(x + dir * 7, PITCH.top - 6); c.lineTo(x, PITCH.top - 3); c.closePath(); c.fill();
      c.beginPath(); c.moveTo(x, PITCH.bottom + 9); c.lineTo(x + dir * 7, PITCH.bottom + 6); c.lineTo(x, PITCH.bottom + 3); c.closePath(); c.fill();
    }
  }

  function drawPitch(time) {
    if (!bgCanvas) {
      bgCanvas = document.createElement('canvas');
      bgCanvas.width = W;
      bgCanvas.height = H;
      paintStaticBackground(bgCanvas.getContext('2d'));
    }
    ctx.drawImage(bgCanvas, 0, 0);
    const sweep = (time * 40) % (W + 400) - 200;
    const gradient = ctx.createLinearGradient(sweep - 120, 0, sweep + 120, 0);
    gradient.addColorStop(0, 'rgba(255,255,255,0)');
    gradient.addColorStop(0.5, 'rgba(255,255,255,0.045)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
  }

  /** The crowd: head-and-shoulders silhouettes in the stands, swaying and
   *  jumping when excited (a goal). Two rows top, two rows bottom. */
  function drawCrowd(time, excite) {
    // V3 (red-team fix): the old candy-bright rainbow read as toy pawns and
    // dominated the frame. Muted, dusk-toned colours keep the crowd present
    // without shouting over the pitch.
    const colors = ['#c9a227', '#c96a5a', '#5a8fc9', '#d8d8d8', '#6abf7a', '#c97ba8', '#5ab8c9'];
    const rows = [
      { y: 74, n: 36, flip: false },
      { y: 90, n: 36, flip: false },
      { y: 652, n: 36, flip: false },
      { y: 690, n: 36, flip: false },
    ];
    for (const [rowIndex, row] of rows.entries()) {
      for (let i = 0; i < row.n; i += 1) {
        const x = 24 + (i + 0.5) * ((W - 48) / row.n);
        // 5 and 11 are coprime to the 7 crowd colours, so each row mixes
        // colours instead of turning monochrome (an earlier seed, i*7+..,
        // made every row a single colour).
        const seed = i * 5 + rowIndex * 11;
        const wave = Math.sin(time * 2.2 + seed * 0.7) * 1.6;
        const jump = excite > 0.05 ? Math.abs(Math.sin(time * 9 + seed)) * 9 * excite : 0;
        const y = row.y - jump + wave;
        ctx.fillStyle = colors[seed % colors.length];
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y + 15, 11, Math.PI, 0);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawGoals() {
    for (const side of [-1, 1]) {
      const x = side < 0 ? PITCH.left : PITCH.right;
      const netX0 = side < 0 ? x - PITCH.goalDepth : x;
      const netX1 = side < 0 ? x : x + PITCH.goalDepth;
      // Net box with grid + side depth lines.
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(netX0, cy - PITCH.goalHalf, PITCH.goalDepth, PITCH.goalHalf * 2);
      ctx.strokeStyle = PALETTE.net;
      ctx.lineWidth = 1;
      for (let gx = netX0; gx <= netX1; gx += 8) {
        ctx.beginPath(); ctx.moveTo(gx, cy - PITCH.goalHalf); ctx.lineTo(gx, cy + PITCH.goalHalf); ctx.stroke();
      }
      for (let gy = cy - PITCH.goalHalf; gy <= cy + PITCH.goalHalf; gy += 8) {
        ctx.beginPath(); ctx.moveTo(netX0, gy); ctx.lineTo(netX1, gy); ctx.stroke();
      }
      // Posts and crossbar: white, with a gold cap on the crossbar ends.
      ctx.fillStyle = PALETTE.post;
      ctx.fillRect(x - 3, cy - PITCH.goalHalf - 4, 6, PITCH.goalHalf * 2 + 8);
      ctx.fillStyle = '#f2c94c';
      ctx.fillRect(x - 3, cy - PITCH.goalHalf - 4, 6, 5);
      ctx.fillRect(x - 3, cy + PITCH.goalHalf - 1, 6, 5);
    }
  }

  function drawShadow(x, y, radius, heightZ) {
    const scale = Math.max(0.35, 1 - heightZ / 320);
    ctx.fillStyle = `rgba(0,0,0,${0.3 * scale})`;
    ctx.beginPath();
    ctx.ellipse(x, y + 4, radius * scale, radius * 0.45 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * One original stylised football character. Feet at (x, y + 12); the head
   * tops out around y - 46, so the figure reads at gameplay scale without
   * changing the simulation circle (radius 15, centre x, y).
   * Animations are driven by speed, kickFlash (kick), saveFlash (keeper
   * dive), tackleTimer (lunge) and the goal celebration.
   */
  function drawPlayer(player, controlled, time, state, ui) {
    const team = player.side === 'home' ? TEAMS.home : TEAMS.away;
    const isKeeper = player.role === 'keeper';
    const kit = isKeeper ? team.keeperKit : team.kit;
    const kitDark = isKeeper ? team.keeperDark : team.kitDark;
    const skin = SKINS[player.index % SKINS.length];
    const hair = HAIRS[player.index % HAIRS.length];
    const dir = player.faceX >= 0 ? 1 : -1;
    const speed = Math.hypot(player.vx, player.vy);
    const speedFactor = Math.min(1, speed / 240);
    const phase = time * 11 + player.index * 1.9;
    const swing = Math.sin(phase) * 9 * speedFactor;
    const bob = speedFactor > 0.05 ? Math.abs(Math.cos(phase)) * 3 : Math.sin(time * 2 + player.index) * 1.2;
    const celebrating = state.phase === 'celebrate' && state.lastGoalTeam === player.side;
    const jump = celebrating ? Math.abs(Math.sin(time * 6 + player.index * 1.3)) * 7 : 0;
    const kicking = player.kickFlash > 0;
    const diving = isKeeper && player.saveFlash > 0;
    const lunging = player.tackleTimer > 0.5;
    const lean = kicking ? dir * 0.18 : lunging ? dir * 0.32 : 0;
    const feetY = player.y + 12 - jump;
    const hipY = player.y - 2 - bob - jump;
    const shoulderY = player.y - 24 - bob - jump;
    const headY = player.y - 37 - bob - jump;

    drawShadow(player.x, player.y + 14, PLAYER.radius + 4, 0);
    // Flow aura around the controlled player while a Flow Shot is armed.
    if (controlled && ui && ui.flowReady) {
      const pulse = 1 + Math.sin(time * 6) * 0.12;
      ctx.strokeStyle = 'rgba(242,201,76,0.9)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(player.x, player.y + 14, 26 * pulse, 10 * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(player.x, feetY);
    if (diving) ctx.rotate(dir * 1.15);
    else if (lean) ctx.rotate(lean);
    ctx.translate(-player.x, -feetY);

    // Legs: dark shorts-to-boots, swinging with the run; kick extends the
    // front leg, tackle lunges it, dive tucks both.
    ctx.strokeStyle = '#101828';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    const legA = kicking ? 12 : diving ? 2 : swing;
    const legB = kicking ? -4 : diving ? -2 : -swing;
    ctx.beginPath(); ctx.moveTo(player.x - 3, hipY); ctx.lineTo(player.x - 3 + legA, feetY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(player.x + 3, hipY); ctx.lineTo(player.x + 3 + legB, feetY); ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath(); ctx.ellipse(player.x - 3 + legA, feetY + 1, 6, 3.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(player.x + 3 + legB, feetY + 1, 6, 3.5, 0, 0, Math.PI * 2); ctx.fill();
    // Shorts.
    ctx.fillStyle = kitDark;
    ctx.fillRect(player.x - 10, hipY - 4, 20, 8);
    // Torso: jersey with a gradient, a chest stripe and a rim-light edge.
    const g = ctx.createLinearGradient(player.x - 10, 0, player.x + 10, 0);
    g.addColorStop(0, kitDark);
    g.addColorStop(0.5, kit);
    g.addColorStop(1, kitDark);
    ctx.fillStyle = g;
    roundRect(ctx, player.x - 11, shoulderY, 22, hipY - shoulderY + 4, 8);
    ctx.fill();
    ctx.fillStyle = team.stripe;
    ctx.fillRect(player.x - 11, shoulderY + 9, 22, 5);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(player.x + 9, shoulderY + 3); ctx.lineTo(player.x + 9, hipY); ctx.stroke();
    // Arms: swing opposite the legs; up in celebration; out in a dive.
    ctx.strokeStyle = skin;
    ctx.lineWidth = 5;
    if (celebrating) {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 18, shoulderY - 12); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 18, shoulderY - 12); ctx.stroke();
    } else if (diving) {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 20, shoulderY - 6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 20, shoulderY - 6); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 16, shoulderY + 16 - swing * 0.7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 16, shoulderY + 16 + swing * 0.7); ctx.stroke();
    }
    // Keeper gloves.
    if (isKeeper) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(player.x - 16, shoulderY + 16 - swing * 0.7, 4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(player.x + 16, shoulderY + 16 + swing * 0.7, 4, 0, Math.PI * 2); ctx.fill();
    }
    // Head + hair silhouette, facing the run direction.
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(player.x + dir * 2, headY, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = player.index === 3 ? '#1a1a22' : '#101014';
    if (hair === 'afro') {
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 3, 11, Math.PI * 0.85, Math.PI * 2.15); ctx.fill();
      ctx.beginPath(); ctx.arc(player.x + dir * 2 - 7, headY - 1, 5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(player.x + dir * 2 + 7, headY - 1, 5, 0, Math.PI * 2); ctx.fill();
    } else if (hair === 'short') {
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 2, 9, Math.PI, 0); ctx.fill();
    } else if (hair === 'headband') {
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 2, 9, Math.PI, 0); ctx.fill();
      ctx.fillStyle = team.trim;
      ctx.fillRect(player.x - 7, headY - 6, 18, 3);
    } else {
      // Keeper cap with a brim facing the run direction.
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 2, 9, Math.PI, 0); ctx.fill();
      ctx.fillStyle = team.trim;
      ctx.fillRect(player.x + (dir > 0 ? 2 : -12), headY - 4, 10, 3);
    }
    // Eye facing the run direction.
    ctx.fillStyle = '#101828';
    ctx.beginPath(); ctx.arc(player.x + dir * 5, headY, 1.4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    if (controlled) {
      const pulse = 1 + Math.sin(time * 5) * 0.08;
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(player.x, player.y + 14, 24 * pulse, 9 * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(player.x, headY - 14);
      ctx.lineTo(player.x - 7, headY - 24);
      ctx.lineTo(player.x + 7, headY - 24);
      ctx.closePath();
      ctx.fill();
      ctx.font = `800 11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('YOU', player.x, headY - 32);
      // Stamina bar under the feet.
      const barW = 44;
      const barX = player.x - barW / 2;
      const barY = player.y + 22;
      ctx.fillStyle = 'rgba(10,18,30,0.75)';
      roundRect(ctx, barX - 1, barY - 1, barW + 2, 7, 3);
      ctx.fill();
      ctx.fillStyle = player.tired ? '#f87171' : player.stamina < 45 ? '#f2c94c' : '#4ade80';
      roundRect(ctx, barX, barY, Math.max(0, barW * (player.stamina / 100)), 5, 2.5);
      ctx.fill();
    }
  }

  /** A still character bust for club cards and menus (head + torso). */
  function drawBust(x, y, team, skin, hair, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = team.kitDark;
    ctx.beginPath(); ctx.arc(0, 0, 20, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = team.kit;
    ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = team.stripe;
    ctx.fillRect(-17, -4, 34, 8);
    const g = ctx.createLinearGradient(-10, 0, 10, 0);
    g.addColorStop(0, team.kitDark); g.addColorStop(0.5, team.kit); g.addColorStop(1, team.kitDark);
    ctx.fillStyle = g;
    roundRect(ctx, -13, 12, 26, 26, 8);
    ctx.fill();
    ctx.fillStyle = team.stripe;
    ctx.fillRect(-13, 22, 26, 5);
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(0, -14, 11, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#101014';
    if (hair === 'afro') {
      ctx.beginPath(); ctx.arc(0, -18, 12, Math.PI * 0.85, Math.PI * 2.15); ctx.fill();
    } else if (hair === 'headband') {
      ctx.beginPath(); ctx.arc(0, -17, 11, Math.PI, 0); ctx.fill();
      ctx.fillStyle = team.trim;
      ctx.fillRect(-9, -20, 18, 3);
    } else {
      ctx.beginPath(); ctx.arc(0, -17, 11, Math.PI, 0); ctx.fill();
    }
    ctx.fillStyle = '#101828';
    ctx.beginPath(); ctx.arc(4, -14, 1.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawBall(ball, time, flowShot = false) {
    const heightPx = ball.z * 0.55;
    drawShadow(ball.x, ball.y + 6, BALL.radius + 3, ball.z);
    const halo = ctx.createRadialGradient(ball.x, ball.y - heightPx, 2, ball.x, ball.y - heightPx, 30);
    halo.addColorStop(0, flowShot ? 'rgba(242,201,76,0.6)' : 'rgba(255,255,255,0.4)');
    halo.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y - heightPx, 30, 0, Math.PI * 2);
    ctx.fill();
    // Motion trail when the ball travels fast — gold for a Flow Shot.
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > 260) {
      for (let i = 0; i < ball.trail.length; i += 1) {
        const p = ball.trail[i];
        const alpha = (i / ball.trail.length) * (flowShot ? 0.55 : 0.3);
        ctx.fillStyle = flowShot ? `rgba(242,201,76,${alpha})` : `rgba(255,255,255,${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y - heightPx * (i / ball.trail.length), BALL.radius * (flowShot ? 0.75 : 0.55), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const squash = ball.z > 0 && ball.vz < 0 ? 0.85 : 1;
    ctx.save();
    ctx.translate(ball.x, ball.y - heightPx);
    ctx.scale(1 / Math.sqrt(squash), squash);
    ctx.fillStyle = flowShot ? PALETTE.gold : PALETTE.ball;
    ctx.beginPath();
    ctx.arc(0, 0, BALL.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.ballPatch;
    ctx.beginPath();
    ctx.arc(-2, -2, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(4, 3, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = flowShot ? 'rgba(242,201,76,0.9)' : 'rgba(31,41,55,0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, BALL.radius - 1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /** Club badge: a shield disc in the club kit with its initial. */
  function drawBadge(x, y, r, team) {
    ctx.fillStyle = team.kitDark;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = team.kit;
    ctx.beginPath(); ctx.arc(x, y, r - 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = team.stripe;
    ctx.fillRect(x - r + 2, y - 3, (r - 2) * 2, 6);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(r * 0.9)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(team.short[0], x, y + 1);
  }

  function drawScoreboard(state, ui) {
    const w = 470;
    const h = 52;
    const x = W / 2 - w / 2;
    const y = 14;
    ctx.fillStyle = PALETTE.panel;
    roundRect(ctx, x, y, w, h, 12);
    ctx.fill();
    ctx.strokeStyle = PALETTE.panelEdge;
    ctx.lineWidth = 1.5;
    roundRect(ctx, x, y, w, h, 12);
    ctx.stroke();
    ctx.textBaseline = 'middle';
    drawBadge(x + 28, y + 26, 16, TEAMS.home);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 17px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(TEAMS.home.short, x + 78, y + 27);
    drawBadge(x + w - 28, y + 26, 16, TEAMS.away);
    ctx.fillText(TEAMS.away.short, x + w - 78, y + 27);
    ctx.fillStyle = PALETTE.text;
    ctx.font = `800 30px ${FONT}`;
    ctx.fillText(`${state.scoreHome}  -  ${state.scoreAway}`, W / 2, y + 26);
    const clockText = formatClock(state.clock);
    ctx.font = `700 15px ${FONT}`;
    const cw = ctx.measureText(clockText).width + 20;
    ctx.fillStyle = 'rgba(8, 12, 24, 0.72)';
    roundRect(ctx, W / 2 - cw / 2, y + h + 2, cw, 24, 12);
    ctx.fill();
    ctx.fillStyle = state.clock <= 10 ? '#f87171' : PALETTE.muted;
    ctx.fillText(clockText, W / 2, y + h + 14);
    // Skill Chain: pill + a segmented Flow meter (combo / flowAt).
    if (ui && ui.combo >= 1) {
      const label = ui.flowReady ? `CHAIN x${ui.combo} — FLOW SHOT READY` : `CHAIN x${ui.combo}`;
      ctx.font = `800 13px ${FONT}`;
      const lw = ctx.measureText(label).width + 22;
      const lx = W / 2 - lw / 2;
      const ly = y + h + 30;
      ctx.fillStyle = ui.flowReady ? 'rgba(242,201,76,0.92)' : 'rgba(8,12,28,0.78)';
      roundRect(ctx, lx, ly, lw, 22, 11);
      ctx.fill();
      ctx.fillStyle = ui.flowReady ? '#1a1200' : PALETTE.text;
      ctx.fillText(label, W / 2, ly + 11);
      // Flow meter: filled segments under the pill.
      const segW = 16;
      const segGap = 4;
      const totalW = COMBO.flowAt * segW + (COMBO.flowAt - 1) * segGap;
      const sx = W / 2 - totalW / 2;
      const sy = ly + 26;
      for (let i = 0; i < COMBO.flowAt; i += 1) {
        ctx.fillStyle = i < ui.combo ? (ui.flowReady ? '#f2c94c' : '#22d3ee') : 'rgba(255,255,255,0.22)';
        roundRect(ctx, sx + i * (segW + segGap), sy, segW, 5, 2.5);
        ctx.fill();
      }
    }
  }

  function drawHint(state) {
    ctx.fillStyle = 'rgba(6,10,20,0.82)';
    roundRect(ctx, W / 2 - 330, H - 34, 660, 24, 12);
    ctx.fill();
    ctx.fillStyle = '#dbe4f0';
    ctx.font = `600 14px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('WASD / Arrows move   ·   SHIFT sprint   ·   X pass   ·   hold SPACE to shoot   ·   C tackle   ·   P pause', W / 2, H - 22);
  }

  function drawBanner(banner, time) {
    if (!banner) return;
    const t = Math.min(1, banner.t / 0.35);
    const scale = 1 + (1 - t) * 0.2;
    const alpha = banner.t > banner.max - 0.4 ? Math.max(0, (banner.max - banner.t) / 0.4) : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(W / 2, 300);
    ctx.scale(scale, scale);
    ctx.font = `900 92px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 12;
    ctx.strokeStyle = 'rgba(10,18,30,0.9)';
    ctx.strokeText(banner.text, 0, 0);
    ctx.fillStyle = banner.color || PALETTE.gold;
    ctx.fillText(banner.text, 0, 0);
    if (banner.sub) {
      ctx.font = `700 26px ${FONT}`;
      ctx.lineWidth = 6;
      ctx.strokeText(banner.sub, 0, 62);
      ctx.fillStyle = PALETTE.text;
      ctx.fillText(banner.sub, 0, 62);
    }
    ctx.restore();
  }

  function drawCountdown(countdown) {
    const n = Math.ceil(countdown);
    ctx.save();
    ctx.translate(W / 2, 300);
    const scale = 1 + (countdown - Math.floor(countdown)) * 0.25;
    ctx.scale(scale, scale);
    ctx.font = `900 110px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 14;
    ctx.strokeStyle = 'rgba(10,18,30,0.9)';
    ctx.strokeText(String(n), 0, 0);
    ctx.fillStyle = PALETTE.text;
    ctx.fillText(String(n), 0, 0);
    ctx.restore();
  }

  function dimScreen(alpha) {
    ctx.fillStyle = `rgba(6,10,18,${alpha})`;
    ctx.fillRect(0, 0, W, H);
  }

  function drawTitle(state, best, ui) {
    dimScreen(0.45);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.translate(W / 2, 168);
    ctx.font = `900 96px ${FONT}`;
    ctx.lineWidth = 16;
    ctx.strokeStyle = 'rgba(10,18,30,0.9)';
    ctx.strokeText('KICKOFF!', 0, 0);
    const gradient = ctx.createLinearGradient(-260, 0, 260, 0);
    gradient.addColorStop(0, '#22d3ee');
    gradient.addColorStop(0.5, '#ffffff');
    gradient.addColorStop(1, '#ff2e88');
    ctx.fillStyle = gradient;
    ctx.fillText('KICKOFF!', 0, 0);
    ctx.restore();
    ctx.font = `700 30px ${FONT}`;
    ctx.fillStyle = PALETTE.gold;
    ctx.fillText('S T R E E T   S T R I K E R S', W / 2, 238);
    ctx.font = `700 16px ${FONT}`;
    ctx.fillStyle = PALETTE.neon;
    ctx.fillText('ROOFTOP LEAGUE  ·  NIGHT 01  ·  3v3 outfield + keepers  ·  90-second matches', W / 2, 276);
    // The two street clubs facing off tonight, with a character each.
    const cardY = 300;
    const cardW = 300;
    const cardH = 72;
    for (const [i, team] of [TEAMS.home, TEAMS.away].entries()) {
      const cx = i === 0 ? W / 2 - 12 - cardW : W / 2 + 12;
      ctx.fillStyle = PALETTE.panel;
      roundRect(ctx, cx, cardY, cardW, cardH, 12);
      ctx.fill();
      ctx.strokeStyle = team.trim;
      ctx.lineWidth = 1.5;
      roundRect(ctx, cx, cardY, cardW, cardH, 12);
      ctx.stroke();
      drawBust(cx + 40, cardY + cardH / 2 + 6, team, SKINS[i], i === 0 ? 'afro' : 'headband', 1);
      ctx.fillStyle = PALETTE.text;
      ctx.font = `800 19px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(team.name, cx + 72, cardY + 28);
      ctx.fillStyle = PALETTE.muted;
      ctx.font = `600 13px ${FONT}`;
      ctx.fillText(i === 0 ? 'You  ·  attacks right' : 'Rivals  ·  attacks left', cx + 72, cardY + 50);
    }
    ctx.textAlign = 'center';
    ctx.font = `800 20px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('VS', W / 2, cardY + cardH / 2);
    // Primary play action in a gold pill.
    const blink = Math.sin(Date.now() / 300) > -0.2;
    const label = 'Press SPACE or click to play';
    ctx.font = `800 24px ${FONT}`;
    const lw = ctx.measureText(label).width + 44;
    ctx.fillStyle = blink ? 'rgba(242,201,76,0.95)' : 'rgba(242,201,76,0.75)';
    roundRect(ctx, W / 2 - lw / 2, 396, lw, 44, 22);
    ctx.fill();
    ctx.fillStyle = '#1a1200';
    ctx.fillText(label, W / 2, 419);
    ctx.font = `600 17px ${FONT}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('WASD / Arrows move  ·  SHIFT sprint  ·  X pass  ·  hold SPACE to shoot  ·  C tackle', W / 2, 470);
    ctx.fillText('Chain 4 passes, then charge a shot to unleash a FLOW SHOT — gold, faster, harder to save.', W / 2, 496);
    if (ui && ui.difficulty) {
      const opts = ['rookie', 'street', 'pro'];
      const labels = opts.map((k) => {
        const d = { rookie: '1 ROOKIE', street: '2 STREET', pro: '3 PRO' }[k];
        return k === (state.difficulty || 'street') ? `[ ${d} ]` : d;
      });
      ctx.font = `700 16px ${FONT}`;
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText(labels.join('    '), W / 2, 528);
      ctx.fillStyle = PALETTE.muted;
      ctx.font = `600 14px ${FONT}`;
      ctx.fillText(ui.difficulty.desc || '', W / 2, 552);
    }
    if (best && best.wins > 0) {
      ctx.fillStyle = PALETTE.gold;
      ctx.font = `700 18px ${FONT}`;
      ctx.fillText(`Best: ${best.wins} win${best.wins === 1 ? '' : 's'}  ·  most goals in a match: ${best.mostGoals}`, W / 2, 584);
    }
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `600 15px ${FONT}`;
    ctx.fillText('M mute  ·  R reduce screen shake', W / 2, 612);
  }

  function drawPaused() {
    dimScreen(0.55);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 64px ${FONT}`;
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(10,18,30,0.9)';
    ctx.strokeText('PAUSED', W / 2, 320);
    ctx.fillStyle = PALETTE.text;
    ctx.fillText('PAUSED', W / 2, 320);
    ctx.font = `600 20px ${FONT}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('Press P or SPACE to resume', W / 2, 386);
  }

  /** One comparison bar: home value vs away value, with the numbers. */
  function drawStatBar(x, y, w, label, homeVal, awayVal) {
    const total = Math.max(1, homeVal + awayVal);
    const homeW = Math.max(4, (homeVal / total) * w);
    ctx.font = `700 15px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = PALETTE.text;
    ctx.fillText(String(homeVal), x - 10, y);
    ctx.textAlign = 'left';
    ctx.fillText(String(awayVal), x + w + 10, y);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    roundRect(ctx, x, y - 7, w, 14, 7);
    ctx.fill();
    ctx.fillStyle = TEAMS.home.kit;
    roundRect(ctx, x, y - 7, homeW, 14, 7);
    ctx.fill();
    ctx.fillStyle = TEAMS.away.kit;
    roundRect(ctx, x + homeW, y - 7, w - homeW, 14, 7);
    ctx.fill();
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `600 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(label, x + w / 2, y - 20);
  }

  function drawOver(state, best) {
    dimScreen(0.55);
    const won = state.scoreHome > state.scoreAway;
    const drawn = state.scoreHome === state.scoreAway;
    const title = won ? 'YOU WIN!' : drawn ? 'DRAW!' : 'YOU LOSE';
    const color = won ? PALETTE.gold : drawn ? PALETTE.text : '#f87171';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (won) {
      ctx.font = `800 18px ${FONT}`;
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText('★  ROOFTOP LEAGUE CHAMPIONS  ★', W / 2, 132);
    }
    ctx.font = `900 76px ${FONT}`;
    ctx.lineWidth = 12;
    ctx.strokeStyle = 'rgba(10,18,30,0.9)';
    ctx.strokeText(title, W / 2, 200);
    ctx.fillStyle = color;
    ctx.fillText(title, W / 2, 200);
    // Badges + score.
    drawBadge(W / 2 - 190, 268, 24, TEAMS.home);
    drawBadge(W / 2 + 190, 268, 24, TEAMS.away);
    ctx.font = `800 44px ${FONT}`;
    ctx.fillStyle = PALETTE.text;
    ctx.fillText(`${state.scoreHome}  -  ${state.scoreAway}`, W / 2, 268);
    ctx.font = `700 16px ${FONT}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText(`${TEAMS.home.name}  vs  ${TEAMS.away.name}`, W / 2, 306);
    // Match statistics card with comparison bars (actual match stats).
    const s = state.stats;
    const possTotal = Math.max(1, s.home.possession + s.away.possession);
    const possH = Math.round((s.home.possession / possTotal) * 100);
    const cardW = 560;
    const cardH = 168;
    const cardX = W / 2 - cardW / 2;
    const cardY = 330;
    ctx.fillStyle = PALETTE.panel;
    roundRect(ctx, cardX, cardY, cardW, cardH, 14);
    ctx.fill();
    ctx.strokeStyle = PALETTE.panelEdge;
    ctx.lineWidth = 1.5;
    roundRect(ctx, cardX, cardY, cardW, cardH, 14);
    ctx.stroke();
    ctx.font = `800 13px ${FONT}`;
    ctx.fillStyle = PALETTE.neon;
    ctx.fillText('FULL-TIME  ·  MATCH STATS', W / 2, cardY + 20);
    const barX = cardX + 70;
    const barW = cardW - 140;
    drawStatBar(barX, cardY + 52, barW, 'SHOTS', s.home.shots, s.away.shots);
    drawStatBar(barX, cardY + 92, barW, 'PASSES', s.home.passes, s.away.passes);
    drawStatBar(barX, cardY + 132, barW, 'POSSESSION %', possH, 100 - possH);
    ctx.font = `600 15px ${FONT}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText(`Saves   ${s.home.saves} - ${s.away.saves}      Flow Shots   ${s.home.flowShots} - ${s.away.flowShots}`, W / 2, cardY + cardH - 14);
    if (best && best.wins > 0) {
      ctx.fillStyle = PALETTE.gold;
      ctx.font = `700 18px ${FONT}`;
      ctx.fillText(`Best: ${best.wins} win${best.wins === 1 ? '' : 's'}  ·  most goals in a match: ${best.mostGoals}`, W / 2, 528);
    }
    const blink = Math.sin(Date.now() / 300) > -0.2;
    if (blink) {
      ctx.font = `800 24px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Press SPACE or click to play again', W / 2, 566);
    }
  }

  return {
    draw(state, screen, best, ui, shake) {
      ctx.save();
      ctx.clearRect(0, 0, W, H);
      ctx.translate(shake.x, shake.y);
      if (shake.roll) {
        ctx.translate(W / 2, H / 2);
        ctx.rotate(shake.roll);
        ctx.translate(-W / 2, -H / 2);
      }
      const time = performance.now() / 1000;
      drawPitch(time);
      drawCrowd(time, state.crowdExcite);
      drawGoals();
      const controlled = state.players[state.controlledIndex];
      const sorted = [...state.players].sort((a, b) => a.y - b.y);
      let ballDrawn = false;
      for (const p of sorted) {
        if (!ballDrawn && state.ball.y < p.y) {
          drawBall(state.ball, time, ui.flowShot);
          ballDrawn = true;
        }
        drawPlayer(p, screen === SCREEN_PLAY && p === controlled, time, state, ui);
      }
      if (!ballDrawn) drawBall(state.ball, time, ui.flowShot);
      // Shot power bar over the controlled player while charging a shot.
      if (screen === SCREEN_PLAY && ui.charge > 0 && controlled) {
        const barW = 64;
        const barX = controlled.x - barW / 2;
        const barY = controlled.y - PLAYER.radius - 52;
        ctx.fillStyle = 'rgba(10,18,30,0.8)';
        roundRect(ctx, barX - 2, barY - 2, barW + 4, 10, 5);
        ctx.fill();
        const powerColor = ui.flowReady ? '#f2c94c' : ui.charge > 0.75 ? '#f87171' : ui.charge > 0.4 ? '#f2c94c' : '#4ade80';
        ctx.fillStyle = powerColor;
        roundRect(ctx, barX, barY, Math.max(0, barW * ui.charge), 6, 3);
        ctx.fill();
        if (ui.flowReady) {
          // 30 px above the bar: the old offset (12 px) collided with the
          // "YOU" tag above the carrier's head in staged frames.
          ctx.font = `800 12px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#f2c94c';
          ctx.fillText('FLOW SHOT!', controlled.x, barY - 30);
        }
      }
      drawScoreboard(state, ui);
      if (screen === SCREEN_PLAY) drawHint(state);
      if (ui.banner) drawBanner(ui.banner, time);
      if (ui.countdown !== null && ui.countdown !== undefined && screen === SCREEN_PLAY) {
        drawCountdown(ui.countdown);
      }
      ctx.restore();
      if (screen === SCREEN_TITLE) drawTitle(state, best, ui);
      else if (screen === SCREEN_PAUSED) drawPaused();
      else if (screen === SCREEN_OVER) drawOver(state, best);
      if (ui.muted) {
        ctx.fillStyle = PALETTE.muted;
        ctx.font = `700 14px ${FONT}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('MUTED', 16, H - 18);
      }
      if (ui.reduceShake) {
        ctx.fillStyle = PALETTE.muted;
        ctx.font = `700 14px ${FONT}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText('REDUCED SHAKE', W - 16, H - 18);
      }
    },
  };
}
