import '../../css/style.css';
import { CanvasPanController, KeyboardTracker, resizeCanvasToContainer, startFrameLoop } from '../../src/core';
import { GameAudio, preventGameScrollKey, VFX2D } from '../../src/vfx';
import { resetMegaAI, updateMegaAI, type MegaAIDifficulty } from './megaAI';
import { MegaHud } from './megaHud';
import {
  MEGA_SENSOR_HALF_FOV_RAD,
  MEGA_SIDE_SENSOR_OFFSET_RAD,
  MegaPhysics,
  type MegaRobot,
} from './megaPhysics';
import { SUMO_PRESETS, type SumoPreset, type SumoPresetId } from './megaPresets';
import {
  MEGA_AUTO_PRESETS,
  MegaPlayerAutoController,
  type MegaAutoBadge,
  type MegaPlayerMode,
} from './megaPlayerAuto';
import { MegaRules } from './megaRules';

// Parámetros tuneables del Quick Time Event (QTE) en choque frontal
const QTE_TRIGGER_HOLD_SEC = 0.5;
const QTE_COOLDOWN_SEC = 0.7;
const QTE_BONUS_STEP = 0.1; // +10% acumulativo continuo por cada acierto
const QTE_GREEN_HALF_WIDTH = 0.16; // zona verde central (32% del ancho total)
const QTE_CURSOR_SPEED = 2.4; // velocidad de barrido del cursor

class MegaSumoApp {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly preset: SumoPreset;
  private readonly rules = new MegaRules();
  private readonly physics: MegaPhysics;
  private readonly audio = new GameAudio();
  private readonly vfx = new VFX2D(84, 6);
  private readonly autoCtrl = new MegaPlayerAutoController();
  private readonly keys: KeyboardTracker;
  private readonly pan: CanvasPanController;
  private readonly hud: MegaHud;

  private zoomMult = 1.0;
  private sensorOnlyMode = false;
  private qteEnabled = false;
  private qteActive = false;
  private qteHoldTimer = 0;
  private qteCooldown = 0;
  private qteCursor = 0; // -1..+1
  private qteDir = 1;
  private qteBannerText = '';
  private qteBannerColor = '#22c55e';
  private qteBannerTimer = 0;
  private aiDifficulty: MegaAIDifficulty = 'normal';
  private playerMode: MegaPlayerMode = 'manual';
  private lastAutoBadge: MegaAutoBadge = 'BUSCA';
  private stopLoop: (() => void) | null = null;

  private readonly onResizeBound = (): void => this.resize();

  constructor(container: HTMLElement, preset: SumoPreset = SUMO_PRESETS.mega) {
    this.container = container;
    this.preset = preset;
    this.qteEnabled = Boolean(preset.qteEnabled);
    this.sensorOnlyMode = Boolean(preset.defaultSensorOnly);
    this.zoomMult = preset.defaultZoom ?? 1.0;
    this.playerMode = preset.defaultPlayerMode ?? 'manual';
    this.aiDifficulty = preset.defaultAiDifficulty ?? 'normal';
    this.rules.formation = preset.defaultFormation;
    this.physics = new MegaPhysics(preset);
    if (preset.defaultPushMultiplier !== undefined) {
      this.physics.pushPowerMultiplier = preset.defaultPushMultiplier;
    }
    if (preset.defaultSensorMode !== undefined) {
      this.physics.playerSensorMode = preset.defaultSensorMode;
    }
    document.title = preset.title;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lara-canvas';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo crear contexto 2D para Mega Sumo.');
    this.ctx = ctx;
    this.container.appendChild(this.canvas);
    this.pan = new CanvasPanController(this.canvas);

    this.keys = new KeyboardTracker({
      onAnyKeyDown: (e) => {
        this.audio.unlock();
        preventGameScrollKey(e);
      },
      onFirstKeyDown: (code) => {
        if (code === 'Space' && this.qteActive) {
          this.resolveQtePress();
          return;
        }
        if (code === 'KeyR' || (code === 'Enter' && this.rules.phase === 'matchOver')) {
          this.restartMatch();
        }
      },
    });

    this.hud = new MegaHud(this.container, {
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
      onSensorRangeChange: (cm) => {
        this.physics.sensorRangeCm = cm;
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
      onToggleQte: (enabled) => {
        this.qteEnabled = enabled;
        if (!enabled) this.cancelQte();
      },
      onPlayerModeChange: (mode) => {
        this.playerMode = mode;
        this.autoCtrl.reset();
        if (mode !== 'manual') this.cancelQte();
      },
      onAutoConfigChange: (patch) => {
        Object.assign(this.autoCtrl.config, patch);
      },
      onApplyAutoPreset: (preset) => {
        Object.assign(this.autoCtrl.config, MEGA_AUTO_PRESETS[preset]);
        this.autoCtrl.reset();
      },
    }, this.preset);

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
    resetMegaAI();
    this.autoCtrl.reset();
    this.cancelQte();
    this.qteCooldown = 0;
    this.qteBannerTimer = 0;
    this.vfx.clear();
  }

