// Canvas rendering: the pitch, the crowd, the players, the ball, the HUD and
// every screen. The renderer only paints; the world decides what is there.
// All drawing is in the 1280x720 logical pitch space; main.js scales the canvas.

import { BALL, FONT, MATCH_SECONDS, PITCH, PALETTE, PLAYER, TEAMS } from './config.js';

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

  /** Rooftop League at night: a city skyline strip along the very top and
   *  bottom edges, clear of the crowd rows. Fixed geometry, so the frame is
   *  stable every frame. */
  function drawSkyline(c, yBase, height, flip) {
    c.fillStyle = PALETTE.stand;
    c.fillRect(0, yBase, W, height);
    const neonColors = ['#22d3ee', '#ff2e88', '#f2c94c'];
    for (let i = 0; i < 22; i += 1) {
      const bw = 44 + ((i * 37) % 34);
      const bh = 14 + ((i * 53) % 16);
      const bx = i * 60 - 8;
      const by = flip ? yBase + height - bh : yBase;
      c.fillStyle = PALETTE.skyline;
      c.fillRect(bx, by, bw, bh);
      // A few warm lit windows — one row, sparse, so the strip reads as a
      // city instead of noise.
      for (let wx = bx + 6; wx < bx + bw - 5; wx += 13) {
        if ((wx * 7 + i * 3) % 3 === 0) {
          c.fillStyle = '#ffd166';
          c.globalAlpha = 0.9;
          c.fillRect(wx, by + 6, 4, 4);
          c.globalAlpha = 1;
        }
      }
      // A neon rooftop sign on a few towers.
      if (i % 6 === 2) {
        c.fillStyle = neonColors[i % neonColors.length];
        c.fillRect(bx + 8, flip ? by + bh - 4 : by + 1, bw - 16, 3);
      }
    }
  }

  // The static background (skyline, stands, grass, markings, glow, vignette)
  // is painted once to an offscreen canvas: re-painting ~150 shapes every
  // frame cost V2 ~3 FPS in headless CPU raster (measured 57 vs 60 baseline).
  let bgCanvas = null;
  function paintStaticBackground(c) {
    // Night stands: a 30px skyline strip at each edge, crowd below it.
    drawSkyline(c, 0, 30, false);
    drawSkyline(c, H - 30, 30, true);
    // Night pitch: deep emerald with a soft floodlight glow at centre.
    const glow = c.createRadialGradient(W / 2, cy, 60, W / 2, cy, 720);
    glow.addColorStop(0, 'rgba(120,220,160,0.16)');
    glow.addColorStop(1, 'rgba(120,220,160,0)');
    const vig = c.createRadialGradient(W / 2, cy, 320, W / 2, cy, 780);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(2,6,18,0.42)');
    c.fillStyle = PALETTE.grassNight;
    c.fillRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    // Mow stripes.
    const stripeW = (PITCH.right - PITCH.left) / STRIPES;
    for (let i = 0; i < STRIPES; i += 1) {
      c.fillStyle = i % 2 === 0 ? PALETTE.grassA : PALETTE.grassB;
      c.fillRect(PITCH.left + i * stripeW, PITCH.top, stripeW + 1, PITCH.bottom - PITCH.top);
    }
    c.fillStyle = glow;
    c.fillRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    // Neon touchline glow under the white line.
    c.strokeStyle = PALETTE.lineGlow;
    c.globalAlpha = 0.5;
    c.lineWidth = 9;
    c.strokeRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    c.globalAlpha = 1;
    // Night vignette: darker corners, lit centre.
    c.fillStyle = vig;
    c.fillRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    // Touchlines and markings.
    c.strokeStyle = PALETTE.line;
    c.lineWidth = 3;
    c.strokeRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
    // Halfway line and centre circle.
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
    // Penalty boxes, goal areas and spots, both ends.
    for (const side of [-1, 1]) {
      const x = side < 0 ? PITCH.left : PITCH.right;
      const dir = side < 0 ? 1 : -1;
      c.strokeStyle = PALETTE.line;
      c.lineWidth = 3;
      c.strokeRect(
        side < 0 ? x : x - 150,
        cy - 150,
        150,
        300,
      );
      c.strokeRect(side < 0 ? x : x - 62, cy - 92, 62, 184);
      c.fillStyle = PALETTE.line;
      c.beginPath();
      c.arc(x + dir * 104, cy, 4, 0, Math.PI * 2);
      c.fill();
      // Penalty arc.
      c.beginPath();
      c.arc(x + dir * 104, cy, 62, side < 0 ? -0.9 : Math.PI - 0.9, side < 0 ? 0.9 : Math.PI + 0.9);
      c.stroke();
      // Corner arcs: only the quarter inside the pitch.
      c.beginPath();
      c.arc(x, PITCH.top, 18, side < 0 ? 0 : Math.PI / 2, side < 0 ? Math.PI / 2 : Math.PI);
      c.stroke();
      c.beginPath();
      c.arc(x, PITCH.bottom, 18, side < 0 ? -Math.PI / 2 : Math.PI, side < 0 ? 0 : Math.PI * 1.5);
      c.stroke();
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
    // Subtle animated light sweep so the pitch feels alive on the title screen.
    const sweep = (time * 40) % (W + 400) - 200;
    const gradient = ctx.createLinearGradient(sweep - 120, 0, sweep + 120, 0);
    gradient.addColorStop(0, 'rgba(255,255,255,0)');
    gradient.addColorStop(0.5, 'rgba(255,255,255,0.045)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(PITCH.left, PITCH.top, PITCH.right - PITCH.left, PITCH.bottom - PITCH.top);
  }

  /** The crowd in the stands: dots that bounce when excited (a goal). */
  function drawCrowd(time, excite) {
    const rows = [46, 68, 88];
    const cols = 46;
    const colors = ['#f2c94c', '#e0492f', '#2f7fe0', '#f8fafc', '#4ade80', '#f472b6'];
    for (const [rowIndex, yBase] of rows.entries()) {
      for (const side of [0, 1]) {
        const y = side === 0 ? yBase : H - yBase;
        for (let i = 0; i < cols; i += 1) {
          const x = 30 + (i + 0.5) * ((W - 60) / cols);
          const seed = i * 7 + rowIndex * 13 + side * 29;
          const wave = Math.sin(time * 2.2 + seed * 0.7) * 1.5;
          const jump = excite > 0.05 ? Math.abs(Math.sin(time * 9 + seed)) * 10 * excite : 0;
          ctx.fillStyle = colors[seed % colors.length];
          ctx.globalAlpha = 0.75 + 0.25 * Math.sin(time * 3 + seed);
          ctx.beginPath();
          ctx.arc(x, y - jump + wave, 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawGoals() {
    for (const side of [-1, 1]) {
      const x = side < 0 ? PITCH.left : PITCH.right;
      const netX0 = side < 0 ? x - PITCH.goalDepth : x;
      const netX1 = side < 0 ? x : x + PITCH.goalDepth;
      // Net: a translucent box with a grid.
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(netX0, cy - PITCH.goalHalf, PITCH.goalDepth, PITCH.goalHalf * 2);
      ctx.strokeStyle = PALETTE.net;
      ctx.lineWidth = 1;
      for (let gx = netX0; gx <= netX1; gx += 8) {
        ctx.beginPath();
        ctx.moveTo(gx, cy - PITCH.goalHalf);
        ctx.lineTo(gx, cy + PITCH.goalHalf);
        ctx.stroke();
      }
      for (let gy = cy - PITCH.goalHalf; gy <= cy + PITCH.goalHalf; gy += 8) {
        ctx.beginPath();
        ctx.moveTo(netX0, gy);
        ctx.lineTo(netX1, gy);
        ctx.stroke();
      }
      // Posts and crossbar.
      ctx.fillStyle = PALETTE.post;
      ctx.fillRect(x - 3, cy - PITCH.goalHalf - 4, 6, 8);
      ctx.fillRect(x - 3, cy + PITCH.goalHalf - 4, 6, 8);
      ctx.fillRect(x - 3, cy - PITCH.goalHalf - 4, 6, PITCH.goalHalf * 2 + 8);
    }
  }

  function drawShadow(x, y, radius, heightZ) {
    const scale = Math.max(0.35, 1 - heightZ / 320);
    ctx.fillStyle = `rgba(0,0,0,${0.3 * scale})`;
    ctx.beginPath();
    ctx.ellipse(x, y + 4, radius * scale, radius * 0.45 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawPlayer(player, controlled, time) {
    const team = player.side === 'home' ? TEAMS.home : TEAMS.away;
    const kickScale = player.kickFlash > 0 ? 1 + Math.sin((player.kickFlash / 0.22) * Math.PI) * 0.18 : 1;
    const saveScale = player.saveFlash > 0 ? 1 + Math.sin((player.saveFlash / 0.4) * Math.PI) * 0.25 : 1;
    const scale = kickScale * saveScale;
    drawShadow(player.x, player.y + 8, PLAYER.radius + 2, 0);
    // Sprint dust.
    if (player.sprinting && Math.random() < 0.25) {
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.arc(player.x - player.faceX * 14, player.y + 10, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.save();
    ctx.translate(player.x, player.y);
    // Squash and stretch: stretch up on a kick, squash sideways to match.
    ctx.scale(1 - (scale - 1) * 0.6, scale);
    // Kit disc with trim ring and a jersey stripe across the chest.
    ctx.fillStyle = team.kitDark;
    ctx.beginPath();
    ctx.arc(0, 0, PLAYER.radius + 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = team.kit;
    ctx.beginPath();
    ctx.arc(0, 0, PLAYER.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, PLAYER.radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = team.stripe;
    ctx.fillRect(-PLAYER.radius, -4, PLAYER.radius * 2, 8);
    ctx.restore();
    // Facing tick.
    ctx.strokeStyle = team.trim;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(player.faceX * (PLAYER.radius - 2), player.faceY * (PLAYER.radius - 2));
    ctx.stroke();
    // Shirt number.
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(player.index + 1), 0, 0.5);
    ctx.restore();

    if (controlled) {
      // Control ring, arrow, YOU tag and stamina bar under the controlled player.
      const pulse = 1 + Math.sin(time * 5) * 0.08;
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(player.x, player.y, (PLAYER.radius + 8) * pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(player.x, player.y - PLAYER.radius - 22);
      ctx.lineTo(player.x - 7, player.y - PLAYER.radius - 32);
      ctx.lineTo(player.x + 7, player.y - PLAYER.radius - 32);
      ctx.closePath();
      ctx.fill();
      ctx.font = `800 11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('YOU', player.x, player.y - PLAYER.radius - 40);
      // Stamina bar.
      const barW = 44;
      const barX = player.x - barW / 2;
      const barY = player.y + PLAYER.radius + 10;
      ctx.fillStyle = 'rgba(10,18,30,0.75)';
      roundRect(ctx, barX - 1, barY - 1, barW + 2, 7, 3);
      ctx.fill();
      ctx.fillStyle = player.tired ? '#f87171' : player.stamina < 45 ? '#f2c94c' : '#4ade80';
      roundRect(ctx, barX, barY, Math.max(0, barW * (player.stamina / 100)), 5, 2.5);
      ctx.fill();
    }
  }

  function drawBall(ball, time, flowShot = false) {
    const heightPx = ball.z * 0.55;
    drawShadow(ball.x, ball.y + 6, BALL.radius + 3, ball.z);
    // Glow halo so the ball reads instantly at a glance — gold while a
    // Flow Shot is flying.
    const halo = ctx.createRadialGradient(ball.x, ball.y - heightPx, 2, ball.x, ball.y - heightPx, 26);
    halo.addColorStop(0, flowShot ? 'rgba(242,201,76,0.55)' : 'rgba(255,255,255,0.35)');
    halo.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y - heightPx, 26, 0, Math.PI * 2);
    ctx.fill();
    // Motion trail when the ball travels fast.
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > 260) {
      for (let i = 0; i < ball.trail.length; i += 1) {
        const p = ball.trail[i];
        const alpha = (i / ball.trail.length) * 0.3;
        ctx.fillStyle = `rgba(255,255,255,${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y - heightPx * (i / ball.trail.length), BALL.radius * 0.55, 0, Math.PI * 2);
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
    ctx.strokeStyle = 'rgba(31,41,55,0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, BALL.radius - 1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawScoreboard(state, ui) {
    const w = 430;
    const h = 52;
    const x = W / 2 - w / 2;
    const y = 14;
    // (Broadcast tag lives on the title screen only — there is no room for
    // it above the board without colliding with the crowd.)
    ctx.fillStyle = PALETTE.panel;
    roundRect(ctx, x, y, w, h, 12);
    ctx.fill();
    ctx.strokeStyle = PALETTE.panelEdge;
    ctx.lineWidth = 1.5;
    roundRect(ctx, x, y, w, h, 12);
    ctx.stroke();
    ctx.textBaseline = 'middle';
    // Home chip.
    ctx.fillStyle = TEAMS.home.kit;
    roundRect(ctx, x + 10, y + 9, 74, 34, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 17px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(TEAMS.home.short, x + 47, y + 27);
    // Away chip.
    ctx.fillStyle = TEAMS.away.kit;
    roundRect(ctx, x + w - 84, y + 9, 74, 34, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(TEAMS.away.short, x + w - 47, y + 27);
    // Score.
    ctx.fillStyle = PALETTE.text;
    ctx.font = `800 30px ${FONT}`;
    ctx.fillText(`${state.scoreHome}  -  ${state.scoreAway}`, W / 2, y + 26);
    // Clock under the score, on a small dark pill so it reads over the crowd.
    const clockText = formatClock(state.clock);
    ctx.font = `700 15px ${FONT}`;
    const cw = ctx.measureText(clockText).width + 20;
    ctx.fillStyle = 'rgba(8, 12, 24, 0.72)';
    roundRect(ctx, W / 2 - cw / 2, y + h + 2, cw, 24, 12);
    ctx.fill();
    ctx.fillStyle = state.clock <= 10 ? '#f87171' : PALETTE.muted;
    ctx.fillText(clockText, W / 2, y + h + 14);
    // Skill Chain pill: visible once a chain is building, gold when a Flow
    // Shot is armed.
    if (ui && ui.combo >= 2) {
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
    // Title.
    ctx.save();
    ctx.translate(W / 2, 180);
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
    ctx.fillText('S T R E E T   S T R I K E R S', W / 2, 250);
    ctx.font = `700 16px ${FONT}`;
    ctx.fillStyle = PALETTE.neon;
    ctx.fillText('ROOFTOP LEAGUE  ·  NIGHT 01  ·  3v3 arcade soccer  ·  90-second matches', W / 2, 292);
    // The two street clubs facing off tonight.
    const cardY = 318;
    const cardW = 300;
    const cardH = 62;
    for (const [i, team] of [TEAMS.home, TEAMS.away].entries()) {
      const cx = i === 0 ? W / 2 - 12 - cardW : W / 2 + 12;
      ctx.fillStyle = PALETTE.panel;
      roundRect(ctx, cx, cardY, cardW, cardH, 12);
      ctx.fill();
      ctx.strokeStyle = team.trim;
      ctx.lineWidth = 1.5;
      roundRect(ctx, cx, cardY, cardW, cardH, 12);
      ctx.stroke();
      ctx.fillStyle = team.kitDark;
      ctx.beginPath();
      ctx.arc(cx + 34, cardY + cardH / 2, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = team.kit;
      ctx.beginPath();
      ctx.arc(cx + 34, cardY + cardH / 2, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = team.stripe;
      ctx.fillRect(cx + 17, cardY + cardH / 2 - 4, 34, 8);
      ctx.fillStyle = PALETTE.text;
      ctx.font = `800 19px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(team.name, cx + 62, cardY + 26);
      ctx.fillStyle = PALETTE.muted;
      ctx.font = `600 13px ${FONT}`;
      ctx.fillText(i === 0 ? 'You  ·  attacks right' : 'Rivals  ·  attacks left', cx + 62, cardY + 46);
    }
    ctx.textAlign = 'center';
    ctx.font = `800 20px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('VS', W / 2, cardY + cardH / 2);
    // Blinking start prompt.
    const blink = Math.sin(Date.now() / 300) > -0.2;
    if (blink) {
      ctx.font = `800 26px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Press SPACE or click to play', W / 2, 424);
    }
    ctx.font = `600 17px ${FONT}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('WASD / Arrows move  ·  SHIFT sprint  ·  X pass  ·  hold SPACE to shoot  ·  C tackle', W / 2, 466);
    ctx.fillText('Chain 3 passes to arm a FLOW SHOT — gold, faster, harder to save.', W / 2, 492);
    // Difficulty picker (1/2/3 on the title screen).
    if (ui && ui.difficulty) {
      const opts = ['rookie', 'street', 'pro'];
      const labels = opts.map((k) => {
        const d = { rookie: '1 ROOKIE', street: '2 STREET', pro: '3 PRO' }[k];
        return k === (state.difficulty || 'street') ? `[ ${d} ]` : d;
      });
      ctx.font = `700 16px ${FONT}`;
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText(labels.join('    '), W / 2, 524);
      ctx.fillStyle = PALETTE.muted;
      ctx.font = `600 14px ${FONT}`;
      ctx.fillText((ui.difficulty.desc || ''), W / 2, 548);
    }
    if (best && best.wins > 0) {
      ctx.fillStyle = PALETTE.gold;
      ctx.font = `700 18px ${FONT}`;
      ctx.fillText(`Best: ${best.wins} win${best.wins === 1 ? '' : 's'}  ·  most goals in a match: ${best.mostGoals}`, W / 2, 580);
    }
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `600 15px ${FONT}`;
    ctx.fillText('M mute  ·  R reduce screen shake', W / 2, 608);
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

  function drawOver(state, best) {
    dimScreen(0.55);
    const won = state.scoreHome > state.scoreAway;
    const drawn = state.scoreHome === state.scoreAway;
    const title = won ? 'YOU WIN!' : drawn ? 'DRAW!' : 'YOU LOSE';
    const color = won ? PALETTE.gold : drawn ? PALETTE.text : '#f87171';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 76px ${FONT}`;
    ctx.lineWidth = 12;
    ctx.strokeStyle = 'rgba(10,18,30,0.9)';
    ctx.strokeText(title, W / 2, 220);
    ctx.fillStyle = color;
    ctx.fillText(title, W / 2, 220);
    ctx.font = `800 44px ${FONT}`;
    ctx.fillStyle = PALETTE.text;
    ctx.fillText(`${TEAMS.home.short} ${state.scoreHome}  -  ${state.scoreAway} ${TEAMS.away.short}`, W / 2, 300);
    // Match statistics card.
    const s = state.stats;
    const possTotal = Math.max(1, s.home.possession + s.away.possession);
    const possH = Math.round((s.home.possession / possTotal) * 100);
    const cardW = 520;
    const cardH = 108;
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
    ctx.font = `600 19px ${FONT}`;
    ctx.fillStyle = PALETTE.text;
    ctx.fillText(`Shots   ${s.home.shots} - ${s.away.shots}      Passes   ${s.home.passes} - ${s.away.passes}      Saves   ${s.home.saves} - ${s.away.saves}`, W / 2, cardY + 50);
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText(`Possession   ${possH}% - ${100 - possH}%`, W / 2, cardY + 80);
    if (best && best.wins > 0) {
      ctx.fillStyle = PALETTE.gold;
      ctx.font = `700 18px ${FONT}`;
      ctx.fillText(`Best: ${best.wins} win${best.wins === 1 ? '' : 's'}  ·  most goals in a match: ${best.mostGoals}`, W / 2, 470);
    }
    const blink = Math.sin(Date.now() / 300) > -0.2;
    if (blink) {
      ctx.font = `800 24px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Press SPACE or click to play again', W / 2, 512);
    }
  }

  return {
    /**
     * Paint everything. `screen` is one of the SCREEN_* constants, `ui` carries
     * the banner, countdown and toggles, and `shake` is the camera offset.
     */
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
      // Draw the ball under the players when it is behind them, over when in front.
      const sorted = [...state.players].sort((a, b) => a.y - b.y);
      let ballDrawn = false;
      for (const p of sorted) {
        if (!ballDrawn && state.ball.y < p.y) {
          drawBall(state.ball, time, ui.flowShot);
          ballDrawn = true;
        }
        drawPlayer(p, screen === SCREEN_PLAY && p === controlled, time);
      }
      if (!ballDrawn) drawBall(state.ball, time, ui.flowShot);
      // Shot power bar over the controlled player while charging a shot.
      if (screen === SCREEN_PLAY && ui.charge > 0 && controlled) {
        const barW = 64;
        const barX = controlled.x - barW / 2;
        const barY = controlled.y - PLAYER.radius - 46;
        ctx.fillStyle = 'rgba(10,18,30,0.8)';
        roundRect(ctx, barX - 2, barY - 2, barW + 4, 10, 5);
        ctx.fill();
        const powerColor = ui.charge > 0.75 ? '#f87171' : ui.charge > 0.4 ? '#f2c94c' : '#4ade80';
        ctx.fillStyle = powerColor;
        roundRect(ctx, barX, barY, Math.max(0, barW * ui.charge), 6, 3);
        ctx.fill();
      }
      drawScoreboard(state, ui);
      if (screen === SCREEN_PLAY) drawHint(state);
      if (ui.banner) drawBanner(ui.banner, time);
      if (ui.countdown !== null && ui.countdown !== undefined && screen === SCREEN_PLAY) {
        drawCountdown(ui.countdown);
      }
      ctx.restore();
      // Overlays are drawn without shake so text stays readable.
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
