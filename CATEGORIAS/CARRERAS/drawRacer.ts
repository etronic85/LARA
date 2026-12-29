import { VFX2D, VFX_PALETTE } from '../../src/vfx';
import { projectPoint, type CameraProjection } from './camera';
import { IR_SENSOR_SPREAD_CM } from './pidController';
import type { RacerState } from './racingPhysics';
import {
  RACER_LENGTH_CM,
  RACER_WIDTH_CM,
  isPointOnWhiteLine,
  type TrackData,
} from './track';

interface DriftMark {
  x: number;
  y: number;
  z: number;
  angle: number;
  age: number;
  life: number;
  active: boolean;
}

export class RacerVFX2D {
  private readonly vfx = new VFX2D(48, 8);
  private readonly marks: DriftMark[] = [];
  private markIdx = 0;

  constructor() {
    for (let i = 0; i < 64; i++) {
      this.marks.push({ x: 0, y: 0, z: 0, angle: 0, age: 0, life: 1.2, active: false });
    }
  }

  emitSmoke(x: number, y: number, z: number, vx: number, vy: number, bright: boolean): void {
    this.vfx.spawnParticle(
      x,
      y,
      vx,
      vy,
      4,
      bright ? '#f8fafc' : '#cbd5e1',
      0.36 + Math.random() * 0.14,
      z,
    );
  }

  emitDrift(x: number, y: number, z: number, angle: number): void {
    const m = this.marks[this.markIdx];
    this.markIdx = (this.markIdx + 1) % this.marks.length;
    m.x = x;
    m.y = y;
    m.z = z;
    m.angle = angle;
    m.age = 0;
    m.life = 1.25;
    m.active = true;
    this.emitSmoke(x, y, z, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, false);
  }

  emitComic(word: string, x: number, y: number, z: number): void {
    this.vfx.spawnComic(word, x, y, 0.62, z);
  }

  reset(): void {
    this.vfx.clear();
    for (const m of this.marks) m.active = false;
  }

  update(dtSec: number): void {
    this.vfx.update(dtSec);
    for (const m of this.marks) {
      if (!m.active) continue;
      m.age += dtSec;
      if (m.age >= m.life) m.active = false;
    }
  }

  draw(ctx: CanvasRenderingContext2D, proj: CameraProjection): void {
    ctx.imageSmoothingEnabled = false;

    // Marcas de derrape tenues
    for (const m of this.marks) {
      if (!m.active) continue;
      const t = m.age / m.life;
      const p = projectPoint(proj, m.x, m.y, m.z);
      ctx.save();
      ctx.globalAlpha = 0.45 * (1 - t);
      ctx.translate(p.sx, p.sy);
      ctx.rotate(m.angle);
      ctx.fillStyle = '#525c6e';
      ctx.fillRect(-4, -2, 8, 4);
      ctx.restore();
    }

    // Nubecitas pixeladas de humo
    for (const p of this.vfx.particles) {
      if (!p.active) continue;
      const t = p.age / p.life;
      const pt = projectPoint(proj, p.x, p.y, p.z + t * 5);
      const sz = Math.round((4 + t * 7) * Math.max(0.85, proj.scaleX * 0.9));
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = p.color;
      ctx.fillRect(pt.sx - sz / 2, pt.sy - sz / 2, sz, sz);
      ctx.restore();
    }

    // Onomatopeyas cómic (OOPS!, BONK!, ZOOM!, POW!)
    for (const c of this.vfx.popups) {
      if (!c.active) continue;
      const t = c.age / c.life;
      const pt = projectPoint(proj, c.x, c.y, c.z + 12 + t * 14);
      const pop = t < 0.25 ? 0.6 + (t / 0.25) * 0.6 : 1.2 - (t - 0.25) * 0.25;
      ctx.save();
      ctx.globalAlpha = t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.4);
      ctx.translate(pt.sx, pt.sy);
      ctx.scale(pop, pop);

      // Estrella cómic simple pixelada
      ctx.fillStyle = VFX_PALETTE.comicOuter;
      ctx.fillRect(-34, -15, 68, 30);
      ctx.fillStyle = VFX_PALETTE.comicMid;
      ctx.fillRect(-29, -11, 58, 22);
      ctx.strokeStyle = VFX_PALETTE.comicOutline;
      ctx.lineWidth = 3;
      ctx.strokeRect(-34, -15, 68, 30);

      ctx.font = 'bold 11px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0d0d10';
      ctx.strokeText(c.word, 0, 1);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(c.word, 0, 1);
      ctx.restore();
    }
  }
}