  private cancelQte(): void {
    this.qteActive = false;
    this.qteHoldTimer = 0;
    this.physics.resetQteBonus();
  }

  private resolveQtePress(): void {
    this.qteActive = false;
    this.qteHoldTimer = 0;
    this.qteCooldown = QTE_COOLDOWN_SEC;

    const hit = Math.abs(this.qteCursor) <= QTE_GREEN_HALF_WIDTH;
    if (hit) {
      this.physics.addQteBonus('player', QTE_BONUS_STEP);
      const pct = Math.round(this.physics.playerQteBonus * 100);
      this.qteBannerText = `¡EMPUJE! +${pct}%`;
      this.qteBannerColor = '#22c55e';
      this.qteBannerTimer = 0.85;
      this.audio.playGoal();
    } else {
      this.physics.addQteBonus('ai', QTE_BONUS_STEP);
      this.qteBannerText = '¡FALLO!';
      this.qteBannerColor = '#ef4444';
      this.qteBannerTimer = 0.85;
      this.audio.playCollision('megasumo|qtefail', 6, 'wall');
    }
  }

  private spawnComic(word: string, x: number, y: number): void {
    this.vfx.spawnComic(word, x, y, 0.5);
    this.vfx.spawnSparks(x, y, 6, 18, 52, 2.4, '#ffe600', 0.28);
  }

  private spawnConfetti(x: number, y: number): void {
    this.vfx.spawnConfetti(x, y, 36, 22, 68, 3.2, 1.15, 1.15);
  }

  private resize(): void {
    resizeCanvasToContainer(this.canvas, this.container, this.ctx);
  }

  private stepFrame(dtSec: number): void {
    const canFight = this.rules.phase === 'fighting';
    let playerInput;
    if (this.playerMode === 'auto') {
      if (canFight) {
        const autoRes = this.autoCtrl.update(
          this.physics.player,
          dtSec,
          this.physics.headOnLock,
        );
        playerInput = autoRes.input;
        this.lastAutoBadge = autoRes.badge;
      } else {
        playerInput = { forward: false, backward: false, turnLeft: false, turnRight: false };
      }
    } else {
      playerInput = this.keys.getTankInput();
    }

    const aiInput = canFight
      ? updateMegaAI(this.physics.ai, dtSec, this.physics.headOnLock, this.aiDifficulty)
      : { forward: false, backward: false, turnLeft: false, turnRight: false };

    const physRes = this.physics.step(dtSec, playerInput, aiInput, canFight);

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

    const ruleRes = this.rules.update(dtSec, this.physics.inContact, physRes.bothSlow);
    if (ruleRes.event === 'startRound') {
      this.resetRoundEntities();
    } else if (ruleRes.event === 'fight') {
      this.audio.playGoal();
    }

    // Actualización del QTE en choque frontal (solo en MANUAL con qteEnabled === true)
    this.qteCooldown = Math.max(0, this.qteCooldown - dtSec);
    this.qteBannerTimer = Math.max(0, this.qteBannerTimer - dtSec);
    const eligibleForQte =
      this.qteEnabled &&
      this.playerMode === 'manual' &&
      canFight &&
      this.physics.headOnLock &&
      this.physics.inContact;

    if (!eligibleForQte) {
      this.cancelQte();
    } else if (this.qteActive) {
      this.qteCursor += this.qteDir * QTE_CURSOR_SPEED * dtSec;
      if (this.qteCursor >= 1) {
        this.qteCursor = 1;
        this.qteDir = -1;
      } else if (this.qteCursor <= -1) {
        this.qteCursor = -1;
        this.qteDir = 1;
      }
    } else if (this.qteCooldown <= 0) {
      this.qteHoldTimer += dtSec;
      if (this.qteHoldTimer >= QTE_TRIGGER_HOLD_SEC) {
        this.qteActive = true;
        this.qteCursor = -0.95;
        this.qteDir = 1;
      }
    }

    for (const ev of this.physics.drainEvents()) {
      if (ev.type === 'clash' && ev.word) {
        this.spawnComic(ev.word, ev.x, ev.y);
        this.audio.playCollision('megasumo|clash', ev.force * 0.2, 'robot');
      } else if (ev.type === 'wheelSmoke') {
        this.vfx.spawnParticle(
          ev.x + (Math.random() - 0.5) * 6,
          ev.y + (Math.random() - 0.5) * 6,
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
          2.6,
          '#cbd5e1',
          0.35,
        );
      }
    }

    this.vfx.update(dtSec);
    this.draw();
    this.hud.update(
      this.rules,
      this.physics.inContact,
      this.physics.headOnLock,
      this.physics.sidePinLock,
      this.physics.lastContactOffsetCm,
    );
    if (this.playerMode === 'auto') {
      this.hud.updateAutoMonitor(this.lastAutoBadge, this.physics.player);
    }
  }

