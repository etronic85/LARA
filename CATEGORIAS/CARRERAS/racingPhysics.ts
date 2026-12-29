import { clamp } from '../../src/core';
import { LANE_OFFSET_CM, sampleTrackAtS, TRACK_WIDTH_CM, type TrackData } from './track';

export type RacingEvent =
  | { type: 'smoke'; x: number; y: number; z: number; vx: number; vy: number; bright: boolean }
  | { type: 'drift'; x: number; y: number; z: number; angle: number; outerSide: number }
  | { type: 'comic'; word: 'OOPS!' | 'BONK!' | 'ZOOM!' | 'POW!'; x: number; y: number; z: number }
  | { type: 'lap'; lapNumber: number }
  | { type: 'offtrack' };

export interface RacerState {
  s: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  angle: number;
  speedCmPerSec: number;
  lateralOffsetCm: number;
  laneTargetCm: number;
  slope: number;
  curvature: number;
  turboEnergy: number; // 0..1
  turboActive: boolean;
  warningTimerSec: number;
  isWarning: boolean;
  isOffTrack: boolean;
  startLedOn: boolean;
  oscPhase: number;
  wheelAngle: number;
  vibrationX: number;
  vibrationY: number;
  spinRate: number;
}

export interface RacingTuning {
  maxSpeedCmS: number; // 50..400 cm/s
  slipPercent: number; // 0% = agarre total, 100% = patina fácilmente
}

export const DEFAULT_RACING_TUNING: RacingTuning = {
  maxSpeedCmS: 165,
  slipPercent: 55,
};

export interface RivalAIProfile {
  straightSpeedCmS: number;
  curveSpeedCmS: number;
  allowTurbo: boolean;
  turboBonusCmS: number;
  accelCmS2: number;
  decelCmS2: number;
}

export const DEFAULT_RIVAL_AI_PROFILE: RivalAIProfile = {
  straightSpeedCmS: 158,
  curveSpeedCmS: 118,
  allowTurbo: true,
  turboBonusCmS: 42,
  accelCmS2: 105,
  decelCmS2: 135,
};

const TURBO_BONUS_SPEED = 85;
const BASE_ACCEL = 115;
const TURBO_ACCEL = 235;
const COAST_DECEL = 90;
const SLOPE_GRAVITY = 175;
const TURBO_DRAIN_PER_SEC = 0.4;
const TURBO_REGEN_PER_SEC = 0.24;

// Límite real de agarre interpolado por el slider de "patinada" (0%..100%)
// 0% -> agarre altísimo (nunca sale); 100% -> patina y sale muy fácil
const WARNING_DURATION_SEC = 0.38;

export class RacingPhysics {
  private track: TrackData;
  private readonly events: RacingEvent[] = [];
  private smokeCooldown = 0;
  private driftCooldown = 0;
  private lapStartS = 0;
  private lastS = 0;
  private currentLap = 1;
  private hasLeftStart = false;

  readonly state: RacerState;
  readonly tuning: RacingTuning = { ...DEFAULT_RACING_TUNING };
  rivalProfile: RivalAIProfile = { ...DEFAULT_RIVAL_AI_PROFILE };
  private lastSlipRatio = 0;
  private lastSlipDir = 0;
  private pidLeftVel = 0;
  private pidRightVel = 0;

  getTelemetry(): { speed: number; slip: number; slipDir: number; turboActive: boolean; isOffTrack: boolean } {
    return {
      speed: this.state.speedCmPerSec,
      slip: this.state.isOffTrack ? 1 : this.lastSlipRatio,
      slipDir: this.lastSlipDir,
      turboActive: this.state.turboActive,
      isOffTrack: this.state.isOffTrack,
    };
  }

  constructor(track: TrackData, laneOffsetCm = -LANE_OFFSET_CM) {
    this.track = track;
    const startSample = track.samples[track.startIndex];
    this.lapStartS = startSample.s;
    this.lastS = startSample.s;

    this.state = {
      s: startSample.s,
      x: startSample.x + startSample.nx * laneOffsetCm,
      y: startSample.y + startSample.ny * laneOffsetCm,
      z: startSample.z,
      vx: 0,
      vy: 0,
      angle: Math.atan2(startSample.ty, startSample.tx),
      speedCmPerSec: 0,
      lateralOffsetCm: laneOffsetCm,
      laneTargetCm: laneOffsetCm,
      slope: 0,
      curvature: 0,
      turboEnergy: 1,
      turboActive: false,
      warningTimerSec: 0,
      isWarning: false,
      isOffTrack: false,
      startLedOn: false,
      oscPhase: 0,
      wheelAngle: 0,
      vibrationX: 0,
      vibrationY: 0,
      spinRate: 0,
    };
  }

