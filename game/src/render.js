// Canvas rendering: pitch, crowd, players, ball, HUD, every screen. The
// renderer only paints; the world decides what is there. All drawing is in
// the 1280x720 logical pitch space; main.js scales the canvas. Physics and
// collision geometry are untouched: a player's (x, y) is the centre of the
// simulation circle; the character is drawn with its feet at y + 12.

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

// Flat top-down projection (identity): world == screen. Characters stand
// up from their ground point; HUD, menus and overlays stay in screen space.
const CAMS = {
  flat: {
    proj: (x, y) => ({ x, y }),
    depth: (x, y) => y,
  },
};

// V5.3 — hybrid camera: 1.0x overview, 1.2x attacking third, 1.7x Flow Shot /
// celebration. Simulation untouched; only the world-to-screen mapping changes.
const CAM_MAX_ZOOM = 1.7;
const CAM_ATTACK_ZOOM = 1.2;
const CAM_FOCUS = { x: 640, y: 360 };

export function createRenderer(canvas, camMode = 'flat') {
  const cam = CAMS[camMode] || CAMS.flat;
  const proj = cam.proj;
  const depthOf = cam.depth;
  const ctx = canvas.getContext('2d');
  const W = PITCH.width;
  const H = PITCH.height;
  // Camera state (world-space focus point, smoothed in live play) plus the
  // hybrid zoom: `zoom` is the current zoom, `zoomTarget` where it is
  // heading. A staged frame may pin the zoom (zoomOverride) so a
  // screenshot is deterministic.
  let focus = { x: CAM_FOCUS.x, y: CAM_FOCUS.y };
  let zoom = 1.0;
  let zoomTarget = 1.0;
  let zoomOverride = null;
  let camLocked = false; // V key: lock the full-pitch 1.0x overview.
  let lastCamTime = null;
  // V5.3 Ultimate: the clamp keeps a goal-depth margin at the left/right
  // edges so the net is never cut at 1.7x. No vertical margin: the
  // -24 px framing bias already lifts the view, and a lower clamp let the
  // stand/crowd eat the bottom of bottom-edge frames (verified in
  // flowcharge/11 — a bottom-heavy frame with the pitch top cut).
  function clampFocus(f) {
    const hw = W / 2 / zoom;
    const hh = H / 2 / zoom;
    return {
      x: Math.max(hw - PITCH.goalDepth, Math.min(W - hw + PITCH.goalDepth, f.x)),
      y: Math.max(hh, Math.min(H - hh, f.y)),
    };
  }
  // World -> screen under the current camera (HUD elements use this).
  function toScreen(x, y) {
    return { x: W / 2 + (x - focus.x) * zoom, y: H / 2 + (y - focus.y) * zoom };
  }
  // Zoom target for the current game situation (1.0 normal, 1.2 attacking
  // third, 1.7 Flow Shot / celebration). Reduced motion and the full-time
  // and title screens always stay at 1.0x.
  function computeZoomTarget(state, screen, ui) {
    if (camLocked) return 1.0;
    if (zoomOverride !== null) return zoomOverride;
    if (ui && ui.reduceShake) return 1.0;
    if (screen === SCREEN_OVER || screen === SCREEN_TITLE) return 1.0;
    if (state.phase === 'celebrate') return CAM_MAX_ZOOM;
    if (state.ball.flowShot) return CAM_MAX_ZOOM;
    if (ui && ui.flowReady && ui.charge > 0) return CAM_MAX_ZOOM;
    if (state.phase === 'play' && (state.ball.x > 940 || state.ball.x < 340)) return CAM_ATTACK_ZOOM;
    return 1.0;
  }
  const cy = (PITCH.top + PITCH.bottom) / 2;

  /** Trace a projected polygon through world points. */
  function tracePoly(c, points) {
    c.beginPath();
    points.forEach(([x, y], i) => {
      const p = proj(x, y);
      if (i === 0) c.moveTo(p.x, p.y);
      else c.lineTo(p.x, p.y);
    });
    c.closePath();
  }

  /** Projected circle (world) as a polygon — becomes an ellipse on screen. */
  function traceWorldCircle(c, cx, cy0, r, segments = 48) {
    c.beginPath();
    for (let i = 0; i <= segments; i += 1) {
      const a = (i / segments) * Math.PI * 2;
      const p = proj(cx + Math.cos(a) * r, cy0 + Math.sin(a) * r);
      if (i === 0) c.moveTo(p.x, p.y);
      else c.lineTo(p.x, p.y);
    }
    c.closePath();
  }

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
    // V5.3: a far skyline layer — taller, darker silhouettes behind the
    // main façades, some with antenna beacons — so the city has depth
    // instead of one flat strip.
    for (let i = 0; i < 8; i += 1) {
      const bw = 70 + ((i * 53) % 60);
      const bh = 58 + ((i * 71) % 62);
      const bx = i * 168 - 20;
      c.fillStyle = 'rgba(16,20,48,0.85)';
      c.fillRect(bx, PITCH.top - bh, bw, bh);
      if (i % 3 === 0) {
        c.fillStyle = 'rgba(255,224,138,0.5)';
        c.fillRect(bx + bw / 2 - 1, PITCH.top - bh - 14, 2, 14);
        c.beginPath(); c.arc(bx + bw / 2, PITCH.top - bh - 16, 2.5, 0, Math.PI * 2); c.fill();
      }
    }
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
          if ((wx * 7 + wy * 13 + i * 5) % 5 < 2) {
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
    // Moon with a soft halo, upper right — a night-sky anchor the old
    // skyline lacked (prototype B).
    const moon = c.createRadialGradient(W - 150, 34, 4, W - 150, 34, 44);
    moon.addColorStop(0, 'rgba(255,246,200,0.95)');
    moon.addColorStop(0.35, 'rgba(255,246,200,0.55)');
    moon.addColorStop(1, 'rgba(255,246,200,0)');
    c.fillStyle = moon;
    c.beginPath(); c.arc(W - 150, 34, 44, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#fff6c8';
    c.beginPath(); c.arc(W - 150, 34, 16, 0, Math.PI * 2); c.fill();
    // String lights along the top of the stands (prototype B): warm dots
    // that make the rooftop feel inhabited at night.
    for (let lx = 8; lx < W - 8; lx += 26) {
      c.fillStyle = (lx / 26) % 3 === 0 ? '#ffe08a' : '#9fdcff';
      c.beginPath(); c.arc(lx, PITCH.top - 4 + Math.sin(lx * 0.05) * 2, 2.2, 0, Math.PI * 2); c.fill();
    }
    // Rooftop signage, kept clear of the centre scoreboard (x 405-875).
    // V5.3 Ultimate: two club banners hang from the skyline — azure left,
    // red right — so the clubs own the arena, not just the kits.
    for (const [bx, team] of [[330, TEAMS.home], [920, TEAMS.away]]) {
      c.beginPath();
      c.moveTo(bx, 10); c.lineTo(bx + 30, 10); c.lineTo(bx + 30, 32);
      c.quadraticCurveTo(bx + 30, 46, bx + 15, 54);
      c.quadraticCurveTo(bx, 46, bx, 32);
      c.closePath();
      c.fillStyle = team.kitDark; c.fill();
      c.strokeStyle = '#f2c94c'; c.lineWidth = 2; c.stroke();
      c.fillStyle = '#ffffff';
      c.font = `800 20px ${FONT}`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(team.short[0], bx + 15, 28);
    }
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
    // V5.3 Ultimate: floodlight fixtures read as hardware — a housing,
    // a lamp grid and a halo — not a bare dot on a pole.
    for (const fx of [22, W - 22]) {
      c.strokeStyle = 'rgba(200,210,230,0.8)';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(fx, 6);
      c.lineTo(fx, 44);
      c.stroke();
      const halo = c.createRadialGradient(fx, 48, 2, fx, 48, 26);
      halo.addColorStop(0, 'rgba(255,244,200,0.85)');
      halo.addColorStop(1, 'rgba(255,244,200,0)');
      c.fillStyle = halo;
      c.beginPath(); c.arc(fx, 48, 26, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#1d2449';
      c.fillRect(fx - 10, 38, 20, 20);
      c.fillStyle = '#ffffff';
      for (let ly = 44; ly <= 52; ly += 8) for (let lx = -6; lx <= 6; lx += 6) {
        c.beginPath(); c.arc(fx + lx, ly, 2.4, 0, Math.PI * 2); c.fill();
      }
    }
    const cone = c.createLinearGradient(0, 0, 0, 170);
    cone.addColorStop(0, 'rgba(255,244,200,0.34)');
    cone.addColorStop(1, 'rgba(255,244,200,0)');
    c.fillStyle = cone;
    c.beginPath();
    c.moveTo(60, 30); c.lineTo(0, 170); c.lineTo(220, 170); c.closePath(); c.fill();
    c.beginPath();
    c.moveTo(W - 60, 30); c.lineTo(W - 220, 170); c.lineTo(W, 170); c.closePath(); c.fill();
  }

  // The static background (skyline, stands base, grass, markings, glow,
  // vignette) is painted once to an offscreen canvas (see ensureBgZoom).
  function paintStaticBackground(c) {
    drawSkyline(c);
    // V5: flat pitch — proj() is the identity, so world markings land
    // directly on screen.
    const pitchTopY = Math.min(proj(PITCH.left, PITCH.top).y, proj(PITCH.right, PITCH.top).y);
    const pitchBottomY = Math.max(proj(PITCH.left, PITCH.bottom).y, proj(PITCH.right, PITCH.bottom).y);
    const pitchLeftX = Math.min(proj(PITCH.left, PITCH.top).x, proj(PITCH.left, PITCH.bottom).x);
    const pitchRightX = Math.max(proj(PITCH.right, PITCH.top).x, proj(PITCH.right, PITCH.bottom).x);
    // Lower stand terrace below the pitch.
    c.fillStyle = PALETTE.stand;
    c.fillRect(0, pitchBottomY, W, H - pitchBottomY);
    c.fillStyle = 'rgba(34,211,238,0.25)';
    c.fillRect(0, pitchBottomY, W, 3);
    // V5.3 Ultimate: advertising boards along the bottom touchline — the
    // arena reads as a sponsored street-football venue, not a bare pitch.
    const boardLabels = ['KICKOFF!', 'ROOFTOP LEAGUE', 'NEON AZURE', 'MONSTERS', 'FLOW SHOT'];
    const boardColors = ['#22b8f0', '#1d2449', '#0b5fa8', '#8f1d10', '#8a6d00'];
    const boardY = pitchBottomY + 5;
    const boardH = 22;
    const boardW = W / boardLabels.length;
    c.font = `800 11px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 0; i < boardLabels.length; i += 1) {
      c.fillStyle = boardColors[i];
      c.fillRect(i * boardW + 2, boardY, boardW - 4, boardH);
      c.fillStyle = '#ffffff';
      c.fillText(boardLabels[i], i * boardW + boardW / 2, boardY + boardH / 2 + 1);
    }
    // Night pitch: deep emerald with a soft floodlight glow at centre.
    const glow = c.createRadialGradient(W / 2, (pitchTopY + pitchBottomY) / 2, 60, W / 2, (pitchTopY + pitchBottomY) / 2, 720);
    glow.addColorStop(0, 'rgba(120,220,160,0.16)');
    glow.addColorStop(1, 'rgba(120,220,160,0)');
    const vig = c.createRadialGradient(W / 2, (pitchTopY + pitchBottomY) / 2, 320, W / 2, (pitchTopY + pitchBottomY) / 2, 780);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(2,6,18,0.42)');
    // Pitch texture: mow stripes + speckles, drawn as projected quads.
    const pg = c.createLinearGradient(0, pitchTopY, 0, pitchBottomY);
    pg.addColorStop(0, '#0e5c31');
    pg.addColorStop(1, '#062b18');
    c.fillStyle = pg;
    tracePoly(c, [[PITCH.left, PITCH.top], [PITCH.right, PITCH.top], [PITCH.right, PITCH.bottom], [PITCH.left, PITCH.bottom]]);
    c.fill();
    // V5.3 Ultimate: the city stands behind the goals, not just above the
    // pitch — dark rooftop slabs with lit windows fill the left/right
    // margins, so the full-pitch cover reads as a rooftop arena from
    // every side instead of a green rectangle with empty flanks.
    for (const side of [0, 1]) {
      const mx0 = side === 0 ? 0 : PITCH.right;
      const mw = (side === 0 ? PITCH.left : W) - mx0;
      for (let i = 0; i < 4; i += 1) {
        const bh = 90 + ((i * 47 + side * 31) % 110);
        const slabTop = Math.min(PITCH.top + 30 + i * 128, PITCH.bottom - bh);
        const slabBottom = slabTop + bh;
        const bx = mx0 + (i % 2) * (mw - 34);
        const bw = 34;
        c.fillStyle = i % 2 ? '#1d2449' : '#141a38';
        c.fillRect(bx, slabTop, bw, bh);
        for (let wy = slabTop + 10; wy < slabBottom - 8; wy += 18) {
          for (let wx = bx + 6; wx < bx + bw - 6; wx += 12) {
            if ((wx + wy + i) % 3 === 0) {
              c.fillStyle = (wx + i) % 2 ? '#ffe08a' : '#9fdcff';
              c.fillRect(wx, wy, 5, 6);
            }
          }
        }
      }
    }
    const stripeW = (PITCH.right - PITCH.left) / STRIPES;
    for (let i = 0; i < STRIPES; i += 1) {
      const x0 = PITCH.left + i * stripeW;
      const x1 = x0 + stripeW + 1;
      c.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
      tracePoly(c, [[x0, PITCH.top], [x1, PITCH.top], [x1, PITCH.bottom], [x0, PITCH.bottom]]);
      c.fill();
    }
    for (let i = 0; i < 220; i += 1) {
      const wx = PITCH.left + ((i * 97) % (PITCH.right - PITCH.left));
      const wy = PITCH.top + ((i * 61) % (PITCH.bottom - PITCH.top));
      const p = proj(wx, wy);
      c.fillStyle = i % 3 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
      c.fillRect(p.x, p.y, 3, 2);
    }
    // V5.3 Ultimate: a cross mowing pattern — horizontal bands over the
    // vertical stripes — so the pitch reads as a maintained arena surface.
    const bandH = (PITCH.bottom - PITCH.top) / 4;
    for (let i = 0; i < 4; i += 1) {
      const y0 = PITCH.top + i * bandH;
      c.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.04)';
      tracePoly(c, [[PITCH.left, y0], [PITCH.right, y0], [PITCH.right, y0 + bandH], [PITCH.left, y0 + bandH]]);
      c.fill();
    }
    // Floodlight glow + vignette over the projected pitch.
    c.save();
    tracePoly(c, [[PITCH.left, PITCH.top], [PITCH.right, PITCH.top], [PITCH.right, PITCH.bottom], [PITCH.left, PITCH.bottom]]);
    c.clip();
    // V5.3: warm floodlight pools at each goalmouth — the pitch reads as
    // lit by the corner towers, not uniformly flat.
    for (const px of [PITCH.left + 130, PITCH.right - 130]) {
      const pool = c.createRadialGradient(px, cy, 10, px, cy, 280);
      pool.addColorStop(0, 'rgba(255,244,200,0.07)');
      pool.addColorStop(1, 'rgba(255,244,200,0)');
      c.fillStyle = pool;
      c.fillRect(px - 280, cy - 280, 560, 560);
    }
    for (const px of [PITCH.left + 90, PITCH.right - 90]) {
      const wear = c.createRadialGradient(px, cy, 4, px, cy, 120);
      wear.addColorStop(0, 'rgba(0,0,0,0.10)');
      wear.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = wear;
      c.fillRect(px - 120, cy - 120, 240, 240);
    }
    c.fillStyle = glow;
    c.fillRect(pitchLeftX, pitchTopY, pitchRightX - pitchLeftX, pitchBottomY - pitchTopY);
    c.fillStyle = vig;
    c.fillRect(pitchLeftX, pitchTopY, pitchRightX - pitchLeftX, pitchBottomY - pitchTopY);
    c.restore();
    // Neon touchline glow under the white line.
    c.strokeStyle = PALETTE.lineGlow;
    c.globalAlpha = 0.85;
    c.lineWidth = 11;
    tracePoly(c, [[PITCH.left, PITCH.top], [PITCH.right, PITCH.top], [PITCH.right, PITCH.bottom], [PITCH.left, PITCH.bottom]]);
    c.stroke();
    c.globalAlpha = 1;
    // Touchlines and markings, all projected.
    c.strokeStyle = PALETTE.line;
    c.lineWidth = 3;
    c.shadowColor = 'rgba(34,211,238,0.9)';
    c.shadowBlur = 10;
    tracePoly(c, [[PITCH.left, PITCH.top], [PITCH.right, PITCH.top], [PITCH.right, PITCH.bottom], [PITCH.left, PITCH.bottom]]);
    c.stroke();
    c.beginPath();
    { const a = proj(W / 2, PITCH.top); const b = proj(W / 2, PITCH.bottom); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); }
    c.stroke();
    traceWorldCircle(c, W / 2, cy, 86);
    c.stroke();
    { const p = proj(W / 2, cy); c.fillStyle = PALETTE.line; c.beginPath(); c.arc(p.x, p.y, 5, 0, Math.PI * 2); c.fill(); }
    // No centre wordmark: the red team found the faint "KICKOFF!" ghost text
    // reads like a leftover debug stamp in still screenshots.
    for (const side of [-1, 1]) {
      const x = side < 0 ? PITCH.left : PITCH.right;
      const dir = side < 0 ? 1 : -1;
      const xIn = side < 0 ? x + 150 : x - 150;
      const xIn2 = side < 0 ? x + 62 : x - 62;
      c.strokeStyle = PALETTE.line;
      c.lineWidth = 3;
      tracePoly(c, [[x, cy - 150], [xIn, cy - 150], [xIn, cy + 150], [x, cy + 150]]);
      c.stroke();
      tracePoly(c, [[x, cy - 92], [xIn2, cy - 92], [xIn2, cy + 92], [x, cy + 92]]);
      c.stroke();
      // Penalty spot (projected) — deliberately smaller and dimmer than the
      // ball so the two are never confused (V4 ball readability).
      { const p = proj(x + dir * 104, cy); c.fillStyle = 'rgba(255,255,255,0.75)'; c.beginPath(); c.arc(p.x, p.y, 3, 0, Math.PI * 2); c.fill(); }
      // Penalty arc: sampled world arc, projected.
      c.beginPath();
      for (let i = 0; i <= 24; i += 1) {
        const a = (side < 0 ? -0.9 : Math.PI - 0.9) + (i / 24) * 1.8;
        const p = proj(x + dir * 104 + Math.cos(a) * 62, cy + Math.sin(a) * 62);
        if (i === 0) c.moveTo(p.x, p.y);
        else c.lineTo(p.x, p.y);
      }
      c.stroke();
      // Corner arcs (projected quarter circles, bulging into play).
      for (const cornerY of [PITCH.top, PITCH.bottom]) {
        const top = cornerY === PITCH.top;
        const a0 = top ? (side < 0 ? 0 : Math.PI / 2) : (side < 0 ? -Math.PI / 2 : Math.PI);
        const a1 = a0 + Math.PI / 2;
        c.beginPath();
        for (let i = 0; i <= 12; i += 1) {
          const a = a0 + (i / 12) * (a1 - a0);
          const p = proj(x + Math.cos(a) * 18, cornerY + Math.sin(a) * 18);
          if (i === 0) c.moveTo(p.x, p.y);
          else c.lineTo(p.x, p.y);
        }
        c.stroke();
      }
      // Corner flags, small so they read as flags, not artefacts.
      for (const cornerY of [PITCH.top, PITCH.bottom]) {
        const p = proj(x, cornerY);
        const up = cornerY === PITCH.top ? -1 : 1;
        c.strokeStyle = '#f2c94c';
        c.lineWidth = 2;
        c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x, p.y + up * 9); c.stroke();
        c.fillStyle = '#f2c94c';
        c.beginPath(); c.moveTo(p.x, p.y + up * 9); c.lineTo(p.x + dir * 7, p.y + up * 6); c.lineTo(p.x, p.y + up * 3); c.closePath(); c.fill();
      }
    }
  }

  // The static background is pre-rendered ONCE at max-zoom resolution and
  // blitted in screen space (a 1:1 cache under the 1.7x transform cost ~30%
  // FPS in the headless A/B). At lower zooms the source rect widens instead
  // of rescaling per frame.
  let bgZoomCanvas = null;
  function ensureBgZoom() {
    if (bgZoomCanvas) return;
    bgZoomCanvas = document.createElement('canvas');
    bgZoomCanvas.width = Math.ceil(W * CAM_MAX_ZOOM);
    bgZoomCanvas.height = Math.ceil(H * CAM_MAX_ZOOM);
    const zc = bgZoomCanvas.getContext('2d');
    zc.scale(CAM_MAX_ZOOM, CAM_MAX_ZOOM);
    paintStaticBackground(zc);
  }

  function drawPitch(time) {
    // The static background is blitted 1:1 in draw() before the world
    // transform (see ensureBgZoom); only the moving light sweep is drawn
    // here, under the camera.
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
    // Dark silhouette stand (two rows top, two rows bottom): reads as a
    // crowd without competing with the players for attention.
    const colors = ['#1b2342', '#232c52', '#161d38', '#1e2748'];
    const rows = [
      { y: 74, n: 36, flip: false },
      { y: 90, n: 36, flip: false },
      { y: 668, n: 36, flip: false },
      { y: 702, n: 36, flip: false },
    ];
    for (const [rowIndex, row] of rows.entries()) {
      for (let i = 0; i < row.n; i += 1) {
        const x = 24 + (i + 0.5 + (rowIndex % 2) * 0.5) * ((W - 48) / row.n);
        // 5 and 11 are coprime to the 7 crowd colours, so each row mixes
        // colours instead of turning monochrome (an earlier seed, i*7+..,
        // made every row a single colour).
        const seed = i * 5 + rowIndex * 11;
        if ((seed * 7) % 11 === 0) continue; // gaps: the stand is not a solid wall
        const wave = Math.sin(time * 2.2 + seed * 0.7) * 1.6;
        const jump = excite > 0.05 ? Math.abs(Math.sin(time * 9 + seed)) * 9 * excite : 0;
        const y = row.y - jump + wave - ((seed * 3) % 17 === 0 ? 6 : 0);
        // V5.3 Ultimate: crowd variation — head/shoulder size differs per
        // figure, and some supporters throw their arms up when excited.
        const hr = 5 + (seed % 4);
        ctx.fillStyle = colors[seed % colors.length];
        ctx.globalAlpha = 0.95;
        ctx.beginPath();
        ctx.arc(x, y, hr, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y + 15, 9 + (seed % 4), Math.PI, 0);
        ctx.fill();
        if (excite > 0.05 && (seed * 11) % 9 === 0) {
          ctx.strokeStyle = colors[seed % colors.length];
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(x - 8, y + 10); ctx.lineTo(x - 13, y - 6); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(x + 8, y + 10); ctx.lineTo(x + 13, y - 6); ctx.stroke();
        }
        // Sparse phone lights: a few spectators hold up glowing screens.
        if ((seed * 13) % 17 === 0) {
          ctx.fillStyle = 'rgba(180,220,255,0.85)';
          ctx.fillRect(x - 2, y + 4, 4, 6);
        }
        // V5.3: a few supporters wave tiny club flags — the crowd reads as
        // people at a match, not a wallpaper pattern.
        if ((seed * 7) % 13 === 0) {
          ctx.strokeStyle = 'rgba(220,228,240,0.8)';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(x + 8, y + 8); ctx.lineTo(x + 8, y - 6); ctx.stroke();
          ctx.fillStyle = rowIndex % 2 === 0 ? '#22b8f0' : '#e0492f';
          ctx.beginPath(); ctx.moveTo(x + 8, y - 6); ctx.lineTo(x + 17, y - 3); ctx.lineTo(x + 8, y); ctx.closePath(); ctx.fill();
        }
      }
    }
    ctx.strokeStyle = 'rgba(160,175,205,0.55)';
    ctx.lineWidth = 2;
    for (const fy of [93, 660]) {
      ctx.beginPath(); ctx.moveTo(0, fy); ctx.lineTo(W, fy); ctx.stroke();
      ctx.beginPath();
      for (let fx = 12; fx < W; fx += 24) { ctx.moveTo(fx, fy); ctx.lineTo(fx, fy + 5); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Goal geometry, one projection for both ends (mirrored by side). The
  // scoring plane is the goal line (x, cy +/- goalHalf); posts stand POST_H
  // up from the post anchors; the crossbar joins the post tops; the net runs
  // goalDepth behind the line to a rear frame (posts + crossbar) and the
  // top/side nets close the box. The back pass (net + rear frame) paints
  // under the players; the front pass (posts + crossbar) paints over them,
  // so the frame occludes what is behind the line while the ball in the net
  // stays visible through the mesh. Scoring geometry is untouched: the
  // mouth is exactly goalHalf either side of cy, on the goal line.
  const POST_H = 34;
  function goalGeom(side) {
    const x = side < 0 ? PITCH.left : PITCH.right;
    return { x, backX: side < 0 ? x - PITCH.goalDepth : x + PITCH.goalDepth, top: cy - PITCH.goalHalf, bot: cy + PITCH.goalHalf };
  }
  function drawGoalBack(state, time, ui) {
    const celebrating = state && state.phase === 'celebrate';
    const scoredSide = !celebrating ? 0 : state.lastGoalTeam === 'home' ? 1 : state.lastGoalTeam === 'away' ? -1 : 0;
    const bulgeAmp = celebrating ? 20 * Math.max(0, 1 - state.phaseTime / 2.2) : 0;
    for (const side of [-1, 1]) {
      const { x, backX, top, bot } = goalGeom(side);
      const nx0 = Math.min(x, backX);
      const nx1 = Math.max(x, backX);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.beginPath();
      ctx.ellipse((x + backX) / 2, cy, PITCH.goalDepth / 2 + 10, PITCH.goalHalf + 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      tracePoly(ctx, [[x, top], [backX, top], [backX, bot], [x, bot]]);
      ctx.fill();
      const dg = ctx.createLinearGradient(x, 0, backX, 0);
      dg.addColorStop(0, 'rgba(0,0,0,0)');
      dg.addColorStop(1, 'rgba(0,0,0,0.30)');
      ctx.fillStyle = dg;
      tracePoly(ctx, [[x, top], [backX, top], [backX, bot], [x, bot]]);
      ctx.fill();
      const isScored = side === scoredSide && bulgeAmp > 0.5;
      const bulgeDir = side < 0 ? -1 : 1;
      const ballX = isScored ? state.ball.x : 0;
      const ballY = isScored ? state.ball.y : 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      for (let gx = nx0; gx <= nx1; gx += 12) {
        const a = proj(gx, top);
        const b = proj(gx, bot);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        if (isScored) {
          const depthFrac = side < 0 ? (x - gx) / PITCH.goalDepth : (gx - x) / PITCH.goalDepth;
          const off = bulgeAmp * depthFrac;
          const kp = proj(gx + bulgeDir * off, ballY);
          ctx.lineTo(kp.x, kp.y);
        }
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      for (let gy = top; gy <= bot; gy += 12) {
        const a = proj(nx0, gy);
        const b = proj(nx1, gy);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        if (isScored) {
          const fall = Math.exp(-(((gy - ballY) / 40) ** 2));
          const kx = Math.max(nx0, Math.min(nx1, ballX)) + bulgeDir * bulgeAmp * fall;
          const kp = proj(kx, gy);
          ctx.lineTo(kp.x, kp.y);
        }
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      // Rear frame: dimmer posts at the back line, joined by a rear crossbar.
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(backX, top - POST_H);
      ctx.lineTo(backX, bot - POST_H);
      ctx.stroke();
      ctx.lineWidth = 4;
      for (const py of [top, bot]) {
        ctx.beginPath();
        ctx.moveTo(backX, py);
        ctx.lineTo(backX, py - POST_H);
        ctx.stroke();
      }
      // Top net: the surface from the front crossbar to the rear one, with
      // mesh lines along the depth; side nets close the two walls.
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      tracePoly(ctx, [[x, top - POST_H], [backX, top - POST_H], [backX, bot - POST_H], [x, bot - POST_H]]);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1;
      for (let f = 0.25; f < 1; f += 0.25) {
        const mx = x + (backX - x) * f;
        ctx.beginPath();
        ctx.moveTo(mx, top - POST_H);
        ctx.lineTo(mx, bot - POST_H);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      tracePoly(ctx, [[x, top], [backX, top], [backX, top - POST_H], [x, top - POST_H]]);
      ctx.fill();
      tracePoly(ctx, [[x, bot], [backX, bot], [backX, bot - POST_H], [x, bot - POST_H]]);
      ctx.fill();
      // Goal line on the ground.
      const g0 = proj(x, top);
      const g1 = proj(x, bot);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(g0.x, g0.y);
      ctx.lineTo(g1.x, g1.y);
      ctx.stroke();
    }
    if (celebrating && scoredSide !== 0 && state.phaseTime < 0.7 && !(ui && ui.reduceShake)) {
      const t = state.phaseTime / 0.7;
      const goalX = scoredSide < 0 ? PITCH.left : PITCH.right;
      const flash = ctx.createRadialGradient(goalX, cy, 4, goalX, cy, 120);
      flash.addColorStop(0, `rgba(255,244,200,${(0.5 * (1 - t)).toFixed(2)})`);
      flash.addColorStop(1, 'rgba(255,244,200,0)');
      ctx.fillStyle = flash;
      ctx.beginPath();
      ctx.arc(goalX, cy, 120, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(242,201,76,${(0.45 * (1 - t)).toFixed(2)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(goalX, cy, 30 + state.phaseTime * 280, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  // Front frame, painted over the players: the two posts (anchored at the
  // collision endpoints, gold caps) and the crossbar joining their tops.
  function drawGoalFront() {
    for (const side of [-1, 1]) {
      const { x, top, bot } = goalGeom(side);
      for (const py of [top, bot]) {
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.ellipse(x, py + 4, 10, 4, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, top - POST_H);
      ctx.lineTo(x, bot - POST_H);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(15,23,42,0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, top - POST_H + 4);
      ctx.lineTo(x, bot - POST_H + 4);
      ctx.stroke();
      ctx.lineCap = 'butt';
      for (const py of [top, bot]) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(x - 6, py - POST_H, 12, POST_H + 6);
        ctx.strokeStyle = 'rgba(15,23,42,0.65)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x - 6, py - POST_H, 12, POST_H + 6);
        ctx.fillStyle = '#f2c94c';
        ctx.fillRect(x - 6, py - POST_H, 12, 8);
      }
    }
  }
  function drawShadow(x, y, radius, heightZ) {
    const scale = Math.max(0.35, 1 - heightZ / 320);
    ctx.fillStyle = `rgba(0,0,0,${0.3 * scale})`;
    ctx.beginPath();
    ctx.ellipse(x, y + 4, radius * scale, radius * 0.45 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // One original stylised football character. Feet at (x, y + 12); head
  // tops out around y - 46. Simulation circle (radius 15) is untouched.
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
    // V5.3 Ultimate: celebration varies by squad number instead of every
    // scorer raising identical arms — 0: both arms up, 1: knee-slide
    // (leaned forward, one arm up), 2: arms out wide. Conceding players
    // slump: head down, arms hanging.
    const celebStyle = player.index % 3;
    const slumped = state.phase === 'celebrate' && state.lastGoalTeam && state.lastGoalTeam !== player.side;
    const jump = celebrating ? Math.abs(Math.sin(time * 6 + player.index * 1.3)) * (celebStyle === 2 ? 10 : 7) : 0;
    const kicking = player.kickFlash > 0;
    const diving = isKeeper && player.saveFlash > 0;
    const lunging = player.tackleTimer > 0.5;
    const charging = controlled && ui && ui.flowReady && ui.charge > 0;
    // Keeper counterplay: a live Flow Shot flying at his goal puts the
    // keeper in a ready crouch, arms out — the save is telegraphed.
    const flowThreat = isKeeper && state.ball.flowShot && !state.ball.owner
      && ((player.side === 'home' && state.ball.vx < 0) || (player.side === 'away' && state.ball.vx > 0));
    // V5.3: a runner leans into the run (more at sprint), so the silhouette
    // reads as moving — not just legs swinging under a vertical torso.
    // A kick follows through hard (longer leg, deeper lean); a knee-slide
    // celebration leans forward; a slumped player hangs his head.
    const lean = kicking ? dir * 0.3 : lunging ? dir * 0.32
      : celebrating && celebStyle === 1 ? dir * 0.3 : slumped ? dir * 0.14
      : charging ? -dir * (0.12 + 0.18 * ui.charge)
      : speedFactor > 0.05 ? dir * (0.08 + 0.14 * speedFactor) : 0;
    const crouch = flowThreat ? 5 : 0;
    const feetY = player.y + 12 - jump;
    const hipY = player.y - 2 - bob - jump - crouch;
    const shoulderY = player.y - 24 - bob - jump - crouch;
    const headY = player.y - 37 - bob - jump - crouch;

    // V4: project the ground point once; the whole figure is drawn in screen
    // space shifted by (ground - world), so every absolute coordinate below
    // lands on the projected position in every camera mode.
    const ground = proj(player.x, player.y);
    ctx.save();
    ctx.translate(ground.x - player.x, ground.y - player.y);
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
    // V5.3: while a Flow Shot is being charged, a gold ring swells under
    // the carrier with the charge — anticipation the player can read at a
    // glance, not just a static aura.
    if (controlled && ui && ui.flowReady && ui.charge > 0) {
      const ringR = 26 + ui.charge * 36;
      ctx.strokeStyle = `rgba(242,201,76,${(0.45 + 0.4 * ui.charge).toFixed(2)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(player.x, player.y + 14, ringR, ringR * 0.38, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(player.x, feetY);
    // Three heights per squad (0.94 / 1.00 / 1.06), scaled about the feet
    // point, so the shadow and the collision circle are untouched.
    const hScale = 0.94 + (player.index % 3) * 0.06;
    // Build archetypes: keeper widest, forward broad, midfielder slim —
    // silhouettes differ without colour (V6 Character-First).
    const bScale = isKeeper ? 1.14 : player.role === 'forward' ? 1.08 : player.role === 'midfielder' ? 0.94 : 1;
    ctx.scale(hScale * bScale, hScale);
    // V5.3: a diving keeper goes near-horizontal, arms out — a save pose,
    // not a slight tilt.
    if (diving) ctx.rotate(dir * 1.35);
    else if (lean) ctx.rotate(lean);
    ctx.translate(-player.x, -feetY);

    // Legs: dark shorts-to-boots, swinging with the run; kick extends the
    // front leg into a long follow-through, tackle lunges it, dive tucks both.
    ctx.strokeStyle = '#101828';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    const legA = kicking ? 22 : diving ? 2 : swing;
    const legB = kicking ? -10 : diving ? -2 : -swing;
    ctx.beginPath(); ctx.moveTo(player.x - 3, hipY); ctx.lineTo(player.x - 3 + legA, feetY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(player.x + 3, hipY); ctx.lineTo(player.x + 3 + legB, feetY); ctx.stroke();
    // Socks: a white band above each boot, so legs read as kit, not bare sticks.
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(player.x - 3 + legA * 0.82, feetY - 2); ctx.lineTo(player.x - 3 + legA, feetY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(player.x + 3 + legB * 0.82, feetY - 2); ctx.lineTo(player.x + 3 + legB, feetY); ctx.stroke();
    // Boots in the club colour (keeper: white), with a pale sole line.
    ctx.fillStyle = isKeeper ? '#f8fafc' : kit;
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
    // V5.3 Ultimate: jersey collar (trim V at the neck) and sleeve bands
    // so the shirt reads as a designed kit, not a plain block.
    ctx.fillStyle = team.trim;
    ctx.beginPath();
    ctx.moveTo(player.x - 5, shoulderY + 1);
    ctx.lineTo(player.x, shoulderY + 7);
    ctx.lineTo(player.x + 5, shoulderY + 1);
    ctx.lineTo(player.x + 3, shoulderY - 1);
    ctx.lineTo(player.x, shoulderY + 3);
    ctx.lineTo(player.x - 3, shoulderY - 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = kitDark;
    ctx.fillRect(player.x - 12, shoulderY + 3, 4, 7);
    ctx.fillRect(player.x + 8, shoulderY + 3, 4, 7);
    ctx.save();
    ctx.shadowColor = kit;
    ctx.shadowBlur = 9;
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(player.x + 9, shoulderY + 3); ctx.lineTo(player.x + 9, hipY); ctx.stroke();
    ctx.restore();
    // Arms: swing opposite the legs; celebration varies by squad number
    // (both up / one up knee-slide / arms wide); a dive reaches out; a
    // slumped player lets both arms hang.
    ctx.strokeStyle = skin;
    ctx.lineWidth = 5;
    if (celebrating && celebStyle === 1) {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 18, shoulderY - 12); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 16, shoulderY + 18); ctx.stroke();
    } else if (celebrating && celebStyle === 2) {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 24, shoulderY + 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 24, shoulderY + 2); ctx.stroke();
    } else if (celebrating) {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 18, shoulderY - 12); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 18, shoulderY - 12); ctx.stroke();
    } else if (diving) {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 20, shoulderY - 6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 20, shoulderY - 6); ctx.stroke();
    } else if (charging) {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 18, shoulderY + 18); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 18, shoulderY + 18); ctx.stroke();
    } else if (flowThreat) {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 24, shoulderY + 8); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 24, shoulderY + 8); ctx.stroke();
    } else if (slumped) {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 13, shoulderY + 20); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 13, shoulderY + 20); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.moveTo(player.x - 10, shoulderY + 4); ctx.lineTo(player.x - 16, shoulderY + 16 - swing * 0.7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(player.x + 10, shoulderY + 4); ctx.lineTo(player.x + 16, shoulderY + 16 + swing * 0.7); ctx.stroke();
    }
    // Keeper gloves.
    if (isKeeper) {
      const gx = flowThreat ? 24 : 16;
      const gy = flowThreat ? 8 : 16;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(player.x - gx, shoulderY + gy - swing * 0.7, 4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(player.x + gx, shoulderY + gy + swing * 0.7, 4, 0, Math.PI * 2); ctx.fill();
    }
    // Head + hair silhouette, facing the run direction; two eyes, a smile
    // and the classic shirt number for the role (1 / 4 / 8 / 10).
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(player.x + dir * 2, headY, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = player.index === 3 ? '#1a1a22' : '#101014';
    if (hair === 'afro') {
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 3, 12, Math.PI * 0.85, Math.PI * 2.15); ctx.fill();
      ctx.beginPath(); ctx.arc(player.x + dir * 2 - 8, headY - 1, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(player.x + dir * 2 + 8, headY - 1, 5.5, 0, Math.PI * 2); ctx.fill();
    } else if (hair === 'short') {
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 2, 10, Math.PI, 0); ctx.fill();
    } else if (hair === 'headband') {
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 2, 10, Math.PI, 0); ctx.fill();
      ctx.fillStyle = team.trim;
      ctx.fillRect(player.x - 8, headY - 6, 20, 3.5);
    } else if (hair === 'mohawk') {
      // A tall centre strip — the most distinctive silhouette on the pitch.
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 2, 10, Math.PI, 0); ctx.fill();
      ctx.fillStyle = team.trim;
      ctx.beginPath();
      ctx.moveTo(player.x + dir * 2 - 4, headY - 8);
      ctx.lineTo(player.x + dir * 2 - 2, headY - 20);
      ctx.lineTo(player.x + dir * 2 + 1, headY - 13);
      ctx.lineTo(player.x + dir * 2 + 4, headY - 19);
      ctx.lineTo(player.x + dir * 2 + 5, headY - 8);
      ctx.closePath();
      ctx.fill();
    } else if (hair === 'bun') {
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 2, 10, Math.PI, 0); ctx.fill();
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 13, 5, 0, Math.PI * 2); ctx.fill();
    } else {
      // Keeper cap with a brim facing the run direction.
      ctx.beginPath(); ctx.arc(player.x + dir * 2, headY - 2, 10, Math.PI, 0); ctx.fill();
      ctx.fillStyle = team.trim;
      ctx.fillRect(player.x + (dir > 0 ? 2 : -13), headY - 4, 11, 3.5);
    }
    // Face: two eyes and a small smile, both facing the run direction.
    ctx.fillStyle = '#101828';
    ctx.beginPath(); ctx.arc(player.x + dir * 2 - 3.5, headY - 1, 1.7, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(player.x + dir * 2 + 3.5, headY - 1, 1.7, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(16,24,40,0.75)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(player.x + dir * 2, headY + 2, 3.5, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
    // Shirt number, centred on the torso.
    const shirtNo = { keeper: '1', defender: '4', midfielder: '8', forward: '10' }[player.role] || '';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = `800 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(shirtNo, player.x, shoulderY + (hipY - shoulderY) / 2 + 1);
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
    ctx.restore();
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

  // Visual ball radius 15 (17 Flow) is separate from physics (BALL.radius = 10).
  const BALL_VISUAL_RADIUS = 15;
  // V5.3 Ball Polish: panels rotate with distance travelled (teleports excluded).
  let ballRoll = 0;
  let ballLastX = null;
  let ballLastY = null;
  /** Regular-polygon path. */
  function polyPath(c, cx, cy, r, n, rot) {
    c.beginPath();
    for (let i = 0; i < n; i += 1) {
      const a = rot + (i / n) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.closePath();
  }
  // Ball panels: pentagon + hexagons + rim patches + seams, clipped, rotated.
  function drawBallPanels(br, rot, flowShot, time) {
    const base = ctx.createRadialGradient(-br * 0.35, -br * 0.4, br * 0.1, 0, 0, br * 1.05);
    if (flowShot) {
      base.addColorStop(0, '#ffe98a');
      base.addColorStop(0.6, '#f2c94c');
      base.addColorStop(1, '#a67c00');
    } else {
      base.addColorStop(0, '#ffffff');
      base.addColorStop(0.65, '#eef1f4');
      base.addColorStop(1, '#c3ccd6');
    }
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.arc(0, 0, br, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, br, 0, Math.PI * 2);
    ctx.clip();
    ctx.rotate(rot);
    const pr = flowShot ? br * 0.46 : br * 0.38;
    const hr = br * 0.34;
    const hd = br * 0.74;
    const seamW = Math.max(0.8, br * 0.035);
    const seamCol = flowShot ? 'rgba(120,85,10,0.9)' : 'rgba(21,24,31,0.85)';
    const patchCol = flowShot ? '#241a05' : '#15181f';
    for (let k = 0; k < 5; k += 1) {
      const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
      polyPath(ctx, Math.cos(a) * hd, Math.sin(a) * hd, hr, 6, a + Math.PI / 6);
      ctx.fillStyle = flowShot ? '#d9b84a' : '#e8edf1';
      ctx.fill();
      ctx.strokeStyle = seamCol;
      ctx.lineWidth = seamW;
      ctx.stroke();
    }
    for (let k = 0; k < 5; k += 1) {
      const a = ((k + 0.5) / 5) * Math.PI * 2 - Math.PI / 2;
      polyPath(ctx, Math.cos(a) * br * 0.94, Math.sin(a) * br * 0.94, br * 0.2, 5, a);
      ctx.fillStyle = patchCol;
      ctx.fill();
    }
    polyPath(ctx, 0, 0, pr, 5, 0);
    ctx.fillStyle = patchCol;
    ctx.fill();
    ctx.strokeStyle = flowShot ? '#ffe98a' : '#000000';
    ctx.lineWidth = seamW;
    ctx.stroke();
    ctx.strokeStyle = seamCol;
    ctx.lineWidth = seamW;
    for (let k = 0; k < 5; k += 1) {
      const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * pr * 0.98, Math.sin(a) * pr * 0.98);
      ctx.lineTo(Math.cos(a) * br, Math.sin(a) * br);
      ctx.stroke();
    }
    const shade = ctx.createRadialGradient(-br * 0.4, -br * 0.45, br * 0.2, br * 0.25, br * 0.3, br * 1.15);
    shade.addColorStop(0, 'rgba(255,255,255,0.10)');
    shade.addColorStop(0.55, 'rgba(0,0,0,0)');
    shade.addColorStop(1, `rgba(0,0,0,${flowShot ? 0.22 : 0.36})`);
    ctx.fillStyle = shade;
    ctx.fillRect(-br, -br, br * 2, br * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath();
    ctx.ellipse(-br * 0.34, -br * 0.42, br * 0.24, br * 0.14, -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  function drawBall(ball, time, flowShot = false, flowCharge = 0) {
    const br = flowShot ? 17 : BALL_VISUAL_RADIUS;
    if (ballLastX !== null) {
      const travelled = Math.hypot(ball.x - ballLastX, ball.y - ballLastY);
      if (travelled < 200) ballRoll += travelled / br;
    }
    ballLastX = ball.x;
    ballLastY = ball.y;
    const g = proj(ball.x, ball.y);
    const bx = g.x;
    const by = g.y;
    // An owned ball sits at the carrier's feet and the carrier's body
    // (drawn in front by depth) would hide it in iso: shift the DRAWN ball
    // 8 screen px toward the viewer so it always peeks out. The shadow
    // stays at the true ground point; physics is untouched.
    const drawY = by + (ball.owner != null ? 8 : 0);
    const heightPx = ball.z * 0.55;
    drawShadow(bx, by + 6, br + 5, ball.z);
    const halo = ctx.createRadialGradient(bx, drawY - heightPx, 2, bx, drawY - heightPx, 46);
    halo.addColorStop(0, flowShot ? 'rgba(242,201,76,0.75)' : 'rgba(255,255,255,0.7)');
    halo.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(bx, drawY - heightPx, 34, 0, Math.PI * 2);
    ctx.fill();
    // V5.3 Ball Polish: charge pulse — gold ring tightening with live charge.
    if (flowCharge > 0 && ball.owner != null) {
      const pulseR = br + 5 + flowCharge * 9 + Math.sin(time * 12) * 2.5;
      ctx.strokeStyle = `rgba(242,201,76,${(0.35 + 0.45 * flowCharge).toFixed(2)})`;
      ctx.lineWidth = 2 + flowCharge * 1.5;
      ctx.beginPath();
      ctx.arc(bx, drawY - heightPx, pulseR, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Trail: velocity ribbon through actual trail points (white normal, gold Flow).
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > 260 && ball.trail.length > 2) {
      ctx.lineCap = 'round';
      for (let i = 1; i < ball.trail.length; i += 1) {
        const f = i / ball.trail.length;
        const a = proj(ball.trail[i - 1].x, ball.trail[i - 1].y);
        const b = proj(ball.trail[i].x, ball.trail[i].y);
        const ay = a.y - heightPx * ((i - 1) / ball.trail.length);
        const by = b.y - heightPx * f;
        ctx.strokeStyle = flowShot
          ? `rgba(242,201,76,${(0.10 + 0.50 * f).toFixed(2)})`
          : `rgba(255,255,255,${(0.08 + 0.30 * f).toFixed(2)})`;
        ctx.lineWidth = 2 + 8 * f;
        ctx.beginPath();
        ctx.moveTo(a.x, ay);
        ctx.lineTo(b.x, by);
        ctx.stroke();
        ctx.strokeStyle = flowShot
          ? `rgba(255,236,160,${(0.25 + 0.60 * f).toFixed(2)})`
          : `rgba(255,255,255,${(0.20 + 0.50 * f).toFixed(2)})`;
        ctx.lineWidth = 1 + 1.5 * f;
        ctx.beginPath();
        ctx.moveTo(a.x, ay);
        ctx.lineTo(b.x, by);
        ctx.stroke();
      }
      for (let i = 2; i < ball.trail.length; i += 6) {
        const tp = proj(ball.trail[i].x, ball.trail[i].y);
        const off = Math.sin(time * 18 + i * 2.4) * 5;
        ctx.fillStyle = flowShot ? 'rgba(255,214,90,0.9)' : 'rgba(255,255,255,0.7)';
        ctx.beginPath();
        ctx.arc(tp.x + off, tp.y - heightPx * (i / ball.trail.length) + ((i * 37) % 7) - 3, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Flow Shot flight: two gold speed streaks behind the ball plus a pulsing ring.
    if (flowShot && speed > 200) {
      const ang = Math.atan2(ball.vy, ball.vx);
      ctx.save();
      ctx.translate(bx, drawY - heightPx);
      ctx.rotate(ang);
      for (let i = 0; i < 2; i += 1) {
        const off = (i - 0.5) * 12;
        const len = 26 + i * 8;
        ctx.strokeStyle = `rgba(242,201,76,${0.75 - i * 0.2})`;
        ctx.lineWidth = 3 - i * 0.7;
        ctx.beginPath();
        ctx.moveTo(-br - 4, off);
        ctx.lineTo(-br - 4 - len, off);
        ctx.stroke();
      }
      ctx.restore();
      const ringR = br + 6 + Math.sin(time * 10) * 2;
      ctx.strokeStyle = 'rgba(242,201,76,0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(bx, drawY - heightPx, ringR, 0, Math.PI * 2);
      ctx.stroke();
      // One restrained gold arc (time-deterministic zigzag).
      const a0 = time * 3 - 0.5;
      const a1 = a0 + Math.sin(time * 13) * 0.5;
      const a2 = a0 + Math.sin(time * 17) * 0.9;
      const cx0 = bx + Math.cos(a0) * br * 0.95;
      const cy0 = drawY - heightPx + Math.sin(a0) * br * 0.95;
      const cx1 = bx + Math.cos(a1) * br * 1.5;
      const cy1 = drawY - heightPx + Math.sin(a1) * br * 1.5;
      const cx2 = bx + Math.cos(a2) * br * 1.95;
      const cy2 = drawY - heightPx + Math.sin(a2) * br * 1.95;
      ctx.strokeStyle = 'rgba(255,233,168,0.65)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx0, cy0);
      ctx.lineTo(cx1, cy1);
      ctx.lineTo(cx2, cy2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(242,201,76,0.5)';
      ctx.lineWidth = Math.max(1.2, br * 0.06);
      ctx.beginPath();
      ctx.arc(bx, drawY - heightPx, br * 1.35, time * 2, time * 2 + Math.PI * 1.2);
      ctx.stroke();
    }
    // Ball body: panel renderer, rotated by roll; stretch along velocity at speed.
    const squash = ball.z > 0 && ball.vz < 0 ? 0.85 : 1;
    const stretch = speed > 380 ? Math.min(0.3, (speed - 380) / 3000) : 0;
    const velAng = speed > 380 ? Math.atan2(ball.vy, ball.vx) : 0;
    ctx.save();
    ctx.translate(bx, drawY - heightPx);
    if (stretch > 0) ctx.rotate(velAng);
    ctx.scale((1 + stretch) / Math.sqrt(squash), squash * (1 - stretch * 0.5));
    drawBallPanels(br, ballRoll, flowShot, time);
    // Thin dark rim under the white ring, so the ball never blends into a line.
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, br + 2.5, 0, Math.PI * 2);
    ctx.stroke();
    // High-contrast outer ring, so the ball never blends into a line.
    ctx.save();
    ctx.shadowColor = flowShot ? '#f2c94c' : '#ffffff';
    ctx.shadowBlur = 12;
    ctx.strokeStyle = flowShot ? 'rgba(242,201,76,1)' : 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, br + 1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  /** Club badge: a proper shield (flat top, pointed base) in the club kit,
   *  with a chest stripe, a gold rim and the club initial — V4, distinctive
   *  at scoreboard size instead of a plain disc. */
  function drawBadge(x, y, r, team) {
    ctx.beginPath();
    ctx.moveTo(x - r, y - r * 0.7);
    ctx.lineTo(x + r, y - r * 0.7);
    ctx.lineTo(x + r, y + r * 0.25);
    ctx.quadraticCurveTo(x + r, y + r * 0.85, x, y + r * 1.25);
    ctx.quadraticCurveTo(x - r, y + r * 0.85, x - r, y + r * 0.25);
    ctx.closePath();
    ctx.fillStyle = team.kitDark;
    ctx.fill();
    ctx.strokeStyle = '#f2c94c';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.save();
    ctx.clip();
    const g = ctx.createLinearGradient(x - r, 0, x + r, 0);
    g.addColorStop(0, team.kitDark);
    g.addColorStop(0.5, team.kit);
    g.addColorStop(1, team.kitDark);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.fillStyle = team.stripe;
    ctx.fillRect(x - r, y - 3, r * 2, 6);
    ctx.restore();
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(r * 0.95)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(team.short[0], x, y + 2);
  }

  function drawScoreboard(state, ui, screen) {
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
    // V4: only during live play — the pill is stale UI on the full-time
    // screen (it showed a mid-match CHAIN x2 under the final score).
    if (ui && ui.combo >= 1 && screen === SCREEN_PLAY) {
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
    ctx.fillText('WASD / Arrows move   ·   SHIFT sprint   ·   X pass   ·   hold SPACE to shoot   ·   C tackle   ·   P pause   ·   V camera', W / 2, H - 22);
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
      drawBadge(cx + cardW - 34, cardY + cardH / 2, 16, team);
      ctx.fillStyle = PALETTE.text;
      ctx.font = `800 19px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(team.name, cx + 72, cardY + 28);
      ctx.fillStyle = PALETTE.muted;
      ctx.font = `600 13px ${FONT}`;
      ctx.fillText(i === 0 ? 'You  ·  attacks right' : 'Rivals  ·  attacks left', cx + 72, cardY + 50);
    }
    // V5.1: opaque pill behind "VS" — the attract ball drifts near
    // screen centre and used to land exactly on this text (title/7).
    ctx.fillStyle = PALETTE.panel;
    roundRect(ctx, W / 2 - 26, cardY + cardH / 2 - 16, 52, 32, 10);
    ctx.fill();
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
    // V5.3 Ultimate: opaque pill behind the controls line — an attract
    // player can stand on this line (verified in title/7) and the text
    // must stay readable, like the difficulty row below it.
    ctx.font = `600 17px ${FONT}`;
    const cw = ctx.measureText('WASD / Arrows move  ·  SHIFT sprint  ·  X pass  ·  hold SPACE to shoot  ·  C tackle').width + 36;
    ctx.fillStyle = 'rgba(8,12,24,0.72)';
    roundRect(ctx, W / 2 - cw / 2, 470 - 14, cw, 28, 10);
    ctx.fill();
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('WASD / Arrows move  ·  SHIFT sprint  ·  X pass  ·  hold SPACE to shoot  ·  C tackle', W / 2, 470);
    // V5.3 Ultimate: the Flow Shot explanation as a gold pill — the
    // signature mechanic reads as a feature, not a footnote line.
    const flowLabel = 'Chain 5 passes, then charge a shot to unleash a FLOW SHOT — gold, faster, harder to save.';
    ctx.font = `700 15px ${FONT}`;
    const fw = ctx.measureText(flowLabel).width + 36;
    ctx.fillStyle = 'rgba(242,201,76,0.16)';
    roundRect(ctx, W / 2 - fw / 2, 484, fw, 28, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(242,201,76,0.55)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, W / 2 - fw / 2, 484, fw, 28, 14);
    ctx.stroke();
    ctx.fillStyle = PALETTE.gold;
    ctx.fillText(flowLabel, W / 2, 499);
    if (ui && ui.difficulty) {
      const opts = ['rookie', 'street', 'pro'];
      const labels = opts.map((k) => {
        const d = { rookie: '1 ROOKIE', street: '2 STREET', pro: '3 PRO' }[k];
        return k === (state.difficulty || 'street') ? `[ ${d} ]` : d;
      });
      // V5.1: opaque pill behind the difficulty row — an attract player
      // could stand exactly on this line (title/7: a player on "3 PRO").
      ctx.font = `700 16px ${FONT}`;
      const dw = ctx.measureText(labels.join('    ')).width + 36;
      ctx.fillStyle = 'rgba(8,12,24,0.72)';
      roundRect(ctx, W / 2 - dw / 2, 528 - 14, dw, 28, 10);
      ctx.fill();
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
    ctx.fillText('M mute  ·  R reduce screen shake  ·  V camera (hybrid / full pitch)', W / 2, 612);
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
    // Exposed for camera/rendering alignment tests (window.__worldToScreen).
    project: (x, y) => toScreen(x, y),
    // Snap the camera to a world point (staged screenshots, match start).
    snapCamera(x, y) { focus = clampFocus({ x, y }); lastCamTime = null; },
    // Pin the zoom for a staged screenshot (null = live hybrid behaviour).
    setZoomOverride(z) { zoomOverride = z; },
    setCamLock(locked) { camLocked = !!locked; },
    toggleCamLock() { camLocked = !camLocked; return camLocked; },
    // Camera state for tests and the HUD (zoom, target, focus, lock).
    camState() { return { zoom, zoomTarget, focus: { x: focus.x, y: focus.y }, locked: camLocked, override: zoomOverride }; },
    // Apply the camera transform to an outside context (particles/pops,
    // which live in world coordinates but are drawn by main.js).
    beginWorld(c) { c.save(); c.translate(W / 2, H / 2); c.scale(zoom, zoom); c.translate(-focus.x, -focus.y); },
    endWorld(c) { c.restore(); },
    cam: camMode,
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
      // Camera target: the ball in play (and behind the title menu), the
      // pitch centre on the full-time screen. Live play smooths toward it;
      // staged frames snap (see snapCamera, called from runShot).
      // V5.3 Ultimate: at attacking/flow zoom the frame tightens on the
      // action instead of centring dead space — the target is biased
      // toward the goal being attacked and lifted 24 px so the shooter's
      // head, the ball and the feet/shadow all stay in frame at the
      // bottom edge, and the goalmouth stays visible at the right edge.
      // V6: the zoom target is computed first (pure) so the framing below can
      // use this frame's zoom instead of the previous frame's.
      zoomTarget = computeZoomTarget(state, screen, ui);
      const attacking = state.ball.x > 940 || state.ball.x < 340;
      const tight = zoomTarget > 1.0;
      // V6: when tight and attacking, frame the action band — the ball plus
      // the attacked goalmouth (post tops included) — so the whole goal stays
      // in cinematic frames (verified: flowrelease/77 had the top post at
      // screen y -41). If the band cannot fit the view, keep the ball target.
      let targetY = state.ball.y - (state.phase === 'celebrate' ? 12 : tight ? 24 : 0);
      if (tight && attacking && screen !== SCREEN_OVER) {
        const goalTop = cy - PITCH.goalHalf - POST_H;
        const goalBot = cy + PITCH.goalHalf;
        const top = Math.min(state.ball.y - 40, goalTop - 16);
        const bot = Math.max(state.ball.y + 50, goalBot + 16);
        if (bot - top <= H / zoomTarget) targetY = (top + bot) / 2;
      }
      const target = screen === SCREEN_OVER
        ? { x: W / 2, y: H / 2 }
        : {
          x: state.ball.x + (tight && attacking ? (state.ball.x > 940 ? 46 : -46) : 0),
          // V5.3 Ball Polish: celebration lift 12 px — a larger lift cut the scorer's feet.
          y: targetY,
        };
      if (lastCamTime === null) {
        focus = clampFocus(target);
        zoom = zoomTarget;
      } else {
        const dt = Math.min(0.1, Math.max(0, time - lastCamTime));
        const k = 1 - Math.exp(-dt * 4);
        focus = clampFocus({ x: focus.x + (target.x - focus.x) * k, y: focus.y + (target.y - focus.y) * k });
        // Zoom eases slower than the focus so a cinematic push-in never
        // whips. The return is deliberately gentler still (1.5/s vs 2.2/s
        // in): a slow settle back to the full-pitch view reads as the
        // camera pulling back, not snapping out.
        const zRate = zoomTarget < zoom ? 1.5 : 2.2;
        const kz = 1 - Math.exp(-dt * zRate);
        zoom += (zoomTarget - zoom) * kz;
        focus = clampFocus(focus);
      }
      lastCamTime = time;
      // Static background, blitted from the max-zoom cache (screen space
      // here — the shake translate/rotate above still applies, the camera
      // scale below does not). At lower zooms the source rect widens to
      // cover the wider view instead of rescaling the cache per frame.
      ensureBgZoom();
      const srcW = Math.min(bgZoomCanvas.width, (W + 8) * CAM_MAX_ZOOM / zoom);
      const srcH = Math.min(bgZoomCanvas.height, (H + 8) * CAM_MAX_ZOOM / zoom);
      const srcX = Math.max(0, Math.min(bgZoomCanvas.width - srcW, focus.x * CAM_MAX_ZOOM - srcW / 2));
      const srcY = Math.max(0, Math.min(bgZoomCanvas.height - srcH, focus.y * CAM_MAX_ZOOM - srcH / 2));
      ctx.drawImage(bgZoomCanvas, srcX, srcY, srcW, srcH, -4, -4, W + 8, H + 8);
      // World-space drawing under the camera; HUD stays in screen space.
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-focus.x, -focus.y);
      drawPitch(time);
      drawCrowd(time, state.crowdExcite);
      drawGoalBack(state, time, ui);
      const controlled = state.players[state.controlledIndex];
      // An owned ball draws AFTER every player, on top of the carrier's feet.
      const ballOwned = state.ball.owner != null;
      const sorted = [...state.players].sort((a, b) => depthOf(a.x, a.y) - depthOf(b.x, b.y));
      const ballDepth = depthOf(state.ball.x, state.ball.y);
      let ballDrawn = false;
      for (const p of sorted) {
        if (!ballOwned && !ballDrawn && ballDepth < depthOf(p.x, p.y)) {
          drawBall(state.ball, time, ui.flowShot, ui.flowReady ? ui.charge : 0);
          ballDrawn = true;
        }
        drawPlayer(p, screen === SCREEN_PLAY && p === controlled, time, state, ui);
      }
      if (!ballDrawn) drawBall(state.ball, time, ui.flowShot, ui.flowReady ? ui.charge : 0);
      drawGoalFront();
      ctx.restore();
      // Pass-target indicator (V5, follow-cam orientation aid): when the
      // controlled player has the ball, show where X will send it — a small
      // chevron above the receiver when on-screen, an edge arrow pointing
      // toward them when off-screen. Screen space, after the camera restore.
      if (screen === SCREEN_PLAY && ui.passTarget && !ui.charge) {
        const tp = toScreen(ui.passTarget.x, ui.passTarget.y);
        const M = 46;
        const onScreen = tp.x > M && tp.x < W - M && tp.y > M + 60 && tp.y < H - M;
        ctx.fillStyle = 'rgba(34,211,238,0.95)';
        if (onScreen) {
          // Clear above the head: the head top sits ~(40 + 28*zoom) px
          // above the feet, so the chevron tip scales with the zoom
          // (88 px at 1.7x, 68 px at 1.0x) instead of floating far above
          // the player at full-pitch zoom.
          const tipY = tp.y - (40 + 28 * zoom);
          const baseY = tp.y - (58 + 28 * zoom);
          ctx.beginPath();
          ctx.moveTo(tp.x, tipY);
          ctx.lineTo(tp.x - 11, baseY);
          ctx.lineTo(tp.x + 11, baseY);
          ctx.closePath();
          ctx.fill();
        } else {
          const cx = Math.max(M, Math.min(W - M, tp.x));
          const cy = Math.max(M + 60, Math.min(H - M, tp.y));
          const ang = Math.atan2(tp.y - cy, tp.x - cx);
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.moveTo(12, 0);
          ctx.lineTo(-8, -9);
          ctx.lineTo(-8, 9);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
      // Shot power bar under the controlled player's feet while charging.
      if (screen === SCREEN_PLAY && ui.charge > 0 && controlled) {
        const cGround = toScreen(controlled.x, controlled.y);
        const barW = 64;
        const barX = cGround.x - barW / 2;
        const barY = cGround.y + 52;
        ctx.fillStyle = 'rgba(10,18,30,0.8)';
        roundRect(ctx, barX - 2, barY - 2, barW + 4, 10, 5);
        ctx.fill();
        const powerColor = ui.flowReady ? '#f2c94c' : ui.charge > 0.75 ? '#f87171' : ui.charge > 0.4 ? '#f2c94c' : '#4ade80';
        ctx.fillStyle = powerColor;
        roundRect(ctx, barX, barY, Math.max(0, barW * ui.charge), 6, 3);
        ctx.fill();
        if (ui.flowReady) {
          // Below the bar: clear of the "YOU" tag, the stamina bar and the
          // carrier's body.
          ctx.font = `800 12px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#f2c94c';
          ctx.fillText('FLOW SHOT!', cGround.x, barY + 20);
        }
      }
      // V5.1: no match scoreboard on the title screen — the attract match
      // behind the menu leaked a live 0-0 score and a running clock above
      // the KICKOFF! logo, which reads as a bug on a title screen.
      if (screen !== SCREEN_TITLE) drawScoreboard(state, ui, screen);
      if (screen === SCREEN_PLAY) drawHint(state);
      // V6: the Flow Shot release gets a big event title — the signature
      // moment reads as an event, not a label. Only while a real Flow Shot
      // is flying (ui.flowShot is the ball's live flag, never staged).
      if (screen === SCREEN_PLAY && ui.flowShot && state.ball.owner == null) {
        ctx.save();
        ctx.globalAlpha = ui && ui.reduceShake ? 0.95 : 0.92 + Math.sin(time * 10) * 0.08;
        ctx.font = `900 44px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 8;
        ctx.strokeStyle = 'rgba(10,18,30,0.9)';
        ctx.strokeText('FLOW SHOT!', W / 2, 168);
        ctx.fillStyle = PALETTE.gold;
        ctx.fillText('FLOW SHOT!', W / 2, 168);
        ctx.restore();
      }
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