  private drawRobot(
    ctx: CanvasRenderingContext2D,
    r: MegaRobot,
    color: string,
    drawCones = true,
  ): void {
    const robotSize = this.physics.robotSizeCm;
    const half = this.physics.robotHalfCm;

    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.angle);

    // Haces de sensores (ocultos para el rival en modo SOLO SENSOR)
    if (drawCones) {
      const cones: Array<{ ox: number; oy: number; offset: number; active: boolean }> = [
        { ox: half - 0.8, oy: 0, offset: 0, active: r.detectsFront },
      ];
      if (r.id === 'player' && this.physics.playerSensorMode === 3) {
        cones.push(
          { ox: 0, oy: -half * 0.9, offset: -MEGA_SIDE_SENSOR_OFFSET_RAD, active: r.detectsLeft },
          { ox: 0, oy: half * 0.9, offset: MEGA_SIDE_SENSOR_OFFSET_RAD, active: r.detectsRight },
        );
      }
      for (const cone of cones) {
        ctx.beginPath();
        ctx.moveTo(cone.ox, cone.oy);
        ctx.arc(
          cone.ox,
          cone.oy,
          this.physics.sensorRangeCm,
          cone.offset - MEGA_SENSOR_HALF_FOV_RAD,
          cone.offset + MEGA_SENSOR_HALF_FOV_RAD,
        );
        ctx.closePath();
        ctx.fillStyle = cone.active ? 'rgba(250, 204, 21, 0.28)' : 'rgba(255, 255, 255, 0.06)';
        ctx.fill();
        ctx.strokeStyle = cone.active ? 'rgba(250, 204, 21, 0.65)' : 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 0.45;
        ctx.stroke();
      }
    }

    // Ruedas laterales 3 kg
    ctx.fillStyle = '#090b10';
    ctx.fillRect(-half * 0.72, -half - 1.6, half * 1.2, 2.4);
    ctx.fillRect(-half * 0.72, half - 0.8, half * 1.2, 2.4);

    // Chasis rectangular exacto (OBB)
    ctx.fillStyle = color;
    ctx.fillRect(-half, -half, robotSize * 0.78, robotSize);
    // Pala frontal plana metálica
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(half * 0.56, -half, robotSize * 0.22, robotSize);

    ctx.strokeStyle = '#0b0d12';
    ctx.lineWidth = 0.7;
    ctx.strokeRect(-half, -half, robotSize, robotSize);

    // LEDs de sensores IR de piso
    ctx.fillStyle = r.leftIrOnWhite ? '#ef4444' : '#22c55e';
    ctx.fillRect(half * 0.3, -half * 0.75, 2.2, 2.2);
    ctx.fillStyle = r.rightIrOnWhite ? '#ef4444' : '#22c55e';
    ctx.fillRect(half * 0.3, half * 0.75 - 2.2, 2.2, 2.2);

