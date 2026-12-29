import '../../css/style.css';
import { resizeCanvasToContainer, startFrameLoop } from '../../src/core';
import {
  computeGhostStraights,
  computeTopology,
  getArcPorts,
  getConnectedPortKeys,
  GRID_COARSE_CM,
  GRID_FINE_CM,
  GUIDE_LINE_WIDTH_CM,
  hitTestArc,
  LANE_OFFSET_CM,
  pointToSegmentDist,
  TRACK_WIDTH_CM,
  type ArcPiece,
  type CurveAngleDeg,
  type CurveRadiusCm,
  type GhostStraight,
  type StraightPiece,
} from './editorModel';

const DEG2RAD = Math.PI / 180;

interface CurvePreset {
  id: string;
  label: string;
  sweepDeg: CurveAngleDeg;
  radiusCm: CurveRadiusCm;
}

const CURVE_PRESETS: CurvePreset[] = [
  { id: '90-40', label: '90° · R40', sweepDeg: 90, radiusCm: 40 },
  { id: '45-40', label: '45° · R40', sweepDeg: 45, radiusCm: 40 },
];

class TrackEditorApp {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly hudRoot: HTMLDivElement;

  private arcs: ArcPiece[] = [];
  private straights: StraightPiece[] = [];
  private ghosts: GhostStraight[] = [];
  private nextId = 1;

  // Cámara (pan + zoom en px/cm)
  private camX = 0;
  private camY = 0;
  private pxPerCm = 1.8;

  // Estado de herramienta y puntero
  private activeTool: 'curve' | 'bridge' | 'start' = 'curve';
  private selectedPreset: CurvePreset = CURVE_PRESETS[0];
  private rotationDeg = 0;
  private mouseScreenX = 0;
  private mouseScreenY = 0;
  private mouseInside = false;
  private hoveredGhostIdx = -1;
  private hoveredStraightIdx = -1;
  private hoveredInvalidToolTarget = false;
  private isPanning = false;
  private spaceDown = false;
  private panStartScreenX = 0;
  private panStartScreenY = 0;
  private panStartCamX = 0;
  private panStartCamY = 0;
  private rightClickMoved = false;

  // Referencias HUD
  private statArcsEl!: HTMLElement;
  private statStraightsEl!: HTMLElement;
  private statBridgesEl!: HTMLElement;
  private statStatusEl!: HTMLElement;
  private statLengthEl!: HTMLElement;
  private statBalanceEl!: HTMLElement;
  private rotLabelEl!: HTMLElement;
  private paletteBtns: HTMLButtonElement[] = [];
  private bridgeToolBtn!: HTMLButtonElement;
  private startToolBtn!: HTMLButtonElement;
  private exportBtn!: HTMLButtonElement;

  private stopLoop: (() => void) | null = null;
  private readonly onResizeBound = (): void => this.resize();
  private readonly onKeyDownBound = (e: KeyboardEvent): void => this.handleKeyDown(e);
  private readonly onKeyUpBound = (e: KeyboardEvent): void => {
    if (e.code === 'Space') this.spaceDown = false;
  };

