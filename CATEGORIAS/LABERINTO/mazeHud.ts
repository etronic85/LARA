import { formatMMSSHundredths } from '../../src/core';
import { bindRangeSliderBlur } from '../../src/vfx';
import { MAZE_SIZE, isGoalCell, type CellCoord, type MazeData } from './mazeGen';
import type {
  LaberintoPreset,
  MazeAlgorithm,
  MazeControlMode,
  MazeMovementMode,
} from './mazePresets';

export type MazePhase = 'explore' | 'goalExplore' | 'speedrun' | 'goalSpeedrun';

export interface MazeHudCallbacks {
  onRestart: () => void;
  onNewMaze: () => void;
  onStartSpeedrun: () => void;
  onZoomChange: (zoom: number) => void;
  onSensorRangeChange: (cells: number) => void;
  onModeChange: (mode: MazeControlMode) => void;
  onMovementModeChange: (mode: MazeMovementMode) => void;
  onAlgorithmChange: (algo: MazeAlgorithm) => void;
  onBaseSpeedChange: (speed: number) => void;
  onTurnSpeedChange: (turnSpeed: number) => void;
  onWallKpChange: (kp: number) => void;
  onFrontBrakeMarginChange: (margin: number) => void;
  onPivotTurnChange: (pivot: boolean) => void;
  onToggleFloodNumbers: (show: boolean) => void;
  onToggleVisited: (show: boolean) => void;
  onToggleFog: (enabled: boolean) => void;
}

export function formatMazeTime(sec: number): string {
  return formatMMSSHundredths(sec);
}

export class MazeHud {
  readonly root: HTMLDivElement;
  private readonly phaseEl: HTMLElement;
  private readonly exploreEl: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly recordEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly bannerTitleEl: HTMLElement;
  private readonly bannerSubEl: HTMLElement;
  private readonly bannerBtnEl: HTMLButtonElement;
  private readonly zoomSlider: HTMLInputElement;
  private readonly zoomVal: HTMLElement;
  private readonly sensorSlider: HTMLInputElement;
  private readonly sensorVal: HTMLElement;
  private readonly legendBox: HTMLElement;
  private readonly legendOptEl: HTMLElement;
  private readonly legendRightEl: HTMLElement;
  private readonly legendLeftEl: HTMLElement;
  private readonly modeManualBtn: HTMLButtonElement;
  private readonly modeAutoBtn: HTMLButtonElement;
  private readonly moveIdealBtn: HTMLButtonElement;
  private readonly moveRealBtn: HTMLButtonElement;
  private readonly moveModeNote: HTMLElement;
  private readonly realControlsBox: HTMLElement;
  private readonly algoSelect: HTMLSelectElement;
  private readonly baseSpeedSlider: HTMLInputElement;
  private readonly baseSpeedVal: HTMLElement;
  private readonly turnSpeedSlider: HTMLInputElement;
  private readonly turnSpeedVal: HTMLElement;
  private readonly wallKpSlider: HTMLInputElement;
  private readonly wallKpVal: HTMLElement;
  private readonly frontBrakeSlider: HTMLInputElement;
  private readonly frontBrakeVal: HTMLElement;
  private readonly pivotBtn: HTMLButtonElement;
  private readonly floodBtn: HTMLButtonElement;
  private readonly visitedBtn: HTMLButtonElement;
  private readonly fogBtn: HTMLButtonElement;
  private pivotTurn: boolean;
  private showFlood: boolean;
  private showVisited: boolean;
  private fogEnabled: boolean;