export function drawRacer(
  ctx: CanvasRenderingContext2D,
  racer: RacerState,
  proj: CameraProjection,
  timeSec: number,
  bodyColor = '#a1122f',
  track?: TrackData,
  pidSensors?: ReadonlyArray<{ weight: number; active: boolean }>,
): void {
  const pos = projectPoint(proj, racer.x, racer.y, racer.z);
  const scale = Math.max(0.8, proj.scaleX);
  const len = Math.round(RACER_LENGTH_CM * scale);
  const wid = Math.round(RACER_WIDTH_CM * scale);

  // Dimensiones de la silueta en "T" alargada (velocista real LARA)
  const rearLen = Math.round(len * 0.44);
  const rearX = -Math.round(len * 0.5);
  const rearW = Math.round(wid * 0.88);
  const neckLen = Math.round(len * 0.44);
  const neckW = Math.max(4, Math.round(wid * 0.24));
  const barLen = Math.max(5, Math.round(len * 0.14));
  const barW = Math.round(wid * 1.18);
  const barX = rearX + rearLen + neckLen;

  const drawSilhouette = (fill: string, stroke?: string): void => {
    ctx.fillStyle = fill;
    // Bloque trasero ancho (batería/electrónica/turbina)
    ctx.fillRect(rearX, -rearW / 2, rearLen, rearW);
    // Cuello central angosto y recto
    ctx.fillRect(rearX + rearLen - 1, -neckW / 2, neckLen + 2, neckW);
    // Barra transversal delantera de sensores IR (la "T")
    ctx.fillRect(barX, -barW / 2, barLen, barW);

    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      ctx.strokeRect(rearX, -rearW / 2, rearLen, rearW);
      ctx.strokeRect(rearX + rearLen, -neckW / 2, neckLen, neckW);
      ctx.strokeRect(barX, -barW / 2, barLen, barW);
    }
  };

  // Sombra en la pista (vista TOP plana)
  ctx.save();
  ctx.translate(pos.sx + 3, pos.sy + 4);
  ctx.rotate(racer.angle);
  drawSilhouette('rgba(0, 0, 0, 0.38)');
  ctx.restore();

  ctx.save();
  ctx.translate(pos.sx + Math.round(racer.vibrationX), pos.sy + Math.round(racer.vibrationY));
  ctx.rotate(racer.angle);

  // Chorro de turbina cuando Turbo [C] está activo (alineado atrás del bloque trasero)
  if (racer.turboActive) {
    const flameLen = Math.round(10 + Math.abs(Math.sin(timeSec * 36)) * 12);
    ctx.fillStyle = '#ff7b1c';
    ctx.fillRect(rearX - flameLen, -Math.round(rearW * 0.28), flameLen, Math.round(rearW * 0.56));
    ctx.fillStyle = '#38e8ff';
    ctx.fillRect(
      rearX - Math.round(flameLen * 0.6),
      -Math.round(rearW * 0.16),
      Math.round(flameLen * 0.6),
      Math.round(rearW * 0.32),
    );
  }

  // Dos ruedas rectangulares negras a los costados del bloque trasero
  const wheelL = Math.max(8, Math.round(rearLen * 0.72));
  const wheelW = Math.max(5, Math.round(wid * 0.22));
  const wheelX = rearX + Math.round((rearLen - wheelL) * 0.5);
  const treadShift = Math.sin(racer.wheelAngle) > 0 ? 1 : -1;
  ctx.fillStyle = '#0d0f14';
  ctx.fillRect(wheelX, -rearW / 2 - wheelW, wheelL, wheelW);
  ctx.fillRect(wheelX, rearW / 2, wheelL, wheelW);
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(wheelX, -rearW / 2 - wheelW, wheelL, wheelW);
  ctx.strokeRect(wheelX, rearW / 2, wheelL, wheelW);
  ctx.fillStyle = '#475569';
  ctx.fillRect(wheelX + Math.round(wheelL * 0.4) + treadShift, -rearW / 2 - wheelW + 1, 2, wheelW - 2);
  ctx.fillRect(wheelX + Math.round(wheelL * 0.4) + treadShift, rearW / 2 + 1, 2, wheelW - 2);

  // Silueta en "T" del seguidor velocista (color equipo + contorno pixel art nítido)
  const mainFill = racer.isWarning && Math.sin(timeSec * 28) > 0 ? '#facc15' : bodyColor;
  drawSilhouette(mainFill, '#0b0d12');

  // Turbina trasera compacta
  const turbW = Math.max(4, Math.round(rearLen * 0.28));
  const turbH = Math.round(rearW * 0.5);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(rearX + 2, -Math.round(turbH / 2), turbW, turbH);

  // Barra delantera de sensores infrarrojos (blanca)
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(barX + 1, -barW / 2 + 1, Math.max(4, barLen - 2), barW - 2);

  const sensorLocalX = barX + barLen * 0.5;

  if (pidSensors && pidSensors.length > 0) {
    // Sensores IR reales en modo PID dentro del mismo sistema local (translate + rotate) de la barra
    const radius = Math.max(1.8, Math.min(3.2, scale * 0.54));
    const halfSpreadPx = IR_SENSOR_SPREAD_CM * 0.5 * scale;
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = '#0b0d12';
    for (const s of pidSensors) {
      const sy = s.weight * halfSpreadPx;
      ctx.beginPath();
      ctx.arc(sensorLocalX, sy, radius, 0, Math.PI * 2);
      ctx.fillStyle = s.active ? '#22c55e' : '#ef4444';
      ctx.fill();
      ctx.stroke();
    }
  } else {
    const dotSz = Math.max(4, Math.min(7, Math.round(barLen * 0.56)));
    const cosA = Math.cos(racer.angle);
    const sinA = Math.sin(racer.angle);

    for (let i = -2; i <= 2; i++) {
      const sy = Math.round((i / 2.4) * (barW / 2 - Math.max(2, dotSz * 0.7)));
      const localXCm = sensorLocalX / scale;
      const localYCm = sy / scale;
      const wx = racer.x + localXCm * cosA - localYCm * sinA;
      const wy = racer.y + localXCm * sinA + localYCm * cosA;
      const onLine = track ? isPointOnWhiteLine(track, wx, wy) : false;

      const dx = Math.round(sensorLocalX - dotSz / 2);
      const dy = Math.round(sy - dotSz / 2);

      if (onLine) {
        // Halo sutil de luz verde pixel art
        ctx.fillStyle = 'rgba(34, 255, 102, 0.48)';
        ctx.fillRect(dx - 2, dy - 2, dotSz + 4, dotSz + 4);
        // Borde oscuro nítido + LED verde brillante
        ctx.fillStyle = '#064e3b';
        ctx.fillRect(dx - 1, dy - 1, dotSz + 2, dotSz + 2);
        ctx.fillStyle = '#22ff66';
        ctx.fillRect(dx, dy, dotSz, dotSz);
        // Punto de brillo central
        ctx.fillStyle = '#eafff0';
        ctx.fillRect(dx + Math.floor(dotSz / 2) - 1, dy + Math.floor(dotSz / 2) - 1, 2, 2);
      } else {
        // Sensor apagado (oscuro)
        ctx.fillStyle = '#0b0d12';
        ctx.fillRect(dx - 1, dy - 1, dotSz + 2, dotSz + 2);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(dx, dy, dotSz, dotSz);
      }
    }
  }

  // LED de largada visible sobre el bloque trasero (se enciende al arrancar)
  const ledSz = Math.max(5, Math.round(wid * 0.16));
  const ledX = rearX + Math.round(rearLen * 0.52);
  ctx.fillStyle = racer.startLedOn ? '#22c55e' : '#334155';
  ctx.fillRect(ledX, -Math.round(ledSz / 2), ledSz, ledSz);
  ctx.strokeStyle = '#0b0d12';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(ledX, -Math.round(ledSz / 2), ledSz, ledSz);

  ctx.restore();
}

