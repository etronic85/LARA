import { normalizeAngle } from '../../src/core';
import {
  cellToWorldCenter,
  isGoalCell,
  MAZE_SIZE,
  worldToCell,
  type CellCoord,
  type CellWalls,
  type MazeData,
} from './mazeGen';
import type { MazeRobotState, TankInput } from './mazePhysics';
import type { MazeAlgorithm, MazeMovementTuning } from './mazePresets';

// Direcciones cardinales: 0 = Norte (+row), 1 = Este (+col), 2 = Sur (-row), 3 = Oeste (-col)
const DC = [0, 1, 0, -1];
const DR = [1, 0, -1, 0];

/**
 * Controlador autónomo didáctico para Micromouse 8×8.
 * Soporta Mano Izquierda, Mano Derecha, DFS con backtracking y Flood Fill dinámico
 * sobre las paredes que el robot va descubriendo en tiempo real.
 */
export class MazeAutoController {
  private maze: MazeData;
  private knownWalls: CellWalls[][] = [];
  readonly visited: boolean[][] = [];
  readonly floodDistances: number[][] = [];
  private dfsStack: CellCoord[] = [];
  private headingDir = 0;
  private targetCell: CellCoord | null = null;
  private lastCellKey = '';

  constructor(maze: MazeData) {
    this.maze = maze;
    this.visited = Array.from({ length: MAZE_SIZE }, () => Array<boolean>(MAZE_SIZE).fill(false));
    this.floodDistances = Array.from({ length: MAZE_SIZE }, () =>
      Array<number>(MAZE_SIZE).fill(99),
    );
    this.reset(maze);
  }

  reset(maze: MazeData): void {
    this.maze = maze;
    this.knownWalls = Array.from({ length: MAZE_SIZE }, (_, row) =>
      Array.from({ length: MAZE_SIZE }, (_, col) => ({
        north: row === MAZE_SIZE - 1,
        south: row === 0,
        west: col === 0,
        east: col === MAZE_SIZE - 1,
      })),
    );
    for (let r = 0; r < MAZE_SIZE; r++) {
      this.visited[r].fill(false);
    }
    this.dfsStack = [{ col: maze.start.col, row: maze.start.row }];
    this.headingDir = !maze.cells[0][0].north ? 0 : 1;
    this.targetCell = null;
    this.lastCellKey = '';
    this.observeCell(maze.start.col, maze.start.row);
    this.recomputeFloodFill();
  }

  private observeCell(col: number, row: number): void {
    this.visited[row][col] = true;
    const real = this.maze.cells[row][col];
    const kw = this.knownWalls[row][col];
    let changed = false;

    if (real.north && !kw.north) {
      kw.north = true;
      if (row + 1 < MAZE_SIZE) this.knownWalls[row + 1][col].south = true;
      changed = true;
    }
    if (real.south && !kw.south) {
      kw.south = true;
      if (row - 1 >= 0) this.knownWalls[row - 1][col].north = true;
      changed = true;
    }
    if (real.east && !kw.east) {
      kw.east = true;
      if (col + 1 < MAZE_SIZE) this.knownWalls[row][col + 1].west = true;
      changed = true;
    }
    if (real.west && !kw.west) {
      kw.west = true;
      if (col - 1 >= 0) this.knownWalls[row][col - 1].east = true;
      changed = true;
    }

    if (changed) {
      this.recomputeFloodFill();
    }
  }

  recomputeFloodFill(): void {
    for (let r = 0; r < MAZE_SIZE; r++) {
      this.floodDistances[r].fill(99);
    }
    const queue: CellCoord[] = [];
    for (const g of this.maze.goalCells) {
      this.floodDistances[g.row][g.col] = 0;
      queue.push({ col: g.col, row: g.row });
    }

    while (queue.length > 0) {
      const cur = queue.shift()!;
      const d = this.floodDistances[cur.row][cur.col];
      const w = this.knownWalls[cur.row][cur.col];
      const openDirs = [!w.north, !w.east, !w.south, !w.west];
      for (let dir = 0; dir < 4; dir++) {
        if (!openDirs[dir]) continue;
        const nc = cur.col + DC[dir];
        const nr = cur.row + DR[dir];
        if (nc >= 0 && nc < MAZE_SIZE && nr >= 0 && nr < MAZE_SIZE && this.floodDistances[nr][nc] > d + 1) {
          this.floodDistances[nr][nc] = d + 1;
          queue.push({ col: nc, row: nr });
        }
      }
    }
  }

