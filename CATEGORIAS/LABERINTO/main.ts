import '../../css/style.css';
import {
  CanvasPanController,
  KeyboardTracker,
  resizeCanvasToContainer,
  smoothFollow2D,
  startFrameLoop,
} from '../../src/core';
import { GameAudio, preventGameScrollKey, VFX2D } from '../../src/vfx';
import {
  CELL_SIZE_PX,
  MAZE_SIZE,
  cellToWorldCenter,
  generateMaze,
  isGoalCell,
  worldToCell,
  type CellCoord,
  type MazeData,
} from './mazeGen';
import { drawMazeMinimap, MazeHud, type MazePhase } from './mazeHud';
import { MazeAutoController } from './mazeAuto';
import { computeOptimalPath, computeWallFollowerPath } from './mazePathfinder';
import { MazePhysics } from './mazePhysics';
import {
  LABERINTO_PRESETS,
  type LaberintoPreset,
  type LaberintoPresetId,
  type MazeAlgorithm,
  type MazeControlMode,
  type MazeMovementMode,
  type MazeMovementTuning,
} from './mazePresets';

const BEST_RECORD_KEY = 'lara_maze_best_speedrun_sec';

class LaberintoApp {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly hud: MazeHud;
  private readonly audio = new GameAudio();
  private readonly vfx = new VFX2D(80, 4);
  private readonly keys: KeyboardTracker;
  private readonly pan: CanvasPanController;

  private maze: MazeData;
  private physics: MazePhysics;
  private autoCtrl: MazeAutoController;
  private optimalPath: CellCoord[];
  private rightHandPath: CellCoord[];
  private leftHandPath: CellCoord[];

  private controlMode: MazeControlMode;
  private movementMode: MazeMovementMode;
  private algorithm: MazeAlgorithm;
  private movementTuning: MazeMovementTuning;
  private showFloodNumbers: boolean;
  private showVisited: boolean;
  private fogOfWar: boolean;

  private phase: MazePhase = 'explore';
  private exploreTimeSec = 0;
  private speedRunTimeSec = 0;
  private bestSpeedRunSec: number | null = null;
  private startedMoving = false;

  private zoomMult = 1.0;
  private camX = 0;
  private camY = 0;

  private smokeTimer = 0;
  private stopLoop: (() => void) | null = null;

  private readonly onResizeBound = (): void => this.resize();

  constructor(container: HTMLElement, preset: LaberintoPreset = LABERINTO_PRESETS.lab) {
    this.container = container;
    document.title = preset.title;
    this.controlMode = preset.mode;
    this.movementMode = preset.movementMode;
    this.algorithm = preset.algorithm;
    this.movementTuning = {
      baseSpeed: preset.baseSpeed,
      turnSpeed: preset.turnSpeed,
      wallKp: preset.wallKp,
      frontBrakeMargin: preset.frontBrakeMargin,
      pivotTurn: preset.pivotTurn,
    };
    this.showFloodNumbers = preset.showFloodNumbers;
    this.showVisited = preset.showVisited;
    this.fogOfWar = preset.fogOfWar;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lara-canvas';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo crear contexto 2D para Laberinto.');
    this.ctx = ctx;
    this.container.appendChild(this.canvas);
    this.pan = new CanvasPanController(this.canvas);

    const saved = window.localStorage.getItem(BEST_RECORD_KEY);
    if (saved) {
      const num = Number(saved);
      if (Number.isFinite(num) && num > 0) this.bestSpeedRunSec = num;
    }

    this.maze = generateMaze();
    this.optimalPath = computeOptimalPath(this.maze).path;
    this.rightHandPath = computeWallFollowerPath(this.maze, 'right');
    this.leftHandPath = computeWallFollowerPath(this.maze, 'left');
    this.physics = new MazePhysics(this.maze);
    this.physics.maxForwardSpeed = this.movementTuning.baseSpeed;
    this.physics.turnSpeed = this.movementTuning.turnSpeed;
    this.autoCtrl = new MazeAutoController(this.maze);
    this.camX = this.physics.state.x;
    this.camY = this.physics.state.y;