  setTrack(track: TrackData): void {
    this.track = track;
    this.reset();
  }

  reset(): void {
    const startSample = this.track.samples[this.track.startIndex];
    const lane = this.state.laneTargetCm;
    this.lapStartS = startSample.s;
    this.lastS = startSample.s;
    this.currentLap = 1;
    this.hasLeftStart = false;
    this.smokeCooldown = 0;
    this.driftCooldown = 0;
    this.lastSlipRatio = 0;
    this.lastSlipDir = 0;
    this.pidLeftVel = 0;
    this.pidRightVel = 0;
    this.events.length = 0;

    this.state.s = startSample.s;
    this.state.x = startSample.x + startSample.nx * lane;
    this.state.y = startSample.y + startSample.ny * lane;
    this.state.z = startSample.z;
    this.state.vx = 0;
    this.state.vy = 0;
    this.state.angle = Math.atan2(startSample.ty, startSample.tx);
    this.state.speedCmPerSec = 0;
    this.state.lateralOffsetCm = lane;
    this.state.slope = 0;
    this.state.curvature = 0;
    this.state.turboEnergy = 1;
    this.state.turboActive = false;
    this.state.warningTimerSec = 0;
    this.state.isWarning = false;
    this.state.isOffTrack = false;
    this.state.startLedOn = false;
    this.state.oscPhase = 0;
    this.state.wheelAngle = 0;
    this.state.vibrationX = 0;
    this.state.vibrationY = 0;
    this.state.spinRate = 0;
  }

  drainEvents(): RacingEvent[] {
    if (this.events.length === 0) return [];
    const copy = this.events.slice();
    this.events.length = 0;
    return copy;
  }

  /**
   * IA autónoma para el robot rival en su propio carril:
   * mantiene la oscilación sinusoidal estilo PID pero regula la velocidad
   * en las curvas para no salirse constantemente.
   */
  stepAutonomous(dtSecRaw: number, canDrive: boolean): void {
    const dt = clamp(dtSecRaw, 0, 0.05);
    const st = this.state;

    this.smokeCooldown = Math.max(0, this.smokeCooldown - dt);
    this.driftCooldown = Math.max(0, this.driftCooldown - dt);

    if (!canDrive) {
      st.turboActive = false;
      st.isWarning = false;
      return;
    }

    st.startLedOn = true;
    const prof = this.rivalProfile;
    const lookAhead = sampleTrackAtS(this.track, st.s + 48);
    const sampleHere = sampleTrackAtS(this.track, st.s);
    const curveMax = Math.max(sampleHere.curvature, lookAhead.curvature);
    const targetSpeed = curveMax > 0.008 ? prof.curveSpeedCmS : prof.straightSpeedCmS;
    const useTurbo =
      prof.allowTurbo &&
      curveMax < 0.003 &&
      st.speedCmPerSec > prof.straightSpeedCmS * 0.6 &&
      st.turboEnergy > 0.35;

    st.turboActive = useTurbo;
    if (useTurbo) {
      st.turboEnergy = Math.max(0, st.turboEnergy - TURBO_DRAIN_PER_SEC * dt);
    } else {
      st.turboEnergy = Math.min(1, st.turboEnergy + TURBO_REGEN_PER_SEC * dt);
    }

    const desired = useTurbo ? targetSpeed + prof.turboBonusCmS : targetSpeed;
    const prevSpeed = st.speedCmPerSec;
    if (st.speedCmPerSec < desired) {
      st.speedCmPerSec = Math.min(
        desired,
        st.speedCmPerSec + (useTurbo ? prof.accelCmS2 * 1.6 : prof.accelCmS2) * dt,
      );
    } else {
      st.speedCmPerSec = Math.max(desired, st.speedCmPerSec - prof.decelCmS2 * dt);
    }

    st.s = (st.s + st.speedCmPerSec * dt) % this.track.totalLengthCm;
    const sample = sampleTrackAtS(this.track, st.s);

    const speedRatio = clamp(st.speedCmPerSec / 165, 0, 1);
    let pidZigZag = 0;
    let headingOsc = 0;
    if (st.speedCmPerSec >= 3) {
      const oscFreq = 5.5 + speedRatio * 9.5 + (useTurbo ? 4.5 : 0);
      const oscAmp = (3.1 * speedRatio) * (useTurbo ? 1.35 : 1);
      st.oscPhase += oscFreq * dt;
      pidZigZag = Math.sin(st.oscPhase) * oscAmp;
      headingOsc = Math.cos(st.oscPhase) * 0.05 * speedRatio;
    }

    st.lateralOffsetCm += (st.laneTargetCm + pidZigZag - st.lateralOffsetCm) * Math.min(1, dt * 10);
    st.x = sample.x + sample.nx * st.lateralOffsetCm;
    st.y = sample.y + sample.ny * st.lateralOffsetCm;
    st.z = sample.z;
    st.vx = sample.tx * st.speedCmPerSec;
    st.vy = sample.ty * st.speedCmPerSec;
    st.angle = Math.atan2(sample.ty, sample.tx) + headingOsc;
    st.wheelAngle += (st.speedCmPerSec * dt) / 4.2;

    const accelNow = (st.speedCmPerSec - prevSpeed) / Math.max(dt, 1e-4);
    if ((accelNow > 85 || useTurbo) && st.speedCmPerSec > 20 && this.smokeCooldown <= 0) {
      this.events.push({
        type: 'smoke',
        x: st.x - sample.tx * 12,
        y: st.y - sample.ty * 12,
        z: sample.z,
        vx: -sample.tx * 24 + (Math.random() - 0.5) * 12,
        vy: -sample.ty * 24 + (Math.random() - 0.5) * 12,
        bright: useTurbo || Math.random() > 0.4,
      });
      this.smokeCooldown = useTurbo ? 0.04 : 0.075;
    }
  }