  constructor(container: HTMLElement) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lara-canvas';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo crear contexto 2D para Editor.');
    this.ctx = ctx;
    this.container.appendChild(this.canvas);

    this.hudRoot = this.createHUD();
    this.bindCanvasEvents();
    this.resize();
    this.refreshTopology();

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);

    this.stopLoop = startFrameLoop(() => this.draw());
  }

  private createHUD(): HTMLDivElement {
    const root = document.createElement('div');
    root.className = 'lara-hud';
    root.innerHTML = `
      <header class="lara-topbar">
        <div class="lara-topbar-actions">
          <a class="lara-btn lara-btn-menu-link" href="../../index.html?menu=1">MENÚ</a>
          <span class="lara-stat-chip">EDITOR CAD · LARA 40 CM</span>
        </div>
        <div class="lara-topbar-actions">
          <button class="lara-btn" data-role="rot-btn" type="button">ROTAR [R]: <span data-role="rot-val">0°</span></button>
          <button class="lara-btn lara-btn-reset" data-role="clear-btn" type="button">LIMPIAR</button>
        </div>
      </header>

      <aside class="lara-tuning-panel" aria-label="Paleta de curvas">
        <div class="lara-tuning-title">HERRAMIENTAS</div>
        <div style="display:flex;flex-direction:column;gap:6px;" data-role="palette">
          ${CURVE_PRESETS.map(
            (p, idx) =>
              `<button class="lara-btn ${idx === 0 ? 'lara-real-btn is-real-on' : 'lara-preset-btn'}" style="padding:8px 6px;font-size:10px;" data-curve="${p.id}" type="button">${p.label}</button>`,
          ).join('')}
          <button class="lara-btn lara-preset-btn" style="padding:8px 6px;font-size:10px;margin-top:4px;border-top:2px solid #334155;" data-role="tool-bridge" type="button">PUENTE [B]</button>
          <button class="lara-btn lara-preset-btn" style="padding:8px 6px;font-size:10px;" data-role="tool-start" type="button">LARGADA [S]</button>
        </div>
        <div style="font-family:'VT323',monospace;font-size:16px;color:#cbd5e1;line-height:1.2;margin-top:4px;">
          • Curvas: clic izq coloca · R rota 45°<br/>
          • Rectas fantasma: clic izq conecta<br/>
          • PUENTE [B] / LARGADA [S]: clic en recta<br/>
          • Clic der / Supr: borrar<br/>
          • Rueda: zoom · Espacio+arrastre: pan
        </div>
      </aside>

      <aside class="lara-tuning-panel lara-pid-panel" style="bottom:auto;top:92px;width:244px;" aria-label="Estado del circuito">
        <div class="lara-tuning-title">CIRCUITO &amp; BALANCE</div>
        <div class="lara-pid-readout">
          <span>CURVAS <strong data-role="stat-arcs">0</strong></span>
          <span>RECTAS <strong data-role="stat-straights">0</strong></span>
        </div>
        <div class="lara-pid-readout">
          <span>PUENTES <strong data-role="stat-bridges">0</strong></span>
          <span>LARGO <strong data-role="stat-len">0.00 m</strong></span>
        </div>
        <div class="lara-pid-readout" style="justify-content:center;text-align:center;">
          <strong data-role="stat-balance" style="color:#94a3b8;">BALANCE: --</strong>
        </div>
        <div class="lara-pid-readout" style="justify-content:center;">
          <strong data-role="stat-status" style="color:#facc15;">VACÍO</strong>
        </div>
        <button class="lara-btn lara-tuning-copy" style="background:#22c55e;color:#0b0e14;padding:8px 6px;" data-role="export-btn" type="button">
          EXPORTAR JSON
        </button>
      </aside>

      <footer class="lara-bottombar">
        <div class="lara-controls">
          COLOCÁ CURVAS EN LA GRILLA · HACÉ CLIC EN LAS RECTAS FANTASMA EN OPACIDAD PARA CONECTARLAS
        </div>
      </footer>
    `;
    this.container.appendChild(root);

    const q = <T extends HTMLElement>(role: string): T => {
      const el = root.querySelector(`[data-role="${role}"]`);
      if (!el) throw new Error(`Editor HUD element missing: ${role}`);
      return el as T;
    };

    this.statArcsEl = q('stat-arcs');
    this.statStraightsEl = q('stat-straights');
    this.statBridgesEl = q('stat-bridges');
    this.statStatusEl = q('stat-status');
    this.statLengthEl = q('stat-len');
    this.statBalanceEl = q('stat-balance');
    this.rotLabelEl = q('rot-val');

    this.paletteBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-curve]'));
    this.bridgeToolBtn = q<HTMLButtonElement>('tool-bridge');
    this.startToolBtn = q<HTMLButtonElement>('tool-start');

    for (const btn of this.paletteBtns) {
      btn.addEventListener('click', () => {
        btn.blur();
        const found = CURVE_PRESETS.find((p) => p.id === btn.dataset.curve);
        if (!found) return;
        this.selectedPreset = found;
        this.setTool('curve');
      });
    }

    this.bridgeToolBtn.addEventListener('click', () => {
      this.bridgeToolBtn.blur();
      this.setTool(this.activeTool === 'bridge' ? 'curve' : 'bridge');
    });

    this.startToolBtn.addEventListener('click', () => {
      this.startToolBtn.blur();
      this.setTool(this.activeTool === 'start' ? 'curve' : 'start');
    });

    q<HTMLButtonElement>('rot-btn').addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.rotatePiece();
    });

    q<HTMLButtonElement>('clear-btn').addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.arcs = [];
      this.straights = [];
      this.refreshTopology();
    });

    this.exportBtn = q<HTMLButtonElement>('export-btn');
    this.exportBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.exportJson();
    });

    return root;
  }

  private bindCanvasEvents(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('pointerenter', () => {
      this.mouseInside = true;
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.mouseInside = false;
      this.isPanning = false;
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreenX = e.clientX - rect.left;
      this.mouseScreenY = e.clientY - rect.top;

      if (this.isPanning) {
        const dx = this.mouseScreenX - this.panStartScreenX;
        const dy = this.mouseScreenY - this.panStartScreenY;
        if (Math.hypot(dx, dy) > 4) this.rightClickMoved = true;
        this.camX = this.panStartCamX - dx / this.pxPerCm;
        this.camY = this.panStartCamY - dy / this.pxPerCm;
        return;
      }

      this.updateHoverTargets();
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreenX = e.clientX - rect.left;
      this.mouseScreenY = e.clientY - rect.top;

      // Pan con botón medio, clic derecho o Espacio + clic izquierdo
      if (e.button === 1 || e.button === 2 || (e.button === 0 && this.spaceDown)) {
        this.isPanning = true;
        this.rightClickMoved = false;
        this.panStartScreenX = this.mouseScreenX;
        this.panStartScreenY = this.mouseScreenY;
        this.panStartCamX = this.camX;
        this.panStartCamY = this.camY;
        return;
      }

      if (e.button === 0) {
        if (this.activeTool === 'bridge') {
          this.toggleBridgeAtCursor();
          return;
        }
        if (this.activeTool === 'start') {
          this.setStartAtCursor();
          return;
        }
        this.updateHoverTargets();
        if (this.hoveredGhostIdx >= 0 && this.ghosts[this.hoveredGhostIdx]) {
          this.solidifyGhost(this.ghosts[this.hoveredGhostIdx]);
        } else {
          this.placeCurrentCurve();
        }
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (e.button === 2 && !this.rightClickMoved) {
        this.deleteAtCursor();
      }
      this.isPanning = false;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.pxPerCm = Math.max(0.55, Math.min(4.5, this.pxPerCm * factor));
      },
      { passive: false },
    );
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Space') {
      e.preventDefault();
      this.spaceDown = true;
      return;
    }
    if (e.repeat) return;
    if (e.code === 'KeyR') {
      this.rotatePiece();
    } else if (e.code === 'KeyB') {
      this.setTool(this.activeTool === 'bridge' ? 'curve' : 'bridge');
    } else if (e.code === 'KeyS') {
      this.setTool(this.activeTool === 'start' ? 'curve' : 'start');
    } else if (e.code === 'Delete' || e.code === 'Backspace') {
      this.deleteAtCursor();
    }
  }

  private setTool(tool: 'curve' | 'bridge' | 'start'): void {
    this.activeTool = tool;
    for (const b of this.paletteBtns) {
      const active = tool === 'curve' && b.dataset.curve === this.selectedPreset.id;
      b.className = `lara-btn ${active ? 'lara-real-btn is-real-on' : 'lara-preset-btn'}`;
    }
    this.bridgeToolBtn.className = `lara-btn ${tool === 'bridge' ? 'lara-real-btn is-real-on' : 'lara-preset-btn'}`;
    this.startToolBtn.className = `lara-btn ${tool === 'start' ? 'lara-real-btn is-real-on' : 'lara-preset-btn'}`;
    this.updateHoverTargets();
  }

  private rotatePiece(): void {
    this.rotationDeg = (this.rotationDeg + 45) % 360;
    this.rotLabelEl.textContent = `${this.rotationDeg}°`;
  }

  private screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: this.camX + (sx - this.canvas.width * 0.5) / this.pxPerCm,
      y: this.camY + (sy - this.canvas.height * 0.5) / this.pxPerCm,
    };
  }

  private snapToGrid(val: number): number {
    return Math.round(val / GRID_FINE_CM) * GRID_FINE_CM;
  }

  private updateHoverTargets(): void {
    const w = this.screenToWorld(this.mouseScreenX, this.mouseScreenY);
    this.hoveredGhostIdx = -1;
    this.hoveredStraightIdx = -1;
    this.hoveredInvalidToolTarget = false;

    if (this.activeTool === 'bridge' || this.activeTool === 'start') {
      for (let i = this.straights.length - 1; i >= 0; i--) {
        const s = this.straights[i];
        if (pointToSegmentDist(w.x, w.y, s.x1, s.y1, s.x2, s.y2) <= TRACK_WIDTH_CM * 0.5) {
          if (this.activeTool === 'start' && s.isBridge) {
            this.hoveredInvalidToolTarget = true;
            this.canvas.style.cursor = 'not-allowed';
            return;
          }
          this.hoveredStraightIdx = i;
          this.canvas.style.cursor = 'pointer';
          return;
        }
      }
      for (const a of this.arcs) {
        if (hitTestArc(a, w.x, w.y)) {
          this.hoveredInvalidToolTarget = true;
          this.canvas.style.cursor = 'not-allowed';
          return;
        }
      }
      this.canvas.style.cursor = 'default';
      return;
    }

    this.canvas.style.cursor = 'crosshair';
    let bestIdx = -1;
    let bestDist = TRACK_WIDTH_CM * 0.55;
    for (let i = 0; i < this.ghosts.length; i++) {
      const g = this.ghosts[i];
      const d = pointToSegmentDist(w.x, w.y, g.portA.x, g.portA.y, g.portB.x, g.portB.y);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    this.hoveredGhostIdx = bestIdx;
  }

  private placeCurrentCurve(): void {
    const w = this.screenToWorld(this.mouseScreenX, this.mouseScreenY);
    const arc: ArcPiece = {
      id: `arc-${this.nextId++}`,
      cx: this.snapToGrid(w.x),
      cy: this.snapToGrid(w.y),
      radiusCm: this.selectedPreset.radiusCm,
      sweepDeg: this.selectedPreset.sweepDeg,
      startDeg: this.rotationDeg,
    };
    this.arcs.push(arc);
    this.refreshTopology();
  }

  private solidifyGhost(g: GhostStraight): void {
    const st: StraightPiece = {
      id: `line-${this.nextId++}`,
      x1: g.portA.x,
      y1: g.portA.y,
      x2: g.portB.x,
      y2: g.portB.y,
      lengthCm: g.lengthCm,
      fromArcId: g.portA.arcId,
      fromPortIdx: g.portA.portIdx,
      toArcId: g.portB.arcId,
      toPortIdx: g.portB.portIdx,
    };
    this.straights.push(st);
    this.refreshTopology();
  }

  private setStartAtCursor(): boolean {
    const w = this.screenToWorld(this.mouseScreenX, this.mouseScreenY);
    for (let i = this.straights.length - 1; i >= 0; i--) {
      const s = this.straights[i];
      if (s.isBridge) continue;
      if (pointToSegmentDist(w.x, w.y, s.x1, s.y1, s.x2, s.y2) <= TRACK_WIDTH_CM * 0.48) {
        for (const other of this.straights) other.isStart = false;
        s.isStart = true;
        this.refreshTopology();
        return true;
      }
    }
    return false;
  }

  private toggleBridgeAtCursor(): boolean {
    const w = this.screenToWorld(this.mouseScreenX, this.mouseScreenY);
    for (let i = this.straights.length - 1; i >= 0; i--) {
      const s = this.straights[i];
      if (pointToSegmentDist(w.x, w.y, s.x1, s.y1, s.x2, s.y2) <= TRACK_WIDTH_CM * 0.48) {
        s.isBridge = !s.isBridge;
        if (s.isBridge) s.isStart = false;
        this.refreshTopology();
        return true;
      }
    }
    return false;
  }

  private deleteAtCursor(): void {
    const w = this.screenToWorld(this.mouseScreenX, this.mouseScreenY);

    // 1. Intentar borrar una recta bajo el cursor
    for (let i = this.straights.length - 1; i >= 0; i--) {
      const s = this.straights[i];
      if (pointToSegmentDist(w.x, w.y, s.x1, s.y1, s.x2, s.y2) <= TRACK_WIDTH_CM * 0.5) {
        this.straights.splice(i, 1);
        this.refreshTopology();
        return;
      }
    }

    // 2. Intentar borrar una curva (y sus rectas conectadas)
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i];
      if (hitTestArc(a, w.x, w.y)) {
        this.arcs.splice(i, 1);
        this.straights = this.straights.filter(
          (s) => s.fromArcId !== a.id && s.toArcId !== a.id,
        );
        this.refreshTopology();
        return;
      }
    }
  }

  private refreshTopology(): void {
    this.ghosts = computeGhostStraights(this.arcs, this.straights);
    this.updateHoverTargets();
    const topo = computeTopology(this.arcs, this.straights);
    this.statArcsEl.textContent = String(topo.arcCount);
    this.statStraightsEl.textContent = String(topo.straightCount);
    this.statBridgesEl.textContent = String(topo.bridgeCount);
    this.statLengthEl.textContent = `${topo.totalLengthM.toFixed(2)} m (${topo.totalLengthCm} cm)`;

    if (!topo.isClosedLoop) {
      this.statBalanceEl.textContent = 'BALANCE: --';
      this.statBalanceEl.style.color = '#94a3b8';
    } else if (topo.isCompensated) {
      this.statBalanceEl.textContent = 'Balance: 0° (Compensada)';
      this.statBalanceEl.style.color = '#22c55e';
    } else if (topo.netTurnDeg < 0) {
      this.statBalanceEl.textContent = `Faltan ${Math.abs(topo.netTurnDeg)}° en sentido horario`;
      this.statBalanceEl.style.color = '#facc15';
    } else {
      this.statBalanceEl.textContent = `Faltan ${Math.abs(topo.netTurnDeg)}° en sentido antihorario`;
      this.statBalanceEl.style.color = '#facc15';
    }

    if (topo.arcCount === 0) {
      this.statStatusEl.textContent = 'VACÍO';
      this.statStatusEl.style.color = '#94a3b8';
    } else if (topo.isClosedLoop) {
      this.statStatusEl.textContent = 'CERRADO (VÁLIDO)';
      this.statStatusEl.style.color = '#22c55e';
    } else {
      this.statStatusEl.textContent = `ABIERTO (${topo.openPorts} BOCAS)`;
      this.statStatusEl.style.color = '#facc15';
    }

    // Bloquear exportación si el circuito no está cerrado para evitar `segments: []`
    this.exportBtn.disabled = !topo.isClosedLoop;
    this.exportBtn.style.opacity = topo.isClosedLoop ? '1' : '0.45';
    this.exportBtn.style.cursor = topo.isClosedLoop ? 'pointer' : 'not-allowed';
    this.exportBtn.title = topo.isClosedLoop
      ? 'Descargar circuito cerrado en formato JSON'
      : 'Cerrá el circuito completo (0 bocas abiertas) para exportar';
  }

  private exportJson(): void {
    const topo = computeTopology(this.arcs, this.straights);
    if (!topo.isClosedLoop) return;
    const payload = {
      format: 'lara-cad-track-v1',
      trackWidthCm: TRACK_WIDTH_CM,
      guideLineWidthCm: GUIDE_LINE_WIDTH_CM,
      laneOffsetCm: LANE_OFFSET_CM,
      isClosedLoop: topo.isClosedLoop,
      startSegmentIndex: 0,
      totalLengthM: Number(topo.totalLengthM.toFixed(2)),
      segments: topo.orderedSegments,
      pieces: {
        arcs: this.arcs,
        straights: this.straights,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pista-lara.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  private resize(): void {
    resizeCanvasToContainer(this.canvas, this.container, this.ctx);
  }

  private drawGrid(): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const halfW = w * 0.5 / this.pxPerCm;
    const halfH = h * 0.5 / this.pxPerCm;
    const minX = Math.floor((this.camX - halfW) / GRID_FINE_CM) * GRID_FINE_CM;
    const maxX = Math.ceil((this.camX + halfW) / GRID_FINE_CM) * GRID_FINE_CM;
    const minY = Math.floor((this.camY - halfH) / GRID_FINE_CM) * GRID_FINE_CM;
    const maxY = Math.ceil((this.camY + halfH) / GRID_FINE_CM) * GRID_FINE_CM;

    for (let x = minX; x <= maxX; x += GRID_FINE_CM) {
      const coarse = x % GRID_COARSE_CM === 0;
      ctx.strokeStyle = coarse ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.1)';
      ctx.lineWidth = (coarse ? 1.2 : 0.7) / this.pxPerCm;
      ctx.beginPath();
      ctx.moveTo(x, minY);
      ctx.lineTo(x, maxY);
      ctx.stroke();
    }
    for (let y = minY; y <= maxY; y += GRID_FINE_CM) {
      const coarse = y % GRID_COARSE_CM === 0;
      ctx.strokeStyle = coarse ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.1)';
      ctx.lineWidth = (coarse ? 1.2 : 0.7) / this.pxPerCm;
      ctx.beginPath();
      ctx.moveTo(minX, y);
      ctx.lineTo(maxX, y);
      ctx.stroke();
    }
  }

  private drawArcTrack(arc: ArcPiece, alpha = 1): void {
    const ctx = this.ctx;
    const a0 = arc.startDeg * DEG2RAD;
    const a1 = (arc.startDeg + arc.sweepDeg) * DEG2RAD;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'butt';

    // Calzada negra 40 cm
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = TRACK_WIDTH_CM;
    ctx.beginPath();
    ctx.arc(arc.cx, arc.cy, arc.radiusCm, a0, a1);
    ctx.stroke();

    // 2 líneas blancas paralelas de 2 cm separadas 16 cm (±8 cm)
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = GUIDE_LINE_WIDTH_CM;
    ctx.beginPath();
    ctx.arc(arc.cx, arc.cy, arc.radiusCm - LANE_OFFSET_CM, a0, a1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(arc.cx, arc.cy, arc.radiusCm + LANE_OFFSET_CM, a0, a1);
    ctx.stroke();

    ctx.restore();
  }

  private drawStraightTrack(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    alpha = 1,
    dashed = false,
    isBridge = false,
  ): void {
    const ctx = this.ctx;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'butt';
    if (dashed) ctx.setLineDash([8, 6]);

    // Sombra y rampas visuales si la recta es puente (nivel superior)
    if (isBridge && !dashed) {
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)';
      ctx.lineWidth = TRACK_WIDTH_CM + 10;
      ctx.beginPath();
      ctx.moveTo(x1 + 4, y1 + 5);
      ctx.lineTo(x2 + 4, y2 + 5);
      ctx.stroke();
      ctx.restore();
    }

    ctx.strokeStyle = dashed ? '#38bdf8' : isBridge ? '#1e293b' : '#111827';
    ctx.lineWidth = TRACK_WIDTH_CM;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    if (isBridge && !dashed) {
      // Barandas laterales y rampas sutiles en ambos extremos del puente
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.4;
      for (const sign of [-1, 1]) {
        const edge = (TRACK_WIDTH_CM * 0.5 - 1) * sign;
        ctx.beginPath();
        ctx.moveTo(x1 + nx * edge, y1 + ny * edge);
        ctx.lineTo(x2 + nx * edge, y2 + ny * edge);
        ctx.stroke();
      }
      const rampLen = Math.min(14, len * 0.22);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = TRACK_WIDTH_CM - 4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 + ux * rampLen, y1 + uy * rampLen);
      ctx.moveTo(x2 - ux * rampLen, y2 - uy * rampLen);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.setLineDash([]);
    ctx.strokeStyle = dashed ? '#e0f2fe' : '#f8fafc';
    ctx.lineWidth = GUIDE_LINE_WIDTH_CM;
    for (const sign of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x1 + nx * LANE_OFFSET_CM * sign, y1 + ny * LANE_OFFSET_CM * sign);
      ctx.lineTo(x2 + nx * LANE_OFFSET_CM * sign, y2 + ny * LANE_OFFSET_CM * sign);
      ctx.stroke();
    }
    ctx.restore();
  }

  private draw(): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(this.pxPerCm, this.pxPerCm);
    ctx.translate(-this.camX, -this.camY);

    this.drawGrid();

    // 1. Rectas sólidas en nivel inferior
    for (const s of this.straights) {
      if (!s.isBridge) this.drawStraightTrack(s.x1, s.y1, s.x2, s.y2, 1, false, false);
    }

    // 2. Curvas colocadas
    for (const a of this.arcs) {
      this.drawArcTrack(a, 1);
    }

    // 2b. Puentes (nivel superior con sombra, rampas y barandas sobre cruces)
    for (const s of this.straights) {
      if (s.isBridge) this.drawStraightTrack(s.x1, s.y1, s.x2, s.y2, 1, false, true);
    }

    // 2b-bis. Línea de largada/meta a cuadros + flecha de sentido sobre la recta `isStart`
    for (const s of this.straights) {
      if (!s.isStart) continue;
      const mx = (s.x1 + s.x2) * 0.5;
      const my = (s.y1 + s.y2) * 0.5;
      const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(ang);
      const cell = 4;
      const rows = Math.floor(TRACK_WIDTH_CM / cell);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < 2; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#0b0e14';
          ctx.fillRect(-cell + c * cell, -TRACK_WIDTH_CM * 0.5 + r * cell, cell, cell);
        }
      }
      // Flecha verde de sentido de largada
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(6, -6);
      ctx.lineTo(6, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 2c. Resaltado al usar la herramienta PUENTE o LARGADA sobre una recta
    if ((this.activeTool === 'bridge' || this.activeTool === 'start') && this.hoveredStraightIdx >= 0) {
      const hs = this.straights[this.hoveredStraightIdx];
      if (hs) {
        ctx.save();
        ctx.strokeStyle =
          this.activeTool === 'start' ? '#22c55e' : hs.isBridge ? '#facc15' : '#38bdf8';
        ctx.lineWidth = TRACK_WIDTH_CM + 4;
        ctx.globalAlpha = 0.4;
        ctx.beginPath();
        ctx.moveTo(hs.x1, hs.y1);
        ctx.lineTo(hs.x2, hs.y2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Rectas fantasma en opacidad (clic para conectar)
    for (let i = 0; i < this.ghosts.length; i++) {
      const g = this.ghosts[i];
      const hovered = i === this.hoveredGhostIdx;
      this.drawStraightTrack(g.portA.x, g.portA.y, g.portB.x, g.portB.y, hovered ? 0.65 : 0.32, true);

      // Etiqueta con largo exacto en cm
      const mx = (g.portA.x + g.portB.x) * 0.5;
      const my = (g.portA.y + g.portB.y) * 0.5;
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(1 / this.pxPerCm, 1 / this.pxPerCm);
      ctx.fillStyle = hovered ? '#22c55e' : 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(-34, -11, 68, 22);
      ctx.strokeStyle = hovered ? '#bbf7d0' : '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-34, -11, 68, 22);
      ctx.font = 'bold 11px "VT323", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = hovered ? '#0b0e14' : '#e0f2fe';
      ctx.fillText(`${Math.round(g.lengthCm)} cm`, 0, 1);
      ctx.restore();
    }

    // 4. Indicadores de bocas/puertos
    const connected = getConnectedPortKeys(this.arcs, this.straights);
    for (const a of this.arcs) {
      for (const p of getArcPorts(a)) {
        const isConn = connected.has(`${p.arcId}:${p.portIdx}`);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = isConn ? '#22c55e' : '#facc15';
        ctx.fill();
        ctx.strokeStyle = '#0b0e14';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // 5. Preview de curva bajo el cursor (solo con herramienta de curvas y fuera de recta fantasma)
    if (
      this.activeTool === 'curve' &&
      this.mouseInside &&
      !this.isPanning &&
      this.hoveredGhostIdx < 0
    ) {
      const world = this.screenToWorld(this.mouseScreenX, this.mouseScreenY);
      const preview: ArcPiece = {
        id: 'preview',
        cx: this.snapToGrid(world.x),
        cy: this.snapToGrid(world.y),
        radiusCm: this.selectedPreset.radiusCm,
        sweepDeg: this.selectedPreset.sweepDeg,
        startDeg: this.rotationDeg,
      };
      this.drawArcTrack(preview, 0.45);
    }

    // 6. Aviso sutil si se intenta usar PUENTE o LARGADA sobre una pieza no válida
    if ((this.activeTool === 'bridge' || this.activeTool === 'start') && this.mouseInside && this.hoveredInvalidToolTarget) {
      const world = this.screenToWorld(this.mouseScreenX, this.mouseScreenY);
      ctx.save();
      ctx.translate(world.x, world.y - 18 / this.pxPerCm);
      ctx.scale(1 / this.pxPerCm, 1 / this.pxPerCm);
      ctx.fillStyle = 'rgba(127, 29, 29, 0.92)';
      ctx.fillRect(-52, -11, 104, 22);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-52, -11, 104, 22);
      ctx.font = 'bold 12px "VT323", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fecaca';
      ctx.fillText('SOLO EN RECTAS', 0, 1);
      ctx.restore();
    }

    ctx.restore();
  }

  dispose(): void {
    this.stopLoop?.();
    this.stopLoop = null;
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    this.canvas.remove();
    this.hudRoot.remove();
  }
}

const container = document.getElementById('editor-container');
if (!container) throw new Error('No se encontró #editor-container.');
const app = new TrackEditorApp(container);
window.addEventListener('beforeunload', () => app.dispose());
