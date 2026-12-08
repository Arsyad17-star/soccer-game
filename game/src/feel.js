// Game feel: trauma-based screen shake, hit-stop, particles and number pops.
// This layer never moves a body or stalls the simulation — shake moves the
// camera only, and hit-stop scales time while the newest stop owns the restore.

/** Ease-out-back: overshoots past 1, then settles (banner pops). */
export function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

export function createFeel(random) {
  let trauma = 0;
  let time = 0;
  let timeScale = 1;
  let hitStopId = 0;
  let hitStopUntil = 0;
  const particles = [];
  const pops = [];

  return {
    /** Add camera trauma (0..1); hits add, they never reset it. */
    addTrauma(amount) {
      trauma = Math.min(1, trauma + amount);
    },
    /** Freeze the action briefly; only the newest stop restores time. */
    hitStop(durationSeconds, slow = 0.05) {
      hitStopId += 1;
      const id = hitStopId;
      timeScale = slow;
      hitStopUntil = performance.now() / 1000 + durationSeconds;
      const restore = () => {
        if (id === hitStopId && performance.now() / 1000 >= hitStopUntil) timeScale = 1;
        else if (id === hitStopId) requestAnimationFrame(restore);
      };
      requestAnimationFrame(restore);
    },
    get timeScale() {
      return timeScale;
    },
    /** Camera offset for this frame (real time, so shake decays through hit-stop). */
    shakeOffset(realDt) {
      time += realDt * 30;
      if (trauma <= 0) return { x: 0, y: 0, roll: 0 };
      trauma = Math.max(0, trauma - 1.4 * realDt);
      const shake = trauma * trauma;
      return {
        x: 13 * shake * Math.sin(time * 1.7),
        y: 9 * shake * Math.sin(time * 2.3),
        roll: 0.045 * shake * Math.sin(time * 1.1),
      };
    },
    /** A burst of small pieces: confetti, grass, sparks. */
    burst(x, y, count, options = {}) {
      const colors = options.colors || ['#f2c94c', '#ffffff', '#4ade80', '#f472b6'];
      const speed = options.speed || 260;
      for (let i = 0; i < count; i += 1) {
        const angle = random.next() * Math.PI * 2;
        const v = speed * (0.35 + random.next() * 0.85);
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * v,
          vy: Math.sin(angle) * v - (options.up || 0),
          life: 0,
          maxLife: 0.5 + random.next() * (options.life || 0.7),
          size: 3 + random.next() * 4,
          color: colors[Math.floor(random.next() * colors.length)],
          gravity: options.gravity ?? 500,
          spin: random.next() * Math.PI * 2,
          spinSpeed: (random.next() - 0.5) * 12,
          shape: options.shape || 'rect',
        });
      }
    },
    /** Floating text: "+1", "SAVED!", "GOAL!". */
    pop(x, y, text, color = '#ffffff', size = 30) {
      pops.push({ x, y, text, color, size, life: 0, maxLife: 1.1 });
    },
    update(dt) {
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          particles.splice(i, 1);
          continue;
        }
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 1 - 1.6 * dt;
        p.spin += p.spinSpeed * dt;
      }
      for (let i = pops.length - 1; i >= 0; i -= 1) {
        const p = pops[i];
        p.life += dt;
        p.y -= 42 * dt;
        if (p.life >= p.maxLife) pops.splice(i, 1);
      }
    },
    drawParticles(ctx) {
      for (const p of particles) {
        const alpha = 1 - p.life / p.maxLife;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spin);
        ctx.fillStyle = p.color;
        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        }
        ctx.restore();
      }
    },
    drawPops(ctx) {
      for (const p of pops) {
        const t = p.life / p.maxLife;
        const alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        const scale = easeOutBack(Math.min(1, t * 4));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.scale(scale, scale);
        ctx.font = `800 ${p.size}px ${'system-ui, sans-serif'}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 5;
        ctx.strokeStyle = 'rgba(10,18,30,0.85)';
        ctx.strokeText(p.text, 0, 0);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, 0, 0);
        ctx.restore();
      }
    },
  };
}