  step(dtSecRaw: number, throttle: boolean, turboPressed: boolean, canDrive: boolean): void {
    const dt = clamp(dtSecRaw, 0, 0.05);
    const st = this.state;

    this.smokeCooldown = Math.max(0, this.smokeCooldown - dt);
    this.driftCooldown = Math.max(0, this.driftCooldown - dt);

    if (!canDrive) {
      st.turboActive = false;
      st.isWarning = false;
      st.vibrationX = 0;
      st.vibrationY = 0;
      return;
    }

    if (throttle && st.speedCmPerSec < 8) {
      st.startLedOn = true;
    }

    // Ya salió de pista: vuela tangencialmente con fricción y giro hasta pulsar R
    if (st.isOffTrack) {
      st.turboActive = false;
      st.isWarning = false;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      const damp = Math.exp(-2.8 * dt);
      st.vx *= damp;
      st.vy *= damp;
      st.speedCmPerSec = Math.hypot(st.vx, st.vy);
      st.angle += st.spinRate * dt;
      st.spinRate *= Math.exp(-2.2 * dt);
      st.vibrationX = 0;
      st.vibrationY = 0;

      if (st.speedCmPerSec > 18 && this.smokeCooldown <= 0) {
        this.events.push({
          type: 'smoke',
          x: st.x,
          y: st.y,
          z: st.z,
          vx: (Math.random() - 0.5) * 20,
          vy: (Math.random() - 0.5) * 20,
          bright: false,
        });
        this.smokeCooldown = 0.055;
      }
      return;
    }

    // Turbo (Turbina C)
    const wantTurbo = turboPressed && st.turboEnergy > 0.06 && throttle;
    if (wantTurbo && !st.turboActive && st.speedCmPerSec > 35) {
      this.events.push({ type: 'comic', word: 'ZOOM!', x: st.x, y: st.y, z: st.z });
    }
    st.turboActive = wantTurbo;
    if (st.turboActive) {
      st.turboEnergy = Math.max(0, st.turboEnergy - TURBO_DRAIN_PER_SEC * dt);
    } else {
      st.turboEnergy = Math.min(1, st.turboEnergy + TURBO_REGEN_PER_SEC * dt);
    }

    // Aceleración progresiva + física de pendiente (calibrable en vivo)
    const sampleBefore = sampleTrackAtS(this.track, st.s);
    const baseMaxSpeed = clamp(this.tuning.maxSpeedCmS, 50, 400);
    const maxSpeed = baseMaxSpeed + (st.turboActive ? TURBO_BONUS_SPEED : 0);
    const accelScale = baseMaxSpeed / 165;
    const prevSpeed = st.speedCmPerSec;

    if (throttle) {
      st.speedCmPerSec +=
        (st.turboActive ? TURBO_ACCEL : BASE_ACCEL) * Math.max(0.6, accelScale) * dt;
    } else {
      st.speedCmPerSec = Math.max(0, st.speedCmPerSec - COAST_DECEL * dt);
    }

    st.speedCmPerSec -= sampleBefore.slope * SLOPE_GRAVITY * dt;
    st.speedCmPerSec = clamp(st.speedCmPerSec, 0, maxSpeed);

    const accelNow = (st.speedCmPerSec - prevSpeed) / Math.max(dt, 1e-4);

    // Avanzar por la pista
    st.s = (st.s + st.speedCmPerSec * dt) % this.track.totalLengthCm;
    const sample = sampleTrackAtS(this.track, st.s);

    // Oscilación sinusoidal estilo PID estrictamente proporcional a la velocidad
    // (velocidad 0 -> completamente quieto y recto sobre la línea blanca)
    const speedRatio = clamp(st.speedCmPerSec / baseMaxSpeed, 0, 1);
    let pidZigZag = 0;
    let headingOsc = 0;
    if (st.speedCmPerSec >= 3) {
      const oscFreq = 5.5 + speedRatio * 10.5 + (st.turboActive ? 5.5 : 0);
      const oscAmp = (3.4 * speedRatio) * (st.turboActive ? 1.5 : 1);
      st.oscPhase += oscFreq * dt;
      pidZigZag = Math.sin(st.oscPhase) * oscAmp;
      headingOsc = Math.cos(st.oscPhase) * 0.06 * speedRatio;
    }

    // Límite real de agarre por curvatura controlado por "patinada" (0%..100%)
    const slip = clamp(this.tuning.slipPercent, 0, 100) / 100;
    const gripLoad = st.speedCmPerSec * sample.curvature;
    const gripLimitNormal = slip <= 0.01 ? Infinity : 4.2 - slip * 3.15; // 100% -> 1.05, 55% -> 2.47, 0% -> inf
    const gripLimitTurbo = slip <= 0.01 ? Infinity : gripLimitNormal * 0.78;
    const gripLimit = st.turboActive ? gripLimitTurbo : gripLimitNormal;
    const isOverspeedCurve = slip > 0.01 && sample.curvature > 0.0085 && gripLoad > gripLimit;

    // Telemetría de patinada (0..1) y sentido de curva (-1 izq, 0 recto, +1 der)
    if (sample.curvature > 0.006 && st.speedCmPerSec > 5 && slip > 0.01) {
      const prevS = sampleTrackAtS(this.track, st.s - 8);
      const turnCross = prevS.tx * sample.ty - prevS.ty * sample.tx;
      const outerSide = turnCross > 0 ? -1 : 1;
      const loadRatio = gripLoad / gripLimit;
      const warningBoost = st.warningTimerSec / WARNING_DURATION_SEC;
      this.lastSlipRatio = clamp(Math.max(loadRatio * 0.72, warningBoost), 0, 1);
      this.lastSlipDir = outerSide;
    } else {
      this.lastSlipRatio = Math.max(0, this.lastSlipRatio - dt * 3.2);
      if (this.lastSlipRatio <= 0.02) this.lastSlipDir = 0;
    }

    if (isOverspeedCurve) {
      // Si mantiene Turbo C en curva/S, el aviso se llena más rápido
      const fillRate = st.turboActive ? 1.45 : 1.0;
      st.warningTimerSec += dt * fillRate;
      st.isWarning = true;
      const vibAmp = 1.6 + (st.warningTimerSec / WARNING_DURATION_SEC) * 3.4;
      st.vibrationX = (Math.random() - 0.5) * vibAmp * 2;
      st.vibrationY = (Math.random() - 0.5) * vibAmp * 2;

      const prevS = sampleTrackAtS(this.track, st.s - 8);
      const turnCross = prevS.tx * sample.ty - prevS.ty * sample.tx;
      const outerSide = turnCross > 0 ? -1 : 1;

      if (this.driftCooldown <= 0) {
        this.events.push({
          type: 'drift',
          x: st.x + sample.nx * (outerSide * 8),
          y: st.y + sample.ny * (outerSide * 8),
          z: sample.z,
          angle: Math.atan2(sample.ty, sample.tx),
          outerSide,
        });
        this.driftCooldown = 0.045;
      }

      // SALIDA REAL DE PISTA TANGENCIAL
      if (st.warningTimerSec >= WARNING_DURATION_SEC) {
        st.isOffTrack = true;
        st.isWarning = false;
        const launchSpeed = Math.max(st.speedCmPerSec, 115);
        st.vx = sample.tx * launchSpeed + sample.nx * (outerSide * 48);
        st.vy = sample.ty * launchSpeed + sample.ny * (outerSide * 48);
        st.spinRate = outerSide * (4.2 + Math.random() * 2.5);
        this.events.push({
          type: 'comic',
          word: Math.random() > 0.5 ? 'OOPS!' : 'BONK!',
          x: st.x,
          y: st.y,
          z: sample.z,
        });
        this.events.push({ type: 'offtrack' });
        return;
      }
    } else {
      st.warningTimerSec = Math.max(0, st.warningTimerSec - dt * 2.6);
      st.isWarning = st.warningTimerSec > 0.1;
      st.vibrationX = 0;
      st.vibrationY = 0;
    }

    // Humo al acelerar brusco o con Turbo
    if ((accelNow > 90 || st.turboActive) && st.speedCmPerSec > 20 && this.smokeCooldown <= 0) {
      this.events.push({
        type: 'smoke',
        x: st.x - sample.tx * 12,
        y: st.y - sample.ty * 12,
        z: sample.z,
        vx: -sample.tx * 28 + (Math.random() - 0.5) * 14,
        vy: -sample.ty * 28 + (Math.random() - 0.5) * 14,
        bright: st.turboActive || Math.random() > 0.4,
      });
      this.smokeCooldown = st.turboActive ? 0.032 : 0.06;
    }

    // Actualizar posición y ángulo siguiendo la línea
    const driftPush = st.isWarning ? Math.sign(pidZigZag || 1) * 5.0 : 0;
    st.lateralOffsetCm += (st.laneTargetCm + pidZigZag + driftPush - st.lateralOffsetCm) * Math.min(1, dt * 10);
    st.x = sample.x + sample.nx * st.lateralOffsetCm;
    st.y = sample.y + sample.ny * st.lateralOffsetCm;
    st.z = sample.z;
    st.vx = sample.tx * st.speedCmPerSec;
    st.vy = sample.ty * st.speedCmPerSec;
    st.slope = sample.slope;
    st.curvature = sample.curvature;
    st.angle = Math.atan2(sample.ty, sample.tx) + headingOsc;
    st.wheelAngle += (st.speedCmPerSec * dt) / 4.2;

    // Detección de vuelta completa
    const distFromStart = Math.abs(st.s - this.lapStartS);
    if (distFromStart > 120) this.hasLeftStart = true;
    const crossedForward =
      this.hasLeftStart &&
      ((this.lastS < this.lapStartS && st.s >= this.lapStartS) ||
        (this.lastS > this.track.totalLengthCm * 0.8 && st.s < this.track.totalLengthCm * 0.2 && this.lapStartS < 80));
    if (crossedForward) {
      this.hasLeftStart = false;
      this.currentLap++;
      this.events.push({ type: 'lap', lapNumber: this.currentLap });
    }
    this.lastS = st.s;
  }