  private isOpenKnown(col: number, row: number, dir: number): boolean {
    const w = this.knownWalls[row][col];
    if (dir === 0) return !w.north;
    if (dir === 1) return !w.east;
    if (dir === 2) return !w.south;
    return !w.west;
  }

  private pickNextCell(col: number, row: number, algorithm: MazeAlgorithm): CellCoord | null {
    if (algorithm === 'left' || algorithm === 'right') {
      const order = algorithm === 'right' ? [1, 0, 3, 2] : [3, 0, 1, 2];
      for (const turn of order) {
        const nextDir = (this.headingDir + turn) % 4;
        if (this.isOpenKnown(col, row, nextDir)) {
          this.headingDir = nextDir;
          return { col: col + DC[nextDir], row: row + DR[nextDir] };
        }
      }
      return null;
    }

    if (algorithm === 'dfs') {
      // Buscar vecino abierto no visitado
      for (let dir = 0; dir < 4; dir++) {
        if (!this.isOpenKnown(col, row, dir)) continue;
        const nc = col + DC[dir];
        const nr = row + DR[dir];
        if (nc >= 0 && nc < MAZE_SIZE && nr >= 0 && nr < MAZE_SIZE && !this.visited[nr][nc]) {
          this.headingDir = dir;
          this.dfsStack.push({ col: nc, row: nr });
          return { col: nc, row: nr };
        }
      }
      // Backtracking en callejón sin salida
      if (this.dfsStack.length > 1) {
        this.dfsStack.pop();
        return this.dfsStack[this.dfsStack.length - 1];
      }
      return null;
    }

    // FLOOD FILL: elegir el vecino abierto con menor distancia estimada a la meta
    let bestDir = -1;
    let bestDist = Infinity;
    for (let dir = 0; dir < 4; dir++) {
      if (!this.isOpenKnown(col, row, dir)) continue;
      const nc = col + DC[dir];
      const nr = row + DR[dir];
      if (nc >= 0 && nc < MAZE_SIZE && nr >= 0 && nr < MAZE_SIZE) {
        const dist = this.floodDistances[nr][nc];
        if (dist < bestDist) {
          bestDist = dist;
          bestDir = dir;
        }
      }
    }
    if (bestDir >= 0) {
      this.headingDir = bestDir;
      return { col: col + DC[bestDir], row: row + DR[bestDir] };
    }
    return null;
  }

  /**
   * Modo IDEAL: movimiento limpio de centro a centro de celda y giros exactos de 90°
   * sin inercia, sin derrape y sin BONK!.
   */
  stepIdeal(
    dtSec: number,
    robot: MazeRobotState,
    algorithm: MazeAlgorithm,
    moveSpeed: number,
    turnSpeed: number,
  ): { x: number; y: number; angle: number; moving: boolean } {
    const cur = worldToCell(robot.x, robot.y);
    const key = `${cur.col},${cur.row}`;
    if (key !== this.lastCellKey) {
      this.lastCellKey = key;
      this.observeCell(cur.col, cur.row);
    }

    if (isGoalCell(cur.col, cur.row, this.maze.goalCells)) {
      return { x: robot.x, y: robot.y, angle: robot.angle, moving: false };
    }

    if (!this.targetCell) {
      this.targetCell = this.pickNextCell(cur.col, cur.row, algorithm);
    }
    if (!this.targetCell) {
      return { x: robot.x, y: robot.y, angle: robot.angle, moving: false };
    }

    const tgt = cellToWorldCenter(this.targetCell.col, this.targetCell.row);
    const dx = tgt.x - robot.x;
    const dy = tgt.y - robot.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= 1.5) {
      this.observeCell(this.targetCell.col, this.targetCell.row);
      this.targetCell = this.pickNextCell(this.targetCell.col, this.targetCell.row, algorithm);
      return { x: tgt.x, y: tgt.y, angle: robot.angle, moving: true };
    }

