export const TRACK_WIDTH_CM = 40;
export const GUIDE_LINE_WIDTH_CM = 2;
export const LANE_OFFSET_CM = 8; // 16 cm entre ejes de carril
export const GRID_FINE_CM = 10;
export const GRID_COARSE_CM = 40;

export type CurveAngleDeg = 45 | 90;
export type CurveRadiusCm = 40;

export interface ArcPiece {
  id: string;
  /** Centro del arco en cm */
  cx: number;
  cy: number;
  /** Radio en cm (30 o 40) */
  radiusCm: number;
  /** Ángulo de barrido en grados (+45 o +90 en sentido horario Canvas 2D) */
  sweepDeg: CurveAngleDeg;
  /** Rotación inicial del radio (grados, múltiplos de 45°) */
  startDeg: number;
}

export interface StraightPiece {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  lengthCm: number;
  fromArcId: string;
  fromPortIdx: 0 | 1;
  toArcId: string;
  toPortIdx: 0 | 1;
  isBridge?: boolean;
  isStart?: boolean;
}

export interface Port {
  arcId: string;
  portIdx: 0 | 1;
  x: number;
  y: number;
  /** Vector unitario de salida (apunta hacia afuera del arco) */
  dx: number;
  dy: number;
}

export interface GhostStraight {
  portA: Port;
  portB: Port;
  lengthCm: number;
}

export type CadSegmentExport =
  | { kind: 'line'; lengthCm: number; isBridge?: boolean; isStart?: boolean }
  | { kind: 'arc'; angleDeg: number; radiusCm: number };

export interface TopologySummary {
  arcCount: number;
  straightCount: number;
  bridgeCount: number;
  openPorts: number;
  isClosedLoop: boolean;
  totalLengthM: number;
  totalLengthCm: number;
  netTurnDeg: number;
  isCompensated: boolean;
  orderedSegments: CadSegmentExport[];
}

const DEG2RAD = Math.PI / 180;
const PORT_SNAP_TOL_CM = 3.5;

export function getArcPorts(arc: ArcPiece): [Port, Port] {
  const a0 = arc.startDeg * DEG2RAD;
  const a1 = (arc.startDeg + arc.sweepDeg) * DEG2RAD;
  const r = arc.radiusCm;

  // En Canvas 2D (+X derecha, +Y abajo), avanzar en +angle tiene tangente (-sin(a), cos(a)).
  // El puerto 0 sale hacia atrás (-tangente en a0); el puerto 1 sale hacia adelante (+tangente en a1).
  const p0: Port = {
    arcId: arc.id,
    portIdx: 0,
    x: arc.cx + r * Math.cos(a0),
    y: arc.cy + r * Math.sin(a0),
    dx: Math.sin(a0),
    dy: -Math.cos(a0),
  };

  const p1: Port = {
    arcId: arc.id,
    portIdx: 1,
    x: arc.cx + r * Math.cos(a1),
    y: arc.cy + r * Math.sin(a1),
    dx: -Math.sin(a1),
    dy: Math.cos(a1),
  };

  return [p0, p1];
}

function portKey(arcId: string, portIdx: 0 | 1): string {
  return `${arcId}:${portIdx}`;
}

export function getConnectedPortKeys(
  arcs: ReadonlyArray<ArcPiece>,
  straights: ReadonlyArray<StraightPiece>,
): Set<string> {
  const connected = new Set<string>();
  for (const s of straights) {
    connected.add(portKey(s.fromArcId, s.fromPortIdx));
    connected.add(portKey(s.toArcId, s.toPortIdx));
  }

  // También detecta arcos conectados directamente extremo-con-extremo
  const allPorts: Port[] = [];
  for (const a of arcs) {
    const [p0, p1] = getArcPorts(a);
    allPorts.push(p0, p1);
  }
  for (let i = 0; i < allPorts.length; i++) {
    for (let j = i + 1; j < allPorts.length; j++) {
      const a = allPorts[i];
      const b = allPorts[j];
      if (a.arcId === b.arcId) continue;
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const dot = a.dx * b.dx + a.dy * b.dy;
      if (dist <= PORT_SNAP_TOL_CM && dot < -0.95) {
        connected.add(portKey(a.arcId, a.portIdx));
        connected.add(portKey(b.arcId, b.portIdx));
      }
    }
  }
  return connected;
}

