/**
 * Constructor geométrico estilo CAD para circuitos oficiales de la
 * Liga Argentina de Robótica (rectas puras + arcos tangentes).
 *
 * Medidas reales de reglamento:
 * - Ancho total de pista negra: 40 cm
 * - Línea guía blanca: 2 cm
 * - 2 carriles paralelos separados 16 cm entre ejes (±8 cm)
 */

export const TRACK_WIDTH_CM = 40;
export const GUIDE_LINE_WIDTH_CM = 2;
export const LANE_OFFSET_CM = 8; // 16 cm entre ejes de carril
export const RACER_WIDTH_CM = 10.2;
export const RACER_LENGTH_CM = 16.8;
export const BRIDGE_HEIGHT_CM = 0;

export type TrackLayer = 'ground' | 'underpass' | 'bridge';
export type TrackId = 'ovalo' | 'custom';

export interface TrackSample {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  curvature: number;
  slope: number;
  s: number;
  layer: TrackLayer;
}

export interface TrackData {
  samples: TrackSample[];
  totalLengthCm: number;
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  startIndex: number;
  bridgeCenterS: number;
  underpassCenterS: number;
}

export type CadSegment =
  | { kind: 'line'; lengthCm: number; isBridge?: boolean; isStart?: boolean }
  | { kind: 'arc'; angleDeg: number; radiusCm: number };

const line = (lengthCm: number): CadSegment => ({ kind: 'line', lengthCm });
const arc = (angleDeg: number, radiusCm: number): CadSegment => ({
  kind: 'arc',
  angleDeg,
  radiusCm,
});

/**
 * Construye un circuito cerrado encadenando rectas y arcos tangentes exactos.
 * Convención Canvas 2D (+X derecha, +Y abajo):
 * - angleDeg > 0 gira a la derecha (horario)
 * - angleDeg < 0 gira a la izquierda (antihorario)
 */
function buildCadTrack(segments: ReadonlyArray<CadSegment>, stepCm = 3.5): TrackData {
  const rawSamples: TrackSample[] = [];
  let x = 0;
  let y = 0;
  let heading = 0; // inicia en recta inferior hacia +X
  let sAccum = 0;

  for (const seg of segments) {
    if (seg.kind === 'line') {
      const len = Math.max(0, seg.lengthCm);
      const steps = Math.max(1, Math.round(len / stepCm));
      const tx = Math.cos(heading);
      const ty = Math.sin(heading);
      const nx = -ty;
      const ny = tx;
      for (let i = 0; i < steps; i++) {
        const d = (i / steps) * len;
        rawSamples.push({
          x: x + tx * d,
          y: y + ty * d,
          z: 0,
          tx,
          ty,
          nx,
          ny,
          curvature: 0,
          slope: 0,
          s: sAccum + d,
          layer: seg.isBridge ? 'bridge' : 'ground',
        });
      }
      x += tx * len;
      y += ty * len;
      sAccum += len;
    } else {
      const rad = (seg.angleDeg * Math.PI) / 180;
      const sign = Math.sign(rad) || 1;
      const r = seg.radiusCm;
      const arcLen = Math.abs(rad) * r;
      const steps = Math.max(2, Math.round(arcLen / stepCm));

      const cx = x - sign * r * Math.sin(heading);
      const cy = y + sign * r * Math.cos(heading);
      const a0 = heading - sign * (Math.PI / 2);

      for (let i = 0; i < steps; i++) {
        const u = i / steps;
        const a = a0 + rad * u;
        const h = heading + rad * u;
        const tx = Math.cos(h);
        const ty = Math.sin(h);
        rawSamples.push({
          x: cx + r * Math.cos(a),
          y: cy + r * Math.sin(a),
          z: 0,
          tx,
          ty,
          nx: -ty,
          ny: tx,
          curvature: 1 / r,
          slope: 0,
          s: sAccum + arcLen * u,
          layer: 'ground',
        });
      }

      const aEnd = a0 + rad;
      x = cx + r * Math.cos(aEnd);
      y = cy + r * Math.sin(aEnd);
      heading += rad;
      sAccum += arcLen;
    }
  }

  // Centrar el circuito en (0, 0) para cámara y minimapa
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const sp of rawSamples) {
    if (sp.x < minX) minX = sp.x;
    if (sp.x > maxX) maxX = sp.x;
    if (sp.y < minY) minY = sp.y;
    if (sp.y > maxY) maxY = sp.y;
  }
  const offsetX = (minX + maxX) * 0.5;
  const offsetY = (minY + maxY) * 0.5;
  for (const sp of rawSamples) {
    sp.x -= offsetX;
    sp.y -= offsetY;
  }

  const margin = TRACK_WIDTH_CM + 36;
  return {
    samples: rawSamples,
    totalLengthCm: sAccum,
    bounds: {
      minX: minX - offsetX - margin,
      maxX: maxX - offsetX + margin,
      minY: minY - offsetY - margin,
      maxY: maxY - offsetY + margin,
    },
    startIndex: Math.min(8, Math.floor(rawSamples.length * 0.04)),
    bridgeCenterS: -1,
    underpassCenterS: -1,
  };
}