    const desiredAngle = Math.atan2(dy, dx);
    const angleErr = normalizeAngle(desiredAngle - robot.angle);
    const maxTurn = Math.max(2.5, turnSpeed * 1.4) * dtSec;

    if (Math.abs(angleErr) > maxTurn) {
      return {
        x: robot.x,
        y: robot.y,
        angle: normalizeAngle(robot.angle + Math.sign(angleErr) * maxTurn),
        moving: true,
      };
    }

    const stepDist = Math.min(dist, Math.max(60, moveSpeed) * dtSec);
    const nx = robot.x + Math.cos(desiredAngle) * stepDist;
    const ny = robot.y + Math.sin(desiredAngle) * stepDist;

    if (dist - stepDist <= 1.5) {
      this.observeCell(this.targetCell.col, this.targetCell.row);
      this.targetCell = this.pickNextCell(this.targetCell.col, this.targetCell.row, algorithm);
      return { x: tgt.x, y: tgt.y, angle: desiredAngle, moving: true };
    }

    return { x: nx, y: ny, angle: desiredAngle, moving: true };
  }

  /**
   * Modo REAL: aplica cinemática real, centrado lateral con sensores (wallKp),
   * margen de frenado frontal (frontBrakeMargin) y giro en el lugar o curva suave.
   */
  update(robot: MazeRobotState, algorithm: MazeAlgorithm, tuning: MazeMovementTuning): TankInput {
    const idle: TankInput = { forward: false, backward: false, turnLeft: false, turnRight: false };
    const cur = worldToCell(robot.x, robot.y);
    const key = `${cur.col},${cur.row}`;
    if (key !== this.lastCellKey) {
      this.lastCellKey = key;
      this.observeCell(cur.col, cur.row);
    }

    if (isGoalCell(cur.col, cur.row, this.maze.goalCells)) {
      return idle;
    }

    if (!this.targetCell) {
      this.targetCell = this.pickNextCell(cur.col, cur.row, algorithm);
    } else {
      const tc = cellToWorldCenter(this.targetCell.col, this.targetCell.row);
      if (Math.hypot(tc.x - robot.x, tc.y - robot.y) < 12) {
        this.observeCell(this.targetCell.col, this.targetCell.row);
        this.targetCell = this.pickNextCell(this.targetCell.col, this.targetCell.row, algorithm);
      }
    }

    if (!this.targetCell) return idle;
    const tgt = cellToWorldCenter(this.targetCell.col, this.targetCell.row);
    const desiredAngle = Math.atan2(tgt.y - robot.y, tgt.x - robot.x);
    const angleErr = normalizeAngle(desiredAngle - robot.angle);

    // Lectura de sensores reales
    const frontSensor = robot.sensors.find((s) => s.name === 'front');
    const leftSensor = robot.sensors.find((s) => s.name === 'left');
    const rightSensor = robot.sensors.find((s) => s.name === 'right');

    // Margen de frenado frontal para evitar BONK!
    const frontBlocked = frontSensor ? frontSensor.distance < tuning.frontBrakeMargin : false;

    // Centrado lateral proporcional con sensores (Kp lateral)
    let steeringBias = 0;
    if (tuning.wallKp > 0 && leftSensor && rightSensor) {
      const leftDist = Math.min(leftSensor.distance, 60);
      const rightDist = Math.min(rightSensor.distance, 60);
      if (leftDist < 42 || rightDist < 42) {
        // Si está más cerca de la izquierda (leftDist < rightDist), girar suave a la derecha (+)
        const latErr = (rightDist - leftDist) / 42;
        steeringBias = Math.max(-2.2, Math.min(2.2, latErr * tuning.wallKp * 3.0));
      }
    }

    const turnThreshold = tuning.pivotTurn ? 0.22 : 0.72;
    if (Math.abs(angleErr) > turnThreshold || frontBlocked) {
      return {
        forward: false,
        backward: frontBlocked && Math.abs(angleErr) < 0.25,
        turnLeft: angleErr < 0,
        turnRight: angleErr > 0,
        steeringBias: 0,
      };
    }

    return {
      forward: true,
      backward: false,
      turnLeft: angleErr < -0.08,
      turnRight: angleErr > 0.08,
      steeringBias,
    };
  }
}
