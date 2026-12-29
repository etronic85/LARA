import '../../css/style.css';
import * as THREE from 'three';
import {
  BallPhysics3D,
  FIELD_CENTER_X,
  FIELD_CENTER_Y,
  FIELD_LEFT,
  FIELD_RIGHT,
  PENALTY_AREA_HEIGHT_PX,
  PENALTY_AREA_WIDTH_PX,
  PhysicsWorld,
  ROBOT_LENGTH_PX,
  ROBOT_POSSESSION_DIST_PX,
  ROBOT_WIDTH_PX,
  computeTankDrive,
  pxToWorldX,
  pxToWorldZ,
  type GameStateForAI,
  type MatchDurationOption,
  type MatchPhase,
  type PhysicsEvent,
  type RobotConfig,
  type RobotStateSnapshot,
  type TeamId,
} from '../../src/core';
import { resetRobotAIMemory, updateRobotAI } from './game/ai_scripts';
import { InputController } from './game/input';
import { formatClock, MatchRules } from './game/rules';
import { Field3D } from './render/field3d';
import { BallModel3D, RobotModel3D } from './render/models3d';
import {
  GameAudio,
  ImpactEffects3D,
  RobotParticleSystem3D,
  VFX_PALETTE,
} from '../../src/vfx';

const KICKOFF_AREA_MARGIN_X = ROBOT_LENGTH_PX * 0.54;
const KICKOFF_AREA_MARGIN_Y = ROBOT_WIDTH_PX * 0.54;
const CONTROL_MODE_STORAGE_KEY = 'lara_futbol_control_mode';

type FutbolControlMode = 'arcade' | 'tank';

interface HudRefs {
  root: HTMLDivElement;
  scoreHome: HTMLElement;
  scoreAway: HTMLElement;
  clock: HTMLElement;
  half: HTMLElement;
  surfaceBtn: HTMLButtonElement;
  controlBtn: HTMLButtonElement;
  durationBtn: HTMLButtonElement;
  resetBtn: HTMLButtonElement;
  ballResetBtn: HTMLButtonElement;
  statusBanner: HTMLElement;
  warningBanner: HTMLElement;
  shotBarFill: HTMLElement;
  turboBarFill: HTMLElement;
  overlay: HTMLElement;
  overlayTitle: HTMLElement;
  overlaySubtitle: HTMLElement;
  overlayActionBtn: HTMLButtonElement;
  overlayDurationBtn: HTMLButtonElement;
  goalBanner: HTMLElement;
  goalBannerSub: HTMLElement;
}

/**
 * Orquestador principal: conecta `src/core/` (física pura y eventos)
 * -> `src/vfx/` (efectos cómic, partículas, audio) -> `src/render/` (Three.js)
 * + `src/game/` (reglas LARA, IA, controles).
 */
class MainApp {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly field3d: Field3D;
  private readonly physics: PhysicsWorld;
  private readonly ball3d: BallPhysics3D;
  private readonly audio: GameAudio;
  private readonly effects: ImpactEffects3D;
  private readonly robotParticles: RobotParticleSystem3D;
  private readonly rules: MatchRules;
  private readonly input: InputController;
  private readonly ballModel: BallModel3D;
  private readonly robotConfigs: RobotConfig[];
  private readonly robotModels = new Map<string, RobotModel3D>();
  private readonly hud: HudRefs;
  private readonly kickCooldowns = new Map<string, number>();

  private controlledHomeIndex = 0;
  private controlMode: FutbolControlMode = 'arcade';
  private rafId: number | null = null;
  private lastFrameTimeMs = 0;
  private elapsedSec = 0;
  private lastPhase: MatchPhase = 'menu';
  private wasInGoalPhase = false;
  private lastClockStr = '';
  private shakeTimerSec = 0;
  private shakeIntensity = 0;
  private disposed = false;

  private readonly handleResizeBound = (): void => this.handleResize();

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'lara-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(VFX_PALETTE.bgWhite);
    this.scene.fog = new THREE.Fog(VFX_PALETTE.bgWhite, 20, 38);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.renderer.setSize(width, height, false);

    // 1. Render de escenario 3D
    this.field3d = new Field3D(this.scene, width / height, 'matteBlack');