/**
 * Detecta todos los pares de extremos libres colineales y opuestos entre curvas distintas
 * para sugerir "rectas fantasma" en opacidad.
 */
export function computeGhostStraights(
  arcs: ReadonlyArray<ArcPiece>,
  straights: ReadonlyArray<StraightPiece>,
): GhostStraight[] {
  const connected = getConnectedPortKeys(arcs, straights);
  const freePorts: Port[] = [];
  for (const a of arcs) {
    const [p0, p1] = getArcPorts(a);
    if (!connected.has(portKey(p0.arcId, p0.portIdx))) freePorts.push(p0);
    if (!connected.has(portKey(p1.arcId, p1.portIdx))) freePorts.push(p1);
  }

  const ghosts: GhostStraight[] = [];
  for (let i = 0; i < freePorts.length; i++) {
    for (let j = i + 1; j < freePorts.length; j++) {
      const a = freePorts[i];
      const b = freePorts[j];
      if (a.arcId === b.arcId) continue;

      // Deben mirar en direcciones exactamente opuestas
      const dirDot = a.dx * b.dx + a.dy * b.dy;
      if (dirDot > -0.985) continue;

      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const dist = Math.hypot(vx, vy);
      if (dist < 4) continue;

      // Proyección sobre la dirección de salida de `a`: debe ser positiva (b delante de a)
      const along = vx * a.dx + vy * a.dy;
      if (along < 4) continue;

      // Desvío perpendicular respecto al eje colineal
      const perp = Math.abs(vx * -a.dy + vy * a.dx);
      if (perp > 3.0) continue;

      ghosts.push({
        portA: a,
        portB: b,
        lengthCm: Math.round(dist * 10) / 10,
      });
    }
  }

  return ghosts;
}

export function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestArc(arc: ArcPiece, wx: number, wy: number): boolean {
  const dist = Math.hypot(wx - arc.cx, wy - arc.cy);
  if (Math.abs(dist - arc.radiusCm) > TRACK_WIDTH_CM * 0.5) return false;
  let deg = (Math.atan2(wy - arc.cy, wx - arc.cx) * 180) / Math.PI;
  let rel = ((deg - arc.startDeg) % 360 + 360) % 360;
  return rel <= arc.sweepDeg + 6 || rel >= 354;
}

