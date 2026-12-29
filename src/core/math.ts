/**
 * Utilidades matemáticas y vectoriales 2D puras (sin DOM ni dependencias externas).
 * Reutilizable en otros simuladores robóticos (Sumo, Seguidor de Línea, Laberinto).
 */

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function vecLength(x: number, y: number): number {
  return Math.hypot(x, y);
}

export function vecDistance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function vecNormalize(x: number, y: number): { x: number; y: number } {
  const len = Math.hypot(x, y);
  if (len <= 1e-8) return { x: 0, y: 0 };
  return { x: x / len, y: y / len };
}

/** Factor exponencial suave independiente del framerate (camera follow / damping). */
export function smoothFactor(rate: number, dtSec: number): number {
  return 1 - Math.exp(-rate * clamp(dtSec, 0, 0.05));
}

export function smoothFollow2D(
  curX: number,
  curY: number,
  targetX: number,
  targetY: number,
  rate: number,
  dtSec: number,
): { x: number; y: number } {
  const t = smoothFactor(rate, dtSec);
  return {
    x: curX + (targetX - curX) * t,
    y: curY + (targetY - curY) * t,
  };
}

/** Punto más cercano sobre un segmento 2D (p. ej. colisión círculo vs pared). */
export function closestPointOnSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): { x: number; y: number } {
  const sx = x2 - x1;
  const sy = y2 - y1;
  const lenSq = sx * sx + sy * sy;
  if (lenSq <= 1e-8) return { x: x1, y: y1 };
  const t = clamp(((px - x1) * sx + (py - y1) * sy) / lenSq, 0, 1);
  return { x: x1 + sx * t, y: y1 + sy * t };
}

/** Formatea segundos como `M:SS` (usado por relojes de partido/asalto). */
export function formatMMSS(seconds: number, roundUp = false): string {
  const safe = Math.max(0, roundUp ? Math.ceil(seconds) : Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/** Formatea segundos como `M:SS.CC` (usado por cronómetros de carrera y laberinto). */
export function formatMMSSHundredths(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}