    // 2. Lógica de partido (reglas LARA)
    this.rules = new MatchRules('full');

    // 3. VFX reutilizables (audio, impactos cómic, partículas humo/derrape)
    this.audio = new GameAudio();
    this.effects = new ImpactEffects3D(this.scene);
    this.robotParticles = new RobotParticleSystem3D(this.scene);

    // 4. Configuración 2v2
    this.robotConfigs = [
      {
        id: 'home-1',
        team: 'home',
        role: 'striker',
        spawnX: FIELD_CENTER_X - 105,
        spawnY: FIELD_CENTER_Y,
        spawnAngle: 0,
        isControlled: true,
      },
      {
        id: 'home-2',
        team: 'home',
        role: 'defender',
        spawnX: FIELD_LEFT + 76,
        spawnY: FIELD_CENTER_Y,
        spawnAngle: 0,
        isControlled: false,
      },
      {
        id: 'away-1',
        team: 'away',
        role: 'striker',
        spawnX: FIELD_CENTER_X + 105,
        spawnY: FIELD_CENTER_Y,
        spawnAngle: Math.PI,
        isControlled: false,
      },
      {
        id: 'away-2',
        team: 'away',
        role: 'defender',
        spawnX: FIELD_RIGHT - 76,
        spawnY: FIELD_CENTER_Y,
        spawnAngle: Math.PI,
        isControlled: false,
      },
    ];

    // 5. Core físico puro (emite eventos sin acoplarse a VFX ni DOM)
    this.physics = new PhysicsWorld(this.robotConfigs);
    this.physics.disableInternalBall();
    this.ball3d = new BallPhysics3D(this.robotConfigs);

    // 6. Modelos 3D de pelota y robots
    this.ballModel = new BallModel3D();
    this.scene.add(this.ballModel.root);

    for (const cfg of this.robotConfigs) {
      const model = new RobotModel3D(cfg.id, cfg.team, cfg.role);
      this.robotModels.set(cfg.id, model);
      this.scene.add(model.root);
    }

    // 7. Controles de teclado
    this.input = new InputController({
      onSwitchRobot: () => this.switchControlledRobot(),
      onToggleSurface: () => this.toggleSurface(),
      onPrimaryAction: () => this.handlePrimaryAction(),
      onQuickReset: () => this.quickResetPositions(),
      onBallReset: () => this.resetBallOnly(),
    });

    const savedCtrl = window.localStorage.getItem(CONTROL_MODE_STORAGE_KEY);
    if (savedCtrl === 'tank' || savedCtrl === 'arcade') {
      this.controlMode = savedCtrl;
    }

    // 8. HUD HTML/CSS
    this.hud = this.createHUD();
    this.refreshOverlay();
    this.resetFormation('home');
    this.syncModels(0);