  constructor(container: HTMLElement, preset: LaberintoPreset, callbacks: MazeHudCallbacks) {
    this.pivotTurn = preset.pivotTurn;
    this.showFlood = preset.showFloodNumbers;
    this.showVisited = preset.showVisited;
    this.fogEnabled = preset.fogOfWar;
    this.root = document.createElement('div');
    this.root.className = 'lara-hud';
    const modeSwitchStyle = preset.showModeSwitch ? '' : 'style="display:none;"';
    const moveSwitchStyle = preset.showMovementSwitch ? '' : 'style="display:none;"';
    const algoPanelStyle = preset.showAlgoPanel ? '' : 'style="display:none;"';
    const movePanelStyle = preset.showMovementPanel
      ? 'left:auto;right:18px;top:228px;max-height:calc(100vh - 285px);overflow-y:auto;'
      : 'display:none;';
    this.root.innerHTML = `
      <header class="lara-topbar">
        <div class="lara-topbar-actions">
          <a class="lara-btn lara-btn-menu-link" href="../../index.html?menu=1">MENÚ</a>
          <button class="lara-btn lara-btn-reset" data-role="reset-btn" type="button">RESET [R]</button>
          <button class="lara-btn lara-btn-side" data-role="new-btn" type="button">NUEVO</button>
          <div class="lara-mode-switch" role="group" aria-label="Modo de control" ${modeSwitchStyle}>
            <button class="lara-mode-tab ${preset.mode === 'manual' ? 'is-active' : ''}" data-role="mode-manual" type="button">MANUAL</button>
            <button class="lara-mode-tab ${preset.mode === 'auto' ? 'is-active' : ''}" data-role="mode-auto" type="button">AUTO</button>
          </div>
          <div class="lara-mode-switch" role="group" aria-label="Modo de movimiento" ${moveSwitchStyle}>
            <button class="lara-mode-tab ${preset.movementMode === 'ideal' ? 'is-active' : ''}" data-role="move-ideal" type="button">IDEAL</button>
            <button class="lara-mode-tab ${preset.movementMode === 'real' ? 'is-active' : ''}" data-role="move-real" type="button">REAL</button>
          </div>
        </div>

        <div class="lara-race-stats">
          <div class="lara-stat-box">
            <span class="lara-stat-label">FASE</span>
            <span class="lara-stat-val" data-role="phase">EXPLORAR</span>
          </div>
          <div class="lara-stat-box lara-stat-dark">
            <span class="lara-stat-label">EXPLORACIÓN</span>
            <span class="lara-stat-val lara-val-white" data-role="explore-time">0:00.00</span>
          </div>
          <div class="lara-stat-box lara-stat-dark">
            <span class="lara-stat-label">SPEED RUN</span>
            <span class="lara-stat-val lara-val-white" data-role="speed-time">0:00.00</span>
          </div>
          <div class="lara-stat-box">
            <span class="lara-stat-label">RÉCORD</span>
            <span class="lara-stat-val" data-role="record">--</span>
          </div>
        </div>
      </header>

      <aside class="lara-tuning-panel" aria-label="Ajustes de Laberinto y Algoritmo">
        <div class="lara-tuning-title">CÁMARA Y ALGORITMO</div>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">ZOOM</span>
          <input
            class="lara-tuning-slider"
            data-role="zoom-slider"
            type="range"
            min="1"
            max="2.2"
            step="0.1"
            value="1.0"
          />
          <span class="lara-tuning-value" data-role="zoom-val">1.0x</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">RANGO SENSOR</span>
          <input
            class="lara-tuning-slider"
            data-role="sensor-slider"
            type="range"
            min="0.8"
            max="5.0"
            step="0.2"
            value="2.4"
          />
          <span class="lara-tuning-value" data-role="sensor-val">2.4 cel</span>
        </label>
        <div ${algoPanelStyle} style="${preset.showAlgoPanel ? 'border-top:2px solid #334155;padding-top:8px;display:flex;flex-direction:column;gap:6px;' : 'display:none;'}">
          <div class="lara-tuning-label">ALGORITMO AUTO</div>
          <select class="lara-auto-select" data-role="algo-select" aria-label="Algoritmo autónomo">
            <option value="floodfill" ${preset.algorithm === 'floodfill' ? 'selected' : ''}>FLOOD FILL</option>
            <option value="dfs" ${preset.algorithm === 'dfs' ? 'selected' : ''}>DFS (BACKTRACK)</option>
            <option value="left" ${preset.algorithm === 'left' ? 'selected' : ''}>MANO IZQ</option>
            <option value="right" ${preset.algorithm === 'right' ? 'selected' : ''}>MANO DER</option>
          </select>
          <div class="lara-tuning-label" style="margin-top:2px;">CAPAS VISUALES</div>
          <button class="lara-real-btn ${preset.showFloodNumbers ? 'is-real-on' : ''}" data-role="toggle-flood" type="button">
            DISTANCIAS: ${preset.showFloodNumbers ? 'ON' : 'OFF'}
          </button>
          <button class="lara-real-btn ${preset.showVisited ? 'is-real-on' : ''}" data-role="toggle-visited" type="button">
            VISITADAS: ${preset.showVisited ? 'ON' : 'OFF'}
          </button>
          <button class="lara-real-btn ${preset.fogOfWar ? 'is-real-on' : ''}" data-role="toggle-fog" type="button">
            NIEBLA: ${preset.fogOfWar ? 'ON' : 'OFF'}
          </button>
        </div>
        <div data-role="path-legend" hidden style="border-top:2px solid #334155;padding-top:8px;display:flex;flex-direction:column;gap:5px;font-family:'VT323',monospace;font-size:16px;">
          <div class="lara-tuning-label" style="margin-bottom:2px;">LEYENDA RUTAS</div>
          <div style="display:flex;align-items:center;justify-content:space-between;color:#38bdf8;">
            <span>┅ ÓPTIMO (BFS)</span>
            <strong data-role="leg-opt">--</strong>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;color:#22c55e;">
            <span>━ MANO DER.</span>
            <strong data-role="leg-right">--</strong>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;color:#f97316;">
            <span>━ MANO IZQ.</span>
            <strong data-role="leg-left">--</strong>
          </div>
        </div>
      </aside>

      <aside class="lara-tuning-panel" aria-label="Ajustes de Movimiento" style="${movePanelStyle}">
        <div class="lara-tuning-title">MOVIMIENTO</div>
        <div data-role="move-mode-note" style="font-family:'VT323',monospace;font-size:15px;color:#fde047;background:#0f172a;border:1px solid #334155;padding:4px 6px;">
          ${preset.movementMode === 'ideal' ? 'MODO IDEAL: celda a celda sin BONK!' : 'MODO REAL: física + sensores activos'}
        </div>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">VEL. AVANCE</span>
          <input
            class="lara-tuning-slider"
            data-role="base-speed-slider"
            type="range"
            min="80"
            max="280"
            step="5"
            value="${preset.baseSpeed}"
          />
          <span class="lara-tuning-value" data-role="base-speed-val">${preset.baseSpeed} px/s</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">VEL. GIRO</span>
          <input
            class="lara-tuning-slider"
            data-role="turn-speed-slider"
            type="range"
            min="1.5"
            max="6.0"
            step="0.1"
            value="${preset.turnSpeed.toFixed(1)}"
          />
          <span class="lara-tuning-value" data-role="turn-speed-val">${preset.turnSpeed.toFixed(1)} r/s</span>
        </label>
        <div data-role="real-controls-box" style="display:flex;flex-direction:column;gap:8px;opacity:${preset.movementMode === 'real' ? '1' : '0.45'};pointer-events:${preset.movementMode === 'real' ? 'auto' : 'none'};">
          <label class="lara-tuning-item">
            <span class="lara-tuning-label">Kp LATERAL</span>
            <input
              class="lara-tuning-slider"
              data-role="wall-kp-slider"
              type="range"
              min="0"
              max="1.5"
              step="0.05"
              value="${preset.wallKp.toFixed(2)}"
            />
            <span class="lara-tuning-value" data-role="wall-kp-val">${preset.wallKp.toFixed(2)}</span>
          </label>
          <label class="lara-tuning-item">
            <span class="lara-tuning-label">FRENO FRONTAL</span>
            <input
              class="lara-tuning-slider"
              data-role="front-brake-slider"
              type="range"
              min="12"
              max="56"
              step="2"
              value="${preset.frontBrakeMargin}"
            />
            <span class="lara-tuning-value" data-role="front-brake-val">${preset.frontBrakeMargin} px</span>
          </label>
          <button class="lara-real-btn ${preset.pivotTurn ? 'is-real-on' : ''}" data-role="toggle-pivot" type="button">
            GIRO: ${preset.pivotTurn ? 'EN LUGAR' : 'CURVA'}
          </button>
        </div>
      </aside>

      <div class="lara-race-banner" data-role="banner" hidden>
        <div class="lara-race-banner-title" data-role="banner-title"></div>
        <div class="lara-race-banner-sub" data-role="banner-sub"></div>
        <button class="lara-btn lara-btn-primary" data-role="banner-btn" type="button" style="margin-top:14px;">
          CONTINUAR
        </button>
      </div>

      <footer class="lara-bottombar">
        <div class="lara-controls">
          ↑/W AVANZAR · ↓/S FRENAR/ATRÁS · ←/A →/D GIRAR (TANQUE) · R REINICIAR
        </div>
        <div class="lara-gauges">
          <span class="lara-speed-readout" style="font-size:8px;color:#86efac;">● LEJOS</span>
          <span class="lara-speed-readout" style="font-size:8px;color:#fde047;">● MEDIO</span>
          <span class="lara-speed-readout" style="font-size:8px;color:#f87171;">● CERCA</span>
        </div>
      </footer>
    `;
    container.appendChild(this.root);

    const q = <T extends HTMLElement>(role: string): T => {
      const el = this.root.querySelector(`[data-role="${role}"]`);
      if (!el) throw new Error(`Maze HUD missing: ${role}`);
      return el as T;
    };

    this.phaseEl = q('phase');
    this.exploreEl = q('explore-time');
    this.speedEl = q('speed-time');
    this.recordEl = q('record');
    this.bannerEl = q('banner');
    this.bannerTitleEl = q('banner-title');
    this.bannerSubEl = q('banner-sub');
    this.bannerBtnEl = q<HTMLButtonElement>('banner-btn');
    this.zoomSlider = q<HTMLInputElement>('zoom-slider');
    this.zoomVal = q('zoom-val');
    this.sensorSlider = q<HTMLInputElement>('sensor-slider');
    this.sensorVal = q('sensor-val');
    this.legendBox = q('path-legend');
    this.legendOptEl = q('leg-opt');
    this.legendRightEl = q('leg-right');
    this.legendLeftEl = q('leg-left');
    this.modeManualBtn = q<HTMLButtonElement>('mode-manual');
    this.modeAutoBtn = q<HTMLButtonElement>('mode-auto');
    this.moveIdealBtn = q<HTMLButtonElement>('move-ideal');
    this.moveRealBtn = q<HTMLButtonElement>('move-real');
    this.moveModeNote = q('move-mode-note');
    this.realControlsBox = q('real-controls-box');
    this.algoSelect = q<HTMLSelectElement>('algo-select');
    this.baseSpeedSlider = q<HTMLInputElement>('base-speed-slider');
    this.baseSpeedVal = q('base-speed-val');
    this.turnSpeedSlider = q<HTMLInputElement>('turn-speed-slider');
    this.turnSpeedVal = q('turn-speed-val');
    this.wallKpSlider = q<HTMLInputElement>('wall-kp-slider');
    this.wallKpVal = q('wall-kp-val');
    this.frontBrakeSlider = q<HTMLInputElement>('front-brake-slider');
    this.frontBrakeVal = q('front-brake-val');
    this.pivotBtn = q<HTMLButtonElement>('toggle-pivot');
    this.floodBtn = q<HTMLButtonElement>('toggle-flood');
    this.visitedBtn = q<HTMLButtonElement>('toggle-visited');
    this.fogBtn = q<HTMLButtonElement>('toggle-fog');

    const applyMovementModeUI = (mode: MazeMovementMode): void => {
      this.moveIdealBtn.classList.toggle('is-active', mode === 'ideal');
      this.moveRealBtn.classList.toggle('is-active', mode === 'real');
      this.moveModeNote.textContent =
        mode === 'ideal'
          ? 'MODO IDEAL: celda a celda sin BONK!'
          : 'MODO REAL: física + sensores activos';
      this.realControlsBox.style.opacity = mode === 'real' ? '1' : '0.45';
      this.realControlsBox.style.pointerEvents = mode === 'real' ? 'auto' : 'none';
    };

    this.moveIdealBtn.addEventListener('click', () => {
      this.moveIdealBtn.blur();
      applyMovementModeUI('ideal');
      callbacks.onMovementModeChange('ideal');
    });
    this.moveRealBtn.addEventListener('click', () => {
      this.moveRealBtn.blur();
      applyMovementModeUI('real');
      callbacks.onMovementModeChange('real');
    });

    bindRangeSliderBlur(
      this.baseSpeedSlider,
      (v) => callbacks.onBaseSpeedChange(v),
      this.baseSpeedVal,
      (v) => `${Math.round(v)} px/s`,
    );
    bindRangeSliderBlur(
      this.turnSpeedSlider,
      (v) => callbacks.onTurnSpeedChange(v),
      this.turnSpeedVal,
      (v) => `${v.toFixed(1)} r/s`,
    );
    bindRangeSliderBlur(
      this.wallKpSlider,
      (v) => callbacks.onWallKpChange(v),
      this.wallKpVal,
      (v) => v.toFixed(2),
    );
    bindRangeSliderBlur(
      this.frontBrakeSlider,
      (v) => callbacks.onFrontBrakeMarginChange(v),
      this.frontBrakeVal,
      (v) => `${Math.round(v)} px`,
    );
    this.pivotBtn.addEventListener('click', () => {
      this.pivotBtn.blur();
      this.pivotTurn = !this.pivotTurn;
      this.pivotBtn.classList.toggle('is-real-on', this.pivotTurn);
      this.pivotBtn.textContent = `GIRO: ${this.pivotTurn ? 'EN LUGAR' : 'CURVA'}`;
      callbacks.onPivotTurnChange(this.pivotTurn);
    });

    this.modeManualBtn.addEventListener('click', () => {
      this.modeManualBtn.blur();
      this.modeManualBtn.classList.add('is-active');
      this.modeAutoBtn.classList.remove('is-active');
      callbacks.onModeChange('manual');
    });
    this.modeAutoBtn.addEventListener('click', () => {
      this.modeAutoBtn.blur();
      this.modeAutoBtn.classList.add('is-active');
      this.modeManualBtn.classList.remove('is-active');
      callbacks.onModeChange('auto');
    });
    this.algoSelect.addEventListener('change', () => {
      this.algoSelect.blur();
      callbacks.onAlgorithmChange(this.algoSelect.value as MazeAlgorithm);
    });
    this.floodBtn.addEventListener('click', () => {
      this.floodBtn.blur();
      this.showFlood = !this.showFlood;
      this.floodBtn.classList.toggle('is-real-on', this.showFlood);
      this.floodBtn.textContent = `DISTANCIAS: ${this.showFlood ? 'ON' : 'OFF'}`;
      callbacks.onToggleFloodNumbers(this.showFlood);
    });
    this.visitedBtn.addEventListener('click', () => {
      this.visitedBtn.blur();
      this.showVisited = !this.showVisited;
      this.visitedBtn.classList.toggle('is-real-on', this.showVisited);
      this.visitedBtn.textContent = `VISITADAS: ${this.showVisited ? 'ON' : 'OFF'}`;
      callbacks.onToggleVisited(this.showVisited);
    });
    this.fogBtn.addEventListener('click', () => {
      this.fogBtn.blur();
      this.fogEnabled = !this.fogEnabled;
      this.fogBtn.classList.toggle('is-real-on', this.fogEnabled);
      this.fogBtn.textContent = `NIEBLA: ${this.fogEnabled ? 'ON' : 'OFF'}`;
      callbacks.onToggleFog(this.fogEnabled);
    });

    q<HTMLButtonElement>('reset-btn').addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      callbacks.onRestart();
    });
    q<HTMLButtonElement>('new-btn').addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      callbacks.onNewMaze();
    });
    this.bannerBtnEl.addEventListener('click', () => {
      this.bannerBtnEl.blur();
      callbacks.onStartSpeedrun();
    });

    bindRangeSliderBlur(
      this.zoomSlider,
      (z) => callbacks.onZoomChange(z),
      this.zoomVal,
      (z) => `${z.toFixed(1)}x`,
    );
    bindRangeSliderBlur(
      this.sensorSlider,
      (c) => callbacks.onSensorRangeChange(c),
      this.sensorVal,
      (c) => `${c.toFixed(1)} cel`,
    );
  }

  update(
    phase: MazePhase,
    exploreTimeSec: number,
    speedRunTimeSec: number,
    bestSpeedRunSec: number | null,
    optSteps = 0,
    rightSteps = 0,
    leftSteps = 0,
  ): void {
    this.phaseEl.textContent =
      phase === 'explore' || phase === 'goalExplore' ? 'EXPLORAR' : 'SPEED RUN';
    this.exploreEl.textContent = formatMazeTime(exploreTimeSec);
    this.speedEl.textContent = formatMazeTime(speedRunTimeSec);
    this.recordEl.textContent =
      bestSpeedRunSec !== null ? formatMazeTime(bestSpeedRunSec) : '--';

    const showLegend = phase !== 'explore';
    this.legendBox.hidden = !showLegend;
    this.legendBox.style.display = showLegend ? 'flex' : 'none';
    if (showLegend) {
      this.legendOptEl.textContent = `${optSteps} p`;
      this.legendRightEl.textContent = `${rightSteps} p`;
      this.legendLeftEl.textContent = `${leftSteps} p`;
    }

    if (phase === 'goalExplore') {
      this.bannerTitleEl.textContent = '¡META 2×2!';
      this.bannerSubEl.textContent = `Exploración: ${formatMazeTime(exploreTimeSec)} · Ruta óptima desbloqueada`;
      this.bannerBtnEl.textContent = 'SPEED RUN [ENTER]';
      this.bannerEl.hidden = false;
    } else if (phase === 'goalSpeedrun') {
      this.bannerTitleEl.textContent = '¡SPEED RUN OK!';
      const rec = bestSpeedRunSec !== null ? formatMazeTime(bestSpeedRunSec) : '--';
      this.bannerSubEl.textContent = `Tiempo: ${formatMazeTime(speedRunTimeSec)} · Récord: ${rec}`;
      this.bannerBtnEl.textContent = 'OTRA VEZ [ENTER]';
      this.bannerEl.hidden = false;
    } else {
      this.bannerEl.hidden = true;
    }
  }

  dispose(): void {
    this.root.remove();
  }
}

