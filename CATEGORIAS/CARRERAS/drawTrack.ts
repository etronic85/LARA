import { projectPoint, type CameraProjection } from './camera';
import {
  GUIDE_LINE_WIDTH_CM,
  LANE_OFFSET_CM,
  TRACK_WIDTH_CM,
  type TrackData,
  type TrackSample,
} from './track';

function drawClosedRibbon(
  ctx: CanvasRenderingContext2D,
  samples: TrackSample[],
  proj: CameraProjection,
  halfWidthCm: number,
  fillStyle: string,
  offsetPxX = 0,
  offsetPxY = 0,
): void {
  if (samples.length < 2) return;
  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const sp = samples[i];
    const p = projectPoint(proj, sp.x + sp.nx * halfWidthCm, sp.y + sp.ny * halfWidthCm);
    if (i === 0) ctx.moveTo(p.sx + offsetPxX, p.sy + offsetPxY);
    else ctx.lineTo(p.sx + offsetPxX, p.sy + offsetPxY);
  }
  ctx.closePath();

  // Usar stroke grueso sobre la línea central en vez de polígono que se auto-cruce
  void fillStyle;
}

function drawContinuousStroke(
  ctx: CanvasRenderingContext2D,
  samples: TrackSample[],
  proj: CameraProjection,
  offsetCm: number,
  color: string,
  widthPx: number,
  closed: boolean,
  shadowOffsetX = 0,
  shadowOffsetY = 0,
): void {
  if (samples.length < 2) return;
  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const sp = samples[i];
    const p = projectPoint(proj, sp.x + sp.nx * offsetCm, sp.y + sp.ny * offsetCm);
    if (i === 0) ctx.moveTo(p.sx + shadowOffsetX, p.sy + shadowOffsetY);
    else ctx.lineTo(p.sx + shadowOffsetX, p.sy + shadowOffsetY);
  }
  if (closed) ctx.closePath();
  ctx.strokeStyle = color;
  ctx.lineWidth = widthPx;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function splitBridgeSegments(
  samples: TrackSample[],
  isBridge: boolean,
): TrackSample[][] {
  const groups: TrackSample[][] = [];
  let current: TrackSample[] = [];
  for (let i = 0; i < samples.length; i++) {
    const match = (samples[i].layer === 'bridge') === isBridge;
    if (match) {
      current.push(samples[i]);
    } else if (current.length > 0) {
      current.push(samples[i]);
      groups.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

function drawTrackChunk(
  ctx: CanvasRenderingContext2D,
  seg: TrackSample[],
  proj: CameraProjection,
): void {
  const trackPx = Math.round(TRACK_WIDTH_CM * proj.scaleX);
  const borderPx = trackPx + Math.max(6, Math.round(3.5 * proj.scaleX));
  const guidePx = Math.max(2, Math.round(GUIDE_LINE_WIDTH_CM * proj.scaleX));

  // Borde exterior oscuro + superficie negra continua de 40 cm
  drawContinuousStroke(ctx, seg, proj, 0, '#0b0e14', borderPx, false);
  drawContinuousStroke(ctx, seg, proj, 0, '#17191f', trackPx, false);

  // 2 líneas guía blancas continuas paralelas de 2 cm (sin parches ni rectángulos)
  drawContinuousStroke(ctx, seg, proj, -LANE_OFFSET_CM, '#f8fafc', guidePx, false);
  drawContinuousStroke(ctx, seg, proj, LANE_OFFSET_CM, '#f8fafc', guidePx, false);
}

export function drawRaceTrack(
  ctx: CanvasRenderingContext2D,
  track: TrackData,
  proj: CameraProjection,
  canvasW: number,
  canvasH: number,
): void {
  ctx.imageSmoothingEnabled = false;
  void drawClosedRibbon;

  // Fondo verde pixel art estilo mesa de competencia vista desde arriba
  ctx.fillStyle = '#1b7a3d';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Grilla pixelada sutil en el espacio del mundo para sentir la velocidad
  const tileCm = 40;
  const tilePx = tileCm * proj.scaleX;
  const startGridX = ((proj.originX % tilePx) + tilePx) % tilePx;
  const startGridY = ((proj.originY % tilePx) + tilePx) % tilePx;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  for (let x = startGridX - tilePx; x < canvasW; x += tilePx) {
    ctx.fillRect(Math.round(x), 0, 2, canvasH);
  }
  for (let y = startGridY - tilePx; y < canvasH; y += tilePx) {
    ctx.fillRect(0, Math.round(y), canvasW, 2);
  }

  // Capa 1: todo el circuito en el suelo + diagonal que pasa POR ABAJO
  // Cerrar la unión inicio/fin para evitar costura con cap redondeado
  const trackPx = Math.round(TRACK_WIDTH_CM * proj.scaleX);
  const borderPx = trackPx + Math.max(6, Math.round(3.5 * proj.scaleX));
  const guidePx = Math.max(2, Math.round(GUIDE_LINE_WIDTH_CM * proj.scaleX));
  drawContinuousStroke(ctx, track.samples, proj, 0, '#0b0e14', borderPx, true);
  drawContinuousStroke(ctx, track.samples, proj, 0, '#17191f', trackPx, true);
  drawContinuousStroke(ctx, track.samples, proj, -LANE_OFFSET_CM, '#f8fafc', guidePx, true);
  drawContinuousStroke(ctx, track.samples, proj, LANE_OFFSET_CM, '#f8fafc', guidePx, true);

  // Capa 2: sombra oscura bajo el puente (indica claramente qué tramo va arriba)
  const bridgeSegments = splitBridgeSegments(track.samples, true);
  for (const seg of bridgeSegments) {
    drawContinuousStroke(
      ctx,
      seg,
      proj,
      0,
      'rgba(0, 0, 0, 0.42)',
      trackPx + 14,
      false,
      10,
      14,
    );
  }

  // Capa 3: puente elevado POR ARRIBA con borde gris claro sutil
  for (const seg of bridgeSegments) {
    const bridgeBorderPx = trackPx + Math.max(8, Math.round(4.5 * proj.scaleX));
    drawContinuousStroke(ctx, seg, proj, 0, '#64748b', bridgeBorderPx + 3, false);
    drawTrackChunk(ctx, seg, proj);
  }

  // Línea de salida / meta ajedrezada
  const start = track.samples[track.startIndex];
  const cols = 2;
  const rows = 8;
  const cellLen = 5;
  const halfW = TRACK_WIDTH_CM / 2;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const along = (c - 0.5) * cellLen;
      const across = -halfW + (r + 0.5) * (TRACK_WIDTH_CM / rows);
      const p = projectPoint(
        proj,
        start.x + start.tx * along + start.nx * across,
        start.y + start.ty * along + start.ny * across,
      );
      const sz = Math.max(4, Math.round(proj.scaleX * 5.2));
      ctx.fillStyle = (c + r) % 2 === 0 ? '#ffffff' : '#101828';
      ctx.fillRect(p.sx - sz / 2, p.sy - sz / 2, sz, sz);
    }
  }
}

/**
 * Minimapa pixel art compacto en la esquina superior derecha mostrando
 * todo el circuito cerrado y la posición actual del robot.
 */
export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  track: TrackData,
  racerX: number,
  racerY: number,
  isOffTrack: boolean,
  canvasW: number,
  rival?: { x: number; y: number },
): void {
  const mapW = 166;
  const mapH = 114;
  const x0 = canvasW - mapW - 18;
  const y0 = 92;

  ctx.save();
  ctx.fillStyle = 'rgba(16, 24, 40, 0.9)';
  ctx.fillRect(x0, y0, mapW, mapH);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.strokeRect(x0, y0, mapW, mapH);

  const bw = track.bounds.maxX - track.bounds.minX;
  const bh = track.bounds.maxY - track.bounds.minY;
  const pad = 12;
  const s = Math.min((mapW - pad * 2) / bw, (mapH - pad * 2) / bh);
  const cx = (track.bounds.minX + track.bounds.maxX) * 0.5;
  const cy = (track.bounds.minY + track.bounds.maxY) * 0.5;
  const mx = (wx: number): number => x0 + mapW * 0.5 + (wx - cx) * s;
  const my = (wy: number): number => y0 + mapH * 0.5 + (wy - cy) * s;

  // Trazado completo
  ctx.beginPath();
  for (let i = 0; i < track.samples.length; i += 2) {
    const sp = track.samples[i];
    if (i === 0) ctx.moveTo(mx(sp.x), my(sp.y));
    else ctx.lineTo(mx(sp.x), my(sp.y));
  }
  ctx.closePath();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 6;
  ctx.stroke();

  // Puente resaltado en azul claro
  const bridge = splitBridgeSegments(track.samples, true);
  for (const seg of bridge) {
    ctx.beginPath();
    for (let i = 0; i < seg.length; i++) {
      const sp = seg[i];
      if (i === 0) ctx.moveTo(mx(sp.x), my(sp.y));
      else ctx.lineTo(mx(sp.x), my(sp.y));
    }
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // Punto de meta
  const st = track.samples[track.startIndex];
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(Math.round(mx(st.x)) - 2, Math.round(my(st.y)) - 2, 5, 5);

  // Punto del rival (azul claro)
  if (rival) {
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(Math.round(mx(rival.x)) - 4, Math.round(my(rival.y)) - 4, 8, 8);
    ctx.strokeStyle = '#101828';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(Math.round(mx(rival.x)) - 4, Math.round(my(rival.y)) - 4, 8, 8);
  }

  // Punto del robot jugador
  ctx.fillStyle = isOffTrack ? '#ef4444' : '#ffe600';
  ctx.fillRect(Math.round(mx(racerX)) - 4, Math.round(my(racerY)) - 4, 8, 8);
  ctx.strokeStyle = '#101828';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(Math.round(mx(racerX)) - 4, Math.round(my(racerY)) - 4, 8, 8);

  ctx.restore();
}
