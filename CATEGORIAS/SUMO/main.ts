import '../../css/style.css';
import { CanvasPanController, KeyboardTracker, resizeCanvasToContainer, startFrameLoop } from '../../src/core';
import { GameAudio, preventGameScrollKey, VFX2D } from '../../src/vfx';
import { resetSumoAI, updateSumoAI, type SumoAIDifficulty } from './sumoAI';
import { SumoHud } from './sumoHud';
import {
  DOHYO_RADIUS_CM,
  ROBOT_SIZE_CM,
  SENSOR_HALF_FOV_RAD,
  SIDE_SENSOR_OFFSET_RAD,
  SumoPhysics,
  WHITE_BORDER_CM,
  type SumoRobot,
} from './sumoPhysics';
import {
  SUMO_AUTO_PRESETS,
  SumoPlayerAutoController,
  type SumoAutoBadge,
  type SumoPlayerMode,
} from './sumoPlayerAuto';
import { SumoRules } from './sumoRules';

class SumoApp {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly rules = new SumoRules();
  private readonly physics = new SumoPhysics();
  private readonly audio = new GameAudio();
  private readonly vfx = new VFX2D(84, 6);
  private readonly autoCtrl = new SumoPlayerAutoController();
  private readonly keys: KeyboardTracker;
  private readonly pan: CanvasPanController;
  private readonly hud: SumoHud;

  private zoomMult = 1.0;
  private sensorOnlyMode = false;
  private aiDifficulty: SumoAIDifficulty = 'normal';
  private playerMode: SumoPlayerMode = 'manual';
  private lastAutoBadge: SumoAutoBadge = 'BUSCA';
  private stopLoop: (() => void) | null = null;

  private readonly onResizeBound = (): void => this.resize();