export function createLARARaceTrack(): TrackData {
  // ÓVALO (Básica): 2 rectas paralelas largas + 2 curvas de 180° (R50)
  return buildCadTrack([line(220), arc(-180, 50), line(220), arc(-180, 50)]);
}

export type TrackJsonResult =
  | { ok: true; track: TrackData }
  | { ok: false; error: string };

interface RawArcPiece {
  id: string;
  radiusCm: number;
  sweepDeg: number;
}

interface RawStraightPiece {
  lengthCm: number;
  fromArcId: string;
  fromPortIdx: 0 | 1;
  toArcId: string;
  toPortIdx: 0 | 1;
  isBridge?: boolean;
}

function reconstructSegmentsFromPieces(
  arcs: RawArcPiece[],
  straights: RawStraightPiece[],
): CadSegment[] | null {
  if (arcs.length === 0) return null;
  const adj = new Map<string, { nextKey: string; straight: RawStraightPiece }>();
  for (const s of straights) {
    const k1 = `${s.fromArcId}:${s.fromPortIdx}`;
    const k2 = `${s.toArcId}:${s.toPortIdx}`;
    adj.set(k1, { nextKey: k2, straight: s });
    adj.set(k2, { nextKey: k1, straight: s });
  }

  const arcById = new Map(arcs.map((a) => [a.id, a]));
  const startArc = arcs[0];
  let curArc = startArc;
  let enterPort: 0 | 1 = 0;
  const visited = new Set<string>();
  const out: CadSegment[] = [];

  for (let step = 0; step < arcs.length + 2; step++) {
    if (visited.has(curArc.id)) {
      return curArc.id === startArc.id && visited.size === arcs.length ? out : null;
    }
    visited.add(curArc.id);
    const exitPort: 0 | 1 = enterPort === 0 ? 1 : 0;
    const signedAngle = enterPort === 0 ? curArc.sweepDeg : -curArc.sweepDeg;
    out.push({ kind: 'arc', angleDeg: signedAngle, radiusCm: curArc.radiusCm });

    const link = adj.get(`${curArc.id}:${exitPort}`);
    if (!link) return null;
    out.push({
      kind: 'line',
      lengthCm: link.straight.lengthCm,
      ...(link.straight.isBridge ? { isBridge: true } : {}),
    });

    const [nextArcId, nextPortStr] = link.nextKey.split(':');
    const nextArc = arcById.get(nextArcId);
    if (!nextArc) return null;
    curArc = nextArc;
    enterPort = (Number(nextPortStr) as 0 | 1) ?? 0;
  }

  return null;
}

/**
 * Parsea y valida un JSON exportado desde `LARA/editor/` (`segments` o `pieces`)
 * y construye la pista usando el mismo constructor paramétrico CAD.
 */
