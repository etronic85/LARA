import { clamp, computeTankDrive, normalizeAngle } from '../../src/core';
import type { StartFormation, SumoSide } from './sumoRules';

/**
 * Medidas reales oficiales Mini Sumo LARA (en cm):
 * - Dohyo circular: Ø 77 cm (radio 38.5 cm)
 * - Borde blanco (tawara): 2.5 cm
 * - Robots: máximo 10 × 10 cm (radio físico 5.0 cm)
 */
export const DOHYO_DIAMETER_CM = 77;
export const DOHYO_RADIUS_CM = DOHYO_DIAMETER_CM / 2; // 38.5 cm
export const WHITE_BORDER_CM = 2.5;
export const ROBOT_SIZE_CM = 10;
export const ROBOT_RADIUS_CM = 5.1;

export const SENSOR_RANGE_CM = 26;
export const SENSOR_HALF_FOV_RAD = 0.24; // ~27.5° total
export const SIDE_SENSOR_OFFSET_RAD = Math.PI / 2; // ±90° perpendiculares al movimiento
export type SumoSensorMode = 1 | 3;

export interface SumoInput {
  forward: boolean;
  backward: boolean;
  turnLeft: boolean;
  turnRight: boolean;
  speedScale?: number;
}

export interface SumoRobot {
  id: SumoSide;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angularVelocity: number;
  mass: number;
  radius: number;
  throttle: number; // -1..1
  detectsOpponent: boolean;
  detectsFront: boolean;
  detectsLeft: boolean;
  detectsRight: boolean;
  sensorFaultTimer: number; // > 0 cuando el sensor frontal tiene un corte/fallo
  stunTimer: number; // > 0 bloquea casi todo el giro al recibir golpe/empuje lateral
  spinVel: number; // velocidad angular por impacto lateral (efecto trompo)
  leftIrOnWhite: boolean;
  rightIrOnWhite: boolean;
  fallen: boolean;
  wheelPhase: number;
  pushPowerScore: number; // usado para desempatar caída simultánea
}

export interface SumoEvent {
  type: 'clash' | 'ringOut' | 'wheelSmoke' | 'borderBrake';
  x: number;
  y: number;
  force: number;
  side?: SumoSide;
  word?: 'CLANG!' | 'POW!' | 'BONK!';
}

export class SumoPhysics {
  readonly player: SumoRobot;
  readonly ai: SumoRobot;
  private readonly events: SumoEvent[] = [];
  private clashCooldown = 0;
  private smokeTimerP = 0;
  private smokeTimerA = 0;
  private aiFaultCooldown = 3.2;

  pushPowerMultiplier = 1.0; // slider en vivo Empuje/Velocidad (0.5..2.0)
  sensorRangeCm = SENSOR_RANGE_CM; // slider en vivo Rango Sensor (20..100 cm)
  playerSensorMode: SumoSensorMode = 1; // 1 = solo frente, 3 = frente + izq/der (±45°)
  inContact = false;
  headOnLock = false;
  private anyForwardPressure = false;

  constructor() {
    this.player = this.makeRobot('player', 0, 12.6, 0);
    this.ai = this.makeRobot('ai', 0, -12.6, Math.PI);
  }

  private makeRobot(id: SumoSide, x: number, y: number, angle: number): SumoRobot {
    return {
      id,
      x,
      y,
      vx: 0,
      vy: 0,
      angle,
      angularVelocity: 0,
      mass: 0.5, // 500 g reglamento Mini Sumo
      radius: ROBOT_RADIUS_CM,
      throttle: 0,
      detectsOpponent: false,
      detectsFront: false,
      detectsLeft: false,
      detectsRight: false,
      sensorFaultTimer: 0,
      stunTimer: 0,
      spinVel: 0,
      leftIrOnWhite: false,
      rightIrOnWhite: false,
      fallen: false,
      wheelPhase: 0,
      pushPowerScore: 0,
    };
  }

