import { clamp, closestPointOnSegment, computeTankDrive, normalizeAngle } from '../../src/core';
import {
  CELL_SIZE_PX,
  MAZE_SIZE,
  cellToWorldCenter,
  isGoalCell,
  worldToCell,
  type MazeData,
  type WallSegment,
} from './mazeGen';

export type SensorZone = 'safe' | 'warn' | 'danger';

export interface SensorReading {
  name: 'front' | 'left' | 'right';
  angle: number;
  distance: number;
  hitX: number;
  hitY: number;
  zone: SensorZone;
}

export interface MazeEvent {
  type: 'wallHit';
  x: number;
  y: number;
  force: number;
}

export interface TankInput {
  forward: boolean;
  backward: boolean;
  turnLeft: boolean;
  turnRight: boolean;
  steeringBias?: number;
}

export interface MazeRobotState {
  x: number;
  y: number;
  angle: number; // rad, 0 = +X (derecha), -π/2 = arriba (-Y)
  speed: number;
  radius: number;
  angularVelocity: number;
  wheelPhase: number;
  inGoal: boolean;
  sensors: SensorReading[];
}

const MAX_FORWARD_SPEED = 175;
const MAX_REVERSE_SPEED = -95;
const ACCEL = 330;
const FRICTION = 290;
const TURN_SPEED = 3.2; // rad/s
export const DEFAULT_SENSOR_RANGE_CELLS = 2.4;
const ROBOT_RADIUS = 13.5;

function raySegmentIntersect(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  seg: WallSegment,
  maxDist: number,
): number | null {
  const sx = seg.x2 - seg.x1;
  const sy = seg.y2 - seg.y1;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-7) return null;

  const qpx = seg.x1 - ox;
  const qpy = seg.y1 - oy;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;

  if (t >= 0 && t <= maxDist && u >= 0 && u <= 1) {
    return t;
  }
  return null;
}

export class MazePhysics {
  private maze: MazeData;
  private readonly events: MazeEvent[] = [];
  private wallHitCooldown = 0;

  readonly state: MazeRobotState;
  readonly discovered: boolean[][];
  readonly discoveredWalls = new Set<WallSegment>();
  readonly breadcrumbs: Array<{ x: number; y: number }> = [];
  sensorRangeCells = DEFAULT_SENSOR_RANGE_CELLS;
  maxForwardSpeed = MAX_FORWARD_SPEED;
  turnSpeed = TURN_SPEED;
  private lastCrumbX = 0;
  private lastCrumbY = 0;

  constructor(maze: MazeData) {
    this.maze = maze;
    this.discovered = Array.from({ length: MAZE_SIZE }, () =>
      Array<boolean>(MAZE_SIZE).fill(false),
    );
    const startPos = cellToWorldCenter(maze.start.col, maze.start.row);
    // Orientación inicial mirando hacia adentro del laberinto (arriba o derecha según salida abierta)
    const initialAngle = !maze.cells[0][0].north ? -Math.PI / 2 : 0;

    this.state = {
      x: startPos.x,
      y: startPos.y,
      angle: initialAngle,
      speed: 0,
      radius: ROBOT_RADIUS,
      angularVelocity: 0,
      wheelPhase: 0,
      inGoal: false,
      sensors: [],
    };
    this.lastCrumbX = startPos.x;
    this.lastCrumbY = startPos.y;
    this.breadcrumbs.push({ x: startPos.x, y: startPos.y });
    this.markDiscovered(0, 0);
    this.updateSensors(true);
  }

  setMaze(maze: MazeData): void {
    this.maze = maze;
    for (let r = 0; r < MAZE_SIZE; r++) {
      this.discovered[r].fill(false);
    }
    this.resetRobot(true);
  }

