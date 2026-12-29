import { bindRangeSliderBlur } from '../../src/vfx';
import type { SumoAIDifficulty } from './sumoAI';
import { SENSOR_RANGE_CM, type SumoRobot, type SumoSensorMode } from './sumoPhysics';
import {
  SUMO_AUTO_PRESETS,
  type EdgeAction,
  type SearchStrategy,
  type SideAction,
  type SumoAutoBadge,
  type SumoPlayerAutoConfig,
  type SumoPlayerMode,
} from './sumoPlayerAuto';
import { formatSumoClock, type StartFormation, type SumoRules } from './sumoRules';

export interface SumoHudCallbacks {
  onRestart: () => void;
  onToggleFormation: () => void;
  onPushChange: (mult: number) => void;
  onZoomChange: (zoom: number) => void;
  onSensorRangeChange: (rangeCm: number) => void;
  onSensorModeChange: (mode: SumoSensorMode) => void;
  onDifficultyChange: (diff: SumoAIDifficulty) => void;
  onToggleSensorOnly: (enabled: boolean) => void;
  onPlayerModeChange: (mode: SumoPlayerMode) => void;
  onAutoConfigChange: (patch: Partial<SumoPlayerAutoConfig>) => void;
  onApplyAutoPreset: (preset: 'basico' | 'agresivo') => void;
}

export class SumoHud {
  readonly root: HTMLDivElement;
  private readonly pYuhkohEl: HTMLElement;
  private readonly aYuhkohEl: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly faultsEl: HTMLElement;
  private readonly formationBtn: HTMLButtonElement;
  private readonly countdownEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly bannerTitleEl: HTMLElement;
  private readonly bannerSubEl: HTMLElement;
  private readonly bannerBtnEl: HTMLButtonElement;
  private readonly pushSlider: HTMLInputElement;
  private readonly pushVal: HTMLElement;
  private readonly zoomSlider: HTMLInputElement;
  private readonly zoomVal: HTMLElement;
  private readonly sensorSlider: HTMLInputElement;
  private readonly sensorVal: HTMLElement;
  private readonly sensor1Btn: HTMLButtonElement;
  private readonly sensor3Btn: HTMLButtonElement;
  private readonly sensorOnlyBtn: HTMLButtonElement;
  private readonly autoPanel: HTMLElement;
  private readonly autoBadgeEl: HTMLElement;
  private readonly ledF: HTMLElement;
  private readonly ledI: HTMLElement;
  private readonly ledD: HTMLElement;
  private readonly ledPI: HTMLElement;
  private readonly ledPD: HTMLElement;
  private readonly edgeActionSel: HTMLSelectElement;
  private readonly edgeRevSlider: HTMLInputElement;
  private readonly edgeRevVal: HTMLElement;
  private readonly edgeTurnSlider: HTMLInputElement;
  private readonly edgeTurnVal: HTMLElement;
  private readonly atkSpeedSlider: HTMLInputElement;
  private readonly atkSpeedVal: HTMLElement;
  private readonly sideActionSel: HTMLSelectElement;
  private readonly searchStratSel: HTMLSelectElement;
  private readonly searchSpeedSlider: HTMLInputElement;
  private readonly searchSpeedVal: HTMLElement;
  private sensorOnly = false;

