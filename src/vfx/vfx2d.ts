import { VFX_PALETTE } from './palette';

export interface Particle2D {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  age: number;
  life: number;
  active: boolean;
}

export interface ComicPopup2D {
  word: string;
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  active: boolean;
}

export interface ComicPopupStyle2D {
  offsetY?: number;
  riseY?: number;
  scale?: number;
  outerHalfW?: number;
  outerHalfH?: number;
  innerHalfW?: number;
  innerHalfH?: number;
  lineWidth?: number;
  font?: string;
  roundCoords?: boolean;
}

const DEFAULT_CONFETTI_COLORS = ['#ffe600', '#22c55e', '#38bdf8', '#f43f5e', '#ffffff'];

/**
 * Sistema ligero de efectos 2D con object pooling (partículas pixel + carteles cómic).
 * Sin dependencias externas; reutilizable en todos los simuladores Canvas 2D.
 */
export class VFX2D {
  readonly particles: Particle2D[] = [];
  readonly popups: ComicPopup2D[] = [];
  private particleIdx = 0;
  private popupIdx = 0;

  constructor(maxParticles = 84, maxPopups = 8) {
    for (let i = 0; i < maxParticles; i++) {
      this.particles.push({
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        size: 2,
        color: '#f8fafc',
        age: 0,
        life: 0.4,
        active: false,
      });
    }
    for (let i = 0; i < maxPopups; i++) {
      this.popups.push({
        word: 'POW!',
        x: 0,
        y: 0,
        z: 0,
        age: 0,
        life: 0.5,
        active: false,
      });
    }
  }

  spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: string,
    life: number,
    z = 0,
  ): void {
    if (this.particles.length === 0) return;
    const p = this.particles[this.particleIdx];
    this.particleIdx = (this.particleIdx + 1) % this.particles.length;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.size = size;
    p.color = color;
    p.age = 0;
    p.life = life;
    p.active = true;
  }

  spawnComic(word: string, x: number, y: number, life = 0.5, z = 0): void {
    if (this.popups.length === 0) return;
    const slot = this.popups.find((c) => !c.active) ?? this.popups[this.popupIdx];
    this.popupIdx = (this.popupIdx + 1) % this.popups.length;
    slot.word = word;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.age = 0;
    slot.life = life;
    slot.active = true;
  }

  spawnSparks(
    x: number,
    y: number,
    count: number,
    minSpeed: number,
    maxSpeed: number,
    size: number,
    color = '#ffe600',
    life = 0.28,
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      this.spawnParticle(x, y, Math.cos(a) * spd, Math.sin(a) * spd, size, color, life);
    }
  }

  spawnConfetti(
    x: number,
    y: number,
    count = 36,
    minSpeed = 14,
    maxSpeed = 48,
    size = 1.8,
    minLife = 1.15,
    maxLife = 1.15,
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      const life = minLife + Math.random() * (maxLife - minLife);
      this.spawnParticle(
        x,
        y,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        size,
        DEFAULT_CONFETTI_COLORS[i % DEFAULT_CONFETTI_COLORS.length],
        life,
      );
    }
  }

  clear(): void {
    for (const p of this.particles) p.active = false;
    for (const c of this.popups) c.active = false;
  }

  update(dtSec: number): void {
    for (const p of this.particles) {
      if (!p.active) continue;
      p.age += dtSec;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
    }
    for (const c of this.popups) {
      if (!c.active) continue;
      c.age += dtSec;
      if (c.age >= c.life) c.active = false;
    }
  }

  drawParticles(ctx: CanvasRenderingContext2D, roundCoords = false): void {
    for (const p of this.particles) {
      if (!p.active) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      ctx.fillStyle = p.color;
      const px = roundCoords ? Math.round(p.x - p.size / 2) : p.x - p.size / 2;
      const py = roundCoords ? Math.round(p.y - p.size / 2) : p.y - p.size / 2;
      ctx.fillRect(px, py, p.size, p.size);
      ctx.restore();
    }
  }

  drawComicPopups(ctx: CanvasRenderingContext2D, style: ComicPopupStyle2D = {}): void {
    const {
      offsetY = 4,
      riseY = 6,
      scale = 1,
      outerHalfW = 38,
      outerHalfH = 16,
      innerHalfW = 32,
      innerHalfH = 11,
      lineWidth = 3,
      font = 'bold 12px "Press Start 2P", monospace',
      roundCoords = false,
    } = style;

    for (const c of this.popups) {
      if (!c.active) continue;
      const t = c.age / c.life;
      ctx.save();
      ctx.globalAlpha = t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.4);
      const tx = roundCoords ? Math.round(c.x) : c.x;
      const ty = roundCoords ? Math.round(c.y - offsetY - t * riseY) : c.y - offsetY - t * riseY;
      ctx.translate(tx, ty);
      if (scale !== 1) ctx.scale(scale, scale);
      ctx.fillStyle = VFX_PALETTE.comicOuter;
      ctx.fillRect(-outerHalfW, -outerHalfH, outerHalfW * 2, outerHalfH * 2);
      ctx.fillStyle = VFX_PALETTE.comicMid;
      ctx.fillRect(-innerHalfW, -innerHalfH, innerHalfW * 2, innerHalfH * 2);
      ctx.strokeStyle = VFX_PALETTE.comicOutline;
      ctx.lineWidth = lineWidth;
      ctx.strokeRect(-outerHalfW, -outerHalfH, outerHalfW * 2, outerHalfH * 2);
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#101828';
      ctx.fillText(c.word, 0, 1);
      ctx.restore();
    }
  }
}