  resetRobot(clearDiscovery: boolean): void {
    const startPos = cellToWorldCenter(this.maze.start.col, this.maze.start.row);
    const initialAngle = !this.maze.cells[0][0].north ? -Math.PI / 2 : 0;
    this.state.x = startPos.x;
    this.state.y = startPos.y;
    this.state.angle = initialAngle;
    this.state.speed = 0;
    this.state.angularVelocity = 0;
    this.state.inGoal = false;
    this.events.length = 0;
    this.wallHitCooldown = 0;

    if (clearDiscovery) {
      for (let r = 0; r < MAZE_SIZE; r++) {
        this.discovered[r].fill(false);
      }
      this.discoveredWalls.clear();
      this.breadcrumbs.length = 0;
      this.breadcrumbs.push({ x: startPos.x, y: startPos.y });
      this.lastCrumbX = startPos.x;
      this.lastCrumbY = startPos.y;
      this.markDiscovered(0, 0);
    }
    this.updateSensors(clearDiscovery);
  }

  private markDiscovered(col: number, row: number): void {
    if (col >= 0 && col < MAZE_SIZE && row >= 0 && row < MAZE_SIZE) {
      this.discovered[row][col] = true;
    }
  }

  drainEvents(): MazeEvent[] {
    if (this.events.length === 0) return [];
    const copy = this.events.slice();
    this.events.length = 0;
    return copy;
  }

  step(dtSecRaw: number, input: TankInput, allowDiscovery: boolean): void {
    const dt = clamp(dtSecRaw, 0, 0.05);
    const st = this.state;
    this.wallHitCooldown = Math.max(0, this.wallHitCooldown - dt);

    // Rotación tipo tanque sobre su eje (helper compartido de src/core/)
    const drive = computeTankDrive(st.angle, {
      forward: input.forward,
      backward: input.backward,
      turnLeft: input.turnLeft,
      turnRight: input.turnRight,
    });
    st.angularVelocity = drive.turn * this.turnSpeed + (input.steeringBias ?? 0);
    st.angle = normalizeAngle(st.angle + st.angularVelocity * dt);

    // Aceleración progresiva y fricción
    if (input.forward) {
      st.speed = Math.min(this.maxForwardSpeed, st.speed + ACCEL * dt);
    } else if (input.backward) {
      st.speed = Math.max(MAX_REVERSE_SPEED, st.speed - ACCEL * dt);
    } else {
      const decel = FRICTION * dt;
      if (Math.abs(st.speed) <= decel) st.speed = 0;
      else st.speed -= Math.sign(st.speed) * decel;
    }

    // Integración con 2 sub-steps para evitar túnel en paredes finas
    const subSteps = 2;
    const subDt = dt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      st.x += Math.cos(st.angle) * st.speed * subDt;
      st.y += Math.sin(st.angle) * st.speed * subDt;
      this.resolveWallCollisions();
    }

    st.wheelPhase += (st.speed * dt) / 6 + Math.abs(st.angularVelocity) * dt * 0.8;

    // Clampeo de seguridad al interior total del laberinto
    const maxWorld = MAZE_SIZE * CELL_SIZE_PX - st.radius;
    st.x = clamp(st.x, st.radius, maxWorld);
    st.y = clamp(st.y, st.radius, maxWorld);

    const curCell = worldToCell(st.x, st.y);
    if (allowDiscovery) {
      this.markDiscovered(curCell.col, curCell.row);
      // Migas de pan en exploración
      if (Math.hypot(st.x - this.lastCrumbX, st.y - this.lastCrumbY) >= 24) {
        this.breadcrumbs.push({ x: st.x, y: st.y });
        if (this.breadcrumbs.length > 260) this.breadcrumbs.shift();
        this.lastCrumbX = st.x;
        this.lastCrumbY = st.y;
      }
    }