  constructor(container: HTMLElement, callbacks: SumoHudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'lara-hud';
    this.root.innerHTML = `
      <header class="lara-topbar">
        <div class="lara-topbar-actions">
          <a class="lara-btn lara-btn-menu-link" href="../../index.html?menu=1">MENÚ</a>
          <button class="lara-btn lara-btn-reset" data-role="reset-btn" type="button">RESET [R]</button>
          <button class="lara-btn lara-btn-side" data-role="formation-btn" type="button">POS: FRENTE</button>
        </div>

        <div class="lara-scoreboard">
          <div class="lara-team-badge lara-home">JUGADOR</div>
          <div class="lara-score" data-role="p-score">0</div>
          <div class="lara-clock-box">
            <div class="lara-clock" data-role="clock">3:00</div>
            <div class="lara-half" data-role="faults">YUHKOH (AL 2) · FALTAS: 0/2</div>
          </div>
          <div class="lara-score" data-role="a-score">0</div>
          <div class="lara-team-badge lara-away">RIVAL IA</div>
        </div>

        <div class="lara-topbar-actions">
          <div class="lara-mode-switch" role="group" aria-label="Modo de control del jugador">
            <button class="lara-mode-tab is-active" data-role="mode-manual" type="button">MANUAL</button>
            <button class="lara-mode-tab" data-role="mode-auto" type="button">AUTO</button>
          </div>
        </div>
      </header>

      <aside class="lara-tuning-panel" aria-label="Ajustes Mini Sumo">
        <div class="lara-tuning-title">AJUSTE SUMO</div>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">EMPUJE / VEL</span>
          <input
            class="lara-tuning-slider"
            data-role="push-slider"
            type="range"
            min="0.5"
            max="2.0"
            step="0.1"
            value="1.0"
          />
          <span class="lara-tuning-value" data-role="push-val">1.0x</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">ZOOM</span>
          <input
            class="lara-tuning-slider"
            data-role="zoom-slider"
            type="range"
            min="0.8"
            max="1.8"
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
            min="20"
            max="100"
            step="2"
            value="${SENSOR_RANGE_CM}"
          />
          <span class="lara-tuning-value" data-role="sensor-val">${SENSOR_RANGE_CM} cm</span>
        </label>
        <div class="lara-mode-switch" style="width:100%;" role="group" aria-label="Cantidad de sensores">
          <button class="lara-mode-tab is-active" style="flex:1;padding:6px 2px;font-size:8px;" data-role="sensor-1-btn" type="button">1 SENSOR</button>
          <button class="lara-mode-tab" style="flex:1;padding:6px 2px;font-size:8px;" data-role="sensor-3-btn" type="button">3 SENSORES</button>
        </div>
        <div class="lara-mode-switch" style="width:100%;" role="group" aria-label="Dificultad de la IA">
          <button class="lara-mode-tab" style="flex:1;padding:6px 2px;font-size:8px;" data-diff="facil" type="button">FÁCIL</button>
          <button class="lara-mode-tab is-active" style="flex:1;padding:6px 2px;font-size:8px;" data-diff="normal" type="button">NORMAL</button>
          <button class="lara-mode-tab" style="flex:1;padding:6px 2px;font-size:8px;" data-diff="pro" type="button">PRO</button>
        </div>
        <button class="lara-btn lara-tuning-copy lara-real-btn" data-role="sensor-only-btn" type="button">
          SOLO SENSOR: OFF
        </button>
      </aside>

      <aside class="lara-tuning-panel lara-pid-panel" data-role="auto-panel" style="width:254px;top:92px;bottom:76px;max-height:calc(100vh - 170px);gap:7px;" aria-label="Programa autónomo Sumo" hidden>
        <div class="lara-tuning-title">PROGRAMA AUTO</div>
        <div class="lara-pid-readout" style="justify-content:space-between;align-items:center;">
          <span>ESTADO</span>
          <strong data-role="auto-badge" style="color:#38bdf8;">BUSCA</strong>
        </div>
        <div class="lara-ir-bar" style="font-family:'VT323',monospace;font-size:14px;color:#cbd5e1;" aria-label="Sensores en vivo">
          <span class="lara-ir-led" data-role="led-i" style="display:flex;align-items:center;justify-content:center;height:18px;">I</span>
          <span class="lara-ir-led" data-role="led-f" style="display:flex;align-items:center;justify-content:center;height:18px;">F</span>
          <span class="lara-ir-led" data-role="led-d" style="display:flex;align-items:center;justify-content:center;height:18px;">D</span>
          <span class="lara-ir-led" data-role="led-pi" style="display:flex;align-items:center;justify-content:center;height:18px;">PI</span>
          <span class="lara-ir-led" data-role="led-pd" style="display:flex;align-items:center;justify-content:center;height:18px;">PD</span>
        </div>
        <div class="lara-pid-presets">
          <button class="lara-btn lara-preset-btn" data-auto-preset="basico" type="button">BÁSICO</button>
          <button class="lara-btn lara-preset-btn" data-auto-preset="agresivo" type="button">AGRESIVO</button>
        </div>

        <div class="lara-tuning-label" style="color:#facc15;margin-top:2px;">1. SI BORDE BLANCO:</div>
        <select class="lara-auto-select" data-role="edge-action">
          <option value="random" selected>Retroceder + Girar Aleatorio</option>
          <option value="left">Retroceder + Girar Izq</option>
          <option value="right">Retroceder + Girar Der</option>
        </select>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">RETROCESO</span>
          <input class="lara-tuning-slider" data-role="edge-rev" type="range" min="150" max="700" step="25" value="350" />
          <span class="lara-tuning-value" data-role="edge-rev-val">350 ms</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">GIRO BORDE</span>
          <input class="lara-tuning-slider" data-role="edge-turn" type="range" min="150" max="700" step="25" value="350" />
          <span class="lara-tuning-value" data-role="edge-turn-val">350 ms</span>
        </label>

        <div class="lara-tuning-label" style="color:#22c55e;margin-top:2px;">2. SI RIVAL DETECTADO:</div>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">VEL. ATAQUE</span>
          <input class="lara-tuning-slider" data-role="atk-speed" type="range" min="40" max="100" step="5" value="80" />
          <span class="lara-tuning-value" data-role="atk-speed-val">80%</span>
        </label>
        <select class="lara-auto-select" data-role="side-action">
          <option value="turn" selected>Lateral: Girar rápido al rival</option>
          <option value="ignore">Lateral: Ignorar</option>
        </select>

        <div class="lara-tuning-label" style="color:#38bdf8;margin-top:2px;">3. SI NO VE RIVAL:</div>
        <select class="lara-auto-select" data-role="search-strat">
          <option value="right" selected>Buscar: Girar Derecha</option>
          <option value="left">Buscar: Girar Izquierda</option>
          <option value="patrol">Buscar: Avanzar y Girar</option>
        </select>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">VEL. BÚSQUEDA</span>
          <input class="lara-tuning-slider" data-role="search-speed" type="range" min="20" max="100" step="5" value="55" />
          <span class="lara-tuning-value" data-role="search-speed-val">55%</span>
        </label>
      </aside>

      <div
        class="lara-sumo-countdown"
        data-role="countdown"
        hidden
        style="
          position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);
          font-size:64px;color:#ffe600;text-shadow:5px 5px 0 #101828;
          pointer-events:none;text-align:center;
        "
      ></div>

      <div class="lara-race-banner" data-role="banner" hidden>
        <div class="lara-race-banner-title" data-role="banner-title"></div>
        <div class="lara-race-banner-sub" data-role="banner-sub"></div>
        <button class="lara-btn lara-btn-primary" data-role="banner-btn" type="button" hidden style="margin-top:14px;">
          REVANCHA [R]
        </button>
      </div>

      <footer class="lara-bottombar">
        <div class="lara-controls">
          ↑/W AVANZAR/EMPUJAR · ↓/S RETROCEDER · ←/A →/D GIRAR · R REINICIAR
        </div>
        <div class="lara-gauges">
          <span class="lara-speed-readout" style="font-size:8px;color:#fde047;">DOHYO Ø 77 cm · ROBOTS 10×10 cm</span>
        </div>
      </footer>
    `;
    container.appendChild(this.root);

    const q = <T extends HTMLElement>(role: string): T => {
      const el = this.root.querySelector(`[data-role="${role}"]`);
      if (!el) throw new Error(`Sumo HUD missing: ${role}`);
      return el as T;
    };

    this.pYuhkohEl = q('p-score');
    this.aYuhkohEl = q('a-score');
    this.clockEl = q('clock');
    this.faultsEl = q('faults');
    this.formationBtn = q<HTMLButtonElement>('formation-btn');
    this.countdownEl = q('countdown');
    this.bannerEl = q('banner');
    this.bannerTitleEl = q('banner-title');
    this.bannerSubEl = q('banner-sub');
    this.bannerBtnEl = q<HTMLButtonElement>('banner-btn');
    this.pushSlider = q<HTMLInputElement>('push-slider');
    this.pushVal = q('push-val');
    this.zoomSlider = q<HTMLInputElement>('zoom-slider');
    this.zoomVal = q('zoom-val');
    this.sensorSlider = q<HTMLInputElement>('sensor-slider');
    this.sensorVal = q('sensor-val');
    this.sensor1Btn = q<HTMLButtonElement>('sensor-1-btn');
    this.sensor3Btn = q<HTMLButtonElement>('sensor-3-btn');
    this.sensorOnlyBtn = q<HTMLButtonElement>('sensor-only-btn');
    this.autoPanel = q('auto-panel');
    this.autoBadgeEl = q('auto-badge');
    this.ledF = q('led-f');
    this.ledI = q('led-i');
    this.ledD = q('led-d');
    this.ledPI = q('led-pi');
    this.ledPD = q('led-pd');
    this.edgeActionSel = q<HTMLSelectElement>('edge-action');
    this.edgeRevSlider = q<HTMLInputElement>('edge-rev');
    this.edgeRevVal = q('edge-rev-val');
    this.edgeTurnSlider = q<HTMLInputElement>('edge-turn');
    this.edgeTurnVal = q('edge-turn-val');
    this.atkSpeedSlider = q<HTMLInputElement>('atk-speed');
    this.atkSpeedVal = q('atk-speed-val');
    this.sideActionSel = q<HTMLSelectElement>('side-action');
    this.searchStratSel = q<HTMLSelectElement>('search-strat');
    this.searchSpeedSlider = q<HTMLInputElement>('search-speed');
    this.searchSpeedVal = q('search-speed-val');

    q<HTMLButtonElement>('reset-btn').addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      callbacks.onRestart();
    });
    this.formationBtn.addEventListener('click', () => {
      this.formationBtn.blur();
      callbacks.onToggleFormation();
    });
    this.bannerBtnEl.addEventListener('click', () => {
      this.bannerBtnEl.blur();
      callbacks.onRestart();
    });

    bindRangeSliderBlur(this.pushSlider, callbacks.onPushChange, this.pushVal, (v) => `${v.toFixed(1)}x`);
    bindRangeSliderBlur(this.zoomSlider, callbacks.onZoomChange, this.zoomVal, (v) => `${v.toFixed(1)}x`);
    bindRangeSliderBlur(
      this.sensorSlider,
      callbacks.onSensorRangeChange,
      this.sensorVal,
      (v) => `${Math.round(v)} cm`,
    );
    this.sensor1Btn.addEventListener('click', () => {
      this.sensor1Btn.blur();
      this.sensor1Btn.classList.add('is-active');
      this.sensor3Btn.classList.remove('is-active');
      callbacks.onSensorModeChange(1);
    });
    this.sensor3Btn.addEventListener('click', () => {
      this.sensor3Btn.blur();
      this.sensor3Btn.classList.add('is-active');
      this.sensor1Btn.classList.remove('is-active');
      callbacks.onSensorModeChange(3);
    });
    const diffBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-diff]'));
    for (const btn of diffBtns) {
      btn.addEventListener('click', () => {
        btn.blur();
        const diff = btn.dataset.diff as SumoAIDifficulty | undefined;
        if (!diff) return;
        for (const b of diffBtns) {
          b.classList.toggle('is-active', b.dataset.diff === diff);
        }
        callbacks.onDifficultyChange(diff);
      });
    }
    this.sensorOnlyBtn.addEventListener('click', () => {
      this.sensorOnlyBtn.blur();
      this.sensorOnly = !this.sensorOnly;
      this.sensorOnlyBtn.textContent = this.sensorOnly ? 'SOLO SENSOR: ON' : 'SOLO SENSOR: OFF';
      this.sensorOnlyBtn.classList.toggle('is-real-on', this.sensorOnly);
      callbacks.onToggleSensorOnly(this.sensorOnly);
    });

    const manualBtn = q<HTMLButtonElement>('mode-manual');
    const autoBtn = q<HTMLButtonElement>('mode-auto');
    manualBtn.addEventListener('click', () => {
      manualBtn.blur();
      manualBtn.classList.add('is-active');
      autoBtn.classList.remove('is-active');
      this.autoPanel.hidden = true;
      callbacks.onPlayerModeChange('manual');
    });
    autoBtn.addEventListener('click', () => {
      autoBtn.blur();
      autoBtn.classList.add('is-active');
      manualBtn.classList.remove('is-active');
      this.autoPanel.hidden = false;
      callbacks.onPlayerModeChange('auto');
    });

    this.edgeActionSel.addEventListener('change', () => {
      this.edgeActionSel.blur();
      callbacks.onAutoConfigChange({ edgeAction: this.edgeActionSel.value as EdgeAction });
    });
    bindRangeSliderBlur(
      this.edgeRevSlider,
      (v) => callbacks.onAutoConfigChange({ edgeReverseMs: Math.round(v) }),
      this.edgeRevVal,
      (v) => `${Math.round(v)} ms`,
    );
    bindRangeSliderBlur(
      this.edgeTurnSlider,
      (v) => callbacks.onAutoConfigChange({ edgeTurnMs: Math.round(v) }),
      this.edgeTurnVal,
      (v) => `${Math.round(v)} ms`,
    );
    bindRangeSliderBlur(
      this.atkSpeedSlider,
      (v) => callbacks.onAutoConfigChange({ attackSpeedPct: Math.round(v) }),
      this.atkSpeedVal,
      (v) => `${Math.round(v)}%`,
    );
    this.sideActionSel.addEventListener('change', () => {
      this.sideActionSel.blur();
      callbacks.onAutoConfigChange({ sideAction: this.sideActionSel.value as SideAction });
    });
    this.searchStratSel.addEventListener('change', () => {
      this.searchStratSel.blur();
      callbacks.onAutoConfigChange({ searchStrategy: this.searchStratSel.value as SearchStrategy });
    });
    bindRangeSliderBlur(
      this.searchSpeedSlider,
      (v) => callbacks.onAutoConfigChange({ searchSpeedPct: Math.round(v) }),
      this.searchSpeedVal,
      (v) => `${Math.round(v)}%`,
    );

    const presetBtns = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>('[data-auto-preset]'),
    );
    for (const btn of presetBtns) {
      btn.addEventListener('click', () => {
        btn.blur();
        const key = btn.dataset.autoPreset as 'basico' | 'agresivo' | undefined;
        if (!key) return;
        this.syncAutoInputs(SUMO_AUTO_PRESETS[key]);
        callbacks.onApplyAutoPreset(key);
      });
    }
  }

  private syncAutoInputs(cfg: SumoPlayerAutoConfig): void {
    this.edgeActionSel.value = cfg.edgeAction;
    this.edgeRevSlider.value = String(cfg.edgeReverseMs);
    this.edgeRevVal.textContent = `${cfg.edgeReverseMs} ms`;
    this.edgeTurnSlider.value = String(cfg.edgeTurnMs);
    this.edgeTurnVal.textContent = `${cfg.edgeTurnMs} ms`;
    this.atkSpeedSlider.value = String(cfg.attackSpeedPct);
    this.atkSpeedVal.textContent = `${cfg.attackSpeedPct}%`;
    this.sideActionSel.value = cfg.sideAction;
    this.searchStratSel.value = cfg.searchStrategy;
    this.searchSpeedSlider.value = String(cfg.searchSpeedPct);
    this.searchSpeedVal.textContent = `${cfg.searchSpeedPct}%`;
  }

  updateAutoMonitor(badge: SumoAutoBadge, player: SumoRobot): void {
    this.autoBadgeEl.textContent = badge;
    this.autoBadgeEl.style.color =
      badge === 'BORDE'
        ? '#facc15'
        : badge === 'ATAQUE'
          ? '#22c55e'
          : badge === 'BUSCA'
            ? '#38bdf8'
            : '#f97316';
    this.ledF.classList.toggle('is-on', player.detectsFront);
    this.ledI.classList.toggle('is-on', player.detectsLeft);
    this.ledD.classList.toggle('is-on', player.detectsRight);
    this.ledPI.classList.toggle('is-on', player.leftIrOnWhite);
    this.ledPD.classList.toggle('is-on', player.rightIrOnWhite);
  }

  setFormationLabel(formation: StartFormation): void {
    this.formationBtn.textContent =
      formation === 'facing' ? 'POS: FRENTE' : 'POS: PARALELO';
  }

  update(rules: SumoRules): void {
    this.pYuhkohEl.textContent = String(rules.yuhkoh.player);
    this.aYuhkohEl.textContent = String(rules.yuhkoh.ai);
    this.clockEl.textContent = formatSumoClock(rules.roundTimeSec);
    this.faultsEl.textContent = `YUHKOH (AL 2) · FALTAS: ${rules.faults.player}/2`;

    if (rules.phase === 'countdown') {
      this.countdownEl.textContent = String(Math.ceil(rules.countdownTimerSec));
      this.countdownEl.style.fontSize = '68px';
      this.countdownEl.style.color = '#ffe600';
      this.countdownEl.hidden = false;
    } else if (rules.goFlashSec > 0) {
      this.countdownEl.textContent = '¡A LUCHAR!';
      this.countdownEl.style.fontSize = '42px';
      this.countdownEl.style.color = '#22c55e';
      this.countdownEl.hidden = false;
    } else {
      this.countdownEl.hidden = true;
    }

    if (rules.phase === 'fault') {
      this.bannerTitleEl.textContent = '¡FALTA!';
      this.bannerSubEl.textContent = rules.lastReason;
      this.bannerBtnEl.hidden = true;
      this.bannerEl.hidden = false;
    } else if (rules.phase === 'yuhkoh') {
      const who = rules.lastWinner === 'player' ? 'JUGADOR' : 'RIVAL IA';
      this.bannerTitleEl.textContent = `¡YUHKOH ${who}!`;
      this.bannerSubEl.textContent = rules.lastReason;
      this.bannerBtnEl.hidden = true;
      this.bannerEl.hidden = false;
    } else if (rules.phase === 'drawRestart') {
      this.bannerTitleEl.textContent = 'REINICIO DE ASALTO';
      this.bannerSubEl.textContent = rules.lastReason;
      this.bannerBtnEl.hidden = true;
      this.bannerEl.hidden = false;
    } else if (rules.phase === 'matchOver') {
      const who = rules.lastWinner === 'player' ? '¡GANASTE!' : '¡GANÓ RIVAL IA!';
      this.bannerTitleEl.textContent = who;
      this.bannerSubEl.textContent = `FINAL ${rules.yuhkoh.player} - ${rules.yuhkoh.ai} · ${rules.lastReason}`;
      this.bannerBtnEl.hidden = false;
      this.bannerEl.hidden = false;
    } else {
      this.bannerEl.hidden = true;
    }
  }

  dispose(): void {
    this.root.remove();
  }
}
