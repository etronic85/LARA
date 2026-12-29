import '../../css/style.css';
import { CanvasPanController, resizeCanvasToContainer, startFrameLoop } from '../../src/core';
import { bindRangeSliderBlur, GameAudio } from '../../src/vfx';
import { FollowCameraTop } from './camera';
import { drawPidTrail, drawRacer, RacerVFX2D, type PidTrailSample } from './drawRacer';
import { drawMinimap, drawRaceTrack } from './drawTrack';
import { drawRacingTelemetryHUD } from './hud/racingHud';
import {
  DEFAULT_PID_CONFIG,
  LinePidController,
  PID_PRESETS,
  type DriveMode,
  type PidConfig,
  type PidPresetKey,
} from './pidController';
import { RacingInput } from './racingInput';
import { RacingPhysics, type RivalAIProfile } from './racingPhysics';
import { formatLapTime, RacingRules, TOTAL_LAPS } from './racingRules';
import {
  createLARARaceTrack,
  createTrackFromJson,
  LANE_OFFSET_CM,
  type TrackData,
  type TrackId,
} from './track';

interface RaceHud {
  root: HTMLDivElement;
  lapEl: HTMLElement;
  speedEl: HTMLElement;
  reactionEl: HTMLElement;
  timeEl: HTMLElement;
  turboFill: HTMLElement;
  lightRed: HTMLElement;
  lightAmber: HTMLElement;
  lightGreen: HTMLElement;
  gantry: HTMLElement;
  banner: HTMLElement;
  bannerTitle: HTMLElement;
  bannerSub: HTMLElement;
  modeArcadeBtn: HTMLButtonElement;
  modePidBtn: HTMLButtonElement;
  ovalTrackBtn: HTMLButtonElement;
  loadJsonBtn: HTMLButtonElement;
  jsonFileInput: HTMLInputElement;
  realModeBtn: HTMLButtonElement;
  arcadePanel: HTMLElement;
  pidPanel: HTMLElement;
  irBar: HTMLElement;
  pidScope: HTMLCanvasElement;
  pidScopeCtx: CanvasRenderingContext2D;
  pidErrorEl: HTMLElement;
  pidCorrEl: HTMLElement;
  kpSlider: HTMLInputElement;
  kpVal: HTMLElement;
  kiSlider: HTMLInputElement;
  kiVal: HTMLElement;
  kdSlider: HTMLInputElement;
  kdVal: HTMLElement;
  pidSpeedSlider: HTMLInputElement;
  pidSpeedVal: HTMLElement;
  sensorCountSlider: HTMLInputElement;
  sensorCountVal: HTMLElement;
  zoomSlider: HTMLInputElement;
  zoomVal: HTMLElement;
  controlsHint: HTMLElement;
}

// Semáforo F1 implementado en `racingRules.ts` (habilitado por defecto).
const USE_START_LIGHTS = true;

export type CarrerasAppPreset = 'amateur' | 'pro' | 'pid';

interface PresetSpec {
  driveMode: DriveMode;
  maxSpeedCmS?: number;
  slipPercent?: number;
  zoom: number;
  hideArcadePanel: boolean;
  hidePidPanel: boolean;
  hideModeSwitch: boolean;
  rivalProfile?: RivalAIProfile;
}

const APP_PRESETS: Record<CarrerasAppPreset, PresetSpec> = {
  amateur: {
    driveMode: 'arcade',
    maxSpeedCmS: 100,
    slipPercent: 40,
    zoom: 2.0,
    hideArcadePanel: true,
    hidePidPanel: true,
    hideModeSwitch: true,
    rivalProfile: {
      straightSpeedCmS: 78, // ~78% de 100 cm/s
      curveSpeedCmS: 54,    // ~54% en curva
      allowTurbo: false,
      turboBonusCmS: 0,
      accelCmS2: 85,
      decelCmS2: 120,
    },
  },
  pro: {
    driveMode: 'arcade',
    maxSpeedCmS: 255,
    slipPercent: 3,
    zoom: 2.0,
    hideArcadePanel: true,
    hidePidPanel: true,
    hideModeSwitch: true,
    rivalProfile: {
      straightSpeedCmS: 235, // ~92% de 255 cm/s
      curveSpeedCmS: 175,    // ~69% en curva cerrada
      allowTurbo: true,      // solo en rectas largas
      turboBonusCmS: 22,
      accelCmS2: 175,
      decelCmS2: 195,
    },
  },
  pid: {
    driveMode: 'pid',
    zoom: 2.0,
    hideArcadePanel: true,
    hidePidPanel: false,
    hideModeSwitch: true,
  },
};