export function computeTopology(
  arcs: ReadonlyArray<ArcPiece>,
  straights: ReadonlyArray<StraightPiece>,
): TopologySummary {
  const connected = getConnectedPortKeys(arcs, straights);
  const totalPorts = arcs.length * 2;
  const openPorts = Math.max(0, totalPorts - connected.size);

  let totalCm = 0;
  let bridgeCount = 0;
  for (const a of arcs) {
    totalCm += (a.sweepDeg * DEG2RAD) * a.radiusCm;
  }
  for (const s of straights) {
    totalCm += s.lengthCm;
    if (s.isBridge) bridgeCount++;
  }

  // Construir grafo de adyacencia entre puertos para verificar loop cerrado y exportar secuencia
  const adj = new Map<string, { nextKey: string; straight?: StraightPiece }>();
  for (const s of straights) {
    const k1 = portKey(s.fromArcId, s.fromPortIdx);
    const k2 = portKey(s.toArcId, s.toPortIdx);
    adj.set(k1, { nextKey: k2, straight: s });
    adj.set(k2, { nextKey: k1, straight: s });
  }

  const allPorts: Port[] = [];
  for (const a of arcs) {
    const [p0, p1] = getArcPorts(a);
    allPorts.push(p0, p1);
  }
  for (let i = 0; i < allPorts.length; i++) {
    for (let j = i + 1; j < allPorts.length; j++) {
      const a = allPorts[i];
      const b = allPorts[j];
      if (a.arcId === b.arcId) continue;
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const dot = a.dx * b.dx + a.dy * b.dy;
      if (dist <= PORT_SNAP_TOL_CM && dot < -0.95) {
        const k1 = portKey(a.arcId, a.portIdx);
        const k2 = portKey(b.arcId, b.portIdx);
        if (!adj.has(k1) && !adj.has(k2)) {
          adj.set(k1, { nextKey: k2 });
          adj.set(k2, { nextKey: k1 });
        }
      }
    }
  }

  const arcById = new Map(arcs.map((a) => [a.id, a]));
  const orderedSegments: CadSegmentExport[] = [];
  let isClosedLoop = false;

  if (arcs.length > 0 && openPorts === 0) {
    const startArc = arcs[0];
    let curArc = startArc;
    let enterPort: 0 | 1 = 0;
    const visitedArcs = new Set<string>();

    for (let step = 0; step < arcs.length + 2; step++) {
      if (visitedArcs.has(curArc.id)) {
        if (curArc.id === startArc.id && visitedArcs.size === arcs.length) {
          isClosedLoop = true;
        }
        break;
      }
      visitedArcs.add(curArc.id);
      const exitPort: 0 | 1 = enterPort === 0 ? 1 : 0;
      const signedAngle = enterPort === 0 ? curArc.sweepDeg : -curArc.sweepDeg;
      orderedSegments.push({
        kind: 'arc',
        angleDeg: signedAngle,
        radiusCm: curArc.radiusCm,
      });

      const link = adj.get(portKey(curArc.id, exitPort));
      if (!link) break;
      if (link.straight) {
        orderedSegments.push({
          kind: 'line',
          lengthCm: Math.round(link.straight.lengthCm * 10) / 10,
          ...(link.straight.isBridge ? { isBridge: true } : {}),
          ...(link.straight.isStart ? { isStart: true } : {}),
        });
      }
      const [nextArcId, nextPortStr] = link.nextKey.split(':');
      const nextArc = arcById.get(nextArcId);
      if (!nextArc) break;
      curArc = nextArc;
      enterPort = (Number(nextPortStr) as 0 | 1) ?? 0;
    }
  }

  // Reordenar `orderedSegments` para que arranque en la recta marcada `isStart: true`
  // (o, si no hay ninguna marcada, en la primera recta disponible no-puente)
  let rotatedSegments = orderedSegments;
  if (isClosedLoop && orderedSegments.length > 0) {
    let startIdx = orderedSegments.findIndex((s) => s.kind === 'line' && s.isStart);
    if (startIdx < 0) {
      startIdx = orderedSegments.findIndex((s) => s.kind === 'line' && !s.isBridge);
    }
    if (startIdx < 0) {
      startIdx = orderedSegments.findIndex((s) => s.kind === 'line');
    }
    if (startIdx > 0) {
      rotatedSegments = [
        ...orderedSegments.slice(startIdx),
        ...orderedSegments.slice(0, startIdx),
      ];
    }
    if (rotatedSegments[0]?.kind === 'line') {
      rotatedSegments[0] = { ...rotatedSegments[0], isStart: true };
    }
  }

  // Balance de giro neto (suma algebraica de ángulos: + horario, - antihorario)
  let netTurnDeg = 0;
  if (isClosedLoop && rotatedSegments.length > 0) {
    for (const seg of rotatedSegments) {
      if (seg.kind === 'arc') {
        netTurnDeg += seg.angleDeg;
      }
    }
  }
  const isCompensated = isClosedLoop && Math.abs(netTurnDeg) < 1;

  return {
    arcCount: arcs.length,
    straightCount: straights.length,
    bridgeCount,
    openPorts,
    isClosedLoop,
    totalLengthM: totalCm / 100,
    totalLengthCm: Math.round(totalCm),
    netTurnDeg: Math.round(netTurnDeg),
    isCompensated,
    orderedSegments: rotatedSegments,
  };
}
