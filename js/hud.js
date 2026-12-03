// Canvas HUD: health bars, round timer, win counts and the big center banners.
KF.Hud = class Hud {
  constructor() {
    this.trail = [0, 0]; // red "recent damage" segment that drains behind each bar
  }

  reset(fighters) {
    this.trail = fighters.map((f) => f.health);
  }

  update(fighters) {
    fighters.forEach((f, i) => {
      this.trail[i] = this.trail[i] > f.health ? Math.max(f.health, this.trail[i] - 0.5) : f.health;
    });
  }

  draw(ctx, game) {
    const W = KF.CONFIG.width;
    const font = KF.CONFIG.uiFont;
    const barW = 370;
    const barH = 22;
    const top = 22;
    const gap = 52; // from screen center to the inner end of each bar

    game.fighters.forEach((f, i) => {
      const isLeft = i === 0;
      const x = isLeft ? W / 2 - gap - barW : W / 2 + gap;
      const max = f.def.maxHealth;
      this.drawBar(ctx, x, top, barW, barH, f.health / max, this.trail[i] / max, isLeft);

      // Dark outlines keep the labels readable over the bright sunset sky.
      ctx.textBaseline = 'top';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(10, 8, 20, 0.85)';
      const label = `${game.mode === 1 && i === 1 ? 'CPU' : `P${i + 1}`} ${f.def.name}`;
      ctx.fillStyle = '#fff';
      ctx.font = `18px ${font}`;
      ctx.textAlign = isLeft ? 'left' : 'right';
      ctx.strokeText(label, isLeft ? x : x + barW, top + barH + 8);
      ctx.fillText(label, isLeft ? x : x + barW, top + barH + 8);

      // In a match: one pip per round needed, filled as rounds are won.
      // (A lone round has no pips and shows the running count instead.)
      if (game.roundsToWin > 1) {
        for (let k = 0; k < game.roundsToWin; k++) {
          const px = isLeft ? x + barW - 9 - k * 22 : x + 9 + k * 22;
          ctx.beginPath();
          ctx.arc(px, top + barH + 17, 7, 0, Math.PI * 2);
          ctx.fillStyle = k < game.rounds[i] ? '#ffd23f' : 'rgba(10, 8, 20, 0.55)';
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
      } else if (game.wins[i] > 0) {
        ctx.font = `14px ${font}`;
        ctx.fillStyle = '#ffd23f';
        ctx.textAlign = isLeft ? 'right' : 'left';
        ctx.strokeText(`WINS ${game.wins[i]}`, isLeft ? x + barW : x, top + barH + 10);
        ctx.fillText(`WINS ${game.wins[i]}`, isLeft ? x + barW : x, top + barH + 10);
      }
    });

    // Timer
    const seconds = Math.ceil(game.timeFrames / KF.CONFIG.tickRate);
    ctx.fillStyle = '#111';
    ctx.fillRect(W / 2 - 38, 12, 76, 54);
    ctx.strokeStyle = '#ffd23f';
    ctx.lineWidth = 2;
    ctx.strokeRect(W / 2 - 38, 12, 76, 54);
    ctx.fillStyle = seconds <= 10 ? '#ff5a4f' : '#fff';
    ctx.font = `38px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(seconds), W / 2, 41);
  }

  // Remaining health is anchored at the outer edge, so bars empty toward the timer.
  drawBar(ctx, x, y, w, h, pct, trailPct, anchorLeft) {
    const fill = (p, style) => {
      const fw = w * p;
      ctx.fillStyle = style;
      ctx.fillRect(anchorLeft ? x : x + w - fw, y, fw, h);
    };

    ctx.fillStyle = '#111';
    ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    ctx.fillStyle = '#3a0d0d';
    ctx.fillRect(x, y, w, h);
    fill(trailPct, '#e23b3b');

    const g = ctx.createLinearGradient(0, y, 0, y + h);
    if (pct < 0.3) {
      g.addColorStop(0, '#ffb067');
      g.addColorStop(1, '#e2461b');
    } else {
      g.addColorStop(0, '#fff07a');
      g.addColorStop(1, '#f2b705');
    }
    fill(pct, g);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.fillRect(x, y, w, h * 0.35);
  }

  // Big centered text that pops in over its first few ticks.
  drawBanner(ctx, text, age) {
    const { width: W, height: H, uiFont } = KF.CONFIG;
    const pop = Math.min(1, age / 8);
    const scale = 1.6 - 0.6 * pop;
    ctx.save();
    ctx.translate(W / 2, H * 0.42);
    ctx.scale(scale, scale);
    ctx.globalAlpha = pop;
    ctx.font = `italic 88px ${uiFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#000';
    ctx.strokeText(text, 0, 0);
    ctx.fillStyle = '#ffd23f';
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }
};