  constructor(container: HTMLElement) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lara-canvas';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo crear contexto 2D para Sumo.');
    this.ctx = ctx;
    this.container.appendChild(this.canvas);
    this.pan = new CanvasPanController(this.canvas);

    this.keys = new KeyboardTracker({
      onAnyKeyDown: (e) => {
        this.audio.unlock();
        preventGameScrollKey(e);
      },
      onFirstKeyDown: (code) => {
        if (code === 'KeyR' || (code === 'Enter' && this.rules.phase === 'matchOver')) {
          this.restartMatch();
        }
      },
    });

    this.hud = new SumoHud(this.container, {
      onRestart: () => this.restartMatch(),
      onToggleFormation: () => {
        const next = this.rules.toggleFormation();
        this.hud.setFormationLabel(next);
        this.restartMatch();
      },
      onPushChange: (m) => {
        this.physics.pushPowerMultiplier = m;
      },
      onZoomChange: (z) => {
        this.zoomMult = z;
      },
      onSensorRangeChange: (rangeCm) => {
        this.physics.sensorRangeCm = rangeCm;
      },
      onSensorModeChange: (mode) => {
        this.physics.playerSensorMode = mode;
      },
      onDifficultyChange: (diff) => {
        this.aiDifficulty = diff;
      },
      onToggleSensorOnly: (enabled) => {
        this.sensorOnlyMode = enabled;
      },
      onPlayerModeChange: (mode) => {
        this.playerMode = mode;
        this.autoCtrl.reset();
      },
      onAutoConfigChange: (patch) => {
        Object.assign(this.autoCtrl.config, patch);
      },
      onApplyAutoPreset: (preset) => {
        Object.assign(this.autoCtrl.config, SUMO_AUTO_PRESETS[preset]);
        this.autoCtrl.reset();
      },
    });

    this.resetRoundEntities();
    this.resize();

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });

    this.stopLoop = startFrameLoop((dtSec) => this.stepFrame(dtSec));
  }

  private restartMatch(): void {
    this.rules.resetMatch();
    this.resetRoundEntities();
  }

  private resetRoundEntities(): void {
    this.physics.resetPositions(this.rules.formation);
    resetSumoAI();
    this.autoCtrl.reset();
    this.vfx.clear();
  }

  private spawnComic(word: string, x: number, y: number): void {
    this.vfx.spawnComic(word, x, y, 0.5);
    this.vfx.spawnSparks(x, y, 6, 12, 36, 1.4, '#ffe600', 0.28);
  }

  private spawnConfetti(x: number, y: number): void {
    this.vfx.spawnConfetti(x, y, 36, 14, 48, 1.8, 1.15, 1.15);
  }

  private resize(): void {
    resizeCanvasToContainer(this.canvas, this.container, this.ctx);
  }

  private stepFrame(dtSec: number): void {
    const canFight = this.rules.phase === 'fighting';
    let playerInput;
    if (this.playerMode === 'auto') {
      if (canFight) {
        const autoRes = this.autoCtrl.update(this.physics.player, dtSec);
        playerInput = autoRes.input;
        this.lastAutoBadge = autoRes.badge;
      } else {
        playerInput = { forward: false, backward: false, turnLeft: false, turnRight: false };
      }
    } else {
      playerInput = this.keys.getTankInput();
    }
    const anyMovePressed =
      this.playerMode === 'manual' &&
      (playerInput.forward ||
        playerInput.backward ||
        playerInput.turnLeft ||
        playerInput.turnRight);

    const aiInput = canFight
      ? updateSumoAI(this.physics.ai, dtSec, this.physics.headOnLock, this.aiDifficulty)
      : { forward: false, backward: false, turnLeft: false, turnRight: false };

    const physRes = this.physics.step(dtSec, playerInput, aiInput, canFight);

    // Evaluar salida del dohyo (Yuhkoh)
    if (canFight && (physRes.fallenPlayer || physRes.fallenAi)) {
      if (physRes.fallenPlayer && physRes.fallenAi) {
        const diff = this.physics.player.pushPowerScore - this.physics.ai.pushPowerScore;
        if (Math.abs(diff) < 0.25) {
          this.rules.triggerDrawRestart('CAÍDA SIMULTÁNEA SIN EMPUJADOR');
        } else {
          const winner = diff > 0 ? 'player' : 'ai';
          this.rules.awardYuhkoh(winner, 'CAÍDA SIMULTÁNEA (EMPJ. DOMINANTE)');
          this.spawnConfetti(0, 0);
          this.audio.playGoal();
        }
      } else if (physRes.fallenAi) {
        this.rules.awardYuhkoh('player', '¡RIVAL FUERA DEL DOHYO!');
        this.spawnConfetti(this.physics.ai.x, this.physics.ai.y);
        this.audio.playGoal();
      } else {
        this.rules.awardYuhkoh('ai', 'CAÍSTE FUERA DEL DOHYO');
        this.spawnConfetti(this.physics.player.x, this.physics.player.y);
        this.audio.playGoal();
      }
    }

    const ruleRes = this.rules.update(
      dtSec,
      anyMovePressed && this.rules.phase === 'countdown',
      this.physics.inContact,
      physRes.bothSlow,
    );
    if (ruleRes.event === 'startRound') {
      this.resetRoundEntities();
    } else if (ruleRes.event === 'fight') {
      this.audio.playGoal();
    } else if (ruleRes.event === 'fault') {
      this.audio.playCollision('sumo|fault', 5, 'wall');
    }

    for (const ev of this.physics.drainEvents()) {
      if (ev.type === 'clash' && ev.word) {
        this.spawnComic(ev.word, ev.x, ev.y);
        this.audio.playCollision('sumo|clash', ev.force * 0.25, 'robot');
      } else if (ev.type === 'wheelSmoke') {
        this.vfx.spawnParticle(
          ev.x + (Math.random() - 0.5) * 4,
          ev.y + (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 8,
          (Math.random() - 0.5) * 8,
          1.4,
          '#cbd5e1',
          0.35,
        );
      }
    }

    this.vfx.update(dtSec);

    this.draw();
    this.hud.update(this.rules);
    if (this.playerMode === 'auto') {
      this.hud.updateAutoMonitor(this.lastAutoBadge, this.physics.player);
    }
  }

  private drawRobot(ctx: CanvasRenderingContext2D, r: SumoRobot, color: string): void {
    const half = ROBOT_SIZE_CM / 2;

    // Cono sutil de sensor frontal (se oculta si el sensor tiene fallo/corte)
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.angle);
    if (r.sensorFaultTimer <= 0) {
      const cones: Array<{ ox: number; oy: number; offset: number; active: boolean }> = [
        { ox: half - 0.6, oy: 0, offset: 0, active: r.detectsFront },
      ];
      if (r.id === 'player' && this.physics.playerSensorMode === 3) {
        cones.push(
          { ox: 0, oy: -half * 0.85, offset: -SIDE_SENSOR_OFFSET_RAD, active: r.detectsLeft },
          { ox: 0, oy: half * 0.85, offset: SIDE_SENSOR_OFFSET_RAD, active: r.detectsRight },
        );
      }
      for (const cone of cones) {
        ctx.beginPath();
        ctx.moveTo(cone.ox, cone.oy);
        ctx.arc(
          cone.ox,
          cone.oy,
          this.physics.sensorRangeCm,
          cone.offset - SENSOR_HALF_FOV_RAD,
          cone.offset + SENSOR_HALF_FOV_RAD,
        );
        ctx.closePath();
        ctx.fillStyle = cone.active
          ? 'rgba(250, 204, 21, 0.28)'
          : 'rgba(255, 255, 255, 0.06)';
        ctx.fill();
        ctx.strokeStyle = cone.active
          ? 'rgba(250, 204, 21, 0.65)'
          : 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 0.25;
        ctx.stroke();
      }
    }

    // Ruedas laterales
    ctx.fillStyle = '#090b10';
    ctx.fillRect(-half * 0.72, -half - 0.9, half * 1.15, 1.3);
    ctx.fillRect(-half * 0.72, half - 0.4, half * 1.15, 1.3);

    // Silueta cuña / pala frontal (10 × 10 cm)
    ctx.fillStyle = color;
    ctx.fillRect(-half, -half * 0.92, ROBOT_SIZE_CM * 0.76, ROBOT_SIZE_CM * 0.92);
    // Pala delantera ancha metálica
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(half * 0.48, -half, ROBOT_SIZE_CM * 0.26, ROBOT_SIZE_CM);

    ctx.strokeStyle = '#0b0d12';
    ctx.lineWidth = 0.55;
    ctx.strokeRect(-half, -half * 0.92, ROBOT_SIZE_CM * 0.76, ROBOT_SIZE_CM * 0.92);
    ctx.strokeRect(half * 0.48, -half, ROBOT_SIZE_CM * 0.26, ROBOT_SIZE_CM);

    // Dos sensores IR frontales (cambian a rojo/amarillo al pisar el borde blanco)
    ctx.fillStyle = r.leftIrOnWhite ? '#ef4444' : '#22c55e';
    ctx.fillRect(half * 0.55, -half * 0.76, 1.2, 1.2);
    ctx.fillStyle = r.rightIrOnWhite ? '#ef4444' : '#22c55e';
    ctx.fillRect(half * 0.55, half * 0.76 - 1.2, 1.2, 1.2);

    ctx.restore();
  }

  private draw(): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.imageSmoothingEnabled = false;

    // Fondo exterior oscuro para que se note claramente la caída del dohyo
    ctx.fillStyle = '#0b0d14';
    ctx.fillRect(0, 0, w, h);

    // Grilla sutil exterior
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let x = 0; x < w; x += 28) ctx.fillRect(x, 0, 1, h);
    for (let y = 0; y < h; y += 28) ctx.fillRect(0, y, w, 1);

    const baseScale = Math.min(w - 180, h - 180) / (DOHYO_RADIUS_CM * 2.25);
    const scale = Math.max(2.6, baseScale) * this.zoomMult;

    ctx.save();
    ctx.translate(
      Math.round(w * 0.5 + this.pan.offsetX),
      Math.round(h * 0.5 + this.pan.offsetY),
    );
    ctx.scale(scale, scale);

    const drawArenaAndRival = (): void => {
      // Sombra bajo el dohyo
      ctx.beginPath();
      ctx.arc(0, 1.8, DOHYO_RADIUS_CM + 1.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fill();

      // Borde blanco oficial (2.5 cm) + superficie negra mate (Ø 77 cm)
      ctx.beginPath();
      ctx.arc(0, 0, DOHYO_RADIUS_CM, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, DOHYO_RADIUS_CM - WHITE_BORDER_CM, 0, Math.PI * 2);
      ctx.fillStyle = '#141720';
      ctx.fill();

      // Líneas de inicio shikiri-sen paralelas en el centro
      ctx.fillStyle = '#c28b59';
      if (this.rules.formation === 'facing') {
        ctx.fillRect(-5.8, -5, 1.2, 10);
        ctx.fillRect(4.6, -5, 1.2, 10);
      } else {
        ctx.fillRect(-13, 6.2, 26, 1.2);
        ctx.fillRect(-13, -7.4, 26, 1.2);
      }

      // Rival: en modo SOLO SENSOR solo se muestra si el jugador lo detecta
      if (!this.sensorOnlyMode || this.physics.player.detectsOpponent) {
        this.drawRobot(ctx, this.physics.ai, '#1e5aa8');
      }
    };

    if (this.sensorOnlyMode) {
      // Fog of war estricto: únicamente los haces de los sensores de distancia activos (sin círculo alrededor)
      const p = this.physics.player;
      const half = ROBOT_SIZE_CM / 2;
      const cos = Math.cos(p.angle);
      const sin = Math.sin(p.angle);
      ctx.save();
      ctx.beginPath();
      if (p.sensorFaultTimer <= 0) {
        const origins: Array<{ lx: number; ly: number; off: number }> = [
          { lx: half - 0.6, ly: 0, off: 0 },
        ];
        if (this.physics.playerSensorMode === 3) {
          origins.push(
            { lx: 0, ly: -half * 0.85, off: -SIDE_SENSOR_OFFSET_RAD },
            { lx: 0, ly: half * 0.85, off: SIDE_SENSOR_OFFSET_RAD },
          );
        }
        for (const item of origins) {
          const ox = p.x + item.lx * cos - item.ly * sin;
          const oy = p.y + item.lx * sin + item.ly * cos;
          ctx.moveTo(ox, oy);
          ctx.arc(
            ox,
            oy,
            this.physics.sensorRangeCm,
            p.angle + item.off - SENSOR_HALF_FOV_RAD,
            p.angle + item.off + SENSOR_HALF_FOV_RAD,
          );
          ctx.closePath();
        }
      }
      ctx.clip();
      drawArenaAndRival();
      ctx.restore();
    } else {
      drawArenaAndRival();
    }

    // Robot del jugador siempre visible (con sus haces e indicadores IR)
    this.drawRobot(ctx, this.physics.player, '#a1122f');

    // Partículas (humo ruedas, chispas, confeti) y carteles cómic ocultos en modo SOLO SENSOR
    if (!this.sensorOnlyMode) {
      this.vfx.drawParticles(ctx);
      this.vfx.drawComicPopups(ctx, {
        offsetY: 4,
        riseY: 6,
        scale: 0.18,
        outerHalfW: 38,
        outerHalfH: 16,
        innerHalfW: 32,
        innerHalfH: 11,
        lineWidth: 3,
        font: 'bold 12px "Press Start 2P", monospace',
      });
    }

    ctx.restore();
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

const container = document.getElementById('sumo-container');
if (!container) throw new Error('No se encontró #sumo-container.');
const app = new SumoApp(container);
window.addEventListener('beforeunload', () => app.dispose());