    this.updateSensors(allowDiscovery);
    st.inGoal = isGoalCell(curCell.col, curCell.row, this.maze.goalCells);
  }

  /** Actualiza la pose directamente en modo IDEAL (celda a celda, sin colisiones ni BONK!). */
  syncIdealPose(x: number, y: number, angle: number, allowDiscovery: boolean): void {
    const st = this.state;
    st.x = x;
    st.y = y;
    st.angle = normalizeAngle(angle);
    st.speed = 0;
    st.angularVelocity = 0;

    const curCell = worldToCell(st.x, st.y);
    if (allowDiscovery) {
      this.markDiscovered(curCell.col, curCell.row);
      if (Math.hypot(st.x - this.lastCrumbX, st.y - this.lastCrumbY) >= 24) {
        this.breadcrumbs.push({ x: st.x, y: st.y });
        if (this.breadcrumbs.length > 260) this.breadcrumbs.shift();
        this.lastCrumbX = st.x;
        this.lastCrumbY = st.y;
      }
    }

    this.updateSensors(allowDiscovery);
    st.inGoal = isGoalCell(curCell.col, curCell.row, this.maze.goalCells);
  }

  private resolveWallCollisions(): void {
    const st = this.state;
    const r = st.radius;
    const rSq = r * r;

    for (const seg of this.maze.walls) {
      const cp = closestPointOnSegment(st.x, st.y, seg.x1, seg.y1, seg.x2, seg.y2);
      const dx = st.x - cp.x;
      const dy = st.y - cp.y;
      const distSq = dx * dx + dy * dy;

      if (distSq < rSq) {
        const dist = Math.sqrt(distSq);
        const nx = dist > 1e-5 ? dx / dist : 0;
        const ny = dist > 1e-5 ? dy / dist : -1;
        const pen = r - dist;
        st.x += nx * pen;
        st.y += ny * pen;

        const impactSpeed = Math.abs(st.speed);
        if (impactSpeed > 42 && this.wallHitCooldown <= 0) {
          this.events.push({ type: 'wallHit', x: cp.x, y: cp.y, force: impactSpeed });
          this.wallHitCooldown = 0.35;
        }
        // Amortiguación suave al rozar pared (sin trabarse)
        st.speed *= 0.65;
      }
    }
  }

  private updateSensors(allowDiscovery: boolean): void {
    const st = this.state;
    const specs: Array<{ name: SensorReading['name']; offset: number }> = [
      { name: 'front', offset: 0 },
      { name: 'left', offset: -Math.PI / 2 },
      { name: 'right', offset: Math.PI / 2 },
    ];

    st.sensors = specs.map((spec) => {
      const a = st.angle + spec.offset;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const ox = st.x + dx * (st.radius * 0.6);
      const oy = st.y + dy * (st.radius * 0.6);

      const maxRangePx = Math.max(0.5, this.sensorRangeCells) * CELL_SIZE_PX;
      let minT = maxRangePx;
      let hitWall: WallSegment | null = null;
      for (const seg of this.maze.walls) {
        const t = raySegmentIntersect(ox, oy, dx, dy, seg, minT);
        if (t !== null && t < minT) {
          minT = t;
          hitWall = seg;
        }
      }

      const hitX = ox + dx * minT;
      const hitY = oy + dy * minT;

      // Revelar únicamente las celdas atravesadas por el rayo y la pared impactada
      if (allowDiscovery) {
        if (hitWall) this.discoveredWalls.add(hitWall);
        const steps = Math.max(1, Math.floor(minT / (CELL_SIZE_PX * 0.45)));
        for (let i = 1; i <= steps; i++) {
          const frac = i / steps;
          const sx = ox + dx * (minT * frac - 4);
          const sy = oy + dy * (minT * frac - 4);
          const cell = worldToCell(sx, sy);
          this.markDiscovered(cell.col, cell.row);
        }
      }

      const zone: SensorZone =
        minT < 28 ? 'danger' : minT < 68 ? 'warn' : 'safe';

      return { name: spec.name, angle: a, distance: minT, hitX, hitY, zone };
    });
  }
}