    ctx.restore();
  }

  private draw(): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    ctx.fillStyle = '#090b10';
    ctx.fillRect(0, 0, w, h);

    const dohyoR = this.physics.dohyoRadiusCm;
    const borderCm = this.physics.whiteBorderCm;
    const baseScale = Math.min(w, h) / (dohyoR * 2.42);
    const scale = baseScale * this.zoomMult;

    ctx.save();
    ctx.translate(
      Math.round(w * 0.5 + this.pan.offsetX),
      Math.round(h * 0.5 + this.pan.offsetY),
    );
    ctx.scale(scale, scale);

    const drawArena = (): void => {
      // Sombra bajo el dohyo
      ctx.beginPath();
      ctx.arc(0, 3.0, dohyoR + 2.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fill();

      // Borde blanco oficial + superficie negra mate
      ctx.beginPath();
      ctx.arc(0, 0, dohyoR, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, dohyoR - borderCm, 0, Math.PI * 2);
      ctx.fillStyle = '#141720';
      ctx.fill();

      // Líneas shikiri-sen paralelas (horizontales en posición estándar, verticales en frente)
      ctx.fillStyle = '#c28b59';
      if (this.rules.formation === 'facing') {
        ctx.fillRect(-11, -10, 2, 20);
        ctx.fillRect(9, -10, 2, 20);
      } else {
        ctx.fillRect(-20, -13, 40, 2);
        ctx.fillRect(-20, 11, 40, 2);
      }
    };

    if (this.sensorOnlyMode) {
      // 1. Dohyo recortado estrictamente por los haces de los sensores activos (fog of war)
      const p = this.physics.player;
      const half = this.physics.robotHalfCm;
      const cos = Math.cos(p.angle);
      const sin = Math.sin(p.angle);
      ctx.save();
      ctx.beginPath();
      const origins: Array<{ lx: number; ly: number; off: number }> = [
        { lx: half - 0.8, ly: 0, off: 0 },
      ];
      if (this.physics.playerSensorMode === 3) {
        origins.push(
          { lx: 0, ly: -half * 0.9, off: -MEGA_SIDE_SENSOR_OFFSET_RAD },
          { lx: 0, ly: half * 0.9, off: MEGA_SIDE_SENSOR_OFFSET_RAD },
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
          p.angle + item.off - MEGA_SENSOR_HALF_FOV_RAD,
          p.angle + item.off + MEGA_SENSOR_HALF_FOV_RAD,
        );
        ctx.closePath();
      }
      ctx.clip();
      drawArena();
      // El rival SOLO se dibuja dentro del recorte (clip) de los haces activos del jugador, sin sus propios haces
      this.drawRobot(ctx, this.physics.ai, '#1e5aa8', false);
      ctx.restore();
    } else {
      drawArena();
      this.drawRobot(ctx, this.physics.ai, '#1e5aa8', true);
    }

    // 3. Robot del jugador y haces de sensores siempre en la capa superior (oculto en SUMO QTE)
    this.drawRobot(
      ctx,
      this.physics.player,
      '#a1122f',
      !this.preset.hidePlayerSensorCones,
    );

    if (!this.sensorOnlyMode) {
      this.vfx.drawParticles(ctx);
      this.vfx.drawComicPopups(ctx, {
        offsetY: 8,
        riseY: 12,
        scale: 0.34,
        outerHalfW: 38,
        outerHalfH: 16,
        innerHalfW: 32,
        innerHalfH: 11,
        lineWidth: 3,
        font: 'bold 12px "Press Start 2P", monospace',
      });
    }

    ctx.restore();

    // Barra visual de QTE y aviso breve en pantalla (coordenadas de pantalla)
    if (this.qteActive) {
      const barW = 240;
      const barH = 22;
      const bx = Math.round((w - barW) * 0.5);
      const by = 104;
      ctx.save();
      ctx.fillStyle = 'rgba(11, 14, 20, 0.94)';
      ctx.fillRect(bx - 10, by - 22, barW + 20, barH + 34);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.strokeRect(bx - 10, by - 22, barW + 20, barH + 34);

      ctx.font = 'bold 10px "Press Start 2P", monospace';
      ctx.fillStyle = '#fde047';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('¡PULSÁ ESPACIO!', w * 0.5, by - 10);

      // Pista de barra + zona verde central
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(bx, by, barW, barH);
      const greenW = barW * QTE_GREEN_HALF_WIDTH * 2;
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(bx + (barW - greenW) * 0.5, by, greenW, barH);

      // Cursor móvil
      const cx = bx + ((this.qteCursor + 1) * 0.5) * barW;
      ctx.fillStyle = '#fde047';
      ctx.fillRect(Math.round(cx - 4), by - 3, 8, barH + 6);
      ctx.strokeStyle = '#0b0e14';
      ctx.lineWidth = 2;
      ctx.strokeRect(Math.round(cx - 4), by - 3, 8, barH + 6);
      ctx.restore();
    } else if (this.qteBannerTimer > 0) {
      ctx.save();
      ctx.font = 'bold 18px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#0b0e14';
      ctx.fillText(this.qteBannerText, w * 0.5 + 3, 122 + 3);
      ctx.fillStyle = this.qteBannerColor;
      ctx.fillText(this.qteBannerText, w * 0.5, 122);
      ctx.restore();
    }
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

export function initMegaSumo(
  container: HTMLElement,
  preset: SumoPreset = SUMO_PRESETS.mega,
): MegaSumoApp {
  return new MegaSumoApp(container, preset);
}

const container = document.getElementById('megasumo-container');
if (container) {
  const rawId = container.dataset.preset as SumoPresetId | undefined;
  const preset = (rawId && SUMO_PRESETS[rawId]) || SUMO_PRESETS.mega;
  const app = initMegaSumo(container, preset);
  window.addEventListener('beforeunload', () => app.dispose());
}