  resetPositions(formation: StartFormation): void {
    this.events.length = 0;
    this.inContact = false;
    this.headOnLock = false;
    this.anyForwardPressure = false;
    this.clashCooldown = 0;
    this.aiFaultCooldown = 2.8 + Math.random() * 2.2;

    if (formation === 'facing') {
      // De frente sobre las shikiri-sen (±10 cm) para acción rápida
      Object.assign(this.player, this.makeRobot('player', -10, 0, 0));
      Object.assign(this.ai, this.makeRobot('ai', 10, 0, Math.PI));
    } else {
      // Centrados en X sobre las líneas horizontales: rojo mira a la derecha (0°), azul a la izquierda (180°)
      Object.assign(this.player, this.makeRobot('player', 0, 12.6, 0));
      Object.assign(this.ai, this.makeRobot('ai', 0, -12.6, Math.PI));
    }
  }

  drainEvents(): SumoEvent[] {
    if (this.events.length === 0) return [];
    const copy = this.events.slice();
    this.events.length = 0;
    return copy;
  }

  private checkSensorCone(self: SumoRobot, other: SumoRobot, angleOffsetRad = 0): boolean {
    const dx = other.x - self.x;
    const dy = other.y - self.y;
    const dist = Math.hypot(dx, dy);
    if (dist > this.sensorRangeCm) return false;
    const angToOther = Math.atan2(dy, dx);
    const diff = Math.abs(normalizeAngle(angToOther - (self.angle + angleOffsetRad)));
    return diff <= SENSOR_HALF_FOV_RAD;
  }

  private updateIrSensors(r: SumoRobot): void {
    const fwd = 4.6;
    const side = 3.6;
    const cos = Math.cos(r.angle);
    const sin = Math.sin(r.angle);

    const lx = r.x + cos * fwd + sin * side;
    const ly = r.y + sin * fwd - cos * side;
    const rx = r.x + cos * fwd - sin * side;
    const ry = r.y + sin * fwd + cos * side;

    const innerWhite = DOHYO_RADIUS_CM - WHITE_BORDER_CM - 0.6;
    const ld = Math.hypot(lx, ly);
    const rd = Math.hypot(rx, ry);

    r.leftIrOnWhite = ld >= innerWhite && ld <= DOHYO_RADIUS_CM + 1.5;
    r.rightIrOnWhite = rd >= innerWhite && rd <= DOHYO_RADIUS_CM + 1.5;
  }

  private applyTankDrive(r: SumoRobot, input: SumoInput, dt: number): void {
    // El slider de Empuje/Velocidad afecta únicamente al jugador; la IA mantiene su base fija
    const speedScale = input.speedScale ?? 1.0;
    const mult = (r.id === 'player' ? this.pushPowerMultiplier : 0.92) * clamp(speedScale, 0.2, 1.2);
    // La IA gira bastante más lento para que el jugador pueda flanquearla
    const baseTurnSpeed = r.id === 'player' ? 4.1 * clamp(mult, 0.75, 1.45) : 2.15;
    // Durante choque frontal pala-con-pala bajo presión: bloqueo absoluto de rotación (0 rad/s)
    r.stunTimer = Math.max(0, r.stunTimer - dt);
    const lockedByBlades = this.headOnLock && this.anyForwardPressure;
    let effectiveTurnSpeed = baseTurnSpeed;
    if (lockedByBlades) {
      effectiveTurnSpeed = 0;
      r.spinVel = 0;
    } else if (r.stunTimer > 0) {
      effectiveTurnSpeed = r.id === 'ai' ? 0 : baseTurnSpeed * 0.12;
    }
    const driveAccel = 120 * mult;
    const maxSpeed = 46 * mult;

    const drive = computeTankDrive(r.angle, input, 0.78);
    const angularVelocityCmd = lockedByBlades ? 0 : drive.turn * effectiveTurnSpeed;
    r.angularVelocity = lockedByBlades ? 0 : angularVelocityCmd + r.spinVel;
    r.angle = normalizeAngle(r.angle + r.angularVelocity * dt);
    r.spinVel *= Math.exp(-5.8 * dt);
    if (Math.abs(r.spinVel) < 0.05) r.spinVel = 0;
    r.throttle = drive.throttle;

    const fx = Math.cos(r.angle);
    const fy = Math.sin(r.angle);
    if (drive.throttle !== 0 && !r.fallen) {
      r.vx += drive.moveX * driveAccel * dt;
      r.vy += drive.moveY * driveAccel * dt;
    }

    // Fricción / tracción (mayor agarre lateral que longitudinal)
    const forwardVel = r.vx * fx + r.vy * fy;
    const sideVel = -r.vx * fy + r.vy * fx;
    const dampFwd = Math.exp(-3.4 * dt);
    const dampSide = Math.exp(-9.5 * dt);
    const newFwd = clamp(forwardVel * dampFwd, -maxSpeed * 0.75, maxSpeed);
    const newSide = sideVel * dampSide;
    r.vx = fx * newFwd - fy * newSide;
    r.vy = fy * newFwd + fx * newSide;

    r.x += r.vx * dt;
    r.y += r.vy * dt;
    r.wheelPhase += (newFwd * dt) / 2.8 + Math.abs(r.angularVelocity) * dt * 0.7;

    // Puntuación de empuje para desempate de caída simultánea
    if (drive.throttle > 0 && this.inContact) {
      r.pushPowerScore += dt * (1 + Math.max(0, newFwd) * 0.04);
    } else {
      r.pushPowerScore = Math.max(0, r.pushPowerScore - dt * 1.2);
    }
  }

