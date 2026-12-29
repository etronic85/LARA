import * as THREE from 'three';
import { VFX_PALETTE } from './palette';

const IMPACT_WORDS = ['POW!', 'BONK!', 'CLANG!', 'BAM!'] as const;
const EFFECT_DURATION_SEC = 0.48;
const PAIR_COOLDOWN_MS = 400;
const MIN_ROBOT_IMPACT_SPEED = 2.6;
const MIN_WALL_IMPACT_SPEED = 6.2;
const POOL_SIZE = 10;

interface ActiveImpact {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  ageSec: number;
  baseScale: number;
  active: boolean;
}

function createComicStarTexture(word: string): THREE.CanvasTexture {
  const w = 160;
  const h = 112;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;

    const drawStar = (
      outerRx: number,
      outerRy: number,
      innerRx: number,
      innerRy: number,
      points: number,
      fill: string,
      stroke?: string,
      strokeW = 0,
    ): void => {
      ctx.beginPath();
      for (let i = 0; i < points * 2; i++) {
        const angle = (i * Math.PI) / points - Math.PI / 2;
        const isOuter = i % 2 === 0;
        const rx = isOuter ? outerRx : innerRx;
        const ry = isOuter ? outerRy : innerRy;
        const px = Math.round(cx + Math.cos(angle) * rx);
        const py = Math.round(cy + Math.sin(angle) * ry);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke && strokeW > 0) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = strokeW;
        ctx.stroke();
      }
    };

    drawStar(72, 48, 42, 26, 9, VFX_PALETTE.comicOuter, VFX_PALETTE.comicOutline, 6);
    drawStar(58, 38, 34, 21, 9, VFX_PALETTE.comicMid);
    drawStar(36, 22, 22, 12, 7, VFX_PALETTE.comicInner);

    ctx.font = '900 26px "Press Start 2P", "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    ctx.strokeStyle = VFX_PALETTE.comicOutline;
    ctx.strokeText(word, cx, cy + 2);
    ctx.fillStyle = VFX_PALETTE.comicMid;
    ctx.fillText(word, cx, cy + 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pool reutilizable de efectos cómic/pixel art para impactos (POW!/BONK!/CLANG!/BAM!).
 * Completamente desacoplado de las reglas de fútbol.
 */
export class ImpactEffects3D {
  private readonly textures: THREE.CanvasTexture[];
  private readonly pool: ActiveImpact[] = [];
  private readonly pairCooldowns = new Map<string, number>();

  constructor(scene: THREE.Scene) {
    this.textures = IMPACT_WORDS.map((word) => createComicStarTexture(word));

    for (let i = 0; i < POOL_SIZE; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.textures[0],
        transparent: true,
        opacity: 0,
        depthTest: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 25;
      scene.add(sprite);
      this.pool.push({
        sprite,
        material,
        ageSec: 0,
        baseScale: 1.0,
        active: false,
      });
    }
  }

  private normalizePairKey(pairKey: string): string {
    return pairKey.split('|').sort().join('|');
  }

  spawnImpact(
    pairKey: string,
    worldX: number,
    worldZ: number,
    relSpeed: number,
    isWallImpact: boolean,
  ): void {
    const threshold = isWallImpact ? MIN_WALL_IMPACT_SPEED : MIN_ROBOT_IMPACT_SPEED;
    if (!Number.isFinite(relSpeed) || relSpeed < threshold) return;

    const nowMs = performance.now();
    const key = this.normalizePairKey(pairKey);
    const lastMs = this.pairCooldowns.get(key) ?? -Infinity;
    if (nowMs - lastMs < PAIR_COOLDOWN_MS) return;
    this.pairCooldowns.set(key, nowMs);

    const slot = this.pool.find((item) => !item.active) ?? this.pool[0];
    const tex = this.textures[Math.floor(Math.random() * this.textures.length)];
    slot.material.map = tex;
    slot.material.opacity = 1;
    slot.material.rotation = (Math.random() - 0.5) * 0.28;
    slot.material.needsUpdate = true;

    slot.ageSec = 0;
    slot.baseScale = isWallImpact ? 0.92 : 1.15;
    slot.sprite.position.set(worldX, 0.72, worldZ);
    slot.sprite.scale.set(0.35, 0.24, 1);
    slot.sprite.visible = true;
    slot.active = true;
  }

  update(dtSec: number): void {
    for (const item of this.pool) {
      if (!item.active) continue;
      item.ageSec += dtSec;
      const t = item.ageSec / EFFECT_DURATION_SEC;

      if (t >= 1) {
        item.active = false;
        item.sprite.visible = false;
        item.material.opacity = 0;
        continue;
      }

      const pop =
        t < 0.25
          ? 0.45 + (t / 0.25) * 0.78
          : 1.23 - ((t - 0.25) / 0.75) * 0.18;
      const scale = item.baseScale * pop;
      item.sprite.scale.set(scale * 1.35, scale * 0.95, 1);
      item.sprite.position.y = 0.68 + t * 0.42;
      item.material.opacity = t < 0.55 ? 1 : Math.max(0, 1 - (t - 0.55) / 0.45);
    }
  }

  dispose(): void {
    for (const item of this.pool) {
      item.sprite.removeFromParent();
      item.material.dispose();
    }
    this.pool.length = 0;
    for (const tex of this.textures) {
      tex.dispose();
    }
    this.pairCooldowns.clear();
  }
}