    window.addEventListener('resize', this.handleResizeBound);
    this.lastFrameTimeMs = performance.now();
    this.loop(this.lastFrameTimeMs);
  }

  private createHUD(): HudRefs {
    const root = document.createElement('div');
    root.className = 'lara-hud';
    root.innerHTML = `
      <header class="lara-topbar">
        <div class="lara-topbar-actions">
          <a class="lara-btn lara-btn-menu-link" href="../../index.html?menu=1">MENÚ</a>
          <button class="lara-btn lara-btn-side" data-role="duration-btn" type="button">TIEMPO: 3:00</button>
          <button class="lara-btn lara-btn-reset" data-role="reset-btn" type="button" title="Reposicionar pelota y robots sin reiniciar marcador (R)">RESET [R]</button>
        </div>
        <div class="lara-scoreboard">
          <div class="lara-team-badge lara-home">LOCAL</div>
          <div class="lara-score" data-role="score-home">0</div>
          <div class="lara-clock-box">
            <div class="lara-clock" data-role="clock">3:00</div>
            <div class="lara-half" data-role="half">1ER TIEMPO - LARA</div>
          </div>
          <div class="lara-score" data-role="score-away">0</div>
          <div class="lara-team-badge lara-away">VISITA</div>
        </div>
        <div class="lara-topbar-actions">
          <button class="lara-btn lara-btn-side" data-role="control-btn" type="button" title="Cambiar entre control Arcade y Tipo Tanque">CTRL: ${this.controlMode === 'tank' ? 'TANQUE' : 'ARCADE'}</button>
          <button class="lara-btn lara-btn-side" data-role="ball-reset-btn" type="button" title="Solo devolver pelota al centro (B)">BALÓN [B]</button>
          <button class="lara-btn lara-btn-side" data-role="surface-btn" type="button">PISTA: AZUL [V]</button>
        </div>
      </header>

      <div class="lara-status-banner" data-role="status-banner" hidden></div>
      <div class="lara-warning-banner" data-role="warning-banner" hidden></div>

      <div class="lara-goal-banner" data-role="goal-banner" hidden>
        <div class="lara-goal-title">¡GOOOL!</div>
        <div class="lara-goal-sub" data-role="goal-banner-sub"></div>
      </div>

      <div class="lara-overlay" data-role="overlay">
        <div class="lara-modal">
          <h1 class="lara-modal-title" data-role="overlay-title">LARA ROBOT SOCCER 2v2</h1>
          <p class="lara-modal-sub" data-role="overlay-subtitle">
            Cancha 3D Oficial 250×160 cm · Física estable anti-jitter<br/>
            Vista de mesa inclinada en Three.js
          </p>
          <button class="lara-btn lara-btn-primary" data-role="overlay-action-btn" type="button">JUGAR [ENTER]</button>
          <button class="lara-btn lara-btn-secondary" data-role="overlay-duration-btn" type="button">MODALIDAD: 2x 3:00</button>
        </div>
      </div>

      <footer class="lara-bottombar">
        <div class="lara-controls">
          WASD/FLECHAS MOVER · Z PASE · X TIRO · C TURBO · ESPACIO CAMBIAR
        </div>
        <div class="lara-gauges">
          <div class="lara-gauge">
            <span class="lara-gauge-label lara-label-shot">TIRO</span>
            <div class="lara-gauge-track">
              <div class="lara-gauge-fill lara-fill-shot" data-role="shot-bar"></div>
            </div>
          </div>
          <div class="lara-gauge">
            <span class="lara-gauge-label lara-label-turbo">TURBO</span>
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
      if (!el) throw new Error(`HUD element missing: ${role}`);
      return el as T;
    };

    const refs: HudRefs = {
      root,
      scoreHome: q('score-home'),
      scoreAway: q('score-away'),
      clock: q('clock'),
      half: q('half'),
      surfaceBtn: q<HTMLButtonElement>('surface-btn'),
      controlBtn: q<HTMLButtonElement>('control-btn'),
      durationBtn: q<HTMLButtonElement>('duration-btn'),
      resetBtn: q<HTMLButtonElement>('reset-btn'),
      ballResetBtn: q<HTMLButtonElement>('ball-reset-btn'),
      statusBanner: q('status-banner'),
      warningBanner: q('warning-banner'),
      shotBarFill: q('shot-bar'),
      turboBarFill: q('turbo-bar'),
      overlay: q('overlay'),
      overlayTitle: q('overlay-title'),
      overlaySubtitle: q('overlay-subtitle'),
      overlayActionBtn: q<HTMLButtonElement>('overlay-action-btn'),
      overlayDurationBtn: q<HTMLButtonElement>('overlay-duration-btn'),
      goalBanner: q('goal-banner'),
      goalBannerSub: q('goal-banner-sub'),
    };

    refs.surfaceBtn.addEventListener('click', () => this.toggleSurface());
    refs.controlBtn.addEventListener('click', () => {
      refs.controlBtn.blur();
      this.toggleControlMode();
    });
    refs.durationBtn.addEventListener('click', () => this.toggleDuration());
    refs.resetBtn.addEventListener('click', () => this.quickResetPositions());
    refs.ballResetBtn.addEventListener('click', () => this.resetBallOnly());
    refs.overlayActionBtn.addEventListener('click', () =>
      this.handlePrimaryAction(),
    );
    refs.overlayDurationBtn.addEventListener('click', () =>
      this.toggleDuration(),
    );

    return refs;
  }

  private getControlledRobotId(): string {
    const homeIds = this.robotConfigs
      .filter((c) => c.team === 'home')
      .map((c) => c.id);
    return homeIds[this.controlledHomeIndex] ?? homeIds[0];
  }

  private switchControlledRobot(): void {
    this.controlledHomeIndex = this.controlledHomeIndex === 0 ? 1 : 0;
  }

  private toggleSurface(): void {
    const mode = this.field3d.toggleSurfaceMode();
    this.hud.surfaceBtn.textContent =
      mode === 'matteBlack' ? 'PISTA: AZUL [V]' : 'PISTA: VERDE [V]';
  }

  private toggleControlMode(): void {
    this.controlMode = this.controlMode === 'arcade' ? 'tank' : 'arcade';
    window.localStorage.setItem(CONTROL_MODE_STORAGE_KEY, this.controlMode);
    this.hud.controlBtn.textContent =
      this.controlMode === 'tank' ? 'CTRL: TANQUE' : 'CTRL: ARCADE';
  }

  private quickResetPositions(): void {
    const snap = this.rules.getSnapshot({
      surfaceMode: this.field3d.getSurfaceMode(),
      controlledRobotId: this.getControlledRobotId(),
      shotChargeRatio: 0,
      turboCooldownRatio: 0,
    });
    this.resetFormation(snap.kickoffTeam);
  }

  private resetBallOnly(): void {
    this.ball3d.reset(FIELD_CENTER_X, FIELD_CENTER_Y);
    this.input.resetCharge();
  }

  private toggleDuration(): void {
    const current: MatchDurationOption = this.rules.getDurationOption();
    const next: MatchDurationOption = current === 'full' ? 'short' : 'full';
    this.rules.setDurationOption(next);
    const label = next === 'full' ? '3:00' : '1:30';
    this.hud.durationBtn.textContent = `TIEMPO: ${label}`;
    this.hud.overlayDurationBtn.textContent = `MODALIDAD: 2x ${label}`;
  }

  private handlePrimaryAction(): void {
    this.audio.unlock();
    const phase = this.rules.getPhase();
    if (phase === 'menu' || phase === 'gameover') {
      this.rules.startMatch();
      this.resetFormation('home');
    } else if (phase === 'halftime') {
      this.rules.startSecondHalf();
      this.resetFormation('away');
    }
    this.refreshOverlay();
  }

  private handlePhysicsEvents(events: PhysicsEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'collision') {
        const pairKey = `${ev.entityA}|${ev.entityB}`;
        this.audio.playCollision(pairKey, ev.force, ev.kind);
        if (ev.entityA !== 'ball' && ev.entityB !== 'ball') {
          this.effects.spawnImpact(
            pairKey,
            pxToWorldX(ev.point.x),
            pxToWorldZ(ev.point.y),
            ev.force,
            ev.isWallImpact,
          );
        }
      } else if (ev.type === 'motion') {
        this.robotParticles.handleMotion(
          ev.entityId,
          pxToWorldX(ev.x),
          pxToWorldZ(ev.y),
          ev.angle,
          ev.speed,
          ev.acceleration,
          ev.angularVelocity,
          ev.turboActive,
        );
      } else if (ev.type === 'ballTouch') {
        this.rules.registerBallTouch(ev.team);
      } else if (ev.type === 'goal') {
        this.handleGoal(ev.scoringTeam);
      }
    }
  }

  private handleGoal(scoringTeam: TeamId): void {
    const phase = this.rules.getPhase();
    if (phase !== 'playing' && phase !== 'kickoff') {
      return;
    }

    this.rules.registerGoal(scoringTeam);
    this.audio.playGoal();
    this.wasInGoalPhase = true;
    this.shakeTimerSec = 0.28;
    this.shakeIntensity = 0.14;

    const who = scoringTeam === 'home' ? 'LOCAL' : 'VISITA';
    this.hud.goalBannerSub.textContent = `ANOTA ${who}`;
    this.hud.goalBannerSub.className = `lara-goal-sub ${
      scoringTeam === 'home' ? 'lara-text-home' : 'lara-text-away'
    }`;
    this.hud.goalBanner.hidden = false;
  }

  private resetFormation(kickoffTeam: TeamId): void {
    this.ball3d.reset(FIELD_CENTER_X, FIELD_CENTER_Y);
    this.input.resetCharge();
    this.kickCooldowns.clear();
    this.robotParticles.reset();
    resetRobotAIMemory();

    const homeStrikerX =
      kickoffTeam === 'home' ? FIELD_CENTER_X - 90 : FIELD_LEFT + 76;
    const homeStrikerY =
      kickoffTeam === 'home' ? FIELD_CENTER_Y : FIELD_CENTER_Y - 58;
    const homeDefX = FIELD_LEFT + 66;
    const homeDefY =
      kickoffTeam === 'home' ? FIELD_CENTER_Y : FIELD_CENTER_Y + 58;

    const awayStrikerX =
      kickoffTeam === 'away' ? FIELD_CENTER_X + 90 : FIELD_RIGHT - 76;
    const awayStrikerY =
      kickoffTeam === 'away' ? FIELD_CENTER_Y : FIELD_CENTER_Y - 58;
    const awayDefX = FIELD_RIGHT - 66;
    const awayDefY =
      kickoffTeam === 'away' ? FIELD_CENTER_Y : FIELD_CENTER_Y + 58;

    this.physics.resetRobot('home-1', homeStrikerX, homeStrikerY, 0);
    this.physics.resetRobot('home-2', homeDefX, homeDefY, 0);
    this.physics.resetRobot('away-1', awayStrikerX, awayStrikerY, Math.PI);
    this.physics.resetRobot('away-2', awayDefX, awayDefY, Math.PI);
  }

  private clampIfKickoffLocked(robotId: string, team: TeamId): void {
    if (!this.rules.isTeamRestrictedToOwnArea(team)) return;

    const top = FIELD_CENTER_Y - PENALTY_AREA_HEIGHT_PX / 2 + KICKOFF_AREA_MARGIN_Y;
    const bottom =
      FIELD_CENTER_Y + PENALTY_AREA_HEIGHT_PX / 2 - KICKOFF_AREA_MARGIN_Y;

    if (team === 'home') {
      this.physics.clampRobotToArea(
        robotId,
        FIELD_LEFT + KICKOFF_AREA_MARGIN_X,
        FIELD_LEFT + PENALTY_AREA_WIDTH_PX - KICKOFF_AREA_MARGIN_X * 0.4,
        top,
        bottom,
      );
    } else {
      this.physics.clampRobotToArea(
        robotId,
        FIELD_RIGHT - PENALTY_AREA_WIDTH_PX + KICKOFF_AREA_MARGIN_X * 0.4,
        FIELD_RIGHT - KICKOFF_AREA_MARGIN_X,
        top,
        bottom,
      );
    }
  }

  private buildAIState(
    ballSnap: ReturnType<BallPhysics3D['getSnapshot']>,
    robotSnaps: RobotStateSnapshot[],
  ): GameStateForAI {
    const snap = this.rules.getSnapshot({
      surfaceMode: this.field3d.getSurfaceMode(),
      controlledRobotId: this.getControlledRobotId(),
      shotChargeRatio: this.input.getShotChargeRatio(),
      turboCooldownRatio: this.physics.getRobotTurboState(
        this.getControlledRobotId(),
      ).cooldownRatio,
    });

    return {
      phase: snap.phase,
      half: snap.half,
      timeRemainingSec: snap.timeRemainingSec,
      kickoffTeam: snap.kickoffTeam,
      kickoffTimerSec: snap.kickoffTimerSec,
      score: { ...snap.score },
      ball: ballSnap,
      robots: robotSnaps,
      field: {
        left: FIELD_LEFT,
        right: FIELD_RIGHT,
        top: FIELD_CENTER_Y - 320,
        bottom: FIELD_CENTER_Y + 320,
        centerX: FIELD_CENTER_X,
        centerY: FIELD_CENTER_Y,
        width: FIELD_RIGHT - FIELD_LEFT,
        height: 640,
        homeGoalYMin: FIELD_CENTER_Y - 60,
        homeGoalYMax: FIELD_CENTER_Y + 60,
        awayGoalYMin: FIELD_CENTER_Y - 60,
        awayGoalYMax: FIELD_CENTER_Y + 60,
      },
    };
  }

  private refreshOverlay(): void {
    const phase = this.rules.getPhase();
    const snap = this.rules.getSnapshot({
      surfaceMode: this.field3d.getSurfaceMode(),
      controlledRobotId: this.getControlledRobotId(),
      shotChargeRatio: 0,
      turboCooldownRatio: 0,
    });

    if (phase === 'menu') {
      this.hud.overlay.hidden = false;
      this.hud.overlayTitle.textContent = 'LARA ROBOT SOCCER 2v2';
      this.hud.overlaySubtitle.innerHTML =
        'Cancha 3D Oficial 250×160 cm · Física estable anti-jitter<br/>Vista de mesa inclinada en Three.js';
      this.hud.overlayActionBtn.textContent = 'JUGAR [ENTER]';
      this.hud.overlayDurationBtn.hidden = false;
      this.hud.goalBanner.hidden = true;
    } else if (phase === 'halftime') {
      this.hud.overlay.hidden = false;
      this.hud.overlayTitle.textContent = 'ENTRETIEMPO';
      this.hud.overlaySubtitle.innerHTML = `LOCAL ${snap.score.home} - ${snap.score.away} VISITA<br/>En el 2do tiempo saca VISITA`;
      this.hud.overlayActionBtn.textContent = '2DO TIEMPO [ENTER]';
      this.hud.overlayDurationBtn.hidden = true;
      this.hud.goalBanner.hidden = true;
    } else if (phase === 'gameover') {
      this.hud.overlay.hidden = false;
      const outcome =
        snap.score.home > snap.score.away
          ? '¡GANÓ LOCAL!'
          : snap.score.away > snap.score.home
            ? '¡GANÓ VISITA!'
            : '¡EMPATE!';
      this.hud.overlayTitle.textContent = 'FINAL DEL PARTIDO';
      this.hud.overlaySubtitle.innerHTML = `${outcome}<br/>LOCAL ${snap.score.home} - ${snap.score.away} VISITA`;
      this.hud.overlayActionBtn.textContent = 'REVANCHA [ENTER]';
      this.hud.overlayDurationBtn.hidden = false;
      this.hud.goalBanner.hidden = true;
    } else {
      this.hud.overlay.hidden = true;
      if (phase !== 'goal') {
        this.hud.goalBanner.hidden = true;
      }
    }
  }

  private syncModels(dtSec: number): void {
    const ballPos3D = this.ball3d.getWorldPosition();
    const ballSnap = this.ball3d.getSnapshot();
    this.ballModel.sync(
      ballPos3D.x,
      ballPos3D.z,
      ballSnap.vx,
      ballSnap.vy,
      dtSec,
      ballPos3D.y,
    );

    const controlledId = this.getControlledRobotId();
    for (const cfg of this.robotConfigs) {
      const model = this.robotModels.get(cfg.id);
      if (!model) continue;
      const rSnap = this.physics.getRobotSnapshot(
        cfg.id,
        cfg.id === controlledId,
        this.physics.isPointInPenaltyArea(0, 0, cfg.team),
      );
      const turbo = this.physics.getRobotTurboState(cfg.id);
      model.sync(
        pxToWorldX(rSnap.x),
        pxToWorldZ(rSnap.y),
        rSnap.angle,
        this.physics.getRobotSpeedForward(cfg.id),
        dtSec,
        {
          isControlled: cfg.id === controlledId,
          turboActive: turbo.active,
          warningActive: this.rules.isPassiveWarningActive(cfg.id),
          timeSec: this.elapsedSec,
        },
      );
    }

    this.field3d.updateCamera(ballPos3D.x, ballPos3D.z, dtSec);
    if (this.shakeTimerSec > 0) {
      this.shakeTimerSec = Math.max(0, this.shakeTimerSec - dtSec);
      const decay = this.shakeTimerSec / 0.28;
      this.field3d.camera.position.x +=
        (Math.random() - 0.5) * this.shakeIntensity * decay;
      this.field3d.camera.position.y +=
        (Math.random() - 0.5) * this.shakeIntensity * decay;
    }
  }

  private updateHUD(controlledId: string): void {
    const turbo = this.physics.getRobotTurboState(controlledId);
    const snap = this.rules.getSnapshot({
      surfaceMode: this.field3d.getSurfaceMode(),
      controlledRobotId: controlledId,
      shotChargeRatio: this.input.getShotChargeRatio(),
      turboCooldownRatio: turbo.cooldownRatio,
    });

    this.hud.scoreHome.textContent = String(snap.score.home);
    this.hud.scoreAway.textContent = String(snap.score.away);

    const clockStr = formatClock(snap.timeRemainingSec);
    if (clockStr !== this.lastClockStr) {
      this.hud.clock.textContent = clockStr;
      this.lastClockStr = clockStr;
    }
    this.hud.half.textContent =
      snap.half === 1 ? '1ER TIEMPO - LARA' : '2DO TIEMPO - LARA';

    if (snap.phase === 'kickoff') {
      const who = snap.kickoffTeam === 'home' ? 'LOCAL' : 'VISITA';
      const rival = snap.kickoffTeam === 'home' ? 'VISITA' : 'LOCAL';
      this.hud.statusBanner.textContent = `SAQUE ${who} (${Math.ceil(snap.kickoffTimerSec)}s) · ${rival} EN SU ÁREA`;
      this.hud.statusBanner.hidden = false;
    } else {
      this.hud.statusBanner.hidden = true;
    }

    const activeWarning = snap.passiveWarnings.find((w) => w.active);
    if (activeWarning && snap.phase === 'playing') {
      const who = activeWarning.team === 'home' ? 'LOCAL' : 'VISITA';
      this.hud.warningBanner.textContent = `ADVERTENCIA 6.2.2 bis: ${who} (${activeWarning.robotId}) ${Math.floor(activeWarning.elapsedSec)}s PASIVO EN ÁREA`;
      this.hud.warningBanner.hidden = false;
    } else {
      this.hud.warningBanner.hidden = true;
    }

    const shotPct = Math.round(snap.shotChargeRatio * 100);
    this.hud.shotBarFill.style.width = `${shotPct}%`;
    this.hud.shotBarFill.style.background =
      snap.shotChargeRatio > 0.78 ? '#ff4757' : '#ff9f1a';

    const turboReady = 1 - snap.turboCooldownRatio;
    this.hud.turboBarFill.style.width = `${Math.round(turboReady * 100)}%`;
    this.hud.turboBarFill.style.background =
      turboReady >= 0.99 ? '#38bdf8' : '#5c6f99';
  }

  private loop = (nowMs: number): void => {
    if (this.disposed) return;

    const rawDtSec = (nowMs - this.lastFrameTimeMs) / 1000;
    this.lastFrameTimeMs = nowMs;
    const dtSec = Math.min(Math.max(rawDtSec, 0), 0.05);
    const dtMs = dtSec * 1000;
    this.elapsedSec += dtSec;

    const controlledId = this.getControlledRobotId();
    const ballSnap = this.ball3d.getSnapshot();
    const robotSnaps = this.physics.getAllRobotSnapshots(
      controlledId,
      (x, y, team) => this.physics.isPointInPenaltyArea(x, y, team),
    );

    const rulesResult = this.rules.update(dtSec, robotSnaps);
    const currentPhase = this.rules.getPhase();

    if (rulesResult.event === 'kickoff_done' && this.wasInGoalPhase) {
      const snap = this.rules.getSnapshot({
        surfaceMode: this.field3d.getSurfaceMode(),
        controlledRobotId: controlledId,
        shotChargeRatio: 0,
        turboCooldownRatio: 0,
      });
      this.resetFormation(snap.kickoffTeam);
      this.wasInGoalPhase = false;
    }

    if (currentPhase !== this.lastPhase) {
      this.refreshOverlay();
      this.lastPhase = currentPhase;
    }

    const activePlay = currentPhase === 'kickoff' || currentPhase === 'playing';
    const aiState = this.buildAIState(ballSnap, robotSnaps);

    for (const [id, cd] of this.kickCooldowns) {
      const next = cd - dtSec;
      if (next <= 0) this.kickCooldowns.delete(id);
      else this.kickCooldowns.set(id, next);
    }

    if (activePlay) {
      for (let i = 0; i < this.robotConfigs.length; i++) {
        const cfg = this.robotConfigs[i];
        const rSnap = robotSnaps[i];
        const control =
          cfg.id === controlledId
            ? this.input.readInput(dtMs)
            : updateRobotAI(rSnap, aiState);

        let moveX = control.moveX;
        let moveY = control.moveY;
        let aimAngle = control.aimAngle;

        // Modo Tipo Tanque (reutilizando helper compartido de src/core/tank.ts)
        if (cfg.id === controlledId && this.controlMode === 'tank') {
          const drive = computeTankDrive(rSnap.angle, {
            forward: control.moveY < -0.2,
            backward: control.moveY > 0.2,
            turnLeft: control.moveX < -0.2,
            turnRight: control.moveX > 0.2,
          });
          moveX = drive.moveX;
          moveY = drive.moveY;
          aimAngle = rSnap.angle + drive.turn * 0.65;

          // Leve humo de las ruedas al rotar sobre su eje en el lugar
          if (drive.turn !== 0 && Math.hypot(rSnap.vx, rSnap.vy) < 1.8) {
            this.robotParticles.handleMotion(
              cfg.id,
              pxToWorldX(rSnap.x),
              pxToWorldZ(rSnap.y),
              rSnap.angle,
              4.0,
              0,
              drive.turn * 3.0,
              false,
            );
          }
        }

        this.physics.applyRobotControl(
          cfg.id,
          {
            moveX,
            moveY,
            aimAngle,
            turbo: control.turbo,
          },
          dtMs,
        );
        this.clampIfKickoffLocked(cfg.id, cfg.team);

        if ((control.shoot || control.pass) && !this.kickCooldowns.has(cfg.id)) {
          const dist = Math.hypot(ballSnap.x - rSnap.x, ballSnap.y - rSnap.y);
          const heightOk = (ballSnap.z ?? 0) < 0.36;
          if (dist <= ROBOT_POSSESSION_DIST_PX + 10 && heightOk) {
            const dirX = Math.cos(rSnap.angle);
            const dirZ = Math.sin(rSnap.angle);
            this.ball3d.applyKick(
              dirX,
              dirZ,
              control.shootPower ?? 0.5,
              Boolean(control.shoot),
              cfg.team,
            );
            this.audio.playKick(control.shoot ? (control.shootPower ?? 0.5) : 0.25);
            this.kickCooldowns.set(cfg.id, 0.2);
          }
        }
      }
    } else {
      for (const cfg of this.robotConfigs) {
        this.physics.applyRobotControl(cfg.id, { moveX: 0, moveY: 0 }, dtMs);
      }
    }

    // Pipeline desacoplado: core -> eventos -> vfx/reglas -> render
    this.physics.step(dtSec);
    const updatedRobotSnaps = this.physics.getAllRobotSnapshots(
      controlledId,
      (x, y, team) => this.physics.isPointInPenaltyArea(x, y, team),
    );
    for (const rSnap of updatedRobotSnaps) {
      this.ball3d.syncRobot(rSnap);
    }
    this.ball3d.step(dtSec);

    // Consumir eventos puros emitidos por el motor físico
    this.handlePhysicsEvents([
      ...this.physics.drainEvents(),
      ...this.ball3d.drainEvents(),
    ]);

    let highlightTeam: TeamId | null = null;
    if (currentPhase === 'kickoff') {
      if (this.rules.isTeamRestrictedToOwnArea('away')) {
        highlightTeam = 'away';
      } else if (this.rules.isTeamRestrictedToOwnArea('home')) {
        highlightTeam = 'home';
      }
    }
    this.field3d.setKickoffHighlight(highlightTeam, this.elapsedSec);

    this.syncModels(dtSec);
    this.effects.update(dtSec);
    this.robotParticles.update(dtSec);
    this.updateHUD(controlledId);

    this.renderer.render(this.scene, this.field3d.camera);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private handleResize(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(width, height, false);
    this.field3d.setAspect(width / height);
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleResizeBound);
    this.input.dispose();
    this.audio.dispose();
    this.effects.dispose();
    this.robotParticles.dispose();
    this.physics.dispose();
    this.ball3d.dispose();
    this.field3d.dispose();
    this.ballModel.dispose();
    for (const model of this.robotModels.values()) {
      model.dispose();
    }
    this.robotModels.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.hud.root.remove();
  }
}

const container = document.getElementById('game-container');
if (!container) {
  throw new Error('No se encontró #game-container en index.html');
}

const app = new MainApp(container);

window.addEventListener('beforeunload', () => {
  app.dispose();
});