    this.keys = new KeyboardTracker({
      onAnyKeyDown: (e) => {
        this.audio.unlock();
        preventGameScrollKey(e);
      },
      onFirstKeyDown: (code) => {
        if (code === 'KeyR') {
          this.restartPhase();
        } else if (code === 'Enter') {
          if (this.phase === 'goalExplore' || this.phase === 'goalSpeedrun') {
            this.startSpeedRun();
          }
        }
      },
    });

    this.hud = new MazeHud(this.container, preset, {
      onRestart: () => this.restartPhase(),
      onNewMaze: () => this.newMaze(),
      onStartSpeedrun: () => this.startSpeedRun(),
      onZoomChange: (z) => {
        this.zoomMult = z;
      },
      onSensorRangeChange: (cells) => {
        this.physics.sensorRangeCells = cells;
      },
      onModeChange: (mode) => {
        this.controlMode = mode;
      },
      onMovementModeChange: (mode) => {
        this.movementMode = mode;
      },
      onAlgorithmChange: (algo) => {
        this.algorithm = algo;
      },
      onBaseSpeedChange: (speed) => {
        this.movementTuning.baseSpeed = speed;
        this.physics.maxForwardSpeed = speed;
      },
      onTurnSpeedChange: (turnSpeed) => {
        this.movementTuning.turnSpeed = turnSpeed;
        this.physics.turnSpeed = turnSpeed;
      },
      onWallKpChange: (kp) => {
        this.movementTuning.wallKp = kp;
      },
      onFrontBrakeMarginChange: (margin) => {
        this.movementTuning.frontBrakeMargin = margin;
      },
      onPivotTurnChange: (pivot) => {
        this.movementTuning.pivotTurn = pivot;
      },
      onToggleFloodNumbers: (show) => {
        this.showFloodNumbers = show;
      },
      onToggleVisited: (show) => {
        this.showVisited = show;
      },
      onToggleFog: (enabled) => {
        this.fogOfWar = enabled;
      },
    });

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });

    this.resize();
    this.stopLoop = startFrameLoop((dtSec) => this.stepFrame(dtSec));
  }

  private newMaze(): void {
    this.maze = generateMaze();
    this.optimalPath = computeOptimalPath(this.maze).path;
    this.rightHandPath = computeWallFollowerPath(this.maze, 'right');
    this.leftHandPath = computeWallFollowerPath(this.maze, 'left');
    this.physics.setMaze(this.maze);
    this.autoCtrl.reset(this.maze);
    this.phase = 'explore';
    this.exploreTimeSec = 0;
    this.speedRunTimeSec = 0;
    this.startedMoving = false;
    this.clearEffects();
    this.camX = this.physics.state.x;
    this.camY = this.physics.state.y;
  }

  private restartPhase(): void {
    this.clearEffects();
    this.startedMoving = false;
    if (this.phase === 'explore' || this.phase === 'goalExplore') {
      this.phase = 'explore';
      this.exploreTimeSec = 0;
      this.physics.resetRobot(true);
      this.autoCtrl.reset(this.maze);
    } else {
      this.phase = 'speedrun';
      this.speedRunTimeSec = 0;
      this.physics.resetRobot(false);
      this.autoCtrl.reset(this.maze);
    }
    this.camX = this.physics.state.x;
    this.camY = this.physics.state.y;
  }

  private startSpeedRun(): void {
    this.clearEffects();
    this.phase = 'speedrun';
    this.speedRunTimeSec = 0;
    this.startedMoving = false;
    this.physics.resetRobot(false);
    this.autoCtrl.reset(this.maze);
    this.camX = this.physics.state.x;
    this.camY = this.physics.state.y;
  }

  private clearEffects(): void {
    this.vfx.clear();
  }

  private spawnBonk(x: number, y: number): void {
    this.vfx.spawnComic('BONK!', x, y, 0.52);
    this.vfx.spawnSparks(x, y, 6, 40, 125, 4, '#ffe600', 0.3);
  }

  private spawnConfetti(x: number, y: number): void {
    this.vfx.spawnConfetti(x, y, 36, 45, 190, 5, 1.1, 1.6);
  }

  private resize(): void {
    resizeCanvasToContainer(this.canvas, this.container, this.ctx);
  }

  private stepFrame(dtSec: number): void {
    const canDrive = this.phase === 'explore' || this.phase === 'speedrun';
    let turningSmoke = false;

    if (canDrive && this.controlMode === 'auto' && this.movementMode === 'ideal') {
      const ideal = this.autoCtrl.stepIdeal(
        dtSec,
        this.physics.state,
        this.algorithm,
        this.movementTuning.baseSpeed,
        this.movementTuning.turnSpeed,
      );
      if (ideal.moving) this.startedMoving = true;
      if (this.startedMoving && this.phase === 'explore') {
        this.exploreTimeSec += dtSec;
      } else if (this.startedMoving && this.phase === 'speedrun') {
        this.speedRunTimeSec += dtSec;
      }
      this.physics.syncIdealPose(ideal.x, ideal.y, ideal.angle, this.phase === 'explore');
    } else {
      const input =
        canDrive && this.controlMode === 'auto'
          ? this.autoCtrl.update(this.physics.state, this.algorithm, this.movementTuning)
          : this.keys.getTankInput(canDrive);

      const anyMoveInput = input.forward || input.backward || input.turnLeft || input.turnRight;
      if (canDrive && anyMoveInput) {
        this.startedMoving = true;
      }

      if (this.startedMoving && this.phase === 'explore') {
        this.exploreTimeSec += dtSec;
      } else if (this.startedMoving && this.phase === 'speedrun') {
        this.speedRunTimeSec += dtSec;
      }

      if (canDrive) {
        this.physics.step(dtSec, input, this.phase === 'explore');
        turningSmoke = input.turnLeft || input.turnRight;
      }
    }

    const st = this.physics.state;

    // Humo al girar sobre su eje (tanque)
    this.smokeTimer = Math.max(0, this.smokeTimer - dtSec);
    if (canDrive && turningSmoke && this.smokeTimer <= 0) {
      const side = st.angularVelocity < 0 ? 1 : -1;
      const nx = -Math.sin(st.angle) * side;
      const ny = Math.cos(st.angle) * side;
      this.vfx.spawnParticle(
        st.x + nx * 11,
        st.y + ny * 11,
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
        5,
        '#cbd5e1',
        0.38,
      );
      this.smokeTimer = 0.065;
    }

    // Chispas + BONK! al tocar pared
    for (const ev of this.physics.drainEvents()) {
      if (ev.type === 'wallHit') {
        this.spawnBonk(ev.x, ev.y);
        this.audio.playCollision('maze|wall', ev.force * 0.08, 'wall');
      }
    }

    // Llegada a la meta 2×2
    if (st.inGoal && this.phase === 'explore') {
      this.phase = 'goalExplore';
      this.spawnConfetti(st.x, st.y);
      this.audio.playGoal();
    } else if (st.inGoal && this.phase === 'speedrun') {
      this.phase = 'goalSpeedrun';
      if (this.bestSpeedRunSec === null || this.speedRunTimeSec < this.bestSpeedRunSec) {
        this.bestSpeedRunSec = this.speedRunTimeSec;
        window.localStorage.setItem(BEST_RECORD_KEY, String(this.bestSpeedRunSec));
      }
      this.spawnConfetti(st.x, st.y);
      this.audio.playGoal();
    }

    // Actualizar partículas y BONKs
    this.vfx.update(dtSec);

    // Seguimiento suave de cámara
    const nextCam = smoothFollow2D(this.camX, this.camY, st.x, st.y, 7.5, dtSec);
    this.camX = nextCam.x;
    this.camY = nextCam.y;

    this.draw();
    this.hud.update(
      this.phase,
      this.exploreTimeSec,
      this.speedRunTimeSec,
      this.bestSpeedRunSec,
      Math.max(0, this.optimalPath.length - 1),
      Math.max(0, this.rightHandPath.length - 1),
      Math.max(0, this.leftHandPath.length - 1),
    );
  }

  private draw(): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const revealAll = !this.fogOfWar || this.phase !== 'explore';

    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    const baseZoom = Math.max(1.15, Math.min(1.55, Math.min(w, h) / 480));
    const zoom = baseZoom * this.zoomMult;

    ctx.save();
    ctx.translate(
      Math.round(w * 0.5 - this.camX * zoom + this.pan.offsetX),
      Math.round(h * 0.5 - this.camY * zoom + this.pan.offsetY),
    );
    ctx.scale(zoom, zoom);

    // 1. Celdas del laberinto (con niebla en Fase 1 — Exploración)
    for (let row = 0; row < MAZE_SIZE; row++) {
      const yTop = (MAZE_SIZE - 1 - row) * CELL_SIZE_PX;
      for (let col = 0; col < MAZE_SIZE; col++) {
        const xLeft = col * CELL_SIZE_PX;
        const seen = revealAll || this.physics.discovered[row][col];

        if (!seen) {
          ctx.fillStyle = '#070a12';
          ctx.fillRect(xLeft, yTop, CELL_SIZE_PX, CELL_SIZE_PX);
          ctx.fillStyle = '#111827';
          ctx.fillRect(xLeft + 34, yTop + 34, 8, 8);
          continue;
        }

        if (isGoalCell(col, row, this.maze.goalCells)) {
          // Meta central 2×2 llamativa (ajedrezado dorado/verde)
          const sub = CELL_SIZE_PX / 2;
          for (let sy = 0; sy < 2; sy++) {
            for (let sx = 0; sx < 2; sx++) {
              ctx.fillStyle = (sx + sy + col + row) % 2 === 0 ? '#facc15' : '#16a34a';
              ctx.fillRect(xLeft + sx * sub, yTop + sy * sub, sub, sub);
            }
          }
        } else if (col === 0 && row === 0) {
          ctx.fillStyle = '#1e3a5f';
          ctx.fillRect(xLeft, yTop, CELL_SIZE_PX, CELL_SIZE_PX);
        } else {
          ctx.fillStyle = (col + row) % 2 === 0 ? '#1b2638' : '#1f2c40';
          ctx.fillRect(xLeft, yTop, CELL_SIZE_PX, CELL_SIZE_PX);
        }

        // Capa de celdas visitadas
        const wasVisited =
          this.controlMode === 'auto'
            ? this.autoCtrl.visited[row][col]
            : this.physics.discovered[row][col];
        if (this.showVisited && wasVisited && !isGoalCell(col, row, this.maze.goalCells)) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
          ctx.fillRect(xLeft + 3, yTop + 3, CELL_SIZE_PX - 6, CELL_SIZE_PX - 6);
        }

        // Capa de números Flood Fill (distancias estimadas a la meta)
        if (this.showFloodNumbers) {
          const dist = this.autoCtrl.floodDistances[row][col];
          if (dist < 999) {
            ctx.fillStyle = isGoalCell(col, row, this.maze.goalCells)
              ? '#0f172a'
              : 'rgba(226, 232, 240, 0.85)';
            ctx.font = 'bold 16px "VT323", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(dist), xLeft + CELL_SIZE_PX / 2, yTop + CELL_SIZE_PX / 2);
          }
        }
      }
    }

    // 2. Comparativa de rutas al llegar a la meta / Speed Run:
    //    - Mano Derecha (verde), Mano Izquierda (naranja) y Óptimo BFS (cian)
    if (revealAll) {
      const drawPolyPath = (
        pts: CellCoord[],
        color: string,
        width: number,
        offsetPx: number,
        dashed = false,
      ): void => {
        if (pts.length < 2) return;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const c = cellToWorldCenter(pts[i].col, pts[i].row);
          if (i === 0) ctx.moveTo(c.x + offsetPx, c.y + offsetPx);
          else ctx.lineTo(c.x + offsetPx, c.y + offsetPx);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        if (dashed) ctx.setLineDash([8, 6]);
        ctx.stroke();
        if (dashed) ctx.setLineDash([]);
      };

      drawPolyPath(this.rightHandPath, 'rgba(34, 197, 94, 0.78)', 3.5, 5, false);
      drawPolyPath(this.leftHandPath, 'rgba(249, 115, 22, 0.78)', 3.5, -5, false);
      drawPolyPath(this.optimalPath, 'rgba(56, 189, 248, 0.35)', 10, 0, false);
      drawPolyPath(this.optimalPath, '#38bdf8', 3, 0, true);
    }

    // 3. Rastro de migas de pan durante Exploración
    if (this.phase === 'explore') {
      ctx.fillStyle = 'rgba(254, 240, 138, 0.48)';
      for (const crumb of this.physics.breadcrumbs) {
        ctx.fillRect(Math.round(crumb.x) - 2, Math.round(crumb.y) - 2, 4, 4);
      }
    }

    // 4. Paredes (en Exploración solo se muestran las paredes efectivamente tocadas por un rayo sensor)
    const wallThick = 5;
    ctx.fillStyle = '#f8fafc';
    for (const seg of this.maze.walls) {
      if (!revealAll && !this.physics.discoveredWalls.has(seg)) continue;

      const minX = Math.min(seg.x1, seg.x2) - wallThick / 2;
      const minY = Math.min(seg.y1, seg.y2) - wallThick / 2;
      const sw = Math.abs(seg.x2 - seg.x1) + wallThick;
      const sh = Math.abs(seg.y2 - seg.y1) + wallThick;
      ctx.fillStyle = '#0b0e14';
      ctx.fillRect(minX - 1, minY - 1, sw + 2, sh + 2);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(minX, minY, sw, sh);
    }

    // 5. Tres rayos de sensores IR virtuales (verde / amarillo / rojo)
    const st = this.physics.state;
    for (const sensor of st.sensors) {
      const ox = st.x + Math.cos(sensor.angle) * (st.radius * 0.6);
      const oy = st.y + Math.sin(sensor.angle) * (st.radius * 0.6);
      const color =
        sensor.zone === 'danger'
          ? '#ef4444'
          : sensor.zone === 'warn'
            ? '#facc15'
            : '#22c55e';

      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(sensor.hitX, sensor.hitY);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.fillRect(Math.round(sensor.hitX) - 2.5, Math.round(sensor.hitY) - 2.5, 5, 5);
    }

    // 6. Robot Micromouse pixel art (tipo tanque)
    ctx.save();
    ctx.translate(Math.round(st.x), Math.round(st.y));
    ctx.rotate(st.angle);
    // Ruedas laterales
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(-9, -15, 18, 5);
    ctx.fillRect(-9, 10, 18, 5);
    // Chasis bordó LARA
    ctx.fillStyle = '#a1122f';
    ctx.fillRect(-12, -10, 24, 20);
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 2;
    ctx.strokeRect(-12, -10, 24, 20);
    // Punta frontal / sensores
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(8, -7, 4, 14);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(-4, -3, 6, 6);
    ctx.restore();

    // 7. Partículas (humo al girar, chispas de pared, confeti) y 8. Carteles BONK!
    this.vfx.drawParticles(ctx, true);
    this.vfx.drawComicPopups(ctx, {
      offsetY: 10,
      riseY: 14,
      scale: 1,
      outerHalfW: 28,
      outerHalfH: 12,
      innerHalfW: 24,
      innerHalfH: 9,
      lineWidth: 2,
      font: 'bold 10px "Press Start 2P", monospace',
      roundCoords: true,
    });

    ctx.restore();

    // 9. Minimapa / radar 8×8 de descubrimiento (arriba derecha)
    const curCell = worldToCell(st.x, st.y);
    drawMazeMinimap(
      ctx,
      this.maze,
      this.physics.discovered,
      this.optimalPath,
      curCell.col,
      curCell.row,
      revealAll,
      w,
    );
  }

  dispose(): void {
    this.stopLoop?.();
    this.stopLoop = null;
    window.removeEventListener('resize', this.onResizeBound);
    this.keys.dispose();
    this.pan.dispose();
    this.hud.dispose();
    this.audio.dispose();
    this.canvas.remove();
  }
}

export function initLaberinto(
  container: HTMLElement,
  preset: LaberintoPreset = LABERINTO_PRESETS.lab,
): LaberintoApp {
  return new LaberintoApp(container, preset);
}

const container = document.getElementById('maze-container');
if (container) {
  const presetId = (container.dataset.preset as LaberintoPresetId | undefined) ?? 'lab';
  const preset = LABERINTO_PRESETS[presetId] ?? LABERINTO_PRESETS.lab;
  const app = initLaberinto(container, preset);
  window.addEventListener('beforeunload', () => app.dispose());
}