  /**
   * Conducción autónoma en modo PID mediante cinemática diferencial real
   * (rueda izquierda / rueda derecha), manteniendo conteo de vueltas y telemetría.
   */
  stepPID(
    dtSecRaw: number,
    leftSpeedCmS: number,
    rightSpeedCmS: number,
    canDrive: boolean,
  ): void {
    const dt = clamp(dtSecRaw, 0, 0.05);
    const st = this.state;

    this.smokeCooldown = Math.max(0, this.smokeCooldown - dt);
    this.driftCooldown = Math.max(0, this.driftCooldown - dt);

    if (!canDrive) {
      st.turboActive = false;
      st.isWarning = false;
      st.vibrationX = 0;
      st.vibrationY = 0;
      return;
    }

    st.startLedOn = true;
    st.turboActive = false;
    st.isWarning = false;
    st.vibrationX = 0;
    st.vibrationY = 0;

    if (st.isOffTrack) {
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      const damp = Math.exp(-2.8 * dt);
      st.vx *= damp;
      st.vy *= damp;
      st.speedCmPerSec = Math.hypot(st.vx, st.vy);
      st.angle += st.spinRate * dt;
      st.spinRate *= Math.exp(-2.2 * dt);
      return;
    }

    const wheelBaseCm = 10.0;
    // Rampa de respuesta de motores (inercia de ruedas, no cambio instantáneo)
    const maxMotorAccel = 420; // cm/s²
    const maxStep = maxMotorAccel * dt;
    this.pidLeftVel += clamp(leftSpeedCmS - this.pidLeftVel, -maxStep, maxStep);
    this.pidRightVel += clamp(rightSpeedCmS - this.pidRightVel, -maxStep, maxStep);

    const linearSpeed = (this.pidLeftVel + this.pidRightVel) * 0.5;
    // En Canvas 2D (+X derecha, +Y abajo): vLeft > vRight gira a la derecha (+angle)
    const omega = (this.pidLeftVel - this.pidRightVel) / wheelBaseCm;
    st.angle += omega * dt;

    // Inercia lateral y agarre finito: a alta velocidad en curva cerrada el robot subvira/derrapa
    const fx = Math.cos(st.angle);
    const fy = Math.sin(st.angle);
    const rx = -fy;
    const ry = fx;

    const currentLatVel = st.vx * rx + st.vy * ry;
    const maxLateralGrip = 720; // cm/s² de agarre lateral (ruedas silicona + succión LARA)
    const gripStep = maxLateralGrip * dt;
    const nextLatVel =
      Math.abs(currentLatVel) <= gripStep
        ? 0
        : currentLatVel - Math.sign(currentLatVel) * gripStep;

    st.vx = fx * linearSpeed + rx * nextLatVel;
    st.vy = fy * linearSpeed + ry * nextLatVel;
    st.speedCmPerSec = Math.hypot(st.vx, st.vy);
    st.x += st.vx * dt;
    st.y += st.vy * dt;
    st.wheelAngle += (st.speedCmPerSec * dt) / 4.2;

    // Proyectar posición actual al sample más cercano de la pista para vueltas y límites
    const samples = this.track.samples;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const sp = samples[i];
      const dx = st.x - sp.x;
      const dy = st.y - sp.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    const nearest = samples[bestIdx];
    st.s = nearest.s;
    st.z = nearest.z;
    st.slope = nearest.slope;
    st.curvature = nearest.curvature;
    st.lateralOffsetCm = (st.x - nearest.x) * nearest.nx + (st.y - nearest.y) * nearest.ny;

    // Telemetría de deslizamiento/derrape real para el indicador HUD
    const slipByLat = Math.abs(nextLatVel) / 75;
    const slipByOmega = Math.abs(omega) / 8.0;
    this.lastSlipRatio = clamp(Math.max(slipByLat, slipByOmega), 0, 1);
    this.lastSlipDir = Math.sign(nextLatVel || omega);

    // Fuera de pista si se aleja demasiado de la calzada (ancho pista = 40 cm)
    if (Math.abs(st.lateralOffsetCm) > TRACK_WIDTH_CM * 0.5 + 16) {
      st.isOffTrack = true;
      st.spinRate = Math.sign(omega || 1) * 5.2;
      this.events.push({ type: 'comic', word: 'OOPS!', x: st.x, y: st.y, z: st.z });
      this.events.push({ type: 'offtrack' });
      return;
    }

    // Detección de vuelta completa (misma lógica que modo Arcade)
    const distFromStart = Math.abs(st.s - this.lapStartS);
    if (distFromStart > 120) this.hasLeftStart = true;
    const crossedForward =
      this.hasLeftStart &&
      ((this.lastS < this.lapStartS && st.s >= this.lapStartS) ||
        (this.lastS > this.track.totalLengthCm * 0.8 && st.s < this.track.totalLengthCm * 0.2 && this.lapStartS < 80));
    if (crossedForward) {
      this.hasLeftStart = false;
      this.currentLap++;
      this.events.push({ type: 'lap', lapNumber: this.currentLap });
    }
    this.lastS = st.s;
  }
}