export interface PidTrailSample {
  x: number;
  y: number;
  color: string;
  age: number;
  life: number;
}

/**
 * Dibuja un rastro sutil con fade-out detrás del robot en modo PID:
 * verde (estable), amarillo (corrección alta), rojo (perdió línea / fuera de pista).
 */
export function drawPidTrail(
  ctx: CanvasRenderingContext2D,
  trail: ReadonlyArray<PidTrailSample>,
  proj: CameraProjection,
): void {
  if (trail.length === 0) return;
  const r = Math.max(2.2, Math.min(4.0, proj.scaleX * 0.65));
  ctx.save();
  for (const pt of trail) {
    const alpha = Math.max(0, 1 - pt.age / pt.life) * 0.75;
    if (alpha <= 0.02) continue;
    const screen = projectPoint(proj, pt.x, pt.y, 0);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(screen.sx, screen.sy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Dibuja los puntos de muestreo reales de la barra de sensores IR en modo PID
 * como círculos centrados exactamente sobre el eje de la barra blanca del robot.
 * Verde brillante = sobre línea (1), rojo = fuera de línea (0).
 */
export function drawIrSensors(
  ctx: CanvasRenderingContext2D,
  sensors: ReadonlyArray<{ x: number; y: number; active: boolean }>,
  proj: CameraProjection,
): void {
  if (sensors.length === 0) return;
  const radius = Math.max(2.4, Math.min(4.2, proj.scaleX * 0.72));
  ctx.save();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#0b0d12';
  for (const s of sensors) {
    const pt = projectPoint(proj, s.x, s.y, 0);
    ctx.beginPath();
    ctx.arc(pt.sx, pt.sy, radius, 0, Math.PI * 2);
    ctx.fillStyle = s.active ? '#22c55e' : '#ef4444';
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