  step(
    dtSecRaw: number,
    playerInput: SumoInput,
    aiInput: SumoInput,
    canFight: boolean,
  ): { fallenPlayer: boolean; fallenAi: boolean; bothSlow: boolean } {
    const dt = clamp(dtSecRaw, 0, 0.05);
    this.clashCooldown = Math.max(0, this.clashCooldown - dt);
    this.smokeTimerP = Math.max(0, this.smokeTimerP - dt);
    this.smokeTimerA = Math.max(0, this.smokeTimerA - dt);

    if (!canFight) {
      this.player.detectsOpponent = this.checkSensorCone(this.player, this.ai);
      this.ai.detectsOpponent = this.checkSensorCone(this.ai, this.player);
      this.updateIrSensors(this.player);
      this.updateIrSensors(this.ai);
      return { fallenPlayer: false, fallenAi: false, bothSlow: true };
    }

    this.anyForwardPressure = playerInput.forward || aiInput.forward;
    this.applyTankDrive(this.player, playerInput, dt);
    this.applyTankDrive(this.ai, aiInput, dt);

    // Humo al forzar empuje o frenar en borde blanco
    if ((playerInput.forward || this.player.leftIrOnWhite || this.player.rightIrOnWhite) && this.smokeTimerP <= 0) {
      this.events.push({ type: 'wheelSmoke', x: this.player.x, y: this.player.y, force: 1, side: 'player' });
      this.smokeTimerP = this.inContact ? 0.055 : 0.09;
    }
    if ((aiInput.forward || this.ai.leftIrOnWhite || this.ai.rightIrOnWhite) && this.smokeTimerA <= 0) {
      this.events.push({ type: 'wheelSmoke', x: this.ai.x, y: this.ai.y, force: 1, side: 'ai' });
      this.smokeTimerA = this.inContact ? 0.055 : 0.09;
    }

    // Colisión frontal / transferencia de momento entre robots
    const dx = this.ai.x - this.player.x;
    const dy = this.ai.y - this.player.y;
    const dist = Math.hypot(dx, dy);
    const minDist = this.player.radius + this.ai.radius;

    this.inContact = dist <= minDist + 1.2;
    // Renovar stunTimer cada frame mientras el jugador esté flanqueando al bot (> ±45°),
    // evitando que micro-rebotes de 1 px le devuelvan el giro.
    if (this.inContact) {
      const nxC = dist > 1e-5 ? dx / dist : 1;
      const nyC = dist > 1e-5 ? dy / dist : 0;
      const angFromAiToPlayer = Math.atan2(-nyC, -nxC);
      const relAngToPlayer = Math.abs(normalizeAngle(angFromAiToPlayer - this.ai.angle));
      if (relAngToPlayer > Math.PI / 4) {
        this.ai.stunTimer = 0.6;
        // Si tenía spinVel residual que lo ayudaría a encarar al jugador, cancelarlo
        const angleNow = Math.abs(normalizeAngle(angFromAiToPlayer - this.ai.angle));
        const angleNext = Math.abs(
          normalizeAngle(angFromAiToPlayer - (this.ai.angle + this.ai.spinVel * 0.05)),
        );
        if (angleNext < angleNow) {
          this.ai.spinVel = 0;
        }
      }
    }
    if (dist < minDist) {
      const nx = dist > 1e-5 ? dx / dist : 1;
      const ny = dist > 1e-5 ? dy / dist : 0;
      const overlap = minDist - dist;

      // Separación posicional simétrica
      this.player.x -= nx * (overlap * 0.5);
      this.player.y -= ny * (overlap * 0.5);
      this.ai.x += nx * (overlap * 0.5);
      this.ai.y += ny * (overlap * 0.5);

      const rvx = this.ai.vx - this.player.vx;
      const rvy = this.ai.vy - this.player.vy;
      const velAlongNormal = rvx * nx + rvy * ny;

      if (velAlongNormal < 0) {
        const restitution = 0.28;
        const j = (-(1 + restitution) * velAlongNormal) / (1 / this.player.mass + 1 / this.ai.mass);
        const ix = j * nx;
        const iy = j * ny;
        this.player.vx -= ix / this.player.mass;
        this.player.vy -= iy / this.player.mass;
        this.ai.vx += ix / this.ai.mass;
        this.ai.vy += iy / this.ai.mass;

        const impactForce = Math.abs(velAlongNormal);
        if (impactForce > 16 && this.clashCooldown <= 0) {
          const words: Array<'CLANG!' | 'POW!' | 'BONK!'> = ['CLANG!', 'POW!', 'BONK!'];
          this.events.push({
            type: 'clash',
            x: (this.player.x + this.ai.x) * 0.5,
            y: (this.player.y + this.ai.y) * 0.5,
            force: impactForce,
            word: words[Math.floor(Math.random() * words.length)],
          });
          this.clashCooldown = 0.34;
        }
      }

      // Ventaja de empuje frontal según alineación + bloqueo de giro y efecto "trompo" lateral
      const pAlign = Math.cos(this.player.angle) * nx + Math.sin(this.player.angle) * ny;
      const aAlign = Math.cos(this.ai.angle) * -nx + Math.sin(this.ai.angle) * -ny;
      if (this.player.throttle > 0 && pAlign > 0.4) {
        this.ai.vx += nx * 18 * this.pushPowerMultiplier * dt;
        this.ai.vy += ny * 18 * this.pushPowerMultiplier * dt;
      }
      if (this.ai.throttle > 0 && aAlign > 0.4) {
        // La fuerza de empuje de la IA es constante (no depende del slider del jugador)
        this.player.vx -= nx * 16 * dt;
        this.player.vy -= ny * 16 * dt;
      }

      // Golpe o empuje lateral/trasero sobre la IA (ángulo relativo > ±45°)
      const angFromAiToPlayer = Math.atan2(-ny, -nx);
      const aiRelDiff = normalizeAngle(angFromAiToPlayer - this.ai.angle);
      if (Math.abs(aiRelDiff) > Math.PI / 4) {
        this.ai.stunTimer = 0.6;
        const relVx = this.player.vx - this.ai.vx;
        const relVy = this.player.vy - this.ai.vy;
        const contactRx = -nx * this.ai.radius;
        const contactRy = -ny * this.ai.radius;
        const torque = contactRx * relVy - contactRy * relVx;
        const impactSpd = Math.hypot(relVx, relVy);
        if (impactSpd > 10 && Math.abs(torque) > 8) {
          const candidateSpin = clamp(this.ai.spinVel + torque * 0.016, -4.0, 4.0);
          // Asegurar que el trompo NUNCA ayude a la IA a alinear la trompa hacia el jugador
          const beforeAbs = Math.abs(aiRelDiff);
          const afterAbs = Math.abs(
            normalizeAngle(angFromAiToPlayer - (this.ai.angle + candidateSpin * 0.05)),
          );
          this.ai.spinVel = afterAbs < beforeAbs ? 0 : candidateSpin;
        }
      }

      // Golpe seco lateral sobre el jugador (efecto físico consistente pero más breve)
      if (pAlign < 0.55 && velAlongNormal < -14) {
        this.player.stunTimer = Math.max(this.player.stunTimer, 0.22);
        const relVx = this.ai.vx - this.player.vx;
        const relVy = this.ai.vy - this.player.vy;
        const contactRx = nx * this.player.radius;
        const contactRy = ny * this.player.radius;
        const torque = contactRx * relVy - contactRy * relVx;
        if (Math.abs(torque) > 10) {
          this.player.spinVel = clamp(this.player.spinVel + torque * 0.014, -3.8, 3.8);
        }
      }
    }

    // Fallo ocasional en el sensor frontal de la IA (se apaga el haz y pierde lectura)
    if (canFight) {
      if (this.ai.sensorFaultTimer > 0) {
        this.ai.sensorFaultTimer = Math.max(0, this.ai.sensorFaultTimer - dt);
      } else {
        this.aiFaultCooldown -= dt;
        if (this.aiFaultCooldown <= 0) {
          this.ai.sensorFaultTimer = 0.85 + Math.random() * 0.7;
          this.aiFaultCooldown = 3.6 + Math.random() * 2.8;
        }
      }
    } else {
      this.ai.sensorFaultTimer = 0;
    }

    this.player.detectsFront =
      this.player.sensorFaultTimer <= 0 && this.checkSensorCone(this.player, this.ai, 0);
    this.player.detectsLeft =
      this.playerSensorMode === 3 &&
      this.player.sensorFaultTimer <= 0 &&
      this.checkSensorCone(this.player, this.ai, -SIDE_SENSOR_OFFSET_RAD);
    this.player.detectsRight =
      this.playerSensorMode === 3 &&
      this.player.sensorFaultTimer <= 0 &&
      this.checkSensorCone(this.player, this.ai, SIDE_SENSOR_OFFSET_RAD);
    this.player.detectsOpponent =
      this.player.detectsFront || this.player.detectsLeft || this.player.detectsRight;

    this.ai.detectsFront =
      this.ai.sensorFaultTimer > 0 ? false : this.checkSensorCone(this.ai, this.player, 0);
    this.ai.detectsLeft =
      this.ai.sensorFaultTimer > 0
        ? false
        : this.checkSensorCone(this.ai, this.player, -SIDE_SENSOR_OFFSET_RAD);
    this.ai.detectsRight =
      this.ai.sensorFaultTimer > 0
        ? false
        : this.checkSensorCone(this.ai, this.player, SIDE_SENSOR_OFFSET_RAD);
    this.ai.detectsOpponent =
      this.ai.detectsFront || this.ai.detectsLeft || this.ai.detectsRight;

    // Detectar choque frontal pala-con-pala cuando hay contacto activo
    if (this.inContact) {
      const cdx = this.ai.x - this.player.x;
      const cdy = this.ai.y - this.player.y;
      const cd = Math.hypot(cdx, cdy) || 1;
      const ux = cdx / cd;
      const uy = cdy / cd;
      const pFacing = Math.cos(this.player.angle) * ux + Math.sin(this.player.angle) * uy;
      const aFacing = -(Math.cos(this.ai.angle) * ux + Math.sin(this.ai.angle) * uy);
      this.headOnLock = pFacing > 0.55 && aFacing > 0.55;
    } else {
      this.headOnLock = false;
    }
    this.updateIrSensors(this.player);
    this.updateIrSensors(this.ai);

    // Regla de expulsión: radio > DOHYO_RADIUS_CM
    const pDist = Math.hypot(this.player.x, this.player.y);
    const aDist = Math.hypot(this.ai.x, this.ai.y);
    const fallenPlayer = pDist > DOHYO_RADIUS_CM + 1.2;
    const fallenAi = aDist > DOHYO_RADIUS_CM + 1.2;

    if (fallenPlayer && !this.player.fallen) {
      this.player.fallen = true;
      this.events.push({ type: 'ringOut', x: this.player.x, y: this.player.y, force: 1, side: 'player' });
    }
    if (fallenAi && !this.ai.fallen) {
      this.ai.fallen = true;
      this.events.push({ type: 'ringOut', x: this.ai.x, y: this.ai.y, force: 1, side: 'ai' });
    }

    const pSpd = Math.hypot(this.player.vx, this.player.vy);
    const aSpd = Math.hypot(this.ai.vx, this.ai.vy);
    return {
      fallenPlayer,
      fallenAi,
      bothSlow: pSpd < 5.5 && aSpd < 5.5,
    };
  }
}