class CarrerasApp {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private track: TrackData = createLARARaceTrack();
  private jsonErrorTimerSec = 0;
  private jsonErrorMsg = '';
  private readonly physics = new RacingPhysics(this.track, -LANE_OFFSET_CM);
  private readonly rivalPhysics = new RacingPhysics(this.track, LANE_OFFSET_CM);
  private readonly camera: FollowCameraTop;
  private readonly rules = new RacingRules();
  private readonly pid = new LinePidController();
  private readonly vfx = new RacerVFX2D();
  private readonly audio = new GameAudio();
  private readonly input: RacingInput;
  private readonly pan: CanvasPanController;
  private readonly hud: RaceHud;

  private driveMode: DriveMode = 'arcade';
  private defaultZoom = 1.0;
  private showIrOverlay = true;
  private readonly errorHistory: number[] = [];
  private readonly pidTrail: PidTrailSample[] = [];
  private trailCooldown = 0;
  private stopLoop: (() => void) | null = null;
  private elapsedSec = 0;

  private readonly onResizeBound = (): void => this.resize();

  constructor(container: HTMLElement, preset?: CarrerasAppPreset) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lara-canvas lara-race-canvas';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo crear contexto 2D para Carreras.');
    this.ctx = ctx;
    this.container.appendChild(this.canvas);
    this.pan = new CanvasPanController(this.canvas);

    this.camera = new FollowCameraTop(this.physics.state.x, this.physics.state.y);

    this.input = new RacingInput({
      onRestart: () => this.restartRace(),
    });

    this.hud = this.createHUD();
    if (preset && APP_PRESETS[preset]) {
      this.applyAppPreset(APP_PRESETS[preset]);
    }
    this.resize();
    if (USE_START_LIGHTS) {
      this.rules.startSequence();
    } else {
      this.rules.startWithoutLights();
    }

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });
    window.addEventListener('keydown', () => this.audio.unlock(), { once: true });

    this.stopLoop = startFrameLoop((dtSec) => this.stepFrame(dtSec));
  }

  private createHUD(): RaceHud {
    const root = document.createElement('div');
    root.className = 'lara-hud';
    root.innerHTML = `
      <header class="lara-topbar">
        <div class="lara-topbar-actions">
          <a class="lara-btn lara-btn-menu-link" href="../../index.html?menu=1">MENÚ</a>
          <button class="lara-btn lara-btn-reset" data-role="restart-btn" type="button">RESET [R]</button>
        </div>

        <div class="lara-race-stats">
          <div class="lara-stat-box">
            <span class="lara-stat-label">VUELTA</span>
            <span class="lara-stat-val" data-role="lap">1/${TOTAL_LAPS}</span>
          </div>
          <div class="lara-stat-box lara-stat-dark">
            <span class="lara-stat-label">TIEMPO</span>
            <span class="lara-stat-val lara-val-white" data-role="time">0:00.00</span>
          </div>
          <div class="lara-stat-box">
            <span class="lara-stat-label">REACCIÓN</span>
            <span class="lara-stat-val" data-role="reaction">--</span>
          </div>
        </div>

        <div class="lara-topbar-actions">
          <div class="lara-mode-switch" role="group" aria-label="Selector de pista">
            <button class="lara-mode-tab is-active" data-role="track-ovalo" type="button">ÓVALO</button>
            <button class="lara-mode-tab" data-role="load-json-btn" type="button">CARGAR JSON</button>
            <input data-role="json-file-input" type="file" accept=".json,application/json" hidden />
          </div>
          <div class="lara-mode-switch" role="group" aria-label="Modo de conducción">
            <button class="lara-mode-tab is-active" data-role="mode-arcade" type="button">ARCADE</button>
            <button class="lara-mode-tab" data-role="mode-pid" type="button">PID</button>
          </div>
        </div>
      </header>

      <div class="lara-traffic-light" data-role="gantry" aria-label="Semáforo de largada">
        <div class="lara-tl-bulb" data-role="light-red"></div>
        <div class="lara-tl-bulb" data-role="light-amber"></div>
        <div class="lara-tl-bulb" data-role="light-green"></div>
      </div>

      <aside class="lara-tuning-panel" data-role="arcade-panel" aria-label="Calibración de física">
        <div class="lara-tuning-title">AJUSTE FÍSICA</div>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">VELOCIDAD</span>
          <input
            class="lara-tuning-slider"
            data-role="speed-slider"
            type="range"
            min="50"
            max="400"
            step="5"
            value="${this.physics.tuning.maxSpeedCmS}"
          />
          <span class="lara-tuning-value" data-role="speed-val">${this.physics.tuning.maxSpeedCmS} cm/s</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">PATINADA</span>
          <input
            class="lara-tuning-slider"
            data-role="slip-slider"
            type="range"
            min="0"
            max="100"
            step="1"
            value="${this.physics.tuning.slipPercent}"
          />
          <span class="lara-tuning-value" data-role="slip-val">${this.physics.tuning.slipPercent}%</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">ZOOM</span>
          <input
            class="lara-tuning-slider"
            data-role="zoom-slider"
            type="range"
            min="1"
            max="2.4"
            step="0.1"
            value="${this.camera.getZoomMultiplier().toFixed(1)}"
          />
          <span class="lara-tuning-value" data-role="zoom-val">${this.camera.getZoomMultiplier().toFixed(1)}x</span>
        </label>
        <button class="lara-btn lara-tuning-copy" data-role="copy-tuning-btn" type="button">
          COPIAR VALORES
        </button>
      </aside>

      <aside class="lara-tuning-panel lara-pid-panel" data-role="pid-panel" aria-label="Controlador PID" hidden>
        <div class="lara-tuning-title">CONTROL PID · IR</div>
        <div class="lara-ir-bar" data-role="ir-bar" aria-label="Lectura de sensores IR"></div>
        <canvas class="lara-pid-scope" data-role="pid-scope" width="186" height="44" aria-label="Osciloscopio de error PID"></canvas>
        <div class="lara-pid-readout">
          <span>ERR <strong data-role="pid-error">0.00</strong></span>
          <span>COR <strong data-role="pid-corr">0.00</strong></span>
        </div>
        <div class="lara-pid-presets" role="group" aria-label="Presets PID">
          <button class="lara-btn lara-preset-btn" data-preset="principiante" type="button" title="Preset Principiante (suave y estable)">PRINC.</button>
          <button class="lara-btn lara-preset-btn" data-preset="pro" type="button" title="Preset Pro (rápido y preciso)">PRO</button>
          <button class="lara-btn lara-preset-btn" data-preset="inestable" type="button" title="Preset Inestable (oscilación visible)">INEST.</button>
        </div>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">Kp</span>
          <input class="lara-tuning-slider" data-role="kp-slider" type="range" min="0" max="4" step="0.05" value="${this.pid.config.kp.toFixed(2)}" />
          <span class="lara-tuning-value" data-role="kp-val">${this.pid.config.kp.toFixed(2)}</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">Ki</span>
          <input class="lara-tuning-slider" data-role="ki-slider" type="range" min="0" max="1" step="0.02" value="${this.pid.config.ki.toFixed(2)}" />
          <span class="lara-tuning-value" data-role="ki-val">${this.pid.config.ki.toFixed(2)}</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">Kd</span>
          <input class="lara-tuning-slider" data-role="kd-slider" type="range" min="0" max="1.5" step="0.02" value="${this.pid.config.kd.toFixed(2)}" />
          <span class="lara-tuning-value" data-role="kd-val">${this.pid.config.kd.toFixed(2)}</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">VEL. BASE</span>
          <input class="lara-tuning-slider" data-role="pid-speed-slider" type="range" min="50" max="240" step="5" value="${this.pid.config.baseSpeedCmS}" />
          <span class="lara-tuning-value" data-role="pid-speed-val">${this.pid.config.baseSpeedCmS} cm/s</span>
        </label>
        <label class="lara-tuning-item">
          <span class="lara-tuning-label">SENSORES IR</span>
          <input class="lara-tuning-slider" data-role="sensor-count-slider" type="range" min="5" max="8" step="1" value="${this.pid.config.sensorCount}" />
          <span class="lara-tuning-value" data-role="sensor-count-val">${this.pid.config.sensorCount}</span>
        </label>
        <button class="lara-btn lara-tuning-copy lara-real-btn" data-role="real-mode-btn" type="button">
          MODO REAL: OFF
        </button>
        <div class="lara-pid-actions">
          <button class="lara-btn lara-tuning-copy" data-role="toggle-ir-btn" type="button">IR: ON</button>
          <button class="lara-btn lara-tuning-copy" data-role="reset-pid-btn" type="button">RESET PID</button>
        </div>
      </aside>

      <div class="lara-race-banner" data-role="banner" hidden>
        <div class="lara-race-banner-title" data-role="banner-title"></div>
        <div class="lara-race-banner-sub" data-role="banner-sub"></div>
      </div>

      <footer class="lara-bottombar">
        <div class="lara-controls" data-role="controls-hint">
          ↑ / ESPACIO ACELERAR · C TURBO (TURBINA) · R REINICIAR
        </div>
        <div class="lara-gauges">
          <div class="lara-gauge">
            <span class="lara-label-shot">VEL</span>
            <span class="lara-speed-readout" data-role="speed">0 cm/s</span>
          </div>
          <div class="lara-gauge">
            <span class="lara-label-turbo">TURBO [C]</span>
            <div class="lara-gauge-track">
              <div class="lara-gauge-fill lara-fill-turbo" data-role="turbo-bar"></div>
            </div>
          </div>
        </div>
      </footer>
    `;
    this.container.appendChild(root);

    const q = <T extends HTMLElement>(role: string): T => {
      const el = root.querySelector(`[data-role="${role}"]`);
      if (!el) throw new Error(`Race HUD element missing: ${role}`);
      return el as T;
    };

    const hud: RaceHud = {
      root,
      lapEl: q('lap'),
      speedEl: q('speed'),
      reactionEl: q('reaction'),
      timeEl: q('time'),
      turboFill: q('turbo-bar'),
      lightRed: q('light-red'),
      lightAmber: q('light-amber'),
      lightGreen: q('light-green'),
      gantry: q('gantry'),
      banner: q('banner'),
      bannerTitle: q('banner-title'),
      bannerSub: q('banner-sub'),
      modeArcadeBtn: q<HTMLButtonElement>('mode-arcade'),
      modePidBtn: q<HTMLButtonElement>('mode-pid'),
      ovalTrackBtn: q<HTMLButtonElement>('track-ovalo'),
      loadJsonBtn: q<HTMLButtonElement>('load-json-btn'),
      jsonFileInput: q<HTMLInputElement>('json-file-input'),
      realModeBtn: q<HTMLButtonElement>('real-mode-btn'),
      arcadePanel: q('arcade-panel'),
      pidPanel: q('pid-panel'),
      irBar: q('ir-bar'),
      pidScope: q<HTMLCanvasElement>('pid-scope'),
      pidScopeCtx: (() => {
        const sc = q<HTMLCanvasElement>('pid-scope').getContext('2d');
        if (!sc) throw new Error('No se pudo crear contexto 2D para osciloscopio PID.');
        return sc;
      })(),
      pidErrorEl: q('pid-error'),
      pidCorrEl: q('pid-corr'),
      kpSlider: q<HTMLInputElement>('kp-slider'),
      kpVal: q('kp-val'),
      kiSlider: q<HTMLInputElement>('ki-slider'),
      kiVal: q('ki-val'),
      kdSlider: q<HTMLInputElement>('kd-slider'),
      kdVal: q('kd-val'),
      pidSpeedSlider: q<HTMLInputElement>('pid-speed-slider'),
      pidSpeedVal: q('pid-speed-val'),
      sensorCountSlider: q<HTMLInputElement>('sensor-count-slider'),
      sensorCountVal: q('sensor-count-val'),
      zoomSlider: q<HTMLInputElement>('zoom-slider'),
      zoomVal: q('zoom-val'),
      controlsHint: q('controls-hint'),
    };

    q<HTMLButtonElement>('restart-btn').addEventListener('click', () => this.restartRace());
    hud.modeArcadeBtn.addEventListener('click', () => {
      hud.modeArcadeBtn.blur();
      this.setDriveMode('arcade');
    });
    hud.modePidBtn.addEventListener('click', () => {
      hud.modePidBtn.blur();
      this.setDriveMode('pid');
    });

    hud.ovalTrackBtn.addEventListener('click', () => {
      hud.ovalTrackBtn.blur();
      this.applyTrack(createLARARaceTrack(), 'ovalo');
    });

    hud.loadJsonBtn.addEventListener('click', () => {
      hud.loadJsonBtn.blur();
      hud.jsonFileInput.value = '';
      hud.jsonFileInput.click();
    });

    hud.jsonFileInput.addEventListener('change', () => {
      const file = hud.jsonFileInput.files?.[0];
      if (!file) return;
      file
        .text()
        .then((text) => {
          const parsed = JSON.parse(text) as unknown;
          const result = createTrackFromJson(parsed);
          if (!result.ok) {
            this.showJsonError(result.error);
            return;
          }
          this.applyTrack(result.track, 'custom');
        })
        .catch(() => {
          this.showJsonError('No se pudo leer el archivo JSON.');
        });
    });

    hud.realModeBtn.addEventListener('click', () => {
      hud.realModeBtn.blur();
      this.pid.config.realMode = !this.pid.config.realMode;
      this.pid.resetState();
      hud.realModeBtn.textContent = this.pid.config.realMode ? 'MODO REAL: ON' : 'MODO REAL: OFF';
      hud.realModeBtn.classList.toggle('is-real-on', this.pid.config.realMode);
    });

    bindRangeSliderBlur(
      hud.kpSlider,
      (val) => {
        this.pid.config.kp = val;
      },
      hud.kpVal,
      (val) => val.toFixed(2),
    );
    bindRangeSliderBlur(
      hud.kiSlider,
      (val) => {
        this.pid.config.ki = val;
      },
      hud.kiVal,
      (val) => val.toFixed(2),
    );
    bindRangeSliderBlur(
      hud.kdSlider,
      (val) => {
        this.pid.config.kd = val;
      },
      hud.kdVal,
      (val) => val.toFixed(2),
    );
    bindRangeSliderBlur(
      hud.pidSpeedSlider,
      (val) => {
        this.pid.config.baseSpeedCmS = val;
      },
      hud.pidSpeedVal,
      (val) => `${Math.round(val)} cm/s`,
    );
    bindRangeSliderBlur(
      hud.sensorCountSlider,
      (val) => {
        this.pid.config.sensorCount = Math.round(val);
      },
      hud.sensorCountVal,
      (val) => `${Math.round(val)}`,
    );

    const toggleIrBtn = q<HTMLButtonElement>('toggle-ir-btn');
    toggleIrBtn.addEventListener('click', () => {
      toggleIrBtn.blur();
      this.showIrOverlay = !this.showIrOverlay;
      toggleIrBtn.textContent = this.showIrOverlay ? 'IR: ON' : 'IR: OFF';
    });

    const applyConfigToHud = (cfg: Omit<PidConfig, 'realMode'>): void => {
      Object.assign(this.pid.config, cfg);
      this.pid.resetState();
      this.errorHistory.length = 0;
      hud.kpSlider.value = cfg.kp.toFixed(2);
      hud.kpVal.textContent = cfg.kp.toFixed(2);
      hud.kiSlider.value = cfg.ki.toFixed(2);
      hud.kiVal.textContent = cfg.ki.toFixed(2);
      hud.kdSlider.value = cfg.kd.toFixed(2);
      hud.kdVal.textContent = cfg.kd.toFixed(2);
      hud.pidSpeedSlider.value = String(cfg.baseSpeedCmS);
      hud.pidSpeedVal.textContent = `${cfg.baseSpeedCmS} cm/s`;
      hud.sensorCountSlider.value = String(cfg.sensorCount);
      hud.sensorCountVal.textContent = String(cfg.sensorCount);
    };

    const presetBtns = Array.from(
      root.querySelectorAll<HTMLButtonElement>('[data-preset]'),
    );
    for (const btn of presetBtns) {
      btn.addEventListener('click', () => {
        btn.blur();
        const key = btn.dataset.preset as PidPresetKey | undefined;
        if (key && PID_PRESETS[key]) {
          applyConfigToHud(PID_PRESETS[key]);
        }
      });
    }

    const resetPidBtn = q<HTMLButtonElement>('reset-pid-btn');
    resetPidBtn.addEventListener('click', () => {
      resetPidBtn.blur();
      applyConfigToHud(DEFAULT_PID_CONFIG);
    });

    // Sliders de calibración en vivo (liberan el foco para no trabar teclas de juego)
    const speedSlider = q<HTMLInputElement>('speed-slider');
    const speedVal = q('speed-val');
    const slipSlider = q<HTMLInputElement>('slip-slider');
    const slipVal = q('slip-val');
    const zoomSlider = q<HTMLInputElement>('zoom-slider');
    const zoomVal = q('zoom-val');
    const copyBtn = q<HTMLButtonElement>('copy-tuning-btn');

    bindRangeSliderBlur(
      speedSlider,
      (val) => {
        this.physics.tuning.maxSpeedCmS = val;
      },
      speedVal,
      (val) => `${val} cm/s`,
    );
    bindRangeSliderBlur(
      slipSlider,
      (val) => {
        this.physics.tuning.slipPercent = val;
      },
      slipVal,
      (val) => `${val}%`,
    );
    bindRangeSliderBlur(
      zoomSlider,
      (val) => {
        this.camera.setZoomMultiplier(val);
      },
      zoomVal,
      (val) => `${val.toFixed(1)}x`,
    );

    copyBtn.addEventListener('click', () => {
      const text = `Velocidad: ${this.physics.tuning.maxSpeedCmS} cm/s | Patinada: ${this.physics.tuning.slipPercent}% | Zoom: ${this.camera.getZoomMultiplier().toFixed(1)}x`;
      copyBtn.blur();
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
      }
      copyBtn.textContent = '¡COPIADO!';
      window.setTimeout(() => {
        copyBtn.textContent = 'COPIAR VALORES';
      }, 1200);
    });

    return hud;
  }

  private applyAppPreset(spec: PresetSpec): void {
    this.defaultZoom = spec.zoom;
    this.camera.setZoomMultiplier(spec.zoom);
    this.hud.zoomSlider.value = spec.zoom.toFixed(1);
    this.hud.zoomVal.textContent = `${spec.zoom.toFixed(1)}x`;

    if (spec.maxSpeedCmS !== undefined) {
      this.physics.tuning.maxSpeedCmS = spec.maxSpeedCmS;
    }
    if (spec.slipPercent !== undefined) {
      this.physics.tuning.slipPercent = spec.slipPercent;
    }
    if (spec.rivalProfile) {
      this.rivalPhysics.rivalProfile = { ...spec.rivalProfile };
    }

    this.setDriveMode(spec.driveMode);
    this.hud.arcadePanel.hidden = spec.hideArcadePanel;
    this.hud.pidPanel.hidden = spec.hidePidPanel;
    if (spec.hideModeSwitch) {
      const sw = this.hud.modeArcadeBtn.parentElement;
      if (sw) sw.style.display = 'none';
    }
  }

  private applyTrack(nextTrack: TrackData, id: TrackId): void {
    this.track = nextTrack;
    this.physics.setTrack(this.track);
    this.rivalPhysics.setTrack(this.track);
    this.hud.ovalTrackBtn.classList.toggle('is-active', id === 'ovalo');
    this.hud.loadJsonBtn.classList.toggle('is-active', id === 'custom');
    this.jsonErrorTimerSec = 0;
    // Resetear zoom al valor del preset y centrar cámara en la línea de largada / robots
    this.camera.setZoomMultiplier(this.defaultZoom);
    this.hud.zoomSlider.value = this.defaultZoom.toFixed(1);
    this.hud.zoomVal.textContent = `${this.defaultZoom.toFixed(1)}x`;
    this.restartRace();
  }

  private showJsonError(msg: string): void {
    this.jsonErrorMsg = msg;
    this.jsonErrorTimerSec = 3.2;
  }

  private setDriveMode(mode: DriveMode): void {
    if (this.driveMode === mode) return;
    this.driveMode = mode;
    this.pid.resetState();
    this.errorHistory.length = 0;
    this.pidTrail.length = 0;
    const isPid = mode === 'pid';
    this.hud.modeArcadeBtn.classList.toggle('is-active', !isPid);
    this.hud.modePidBtn.classList.toggle('is-active', isPid);
    // El panel izquierdo (incluyendo ZOOM) permanece siempre visible en ambos modos
    this.hud.arcadePanel.hidden = false;
    this.hud.pidPanel.hidden = !isPid;
    this.hud.controlsHint.textContent = isPid
      ? 'MODO PID AUTÓNOMO · AJUSTÁ Kp/Ki/Kd A LA IZQUIERDA · R REINICIAR'
      : '↑ / ESPACIO ACELERAR · C TURBO (TURBINA) · R REINICIAR';
  }

  private restartRace(): void {
    this.audio.unlock();
    this.physics.reset();
    this.rivalPhysics.reset();
    this.pid.resetState();
    this.errorHistory.length = 0;
    this.pidTrail.length = 0;
    this.camera.snapTo(this.physics.state.x, this.physics.state.y);
    this.vfx.reset();
    if (USE_START_LIGHTS) {
      this.rules.startSequence();
    } else {
      this.rules.startWithoutLights();
    }
    this.hud.banner.hidden = true;
  }

  private resize(): void {
    resizeCanvasToContainer(this.canvas, this.container, this.ctx);
  }

  private updateHUD(): void {
    const st = this.physics.state;
    this.hud.lapEl.textContent = `${this.rules.lap}/${TOTAL_LAPS}`;
    this.hud.speedEl.textContent = `${Math.round(st.speedCmPerSec)} cm/s`;
    this.hud.timeEl.textContent = formatLapTime(this.rules.totalTimeSec);
    this.hud.reactionEl.textContent =
      USE_START_LIGHTS && this.rules.reactionTimeSec !== null
        ? `+${this.rules.reactionTimeSec.toFixed(2)}s`
        : '--';
    this.hud.turboFill.style.width = `${Math.round(st.turboEnergy * 100)}%`;

    if (this.driveMode === 'pid') {
      const pidOut = this.pid.getLastOutput();
      this.hud.pidErrorEl.textContent = pidOut.error.toFixed(2);
      this.hud.pidCorrEl.textContent = pidOut.correction.toFixed(2);
      if (this.hud.irBar.childElementCount !== pidOut.sensors.length) {
        this.hud.irBar.innerHTML = pidOut.sensors
          .map(() => '<span class="lara-ir-led"></span>')
          .join('');
      }
      const leds = this.hud.irBar.children;
      for (let i = 0; i < pidOut.sensors.length; i++) {
        leds[i]?.classList.toggle('is-on', pidOut.sensors[i].active);
      }
      this.drawPidScope(pidOut.lineDetected, st.isOffTrack);
    }

    const showGantry =
      USE_START_LIGHTS &&
      (this.rules.lightState !== 'off' || this.rules.phase === 'falseStart');
    this.hud.gantry.hidden = !showGantry;
    this.hud.lightRed.classList.toggle(
      'is-red',
      this.rules.lightState === 'red' || this.rules.phase === 'falseStart',
    );
    this.hud.lightAmber.classList.toggle('is-amber', this.rules.lightState === 'amber');
    this.hud.lightGreen.classList.toggle('is-green', this.rules.lightState === 'green');

    if (this.jsonErrorTimerSec > 0) {
      this.hud.bannerTitle.textContent = 'ERROR AL CARGAR JSON';
      this.hud.bannerSub.textContent = this.jsonErrorMsg;
      this.hud.banner.hidden = false;
    } else if (this.rules.phase === 'falseStart') {
      this.hud.bannerTitle.textContent = 'LARGADA EN FALSO';
      this.hud.bannerSub.textContent = 'Aceleraste antes de tiempo · Pulsa R o ENTER';
      this.hud.banner.hidden = false;
    } else if (st.isOffTrack) {
      this.hud.bannerTitle.textContent = '¡FUERA DE PISTA!';
      this.hud.bannerSub.textContent = 'Entraste muy rápido a la curva · Pulsa R para reiniciar';
      this.hud.banner.hidden = false;
    } else if (this.rules.phase === 'finished') {
      this.hud.bannerTitle.textContent = '¡META FINAL!';
      const best = this.rules.bestLapSec !== null ? formatLapTime(this.rules.bestLapSec) : '--';
      this.hud.bannerSub.textContent = `TOTAL ${formatLapTime(this.rules.totalTimeSec)} · MEJOR ${best} · R/ENTER`;
      this.hud.banner.hidden = false;
    } else {
      this.hud.banner.hidden = true;
    }
  }

  private stepFrame(dtSec: number): void {
    this.elapsedSec += dtSec;
    if (this.jsonErrorTimerSec > 0) {
      this.jsonErrorTimerSec = Math.max(0, this.jsonErrorTimerSec - dtSec);
    }

    const throttle = this.input.isThrottle();
    const turbo = this.input.isTurbo();
    const effectiveThrottle =
      this.driveMode === 'pid' ? this.rules.phase === 'go' || this.rules.phase === 'racing' : throttle;

    const ruleRes = this.rules.update(dtSec, effectiveThrottle);
    if (ruleRes.event === 'beep') this.audio.playKick(0.18);
    if (ruleRes.event === 'go') this.audio.playGoal();
    if (ruleRes.event === 'falseStart') this.audio.playCollision('start|false', 5.0, 'wall');

    const canDrive = this.rules.canDrive();
    const rivalCanDrive =
      USE_START_LIGHTS ? canDrive : this.rules.phase === 'racing';

    if (this.driveMode === 'pid') {
      const stNow = this.physics.state;
      const pidOut = this.pid.update(this.track, stNow.x, stNow.y, stNow.angle, dtSec, canDrive);
      this.physics.stepPID(dtSec, pidOut.leftSpeedCmS, pidOut.rightSpeedCmS, canDrive);

      // Historial ~3 segundos para osciloscopio de error (180 muestras a ~60 fps)
      if (canDrive) {
        this.errorHistory.push(pidOut.error);
        if (this.errorHistory.length > 180) this.errorHistory.shift();
      }

      // Rastro sutil de estado detrás del robot
      for (let i = this.pidTrail.length - 1; i >= 0; i--) {
        this.pidTrail[i].age += dtSec;
        if (this.pidTrail[i].age >= this.pidTrail[i].life) {
          this.pidTrail.splice(i, 1);
        }
      }
      this.trailCooldown = Math.max(0, this.trailCooldown - dtSec);
      if (canDrive && stNow.speedCmPerSec > 8 && this.trailCooldown <= 0) {
        let trailColor = '#22c55e'; // verde: estable
        if (!pidOut.lineDetected || stNow.isOffTrack) {
          trailColor = '#ef4444'; // rojo: perdió línea o fuera de pista
        } else if (Math.abs(pidOut.error) >= 0.35 || Math.abs(pidOut.correction) >= 0.65) {
          trailColor = '#facc15'; // amarillo: corrección alta
        }
        this.pidTrail.push({ x: stNow.x, y: stNow.y, color: trailColor, age: 0, life: 1.8 });
        if (this.pidTrail.length > 90) this.pidTrail.shift();
        this.trailCooldown = 0.028;
      }
    } else {
      this.physics.step(dtSec, throttle, turbo, canDrive);
    }
    this.rivalPhysics.stepAutonomous(dtSec, rivalCanDrive);

    for (const ev of this.physics.drainEvents()) {
      if (ev.type === 'smoke') {
        this.vfx.emitSmoke(ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.bright);
      } else if (ev.type === 'drift') {
        this.vfx.emitDrift(ev.x, ev.y, ev.z, ev.angle);
      } else if (ev.type === 'comic') {
        this.vfx.emitComic(ev.word, ev.x, ev.y, ev.z);
      } else if (ev.type === 'offtrack') {
        this.audio.playCollision('racer|offtrack', 6.5, 'wall');
      } else if (ev.type === 'lap') {
        this.rules.registerLap();
        this.audio.playGoal();
      }
    }

    // Eventos del rival: solo VFX visuales; no afectan vueltas, audio ni HUD del jugador.
    for (const ev of this.rivalPhysics.drainEvents()) {
      if (ev.type === 'smoke') {
        this.vfx.emitSmoke(ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.bright);
      } else if (ev.type === 'drift') {
        this.vfx.emitDrift(ev.x, ev.y, ev.z, ev.angle);
      } else if (ev.type === 'comic') {
        this.vfx.emitComic(ev.word, ev.x, ev.y, ev.z);
      }
    }

    this.vfx.update(dtSec);

    const st = this.physics.state;
    const rivalSt = this.rivalPhysics.state;
    this.camera.update(st.x, st.y, st.angle, st.speedCmPerSec, dtSec);
    const baseProj = this.camera.getProjection(this.canvas.width, this.canvas.height);
    const proj = {
      ...baseProj,
      originX: baseProj.originX + this.pan.offsetX,
      originY: baseProj.originY + this.pan.offsetY,
    };

    drawRaceTrack(this.ctx, this.track, proj, this.canvas.width, this.canvas.height);
    if (this.driveMode === 'pid') {
      drawPidTrail(this.ctx, this.pidTrail, proj);
    }
    this.vfx.draw(this.ctx, proj);
    drawRacer(this.ctx, rivalSt, proj, this.elapsedSec, '#1e5aa8', this.track);
    drawRacer(
      this.ctx,
      st,
      proj,
      this.elapsedSec,
      '#a1122f',
      this.track,
      this.driveMode === 'pid' && this.showIrOverlay ? this.pid.getLastOutput().sensors : undefined,
    );
    drawMinimap(this.ctx, this.track, st.x, st.y, st.isOffTrack, this.canvas.width, {
      x: rivalSt.x,
      y: rivalSt.y,
    });
    drawRacingTelemetryHUD(
      this.ctx,
      this.physics.getTelemetry(),
      this.canvas.width,
      this.canvas.height,
    );

    this.updateHUD();
  }

  private drawPidScope(lineDetected: boolean, isOffTrack: boolean): void {
    const ctx = this.hud.pidScopeCtx;
    const w = this.hud.pidScope.width;
    const h = this.hud.pidScope.height;
    const midY = h * 0.5;

    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(0, 0, w, h);

    // Línea de referencia en error = 0
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    const n = this.errorHistory.length;
    if (n < 2) return;

    ctx.strokeStyle = !lineDetected || isOffTrack ? '#ef4444' : '#38bdf8';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i / Math.max(1, 179)) * (w - 2) + 1;
      const err = Math.max(-1, Math.min(1, this.errorHistory[i]));
      const y = midY - err * (h * 0.42);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  dispose(): void {
    this.stopLoop?.();
    this.stopLoop = null;
    window.removeEventListener('resize', this.onResizeBound);
    this.input.dispose();
    this.pan.dispose();
    this.audio.dispose();
    this.canvas.remove();
    this.hud.root.remove();
  }
}

const container = document.getElementById('race-container');
if (!container) throw new Error('No se encontró #race-container.');
const rawPreset = container.dataset.preset;
const preset =
  rawPreset === 'amateur' || rawPreset === 'pro' || rawPreset === 'pid'
    ? rawPreset
    : undefined;
const app = new CarrerasApp(container, preset);
window.addEventListener('beforeunload', () => app.dispose());