/** Radar / minimapa 8×8 de descubrimiento en la esquina superior derecha. */
export function drawMazeMinimap(
  ctx: CanvasRenderingContext2D,
  maze: MazeData,
  discovered: boolean[][],
  optimalPath: CellCoord[],
  robotCol: number,
  robotRow: number,
  revealAll: boolean,
  canvasW: number,
): void {
  const cellPx = 14;
  const pad = 6;
  const sizePx = MAZE_SIZE * cellPx + pad * 2;
  const x0 = canvasW - sizePx - 18;
  const y0 = 92;

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
  ctx.fillRect(x0, y0, sizePx, sizePx);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.strokeRect(x0, y0, sizePx, sizePx);

  for (let row = 0; row < MAZE_SIZE; row++) {
    const py = y0 + pad + (MAZE_SIZE - 1 - row) * cellPx;
    for (let col = 0; col < MAZE_SIZE; col++) {
      const px = x0 + pad + col * cellPx;
      const seen = revealAll || discovered[row][col];

      if (!seen) {
        ctx.fillStyle = '#090d16';
        ctx.fillRect(px, py, cellPx, cellPx);
        continue;
      }

      if (isGoalCell(col, row, maze.goalCells)) {
        ctx.fillStyle = (col + row) % 2 === 0 ? '#facc15' : '#22c55e';
      } else {
        ctx.fillStyle = '#1e293b';
      }
      ctx.fillRect(px, py, cellPx, cellPx);

      const w = maze.cells[row][col];
      ctx.fillStyle = '#f8fafc';
      if (w.north) ctx.fillRect(px, py, cellPx, 2);
      if (w.south) ctx.fillRect(px, py + cellPx - 2, cellPx, 2);
      if (w.west) ctx.fillRect(px, py, 2, cellPx);
      if (w.east) ctx.fillRect(px + cellPx - 2, py, 2, cellPx);
    }
  }

  // Ruta óptima en Speed Run
  if (revealAll && optimalPath.length > 1) {
    ctx.beginPath();
    for (let i = 0; i < optimalPath.length; i++) {
      const c = optimalPath[i];
      const px = x0 + pad + (c.col + 0.5) * cellPx;
      const py = y0 + pad + (MAZE_SIZE - 1 - c.row + 0.5) * cellPx;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Punto del robot
  const rx = x0 + pad + (robotCol + 0.5) * cellPx;
  const ry = y0 + pad + (MAZE_SIZE - 1 - robotRow + 0.5) * cellPx;
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(Math.round(rx) - 3, Math.round(ry) - 3, 6, 6);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(rx) - 3, Math.round(ry) - 3, 6, 6);

  ctx.restore();
}