export function createTrackFromJson(raw: unknown): TrackJsonResult {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'El archivo no es un JSON válido.' };
  }
  const obj = raw as {
    isClosedLoop?: unknown;
    segments?: unknown;
    pieces?: { arcs?: unknown; straights?: unknown };
  };

  let rawSegments: unknown[] = Array.isArray(obj.segments) ? obj.segments : [];

  // Fallback: reconstruir secuencia ordenada desde `pieces.arcs` y `pieces.straights`
  if (rawSegments.length < 2 && obj.pieces && Array.isArray(obj.pieces.arcs) && Array.isArray(obj.pieces.straights)) {
    const reconstructed = reconstructSegmentsFromPieces(
      obj.pieces.arcs as RawArcPiece[],
      obj.pieces.straights as RawStraightPiece[],
    );
    if (reconstructed && reconstructed.length >= 2) {
      rawSegments = reconstructed;
    } else {
      return { ok: false, error: 'La pista del JSON no está cerrada (abierta en el editor).' };
    }
  }

  if (obj.isClosedLoop === false && rawSegments.length < 2) {
    return { ok: false, error: 'La pista del JSON no está cerrada (abierta en el editor).' };
  }

  if (rawSegments.length < 2) {
    return { ok: false, error: 'JSON inválido: faltan segmentos line/arc válidos.' };
  }

  const valid: CadSegment[] = [];
  for (const item of rawSegments) {
    if (!item || typeof item !== 'object') {
      return { ok: false, error: 'JSON inválido: segmento mal formado.' };
    }
    const seg = item as Record<string, unknown>;
    const segKind = seg.kind ?? seg.type;
    if (segKind === 'line') {
      const lengthCm = Number(seg.lengthCm);
      if (!Number.isFinite(lengthCm) || lengthCm <= 0) {
        return { ok: false, error: 'JSON inválido: tramo recto con largo inválido.' };
      }
      valid.push({
        kind: 'line',
        lengthCm,
        isBridge: Boolean(seg.isBridge),
        isStart: Boolean(seg.isStart),
      });
    } else if (segKind === 'arc') {
      const angleDeg = Number(seg.angleDeg);
      const radiusCm = Number(seg.radiusCm);
      if (!Number.isFinite(angleDeg) || angleDeg === 0) {
        return { ok: false, error: 'JSON inválido: arco con ángulo inválido.' };
      }
      if (!Number.isFinite(radiusCm) || radiusCm < 15) {
        return { ok: false, error: 'JSON inválido: arco con radio inválido.' };
      }
      valid.push({ kind: 'arc', angleDeg, radiusCm });
    } else {
      return { ok: false, error: 'JSON inválido: tipo de segmento desconocido.' };
    }
  }

  // Garantizar que la pista arranque en la recta marcada `isStart: true` (o en la primera recta)
  let startSegIdx = valid.findIndex((s) => s.kind === 'line' && s.isStart);
  if (startSegIdx < 0) {
    startSegIdx = valid.findIndex((s) => s.kind === 'line' && !s.isBridge);
  }
  if (startSegIdx < 0) {
    startSegIdx = valid.findIndex((s) => s.kind === 'line');
  }
  const ordered =
    startSegIdx > 0 ? [...valid.slice(startSegIdx), ...valid.slice(0, startSegIdx)] : valid;

  return { ok: true, track: buildCadTrack(ordered) };
}

export function sampleTrackAtS(track: TrackData, sRaw: number): TrackSample {
  const total = track.totalLengthCm;
  const wrapped = ((sRaw % total) + total) % total;
  const n = track.samples.length;
  const exactIdx = (wrapped / total) * n;
  const i0 = Math.floor(exactIdx) % n;
  const i1 = (i0 + 1) % n;
  const t = exactIdx - Math.floor(exactIdx);
  const a = track.samples[i0];
  const b = track.samples[i1];

  const tx = a.tx + (b.tx - a.tx) * t;
  const ty = a.ty + (b.ty - a.ty) * t;
  const tl = Math.hypot(tx, ty) || 1;
  const ux = tx / tl;
  const uy = ty / tl;

  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: 0,
    tx: ux,
    ty: uy,
    nx: -uy,
    ny: ux,
    curvature: a.curvature + (b.curvature - a.curvature) * t,
    slope: 0,
    s: wrapped,
    layer: 'ground',
  };
}

/**
 * Verifica si un punto en mundo (cm) está sobre cualquiera de las 2 líneas
 * blancas paralelas (separadas 16 cm entre ejes, espesor 2 cm).
 */
export function isPointOnWhiteLine(
  track: TrackData,
  wx: number,
  wy: number,
  toleranceCm = GUIDE_LINE_WIDTH_CM * 0.5 + 1.0,
): boolean {
  const samples = track.samples;
  const n = samples.length;
  if (n < 2) return false;

  let bestIdx = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const dx = wx - s.x;
    const dy = wy - s.y;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }

  const s = samples[bestIdx];
  const signedOffset = (wx - s.x) * s.nx + (wy - s.y) * s.ny;
  const distToLeft = Math.abs(signedOffset + LANE_OFFSET_CM);
  const distToRight = Math.abs(signedOffset - LANE_OFFSET_CM);
  const lateralDist = Math.min(distToLeft, distToRight);
  const alongDist = Math.abs((wx - s.x) * s.tx + (wy - s.y) * s.ty);
  return lateralDist <= toleranceCm && alongDist <= 6;
}
